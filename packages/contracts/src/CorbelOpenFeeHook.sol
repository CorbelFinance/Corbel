// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager, ModifyLiquidityParams, PoolKey, SwapParams} from "./interfaces/External.sol";
import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";
import {Math} from "./lib/Math.sol";
import {TickMath} from "./lib/TickMath.sol";

/**
 * Uniswap v4 hook for the CORBEL / native pool, open to every liquidity provider.
 *
 * What a trade pays: 3% in all.
 *  - 1% is the pool's own LP fee (fixed in the pool key). It goes to everyone who provides liquidity, in proportion
 *    to their liquidity in range, like any v4 pool.
 *  - 2% is the creator fee, taken after the swap from the side whose amount the swap left open: from what comes
 *    out on an exact-in trade, on top of what goes in on an exact-out trade. When that side is CORBEL (a usual buy),
 *    the hook sells it back into the pool for the native coin in the same transaction, so the creator fee always
 *    arrives as native coin. That sale may move the price at most about 1%; any part it cannot fill is not charged. It is a constant: no one can raise it,
 *    lower it or switch it off.
 *  - No whitelist, blacklist, pause, cooldown, limit per trade or per wallet, no hook data needed.
 *
 * Liquidity
 *  - Anyone can add liquidity and remove their own at any time, through any position manager or router. The hook
 *    does not watch adds or removes at all.
 *  - The project's own liquidity is held by this contract, and this contract has no function that removes it: it
 *    stays in the pool for good. The LP fees it earns are harvested by anyone: the native part goes to the pool
 *    pot, the CORBEL part to feeTo.
 *
 * Where the creator fee goes
 *  - 20% of every creator fee (0.4% of the trade) goes to the pool pot, always; 80% (1.6% of the trade) is owed to
 *    feeTo from the first trade.
 *  - Anyone may call refill(), which adds the pot as native-only liquidity in a band that starts below the lowest price of the last one to two
 *    hours, counting finished blocks only. So a seller always meets more depth; pushing the price up before a
 *    refill moves nothing (the band sits under the hour's low), and pushing it down in the same block makes the
 *    refill wait for the next block.
 *  - Anyone may call collect(), which sends what is owed to feeTo. The pot never goes to feeTo.
 *  - During a swap the hook only moves the fee from the pool manager to itself; it never pays anyone inside a trade.
 *
 * Admin: open the pool once, add the project's locked liquidity, change feeTo after a two-day notice, hand the
 * ownership over in two steps or give it up for good. Nothing that touches a trade or anyone's position.
 *
 * The address must carry exactly FLAGS in its lowest 14 bits; the constructor checks it (deploy with CREATE2).
 */
