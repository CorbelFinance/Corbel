// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager, ModifyLiquidityParams, PoolKey, SwapParams} from "./interfaces/External.sol";
import {Math} from "./lib/Math.sol";
import {SafeTransfer} from "./lib/SafeTransfer.sol";
import {TickMath} from "./lib/TickMath.sol";

/// @title RangeMath
/// @notice Liquidity sizing and tick helpers used by CorbelRangeHook, kept apart so they can be tested on their own.
library RangeMath {
    uint256 internal constant Q96 = 1 << 96;

    /// @notice Liquidity that amounts a0 (currency0) and a1 (currency1) can fund in [l, h) at price sp, a hair under
    ///         the exact figure so that adding it never asks for more than the amounts given.
    function liquidityFor(uint160 sp, int24 l, int24 h, uint256 a0, uint256 a1) internal pure returns (uint128) {
        uint256 sa = TickMath.getSqrtPriceAtTick(l);
        uint256 sb = TickMath.getSqrtPriceAtTick(h);
        uint256 out;
        if (sp <= sa) out = l0(sa, sb, a0);
        else if (sp >= sb) out = l1(sa, sb, a1);
        else out = Math.min(l0(sp, sb, a0), l1(sa, sp, a1));
        out = (out * 999_999) / 1_000_000;
        return out > type(uint128).max ? type(uint128).max : uint128(out);
    }

    /// @notice a0 * sa * sb / Q96 / (sb - sa), in an order that keeps precision at very low prices.
    function l0(uint256 sa, uint256 sb, uint256 a0) internal pure returns (uint256) {
        return Math.mulDiv(Math.mulDiv(a0, sa, Q96), sb, sb - sa);
    }

    /// @notice a1 * Q96 / (sb - sa).
    function l1(uint256 sa, uint256 sb, uint256 a1) internal pure returns (uint256) {
        return Math.mulDiv(a1, Q96, sb - sa);
    }

    /// @notice The largest multiple of `spacing` that is not above `t`.
    function floorTick(int24 t, int24 spacing) internal pure returns (int24) {
        int24 c = t / spacing;
        if (t < 0 && t % spacing != 0) c--;
        return c * spacing;
    }

    /// @notice The range of `width` ticks that sits next to the price on the side of the coin held: below the price
    ///         when the token side holds more value, above it otherwise; kept inside the usable tick scale.
    function nextRange(int24 tick, int24 spacing, int24 width, bool tokenHeavy) internal pure returns (int24 lo, int24 hi) {
        int24 f = floorTick(tick, spacing);
        if (tokenHeavy) {
            lo = f - width;
            hi = f;
        } else {
            lo = f + spacing;
            hi = lo + width;
        }
        int24 minT = (TickMath.MIN_TICK / spacing) * spacing;
        int24 maxT = (TickMath.MAX_TICK / spacing) * spacing;
        if (lo < minT) (lo, hi) = (minT, minT + width);
        if (hi > maxT) (lo, hi) = (maxT - width, maxT);
    }

    /// @notice The first range: `width` ticks with the price inside it, as centred as the spacing allows.
    function around(int24 tick, int24 spacing, int24 width) internal pure returns (int24 lo, int24 hi) {
        int24 f = floorTick(tick, spacing);
        int24 half = (width / 2 / spacing) * spacing;
        lo = f - half;
        hi = lo + width;
        int24 minT = (TickMath.MIN_TICK / spacing) * spacing;
        int24 maxT = (TickMath.MAX_TICK / spacing) * spacing;
        if (lo < minT) (lo, hi) = (minT, minT + width);
        if (hi > maxT) (lo, hi) = (maxT - width, maxT);
    }
}

/**
 * @title CorbelRangeHook
 * @notice A Uniswap v4 hook that keeps its owner's liquidity in range and puts the fees back, on its own.
 *
 *  One pool per hook: the native coin against one token. The hook holds the owner's single position; anyone else adds
 *  and removes liquidity in the same pool as usual, and their liquidity sets the price the hook follows.
 *
 *  Moving the range. When a swap leaves the price more than `trigger` ticks past the edge of the range, the hook arms.
 *  It moves on the first swap (or `poke`) in a LATER block that still finds the price past the trigger on the same side;
 *  any swap that brings the price back disarms it. A price pushed out and pulled back inside one transaction therefore
 *  never moves the range, so the position cannot be re-placed at a price that exists only for one sandwich. The move
 *  pulls the whole position with every fee it earned and puts it back in a new range of `width` ticks right next to the
 *  price, on the side of the coin it now holds. What cannot go in (the smaller side) waits in the hook for the next move.
 *
 *  Putting fees back. Every deposit, move and `poke` collects the position's fees and adds them to the position.
 *
 *  The owner opens the pool, deposits and withdraws everything, each with price bounds against a moved price;
 *  ownership moves in two steps. The hook has no fee of its own and no way to send the owner's coins anywhere but
 *  to the address the owner names when withdrawing.
 */
