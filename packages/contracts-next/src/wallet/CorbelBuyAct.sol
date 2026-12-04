// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer, SigCheck} from "./lib/WalletLib.sol";

/// The V2 router calls a buy and a pool add use.
interface IBuyRouter {
    function WETH() external view returns (address);
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable;
    function swapExactTokensForTokensSupportingFeeOnTransferTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external;
    function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)
        external
        payable
        returns (uint256 amountToken, uint256 amountETH, uint256 liquidity);
    function addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) external returns (uint256 amountA, uint256 amountB, uint256 liquidity);
}

/**
 * @title CorbelBuyAct
 * @notice Buy a token and do the next thing in the same transaction, signed once:
 *   - send: the bought tokens go straight to another wallet;
 *   - lock: the bought tokens are locked here for the buyer until a date, then only the buyer takes them out;
 *   - add:  part of the money buys the token, the rest goes into the token's V2 pool with it; the pool shares go to
 *           the buyer, and whatever the pool did not take goes back to the buyer.
 *   Two ways to sign it once:
 *   - with ETH: the buyer sends one transaction (`buyAndSend`, `buyAndLock`, `buyAndAdd`), no approval;
 *   - with a coin (USDG, WETH, ...): the buyer signs one EIP-712 message (`Intent`) and anyone submits it
 *     (`actWithSig`); the coin is pulled from the buyer only for that signed intent, once, before its deadline.
 * @dev Every buy names its own floor (minOut). The contract keeps nothing between calls except the locks, has no
 *      owner and no fee, and cannot move a lock for anyone but its buyer.
 */