contract CorbelOpenFeeHook is ReentrancyGuard {
    using SafeTransfer for address;

    // beforeInitialize | afterSwap | afterSwapReturnDelta: nothing runs before a swap
    uint160 public constant FLAGS = (1 << 13) | (1 << 6) | (1 << 2);
    uint16 public constant CREATOR_BPS = 200;
    uint24 public constant LP_FEE = 10_000; // 1%, in v4 pips
    int24 public constant SPACING = 200;
    /// width of a refill band: 2,000 ticks, the price falling about 18% across it
    int24 public constant BAND = 2_000;
    uint256 public constant MIN_REFILL = 0.1 ether;
    /// share of the creator fee that goes to the pool pot, in basis points of the fee: 20%
    uint16 public constant POOL_SHARE_BPS = 2_000;
    /// how far selling a CORBEL fee may move the price: 100 ticks, about 1%
    int24 public constant SELL_STEP = 100;
    uint256 public constant DELAY = 2 days;
    uint160 internal constant MIN_SQRT = 4_295_128_739;
    uint160 internal constant MAX_SQRT = 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_342;
    int24 internal constant MAX_TICK = 887_200; // the highest usable tick at this spacing

    IPoolManager public immutable pm;
    address public immutable token;
    bytes32 public immutable poolId;

    address public owner;
    address public pendingOwner;
    address public feeTo;
    address public nextFeeTo;
    uint64 public nextFeeToAt;

    bool public opened;
    /// native coin waiting to go into the pool: the pool share of the creator fee and native LP fees of the project
    uint256 public pot;
    /// native coin owed to feeTo: the rest of the creator fee
    uint256 public owed;
    /// CORBEL from LP fees of the project's positions, sent to feeTo on collect()
    uint256 public tokenFees;
    uint256 public refilled;
    uint256 public feesCollected;

    /// the highest tick (lowest CORBEL price) seen in the current hour and in the hour before it, counting only
    /// finished blocks: the current block's high waits in blockHigh until a later block starts
    uint64 public hourNow;
    int24 public highNow;
    int24 public highPrev;
    uint64 public curBlock;
    int24 public blockHigh;

    event Fee(bool buy, uint256 fee);
    event Harvested(int24 tickLower, int24 tickUpper, uint256 native, uint256 tokenAmount);
    event Refilled(int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 native);
    event Collected(address indexed to, uint256 native, uint256 tokenAmount);
    event Opened(uint160 sqrtPriceX96, int24 tick);
    event LiquidityAdded(int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 nativeIn, uint256 tokenIn);
    event FeeToAnnounced(address to, uint64 at);
    event FeeToChanged(address to);
    event OwnerOffered(address to);
    event OwnerChanged(address to);

    constructor(IPoolManager pm_, address token_, address owner_, address feeTo_) {
        require(uint160(address(this)) & 0x3FFF == FLAGS, "hook address");
        require(token_ != address(0) && owner_ != address(0) && feeTo_ != address(0), "zero");
        pm = pm_;
        token = token_;
        owner = owner_;
        feeTo = feeTo_;
        poolId = keccak256(abi.encode(PoolKey(address(0), token_, LP_FEE, SPACING, address(this))));
    }

    receive() external payable {
        require(msg.sender == address(pm), "pm");
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "owner");
        _;
    }

    function poolKey() public view returns (PoolKey memory) {
        return PoolKey(address(0), token, LP_FEE, SPACING, address(this));
    }

    function tick() public view returns (int24) {
        bytes32 v = pm.extsload(keccak256(abi.encode(poolId, uint256(6))));
        return int24(int256(uint256(v) >> 160));
    }

    // ------------------------------------------------------------------ hook callbacks (pool manager only)

    function _ours(PoolKey calldata key) internal view {
        require(msg.sender == address(pm), "pm");
        require(key.currency0 == address(0) && key.currency1 == token && key.fee == LP_FEE && key.hooks == address(this), "pool");
    }

    /// The pool is opened only through open(): the pool manager skips the hook when the hook itself calls.
    function beforeInitialize(address, PoolKey calldata, uint160) external pure returns (bytes4) {
        revert("opened by the hook only");
    }

    /// The creator fee, on the amount the swap left open (the unspecified side), and the hourly low after every swap.
    function afterSwap(address, PoolKey calldata key, SwapParams calldata p, int256 delta, bytes calldata) external returns (bytes4, int128) {
        _ours(key);
        int24 t = tick();
        _mark(t);
        bool exactIn = p.amountSpecified < 0;
        // exact in: the output side is open; exact out: the input side is open
        bool nativeOpen = exactIn ? !p.zeroForOne : p.zeroForOne;
        int128 a = nativeOpen ? int128(delta >> 128) : int128(delta);
        if (a == 0) return (this.afterSwap.selector, 0);
        uint256 amt = a < 0 ? uint256(uint128(-a)) : uint256(uint128(a));
        // from an output: 2% of it; on top of an input: 2% of the total the trader pays
        uint256 fee = a > 0 ? (amt * CREATOR_BPS) / 10_000 : (amt * CREATOR_BPS) / (10_000 - CREATOR_BPS);
        if (fee == 0) return (this.afterSwap.selector, 0);
        require(fee < 2 ** 127, "size");
        if (nativeOpen) {
            pm.take(address(0), address(this), fee);
            _credit(fee);
        } else {
            // a CORBEL fee is sold back into this pool for the native coin at once, the price moving at most
            // SELL_STEP; only what that sale fills is charged, so the hook never holds CORBEL from a trade and never
            // moves a token balance in the middle of one
            if (t >= MAX_TICK - SELL_STEP) return (this.afterSwap.selector, 0);
            (uint256 sold, uint256 got) = _sellFee(t, fee);
            if (got > 0) {
                pm.take(address(0), address(this), got);
                _credit(got);
            }
            fee = sold;
            if (fee == 0) return (this.afterSwap.selector, 0);
        }
        emit Fee(p.zeroForOne, fee);
        return (this.afterSwap.selector, int128(int256(fee)));
    }

    /// Sells CORBEL from the fee into the pool (the hook's own swap skips the hook), the price moving at most
    /// SELL_STEP ticks. Returns (CORBEL sold, native got).
    function _sellFee(int24 t, uint256 amount) internal returns (uint256 sold, uint256 got) {
        int256 d = pm.swap(poolKey(), SwapParams(false, -int256(amount), TickMath.getSqrtPriceAtTick(t + SELL_STEP)), "");
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        got = d0 > 0 ? uint256(uint128(d0)) : 0;
        sold = d1 < 0 ? uint256(uint128(-d1)) : 0;
    }

    /// Records the tick after a swap. A block's high counts for refills only once a later block has started, so a
    /// price pushed down and a refill called in the same block cannot steer the band.
    function _mark(int24 t) internal {
        if (uint64(block.number) != curBlock) {
            if (curBlock != 0) _hour(blockHigh);
            curBlock = uint64(block.number);
            blockHigh = t;
        } else if (t > blockHigh) {
            blockHigh = t;
        }
    }

    function _hour(int24 t) internal {
        uint64 h = uint64(block.timestamp / 1 hours);
        if (h != hourNow) {
            highPrev = h == hourNow + 1 ? highNow : t;
            hourNow = h;
            highNow = t;
        } else if (t > highNow) {
            highNow = t;
        }
    }

    // ------------------------------------------------------------------ the creator fee pot

    /// All native coin the hook holds on its books: the pool pot and what is owed to feeTo.
    function fees() public view returns (uint256) {
        return pot + owed;
    }

    function _credit(uint256 fee) internal {
        uint256 p = (fee * POOL_SHARE_BPS) / 10_000;
        pot += p;
        owed += fee - p;
    }

    /// The highest tick of the last one to two hours from finished blocks, and whether the price now sits at or under
    /// it (false when the price was pushed past it in this block: refill waits for the next block).
    function settledHigh() public view returns (int24 high, bool calm) {
        int24 t = tick();
        bool pending = curBlock != uint64(block.number); // no swap in this block yet: blockHigh is finished
        high = type(int24).min;
        uint64 h = uint64(block.timestamp / 1 hours);
        if (h == hourNow) {
            high = highNow > highPrev ? highNow : highPrev;
        } else if (h == hourNow + 1) {
            high = highNow;
        }
        if (pending) {
            if (blockHigh > high) high = blockHigh;
            if (t > high) high = t; // the price has not moved in this block, so it is settled too
        }
        calm = high != type(int24).min && t <= high;
    }

    /// The band the next refill would use: it starts one step above the settled high (so below the lowest CORBEL
    /// price of the last one to two hours) and holds native coin only.
    function refillBand() public view returns (int24 lo, int24 hi) {
        (int24 high, bool calm) = settledHigh();
        require(calm, "price moved in this block");
        int24 floored = high >= 0 ? (high / SPACING) * SPACING : ((high - SPACING + 1) / SPACING) * SPACING;
        lo = floored + SPACING;
        hi = lo + BAND;
        require(hi <= MAX_TICK, "range");
    }

    /// Puts the pot back into the pool as native-only liquidity. Anyone.
    function refill() external nonReentrant returns (uint256 used) {
        require(opened, "not opened");
        uint256 amount = pot;
        require(amount >= MIN_REFILL, "too little");
        (int24 lo, int24 hi) = refillBand();
        uint256 a = TickMath.getSqrtPriceAtTick(lo);
        uint256 b = TickMath.getSqrtPriceAtTick(hi);
        // native-only band (price under it): amount0 = L * (b - a) * 2^96 / (a * b); leave a little for rounding up
        uint256 liq = Math.mulDiv(Math.mulDiv(amount - 1_000, a, b - a), b, 1 << 96);
        require(liq > 0 && liq <= uint128(type(int128).max), "liquidity");
        bytes memory r = pm.unlock(abi.encode(uint8(1), lo, hi, uint128(liq), amount, uint256(0)));
        uint256 back;
        (used, back) = abi.decode(r, (uint256, uint256));
        pot = pot + back - used;
        refilled += used;
        emit Refilled(lo, hi, uint128(liq), used);
    }

    /// Takes the LP fees a project position has earned into the pot. Anyone, for any of this contract's ranges.
    function harvest(int24 tickLower, int24 tickUpper) external nonReentrant {
        bytes memory r = pm.unlock(abi.encode(uint8(2), tickLower, tickUpper, uint128(0), uint256(0), uint256(0)));
        (uint256 n, uint256 k) = abi.decode(r, (uint256, uint256));
        pot += n;
        tokenFees += k;
        emit Harvested(tickLower, tickUpper, n, k);
    }

    /// Sends what is owed, and the harvested CORBEL, to feeTo. Anyone; never inside a trade.
    function collect() external nonReentrant returns (uint256 amount, uint256 tokenAmount) {
        amount = owed;
        tokenAmount = tokenFees;
        if (amount == 0 && tokenAmount == 0) return (0, 0);
        owed = 0;
        tokenFees = 0;
        feesCollected += amount;
        if (amount > 0) feeTo.sendEth(amount);
        if (tokenAmount > 0) token.safeTransfer(feeTo, tokenAmount);
        emit Collected(feeTo, amount, tokenAmount);
    }

    // ------------------------------------------------------------------ owner

    function open(uint160 sqrtPriceX96) external onlyOwner {
        require(!opened, "opened");
        opened = true;
        int24 t = pm.initialize(poolKey(), sqrtPriceX96);
        hourNow = uint64(block.timestamp / 1 hours);
        highNow = t;
        highPrev = t;
        curBlock = uint64(block.number);
        blockHigh = t;
        emit Opened(sqrtPriceX96, t);
    }

    /// Adds the project's liquidity, locked for good: native coin sent with the call, CORBEL pulled up to maxToken
    /// (approve first). What the pool did not use goes back to the owner.
    function addLiquidity(int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 maxToken) external payable onlyOwner nonReentrant {
        require(opened, "not opened");
        require(liquidity > 0 && liquidity <= uint128(type(int128).max), "liquidity");
        if (maxToken > 0) token.safeTransferFrom(msg.sender, address(this), maxToken);
        bytes memory r = pm.unlock(abi.encode(uint8(0), tickLower, tickUpper, liquidity, msg.value, maxToken));
        (uint256 nativeIn, uint256 tokenIn) = abi.decode(r, (uint256, uint256));
        if (msg.value > nativeIn) msg.sender.sendEth(msg.value - nativeIn);
        if (maxToken > tokenIn) token.safeTransfer(msg.sender, maxToken - tokenIn);
        emit LiquidityAdded(tickLower, tickUpper, liquidity, nativeIn, tokenIn);
    }

    /// mode 0: owner add, 1: refill from the pot, 2: harvest (zero change, fees only). Never a removal.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        (uint8 mode, int24 lo, int24 hi, uint128 liq, uint256 nativeMax, uint256 tokenMax) =
            abi.decode(data, (uint8, int24, int24, uint128, uint256, uint256));
        (int256 d,) = pm.modifyLiquidity(poolKey(), ModifyLiquidityParams(lo, hi, int256(uint256(liq)), bytes32(0)), "");
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        uint256 nativeIn = d0 < 0 ? uint256(uint128(-d0)) : 0;
        uint256 tokenIn = d1 < 0 ? uint256(uint128(-d1)) : 0;
        require(nativeIn <= nativeMax && tokenIn <= tokenMax, "funding");
        if (nativeIn > 0) pm.settle{value: nativeIn}();
        if (tokenIn > 0) {
            pm.sync(token);
            token.safeTransfer(address(pm), tokenIn);
            pm.settle();
        }
        // fees already earned on the range come back with any change to it; they belong to the pot
        uint256 n = d0 > 0 ? uint256(uint128(d0)) : 0;
        uint256 k = d1 > 0 ? uint256(uint128(d1)) : 0;
        if (n > 0) pm.take(address(0), address(this), n);
        if (k > 0) pm.take(token, address(this), k);
        if (mode == 2) return abi.encode(n, k);
        // a refill pays from the pot and anything that came back with it stays in the pot
        if (mode == 1) {
            tokenFees += k;
            return abi.encode(nativeIn, n);
        }
        pot += n;
        tokenFees += k;
        return abi.encode(nativeIn, tokenIn);
    }

    function announceFeeTo(address to) external onlyOwner {
        require(to != address(0), "zero");
        nextFeeTo = to;
        nextFeeToAt = uint64(block.timestamp + DELAY);
        emit FeeToAnnounced(to, nextFeeToAt);
    }

    function applyFeeTo() external {
        require(nextFeeToAt != 0 && block.timestamp >= nextFeeToAt, "not yet");
        feeTo = nextFeeTo;
        nextFeeToAt = 0;
        emit FeeToChanged(feeTo);
    }

    function offerOwner(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnerOffered(to);
    }

    /// Gives the ownership up for good: no one can add project liquidity or change feeTo after this.
    function renounce() external onlyOwner {
        owner = address(0);
        pendingOwner = address(0);
        nextFeeToAt = 0;
        emit OwnerChanged(address(0));
    }

    function acceptOwner() external {
        require(msg.sender == pendingOwner && pendingOwner != address(0), "pending");
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnerChanged(owner);
    }
}

/// Deploys the hook with CREATE2 at a salt mined off chain so the address carries exactly the hook's flags.
contract CorbelOpenFeeHookDeployer {
    event Deployed(address hook, bytes32 salt);

    function deploy(bytes32 salt, IPoolManager pm, address token, address owner, address feeTo) external returns (CorbelOpenFeeHook hook) {
        hook = new CorbelOpenFeeHook{salt: salt}(pm, token, owner, feeTo);
        emit Deployed(address(hook), salt);
    }
}