contract CorbelRangeHook {
    using SafeTransfer for address;

    /// @notice Hook permission bits this contract's address must carry: afterSwap only.
    uint160 public constant FLAGS = 1 << 6;
    uint160 internal constant ALL_FLAGS = (1 << 14) - 1;

    IPoolManager public immutable pm;
    address public immutable token;
    uint24 public immutable fee;
    int24 public immutable spacing;
    int24 public immutable width;
    int24 public immutable trigger;

    address public owner;
    address public pendingOwner;
    int24 public lo;
    int24 public hi;
    uint128 public liquidity;
    bool public opened;
    bool private busy;
    /// @notice Block in which the price was first seen past the trigger (0 = not armed), and on which side (-1 below, 1 above).
    uint64 public armedBlock;
    int8 public armedSide;

    /// @notice out0/out1: what came out of the old range, principal and fees together; all of it goes into the new one.
    event Moved(int24 lo, int24 hi, uint128 liquidity, int24 tick, uint256 out0, uint256 out1);
    event Armed(int8 side, int24 tick, uint64 blockNumber);
    event Disarmed(int24 tick);
    event Deposited(uint128 liquidity, uint256 waitingNative, uint256 waitingToken);
    event Compounded(uint128 added, uint256 fees0, uint256 fees1);
    event Withdrawn(address to, uint256 native, uint256 tokenOut);
    event Opened(uint160 sqrtPriceX96);
    event OwnerOffered(address to);
    event OwnerSet(address owner);

    error NotOwner();
    error NotPool();
    error Closed();
    error BadTerms();
    error BadAddress();
    error PriceOutOfBounds(uint160 sqrtPriceX96);
    error TooLittle(uint256 native, uint256 tokenOut);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IPoolManager pm_, address token_, uint24 fee_, int24 spacing_, int24 width_, int24 trigger_, address owner_) {
        if (spacing_ <= 0 || width_ <= 0 || width_ % spacing_ != 0 || trigger_ < 0 || fee_ >= 1_000_000 || token_ == address(0)) {
            revert BadTerms();
        }
        if (uint160(address(this)) & ALL_FLAGS != FLAGS) revert BadAddress();
        pm = pm_;
        token = token_;
        fee = fee_;
        spacing = spacing_;
        width = width_;
        trigger = trigger_;
        owner = owner_;
        emit OwnerSet(owner_);
    }

    receive() external payable {
        if (msg.sender != address(pm) && msg.sender != owner) revert NotPool();
    }

    /// @notice The one pool this hook serves: native / token at the hook's fee and spacing.
    function poolKey() public view returns (PoolKey memory) {
        return PoolKey(address(0), token, fee, spacing, address(this));
    }

    /// @notice What the hook holds right now: its liquidity, its range, the pool tick and the coins waiting in the hook.
    function state() external view returns (int24 lo_, int24 hi_, uint128 liquidity_, int24 tick, uint256 waitingNative, uint256 waitingToken, uint64 armedAt, int8 side) {
        (, tick) = _slot0();
        return (lo, hi, liquidity, tick, address(this).balance, _tokenBal(), armedBlock, armedSide);
    }

    // ------------------------------------------------------------------ pool callbacks

    /// @notice Called by the pool manager after every swap in the pool: arms, disarms or moves the range.
    function afterSwap(address, PoolKey calldata key, SwapParams calldata, int256, bytes calldata) external returns (bytes4, int128) {
        if (msg.sender != address(pm) || key.hooks != address(this)) revert NotPool();
        if (liquidity > 0 && !busy) {
            (, int24 tick) = _slot0();
            if (_observe(tick)) _move(tick);
        }
        return (this.afterSwap.selector, 0);
    }

    // ------------------------------------------------------------------ anyone

    /// @notice Anyone may call: moves the range if a move is due (armed in an earlier block, price still past the
    ///         trigger), arms it if the price just went past, and otherwise collects the fees and adds them back.
    function poke() external {
        if (liquidity == 0) revert Closed();
        pm.unlock(abi.encode(uint8(3), address(0), uint256(0), uint256(0)));
    }

    // ------------------------------------------------------------------ owner

    /// @notice Initializes the pool at `sqrtPriceX96`. Once.
    function open(uint160 sqrtPriceX96) external onlyOwner {
        if (opened) revert BadTerms();
        opened = true;
        pm.initialize(poolKey(), sqrtPriceX96);
        emit Opened(sqrtPriceX96);
    }

    /// @notice Adds the native sent (and up to maxToken of the token, approve first) to the position, with the fees
    ///         earned so far. The first deposit sets a range of `width` ticks around the price. What does not fit
    ///         waits in the hook for the next move. Reverts if the pool price is outside [minSqrtPrice, maxSqrtPrice].
    function deposit(uint256 maxToken, uint160 minSqrtPrice, uint160 maxSqrtPrice) external payable onlyOwner {
        if (!opened) revert Closed();
        if (maxToken > 0) token.safeTransferFrom(msg.sender, address(this), maxToken);
        pm.unlock(abi.encode(uint8(1), address(0), uint256(minSqrtPrice), uint256(maxSqrtPrice)));
    }

    /// @notice Takes the whole position out (with its fees) and everything waiting in the hook, to `to`.
    ///         Reverts if less than minNative / minToken would arrive.
    function withdrawAll(address to, uint256 minNative, uint256 minToken) external onlyOwner {
        pm.unlock(abi.encode(uint8(2), to, minNative, minToken));
    }

    /// @notice First step of an ownership move; the new owner must accept.
    function offerOwner(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnerOffered(to);
    }

    /// @notice Second step of an ownership move.
    function acceptOwner() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnerSet(msg.sender);
    }

    /// @notice Pool manager callback for deposit (1), withdraw (2) and poke (3).
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(pm)) revert NotPool();
        (uint8 kind, address to, uint256 x, uint256 y) = abi.decode(data, (uint8, address, uint256, uint256));
        busy = true;
        (uint160 sp, int24 tick) = _slot0();
        if (kind == 1) {
            if (sp < x || sp > y) revert PriceOutOfBounds(sp);
            if (liquidity == 0) (lo, hi) = RangeMath.around(tick, spacing, width);
            (uint128 l,,) = _addAll(sp);
            emit Deposited(l, address(this).balance, _tokenBal());
        } else if (kind == 2) {
            if (liquidity > 0) _modify(lo, hi, -int256(uint256(liquidity)));
            liquidity = 0;
            armedBlock = 0;
            armedSide = 0;
            _settleAll();
            uint256 n = address(this).balance;
            uint256 t = _tokenBal();
            if (n < x || t < y) revert TooLittle(n, t);
            if (t > 0) token.safeTransfer(to, t);
            if (n > 0) SafeTransfer.sendEth(to, n);
            emit Withdrawn(to, n, t);
        } else {
            if (_observe(tick)) {
                _move(tick);
            } else if (armedBlock == 0) {
                (uint128 l, uint256 f0, uint256 f1) = _addAll(sp);
                emit Compounded(l, f0, f1);
            }
        }
        busy = false;
        return "";
    }

    // ------------------------------------------------------------------ the move

    /// Updates the armed state for the current tick; true when a move is due now.
    function _observe(int24 tick) internal returns (bool) {
        int8 side = tick < lo - trigger ? int8(-1) : (tick >= hi + trigger ? int8(1) : int8(0));
        if (side == 0) {
            if (armedBlock != 0) {
                armedBlock = 0;
                armedSide = 0;
                emit Disarmed(tick);
            }
            return false;
        }
        if (armedBlock == 0 || armedSide != side) {
            armedBlock = uint64(block.number);
            armedSide = side;
            emit Armed(side, tick, uint64(block.number));
            return false;
        }
        return block.number > armedBlock;
    }

    function _move(int24 tick) internal {
        busy = true;
        (int256 c0, int256 c1) = _modify(lo, hi, -int256(uint256(liquidity)));
        liquidity = 0;
        armedBlock = 0;
        armedSide = 0;
        _settleAll();
        uint256 a0 = address(this).balance;
        uint256 a1 = _tokenBal();
        (uint160 sp,) = _slot0();
        // the side holding more value decides where the new range sits
        uint256 v0 = Math.mulDiv(Math.mulDiv(a0, sp, RangeMath.Q96), sp, RangeMath.Q96);
        (lo, hi) = RangeMath.nextRange(tick, spacing, width, a1 >= v0);
        uint128 l = RangeMath.liquidityFor(sp, lo, hi, a0, a1);
        if (l > 0) _modify(lo, hi, int256(uint256(l)));
        liquidity = l;
        _settleAll();
        busy = false;
        emit Moved(lo, hi, l, tick, c0 > 0 ? uint256(c0) : 0, c1 > 0 ? uint256(c1) : 0);
    }

    /// Collects the position's fees and adds everything the hook holds to the current range.
    function _addAll(uint160 sp) internal returns (uint128 l, uint256 f0, uint256 f1) {
        if (liquidity > 0) {
            (int256 c0, int256 c1) = _modify(lo, hi, 0);
            f0 = c0 > 0 ? uint256(c0) : 0;
            f1 = c1 > 0 ? uint256(c1) : 0;
            _settleAll();
        }
        l = RangeMath.liquidityFor(sp, lo, hi, address(this).balance, _tokenBal());
        if (l > 0) _modify(lo, hi, int256(uint256(l)));
        liquidity += l;
        _settleAll();
    }

    // ------------------------------------------------------------------ helpers

    function _modify(int24 l, int24 h, int256 delta) internal returns (int256 d0, int256 d1) {
        (int256 d,) = pm.modifyLiquidity(poolKey(), ModifyLiquidityParams(l, h, delta, bytes32(0)), "");
        d0 = int128(d >> 128);
        d1 = int128(d);
    }

    /// Clears the hook's open deltas with the pool manager: takes what it is owed, pays what it owes from what it holds.
    function _settleAll() internal {
        int256 d0 = _delta(address(0));
        int256 d1 = _delta(token);
        if (d0 < 0) pm.settle{value: uint256(-d0)}();
        if (d1 < 0) {
            pm.sync(token);
            token.safeTransfer(address(pm), uint256(-d1));
            pm.settle();
        }
        if (d0 > 0) pm.take(address(0), address(this), uint256(d0));
        if (d1 > 0) pm.take(token, address(this), uint256(d1));
    }

    /// The hook's open delta for a currency, from the pool manager's transient storage (exttload of keccak(this, currency)).
    function _delta(address currency) internal view returns (int256 v) {
        bytes32 slot = keccak256(abi.encode(address(this), currency));
        (bool ok, bytes memory r) = address(pm).staticcall(abi.encodeWithSignature("exttload(bytes32)", slot));
        require(ok, "exttload");
        v = abi.decode(r, (int256));
    }

    function _slot0() internal view returns (uint160 sp, int24 tick) {
        bytes32 id = keccak256(abi.encode(poolKey()));
        uint256 w = uint256(pm.extsload(keccak256(abi.encode(id, uint256(6)))));
        sp = uint160(w);
        tick = int24(int256(w >> 160));
    }

    function _tokenBal() internal view returns (uint256) {
        (bool ok, bytes memory r) = token.staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        return ok && r.length >= 32 ? abi.decode(r, (uint256)) : 0;
    }
}

/// @title CorbelRangeHookDeployer
/// @notice Deploys the hook at a salt that gives the address its flag bits (CREATE2).
contract CorbelRangeHookDeployer {
    event Deployed(address hook, address owner);

    /// @notice Deploys a hook at `salt`; find the salt with `addressOf` so the address carries exactly FLAGS.
    function deploy(bytes32 salt, IPoolManager pm, address token, uint24 fee, int24 spacing, int24 width, int24 trigger, address owner) external returns (CorbelRangeHook h) {
        h = new CorbelRangeHook{salt: salt}(pm, token, fee, spacing, width, trigger, owner);
        emit Deployed(address(h), owner);
    }

    /// @notice The address `deploy` would give for these terms and salt.
    function addressOf(bytes32 salt, IPoolManager pm, address token, uint24 fee, int24 spacing, int24 width, int24 trigger, address owner) external view returns (address) {
        bytes32 h = keccak256(abi.encodePacked(type(CorbelRangeHook).creationCode, abi.encode(pm, token, fee, spacing, width, trigger, owner)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, h)))));
    }
}