contract CorbelBuyAct is ReentrancyGuard {
    using SafeTransfer for address;

    enum Action {
        Send,
        Lock,
        Add
    }

    struct Lock {
        address owner;
        address token;
        uint128 amount;
        uint64 unlockAt;
        bool taken;
    }

    /// One signed buy-and-act. `path[0]` is the coin paid, the last entry the token bought.
    struct Intent {
        Action action;
        address buyer; // the signer; pays `amountIn` of path[0] and owns the result
        address[] path;
        uint256 amountIn; // coin pulled from the buyer
        uint256 minOut; // floor on the token bought
        address to; // send: the receiver; lock and add: must be zero
        uint64 unlockAt; // lock: when the buyer may take the tokens out; otherwise zero
        uint16 buyBps; // add: share of amountIn that buys the token (1000..9000); otherwise zero
        uint256 minA; // add: least coin the pool must take
        uint256 minB; // add: least token the pool must take
        uint256 nonce; // any unused number of the buyer's
        uint256 deadline; // last second the intent can run
    }

    bytes32 public constant INTENT_TYPEHASH = keccak256(
        "Intent(uint8 action,address buyer,address[] path,uint256 amountIn,uint256 minOut,address to,uint64 unlockAt,uint16 buyBps,uint256 minA,uint256 minB,uint256 nonce,uint256 deadline)"
    );
    bytes32 private constant DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 public constant MAX_PATH = 4;
    uint256 public constant MAX_LOCK = 3650 days;

    IBuyRouter public immutable router;
    address public immutable weth;
    uint256 private immutable _chainId;
    bytes32 private immutable _domain;

    Lock[] public locks;
    /// tokens held for locks, per token: what this contract must always keep
    mapping(address token => uint256) public lockedTotal;
    /// buyer => nonce => used or cancelled
    mapping(address buyer => mapping(uint256 nonce => bool)) public nonceUsed;

    event BoughtAndSent(address indexed buyer, address indexed token, address indexed to, uint256 paid, uint256 amount);
    event BoughtAndLocked(uint256 indexed id, address indexed buyer, address indexed token, uint256 paid, uint256 amount, uint64 unlockAt);
    event Unlocked(uint256 indexed id, address indexed buyer, uint256 amount);
    event BoughtAndAdded(address indexed buyer, address indexed token, uint256 paid, uint256 tokenIn, uint256 coinInPool, uint256 liquidity);
    event IntentUsed(address indexed buyer, uint256 indexed nonce, address indexed coin, address relayer);
    event NonceCancelled(address indexed buyer, uint256 indexed nonce);

    error BadPath();
    error BadTerms();
    error BadSignature();
    error NonceSpent();
    error Late();
    error NotYours();
    error NotYet();
    error TooMuch();

    /// @param router_ the chain's V2 router (its WETH is read once here)
    constructor(IBuyRouter router_) {
        router = router_;
        weth = router_.WETH();
        _chainId = block.chainid;
        _domain = _domainSeparator();
    }

    // ---------------------------------------------------------------- with ETH: one transaction

    /// @notice Buys the last token of `path` with the ETH sent and sends all of it to `to`.
    function buyAndSend(address[] calldata path, uint256 minOut, address to, uint256 deadline) external payable nonReentrant returns (uint256 got) {
        if (to == address(0) || to == address(this)) revert BadTerms();
        address token = _ethPath(path);
        got = _buyEth(path, msg.value, minOut, deadline);
        token.safeTransfer(to, got);
        emit BoughtAndSent(msg.sender, token, to, msg.value, got);
    }

    /// @notice Buys the last token of `path` with the ETH sent and locks it for the caller until `unlockAt`.
    function buyAndLock(address[] calldata path, uint256 minOut, uint64 unlockAt, uint256 deadline) external payable nonReentrant returns (uint256 id) {
        _lockTerms(unlockAt);
        address token = _ethPath(path);
        uint256 got = _buyEth(path, msg.value, minOut, deadline);
        id = _lock(msg.sender, token, got, unlockAt, msg.value);
    }

    /// @notice `buyBps` of the ETH buys `token`; the rest goes with it into the token/WETH V2 pool for the caller.
    function buyAndAdd(address token, uint16 buyBps, uint256 minOut, uint256 minTokenIn, uint256 minEthIn, uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 liquidity)
    {
        if (buyBps < 1000 || buyBps > 9000 || token == weth || token == address(0)) revert BadTerms();
        address[] memory path = new address[](2);
        path[0] = weth;
        path[1] = token;
        uint256 ethBuy = (msg.value * buyBps) / 10_000;
        uint256 got = _buyEth(path, ethBuy, minOut, deadline);
        liquidity = _addEth(token, got, msg.value - ethBuy, minTokenIn, minEthIn, deadline);
    }

    function _addEth(address token, uint256 got, uint256 ethRest, uint256 minTokenIn, uint256 minEthIn, uint256 deadline) private returns (uint256 liq) {
        token.safeApprove(address(router), got);
        (uint256 tIn, uint256 eIn, uint256 l) = router.addLiquidityETH{value: ethRest}(token, got, minTokenIn, minEthIn, msg.sender, deadline);
        token.safeApprove(address(router), 0);
        liq = l;
        // what the pool did not take goes back to the buyer, never stays here
        if (got > tIn) token.safeTransfer(msg.sender, got - tIn);
        if (ethRest > eIn) SafeTransfer.sendEth(msg.sender, ethRest - eIn);
        emit BoughtAndAdded(msg.sender, token, msg.value, tIn, eIn, l);
    }

    // ---------------------------------------------------------------- with a coin: one EIP-712 signature

    /**
     * @notice Runs a buyer's signed intent: pulls `amountIn` of `path[0]` from the buyer, buys, then sends, locks or
     *         adds to the pool exactly as signed. Anyone may submit it; the result only ever goes where the buyer signed.
     * @dev The buyer must have approved this contract for `path[0]`. Each (buyer, nonce) runs at most once.
     * @return result send: amount sent; lock: the lock id; add: pool shares minted
     */
    function actWithSig(Intent calldata it, bytes calldata sig) external nonReentrant returns (uint256 result) {
        if (block.timestamp > it.deadline) revert Late();
        if (nonceUsed[it.buyer][it.nonce]) revert NonceSpent();
        if (!SigCheck.valid(it.buyer, digest(it), sig)) revert BadSignature();
        nonceUsed[it.buyer][it.nonce] = true;
        uint256 n = it.path.length;
        if (n < 2 || n > MAX_PATH) revert BadPath();
        address coin = it.path[0];
        address token = it.path[n - 1];
        if (coin == token || token == address(0) || it.amountIn == 0) revert BadPath();

        // only the coin this call pulls is spent; anything held for locks stays put
        uint256 had = coin.balanceOf(address(this));
        coin.safeTransferFrom(it.buyer, address(this), it.amountIn);
        uint256 paid = coin.balanceOf(address(this)) - had;
        emit IntentUsed(it.buyer, it.nonce, coin, msg.sender);

        if (it.action == Action.Send) {
            if (it.to == address(0) || it.to == address(this) || it.unlockAt != 0 || it.buyBps != 0) revert BadTerms();
            uint256 got = _buyCoin(it.path, paid, it.minOut, it.deadline);
            token.safeTransfer(it.to, got);
            emit BoughtAndSent(it.buyer, token, it.to, paid, got);
            result = got;
        } else if (it.action == Action.Lock) {
            if (it.to != address(0) || it.buyBps != 0) revert BadTerms();
            _lockTerms(it.unlockAt);
            uint256 got = _buyCoin(it.path, paid, it.minOut, it.deadline);
            result = _lock(it.buyer, token, got, it.unlockAt, paid);
        } else {
            if (it.to != address(0) || it.unlockAt != 0 || it.buyBps < 1000 || it.buyBps > 9000) revert BadTerms();
            result = _addCoin(it, coin, token, paid);
        }
        if (coin.balanceOf(address(this)) != had) revert BadTerms();
    }

    /// @notice Cancels one of the caller's nonces so an intent signed with it can never run.
    function cancel(uint256 nonce) external {
        nonceUsed[msg.sender][nonce] = true;
        emit NonceCancelled(msg.sender, nonce);
    }

    /// @notice The EIP-712 digest the buyer signs for `it`.
    function digest(Intent calldata it) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                INTENT_TYPEHASH,
                it.action,
                it.buyer,
                keccak256(abi.encodePacked(it.path)),
                it.amountIn,
                it.minOut,
                it.to,
                it.unlockAt,
                it.buyBps,
                it.minA,
                it.minB,
                it.nonce,
                it.deadline
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    /// @notice The EIP-712 domain: name "CorbelBuyAct", version "1", this chain, this contract.
    function domainSeparator() public view returns (bytes32) {
        return block.chainid == _chainId ? _domain : _domainSeparator();
    }

    // ---------------------------------------------------------------- locks

    /// @notice The buyer takes a lock out after its date.
    function unlock(uint256 id) external nonReentrant {
        Lock storage l = locks[id];
        if (l.owner != msg.sender || l.taken) revert NotYours();
        if (block.timestamp < l.unlockAt) revert NotYet();
        l.taken = true;
        lockedTotal[l.token] -= l.amount;
        l.token.safeTransfer(msg.sender, l.amount);
        emit Unlocked(id, msg.sender, l.amount);
    }

    /// @notice How many locks were ever made (ids run from 0).
    function lockCount() external view returns (uint256) {
        return locks.length;
    }

    // ---------------------------------------------------------------- internals

    function _domainSeparator() private view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("CorbelBuyAct"), keccak256("1"), block.chainid, address(this)));
    }

    function _ethPath(address[] calldata path) private view returns (address token) {
        if (path.length < 2 || path.length > MAX_PATH || path[0] != weth) revert BadPath();
        token = path[path.length - 1];
        if (token == weth) revert BadPath();
    }

    function _lockTerms(uint64 unlockAt) private view {
        if (unlockAt <= block.timestamp || unlockAt > block.timestamp + MAX_LOCK) revert BadTerms();
    }

    function _lock(address owner, address token, uint256 got, uint64 unlockAt, uint256 paid) private returns (uint256 id) {
        if (got > type(uint128).max) revert TooMuch();
        id = locks.length;
        locks.push(Lock(owner, token, uint128(got), unlockAt, false));
        lockedTotal[token] += got;
        emit BoughtAndLocked(id, owner, token, paid, got, unlockAt);
    }

    function _buyEth(address[] memory path, uint256 ethIn, uint256 minOut, uint256 deadline) private returns (uint256 got) {
        if (ethIn == 0) revert BadTerms();
        address token = path[path.length - 1];
        uint256 had = token.balanceOf(address(this));
        router.swapExactETHForTokensSupportingFeeOnTransferTokens{value: ethIn}(minOut, path, address(this), deadline);
        got = token.balanceOf(address(this)) - had;
        if (got < minOut || got == 0) revert BadTerms();
    }

    function _buyCoin(address[] calldata path, uint256 amountIn, uint256 minOut, uint256 deadline) private returns (uint256 got) {
        if (amountIn == 0) revert BadTerms();
        address coin = path[0];
        address token = path[path.length - 1];
        uint256 had = token.balanceOf(address(this));
        coin.safeApprove(address(router), amountIn);
        router.swapExactTokensForTokensSupportingFeeOnTransferTokens(amountIn, minOut, path, address(this), deadline);
        coin.safeApprove(address(router), 0);
        got = token.balanceOf(address(this)) - had;
        if (got < minOut || got == 0) revert BadTerms();
    }

    function _addCoin(Intent calldata it, address coin, address token, uint256 paid) private returns (uint256 liq) {
        uint256 coinBuy = (paid * it.buyBps) / 10_000;
        uint256 got = _buyCoin(it.path, coinBuy, it.minOut, it.deadline);
        uint256 coinRest = paid - coinBuy;
        (uint256 cIn, uint256 tIn, uint256 l) = _pool(it, coin, token, coinRest, got);
        liq = l;
        // what the pool did not take goes back to the buyer
        if (coinRest > cIn) coin.safeTransfer(it.buyer, coinRest - cIn);
        if (got > tIn) token.safeTransfer(it.buyer, got - tIn);
        emit BoughtAndAdded(it.buyer, token, paid, tIn, cIn, l);
    }

    function _pool(Intent calldata it, address coin, address token, uint256 coinRest, uint256 got)
        private
        returns (uint256 cIn, uint256 tIn, uint256 l)
    {
        coin.safeApprove(address(router), coinRest);
        token.safeApprove(address(router), got);
        (cIn, tIn, l) = router.addLiquidity(coin, token, coinRest, got, it.minA, it.minB, it.buyer, it.deadline);
        coin.safeApprove(address(router), 0);
        token.safeApprove(address(router), 0);
    }

    /// @dev Only the router's ETH refund from addLiquidityETH.
    receive() external payable {
        if (msg.sender != address(router)) revert BadTerms();
    }
}
