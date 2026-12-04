// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";
import {IERC20Min, IPoolManager, PoolKey, SwapParams} from "./interfaces/External.sol";

/**
 * Orders that wait for your price, filled in a Uniswap v4 pool (Elysium, where liquidity sits in v4). One primitive
 * covers three order types:
 *
 *   limit  fills = 1, interval = 0         one fill when the pool pays at least `minOutPerFill`
 *   DCA    fills = n, interval = 1 day     a fixed slice every interval, each with its own floor
 *   TWAP   fills = n, interval = minutes   the same, on a short clock
 *
 * The input is escrowed here: an ERC-20, or the native coin (address 0) sent with the order. Anyone may fill a due
 * slice through any v4 pool of the pair and earns `tipBps` of that slice. The output goes straight to the owner and the
 * floor is checked on what the owner really received, so a taxed token or a hook that skims cannot pass a slice below
 * it. The pool can never take more than the slice: a swap that asks for more input reverts. The owner can cancel at
 * any moment and gets the unfilled input back. There is no admin and nothing to upgrade.
 */
contract CorbelOrdersV4 is ReentrancyGuard {
    using SafeTransfer for address;

    struct Order {
        address owner;
        address tokenIn; // address(0) = the native coin
        address tokenOut; // address(0) = the native coin
        uint96 fillsLeft;
        uint128 amountPerFill; // input per slice, tip included
        uint128 minOutPerFill; // the price floor for one slice, in tokenOut units
        uint32 interval; // seconds between slices
        uint32 nextAt; // earliest time for the next slice
        uint32 expiry; // no fill after this time (0 = none)
        uint16 tipBps; // filler's share of each slice, at most 1%
    }

    event Placed(uint256 indexed id, address indexed owner, address tokenIn, address tokenOut, uint256 fills, uint256 amountPerFill, uint256 minOutPerFill, uint256 interval);
    event Filled(uint256 indexed id, address indexed filler, bytes32 indexed pool, uint256 amountIn, uint256 amountOut, uint256 tip, uint256 fillsLeft);
    event Cancelled(uint256 indexed id, uint256 refund);

    IPoolManager public immutable pm;
    uint16 public constant MAX_TIP_BPS = 100;
    uint160 internal constant MIN_SQRT = 4295128740;
    uint160 internal constant MAX_SQRT = 1461446703485210103287273052203988822378723970341;
    uint256 public nextId = 1;
    mapping(uint256 => Order) public orders;

    // the swap in flight (only between fill() and the pool manager's callback)
    PoolKey internal _key;
    bool internal _zeroForOne;
    uint256 internal _amountIn;
    address internal _to;
    bool internal _filling;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    /// Only the pool manager may send the native coin here (the output of a swap is taken straight to the owner, so
    /// this is never expected; anything else sent by mistake would be stuck, so it is refused).
    receive() external payable {
        require(msg.sender == address(pm), "no");
    }

    function place(
        address tokenIn,
        address tokenOut,
        uint96 fills,
        uint128 amountPerFill,
        uint128 minOutPerFill,
        uint32 interval,
        uint32 expiry,
        uint16 tipBps
    ) external payable nonReentrant returns (uint256 id) {
        require(tokenIn != tokenOut, "tokens");
        require(fills > 0 && amountPerFill > 0 && minOutPerFill > 0, "sizes");
        require(tipBps <= MAX_TIP_BPS, "tip");
        require(fills == 1 || interval > 0, "interval");
        require(expiry == 0 || expiry > block.timestamp, "expiry");
        uint256 total = uint256(fills) * amountPerFill;
        if (tokenIn == address(0)) {
            require(msg.value == total, "value");
        } else {
            require(msg.value == 0, "value");
            uint256 before = IERC20Min(tokenIn).balanceOf(address(this));
            tokenIn.safeTransferFrom(msg.sender, address(this), total);
            require(IERC20Min(tokenIn).balanceOf(address(this)) - before == total, "input taxed");
        }
        id = nextId++;
        orders[id] = Order(msg.sender, tokenIn, tokenOut, fills, amountPerFill, minOutPerFill, interval, uint32(block.timestamp), expiry, tipBps);
        emit Placed(id, msg.sender, tokenIn, tokenOut, fills, amountPerFill, minOutPerFill, interval);
    }

    /// True when a slice of `id` is due now (time and expiry). The price is checked by fill() against the floor.
    function due(uint256 id) external view returns (bool) {
        Order memory o = orders[id];
        return o.fillsLeft > 0 && block.timestamp >= o.nextAt && (o.expiry == 0 || block.timestamp <= o.expiry);
    }

    function poolId(PoolKey calldata key) public pure returns (bytes32) {
        return keccak256(abi.encode(key));
    }

    /// Fills one due slice of `id` in the v4 pool `key`, which must hold exactly the order's two tokens.
    function fill(uint256 id, PoolKey calldata key) external nonReentrant returns (uint256 out) {
        Order storage o = orders[id];
        require(o.fillsLeft > 0, "done");
        require(block.timestamp >= o.nextAt, "not yet");
        require(o.expiry == 0 || block.timestamp <= o.expiry, "expired");
        bool z = o.tokenIn == key.currency0 && o.tokenOut == key.currency1;
        require(z || (o.tokenIn == key.currency1 && o.tokenOut == key.currency0), "pool");

        uint256 tip = (uint256(o.amountPerFill) * o.tipBps) / 10_000;
        uint256 net = o.amountPerFill - tip;
        o.fillsLeft -= 1;
        o.nextAt = uint32(block.timestamp) + o.interval;
        address owner = o.owner;
        address tokenOut = o.tokenOut;

        uint256 before = tokenOut == address(0) ? owner.balance : IERC20Min(tokenOut).balanceOf(owner);
        _key = key;
        _zeroForOne = z;
        _amountIn = net;
        _to = owner;
        _filling = true;
        (, uint256 paid) = abi.decode(pm.unlock(""), (uint256, uint256));
        _filling = false;
        // input the pool did not take (it ran out of liquidity) goes back to the owner: nothing stays here unowned
        if (paid < net) {
            if (o.tokenIn == address(0)) SafeTransfer.sendEth(owner, net - paid);
            else o.tokenIn.safeTransfer(owner, net - paid);
        }
        // measure what reached the owner: the floor holds for taxed tokens and for hooks that take a cut
        out = (tokenOut == address(0) ? owner.balance : IERC20Min(tokenOut).balanceOf(owner)) - before;
        require(out >= o.minOutPerFill, "below limit");
        if (tip > 0) {
            if (o.tokenIn == address(0)) SafeTransfer.sendEth(msg.sender, tip);
            else o.tokenIn.safeTransfer(msg.sender, tip);
        }
        emit Filled(id, msg.sender, keccak256(abi.encode(key)), net, out, tip, o.fillsLeft);
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        require(msg.sender == address(pm) && _filling, "pm");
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
        if (dIn < 0) {
            uint256 pay = uint256(uint128(-dIn));
            // a pool or hook may ask for less than the slice (a partial fill: the rest stays escrowed), never more
            require(pay <= amountIn, "pool asked for more");
            if (cin == address(0)) {
                pm.settle{value: pay}();
            } else {
                pm.sync(cin);
                cin.safeTransfer(address(pm), pay);
                pm.settle();
            }
        }
        uint256 paid = dIn < 0 ? uint256(uint128(-dIn)) : 0;
        uint256 got = dOut > 0 ? uint256(uint128(dOut)) : 0;
        if (got > 0) pm.take(cout, _to, got);
        return abi.encode(got, paid);
    }

    function cancel(uint256 id) external nonReentrant {
        Order storage o = orders[id];
        require(msg.sender == o.owner, "owner");
        uint256 refund = uint256(o.fillsLeft) * o.amountPerFill;
        o.fillsLeft = 0;
        if (refund > 0) {
            if (o.tokenIn == address(0)) SafeTransfer.sendEth(o.owner, refund);
            else o.tokenIn.safeTransfer(o.owner, refund);
        }
        emit Cancelled(id, refund);
    }
}
