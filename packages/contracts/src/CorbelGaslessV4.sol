// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20Min, IPoolManager, PoolKey, SwapParams} from "./interfaces/External.sol";
import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";

interface IERC20Permit {
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external;
}

/**
 * Swaps without gas, in a Uniswap v4 pool (Elysium). The owner of a token that supports EIP-2612 permit (USDC on
 * Elysium does) signs two messages and pays no gas: the permit, and an intent naming the pool, the least it accepts,
 * the fee a relayer earns (in the token sold), a deadline and a nonce. Any relayer submits both and pays the gas; this
 * contract takes the tokens, pays the relayer its fee, swaps the rest in the signed pool and sends the output (the
 * native coin included) straight to the owner. The relayer cannot change the pool, the floor or the fee: they are
 * signed. A nonce works once. The pool can never take more than the signed amount, and the floor is checked on what
 * the owner received. Nothing is kept here: no owner, no admin.
 */
contract CorbelGaslessV4 is ReentrancyGuard {
    using SafeTransfer for address;

    struct Intent {
        address owner;
        address tokenIn;
        uint256 amountIn; // fee included
        bytes32 poolHash; // keccak256(abi.encode(PoolKey))
        uint256 minOut;
        uint256 fee; // to the relayer, in tokenIn
        uint256 deadline;
        uint256 nonce;
    }

    IPoolManager public immutable pm;
    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant INTENT_TYPEHASH =
        keccak256("Intent(address owner,address tokenIn,uint256 amountIn,bytes32 poolHash,uint256 minOut,uint256 fee,uint256 deadline,uint256 nonce)");
    uint160 internal constant MIN_SQRT = 4295128740;
    uint160 internal constant MAX_SQRT = 1461446703485210103287273052203988822378723970341;
    mapping(address => mapping(uint256 => bool)) public used;

    PoolKey internal _key;
    bool internal _zeroForOne;
    uint256 internal _amountIn;
    address internal _to;
    bool internal _swapping;

    event Swapped(address indexed owner, address indexed relayer, address tokenIn, address tokenOut, uint256 amountIn, uint256 fee, uint256 amountOut, uint256 nonce);

    constructor(IPoolManager pm_) {
        pm = pm_;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"), keccak256("Corbel gasless"), keccak256("2"), block.chainid, address(this))
        );
    }

    /// The native coin reaches the owner straight from the pool manager; nothing else may send it here.
    receive() external payable {
        require(msg.sender == address(pm), "no");
    }

    function digest(Intent calldata it) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, keccak256(abi.encode(INTENT_TYPEHASH, it))));
    }

    /// v, r, s sign the intent; pv, pr, ps are the owner's EIP-2612 permit for amountIn to this contract until it.deadline
    function swap(Intent calldata it, PoolKey calldata key, uint8 v, bytes32 r, bytes32 s, uint8 pv, bytes32 pr, bytes32 ps)
        external
        nonReentrant
        returns (uint256 out)
    {
        require(block.timestamp <= it.deadline, "expired");
        require(!used[it.owner][it.nonce], "nonce used");
        require(keccak256(abi.encode(key)) == it.poolHash, "pool");
        require(it.tokenIn != address(0) && (it.tokenIn == key.currency0 || it.tokenIn == key.currency1), "token");
        require(it.fee < it.amountIn, "fee");
        address who = ecrecover(digest(it), v, r, s);
        require(who != address(0) && who == it.owner, "intent");
        used[it.owner][it.nonce] = true;

        // a permit someone already submitted would revert here: the allowance it set is what counts
        try IERC20Permit(it.tokenIn).permit(it.owner, address(this), it.amountIn, it.deadline, pv, pr, ps) {} catch {}
        uint256 before = IERC20Min(it.tokenIn).balanceOf(address(this));
        it.tokenIn.safeTransferFrom(it.owner, address(this), it.amountIn);
        require(IERC20Min(it.tokenIn).balanceOf(address(this)) - before == it.amountIn, "input taxed");
        if (it.fee > 0) it.tokenIn.safeTransfer(msg.sender, it.fee);
        uint256 rest = it.amountIn - it.fee;

        bool z = it.tokenIn == key.currency0;
        address tokenOut = z ? key.currency1 : key.currency0;
        uint256 had = tokenOut == address(0) ? it.owner.balance : IERC20Min(tokenOut).balanceOf(it.owner);
        _key = key;
        _zeroForOne = z;
        _amountIn = rest;
        _to = it.owner;
        _swapping = true;
        (, uint256 paid) = abi.decode(pm.unlock(""), (uint256, uint256));
        _swapping = false;
        // what the pool did not take (it ran out of liquidity) goes back to the owner
        if (paid < rest) it.tokenIn.safeTransfer(it.owner, rest - paid);
        out = (tokenOut == address(0) ? it.owner.balance : IERC20Min(tokenOut).balanceOf(it.owner)) - had;
        require(out >= it.minOut, "below floor");
        emit Swapped(it.owner, msg.sender, it.tokenIn, tokenOut, it.amountIn, it.fee, out, it.nonce);
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        require(msg.sender == address(pm) && _swapping, "pm");
        PoolKey memory key = _key;
        bool z = _zeroForOne;
        uint256 amountIn = _amountIn;
        int256 d = pm.swap(key, SwapParams(z, -int256(amountIn), z ? MIN_SQRT + 1 : MAX_SQRT - 1), "");
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        int128 dIn = z ? d0 : d1;
        int128 dOut = z ? d1 : d0;
        address cin = z ? key.currency0 : key.currency1;
        address cout = z ? key.currency1 : key.currency0;
        uint256 paid;
        if (dIn < 0) {
            paid = uint256(uint128(-dIn));
            require(paid <= amountIn, "pool asked for more");
            pm.sync(cin);
            cin.safeTransfer(address(pm), paid);
            pm.settle();
        }
        uint256 got = dOut > 0 ? uint256(uint128(dOut)) : 0;
        if (got > 0) pm.take(cout, _to, got);
        return abi.encode(got, paid);
    }
}
