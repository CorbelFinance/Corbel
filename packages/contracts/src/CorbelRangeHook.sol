// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager, ModifyLiquidityParams, PoolKey, SwapParams} from "./interfaces/External.sol";
import {Math} from "./lib/Math.sol";
import {SafeTransfer} from "./lib/SafeTransfer.sol";
import {TickMath} from "./lib/TickMath.sol";

/**
 * @title CorbelRangeHook
 * @notice A Uniswap v4 hook that keeps its owner's liquidity in range and puts the fees back, on its own.
 *
 *  One pool per hook: the native coin against one token. The hook holds the owner's single position; anyone else adds
 *  and removes liquidity in the same pool as usual, and their liquidity sets the price the hook follows. After a swap, when the price has gone more than `trigger` ticks past the edge of
 *  the range, the hook pulls the whole position (with every fee it earned) and puts it back in a new range of `width`
 *  ticks right next to the price, on the side of the coin it now holds: below the price when it holds the token side
 *  (currency1), above when it holds the native side (currency0). The fees go in with it, so they compound at each move.
 *  What cannot go in (the smaller side) waits in the hook for the next move. The swap that triggers a move pays its gas.
 *
 *  The owner opens the pool, deposits, and withdraws everything; ownership moves in two steps. The hook has no fee of
 *  its own and no way to move the owner's coins anywhere but back to the owner.
 */
contract CorbelRangeHook {
    using SafeTransfer for address;

    // afterSwap only
    uint160 public constant FLAGS = 1 << 6;
    uint256 private constant Q96 = 1 << 96;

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

    /// out0/out1: what came out of the old range, principal and fees together; all of it is what goes into the new one
    event Moved(int24 lo, int24 hi, uint128 liquidity, int24 tick, uint256 out0, uint256 out1);
    event Deposited(uint128 liquidity, uint256 waitingNative, uint256 waitingToken);
    event Withdrawn(address to, uint256 native, uint256 tokenOut);
    event OwnerSet(address owner);

    error NotOwner();
    error NotPool();
    error Closed();
    error BadTerms();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IPoolManager pm_, address token_, uint24 fee_, int24 spacing_, int24 width_, int24 trigger_, address owner_) {
        if (width_ <= 0 || width_ % spacing_ != 0 || trigger_ < 0 || fee_ >= 1_000_000) revert BadTerms();
        pm = pm_;
        token = token_;
        fee = fee_;
        spacing = spacing_;
        width = width_;
        trigger = trigger_;
        owner = owner_;
        require(uint160(address(this)) & ((1 << 14) - 1) == FLAGS, "hook address");
    }

    receive() external payable {
        if (msg.sender != address(pm) && msg.sender != owner) revert NotPool();
    }

    function poolKey() public view returns (PoolKey memory) {
        return PoolKey(address(0), token, fee, spacing, address(this));
    }

    // ------------------------------------------------------------------ pool callbacks

    function afterSwap(address, PoolKey calldata key, SwapParams calldata, int256, bytes calldata) external returns (bytes4, int128) {
        if (msg.sender != address(pm) || key.hooks != address(this)) revert NotPool();
        if (liquidity > 0 && !busy) {
            (, int24 tick) = _slot0();
            if (tick < lo - trigger || tick >= hi + trigger) _move(tick);
        }
        return (this.afterSwap.selector, 0);
    }

    // ------------------------------------------------------------------ owner

    function open(uint160 sqrtPriceX96) external onlyOwner {
        if (opened) revert BadTerms();
        opened = true;
        pm.initialize(poolKey(), sqrtPriceX96);
    }

    /// Adds the coins sent (and up to maxToken of the token, approve first) to the position; the first deposit sets a
    /// range of `width` ticks around the price. What does not fit waits in the hook for the next move.
    function deposit(uint256 maxToken) external payable onlyOwner {
        if (!opened) revert Closed();
        if (maxToken > 0) token.safeTransferFrom(msg.sender, address(this), maxToken);
        pm.unlock(abi.encode(uint8(1), address(0)));
    }

    /// Takes the whole position out (with its fees) and everything waiting in the hook, to `to`.
    function withdrawAll(address to) external onlyOwner {
        pm.unlock(abi.encode(uint8(2), to));
    }

    function offerOwner(address to) external onlyOwner {
        pendingOwner = to;
    }

    function acceptOwner() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnerSet(msg.sender);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(pm)) revert NotPool();
        (uint8 kind, address to) = abi.decode(data, (uint8, address));
        busy = true;
        (uint160 sp, int24 tick) = _slot0();
        if (kind == 1) {
            if (liquidity > 0) _modify(lo, hi, 0); // fees in first, so they go in with the deposit
            else (lo, hi) = _around(tick);
            uint128 l = _liquidityFor(sp, lo, hi, address(this).balance, _tokenBal());
            if (l > 0) _modify(lo, hi, int256(uint256(l)));
            liquidity += l;
            _settleAll();
            emit Deposited(l, address(this).balance, _tokenBal());
        } else {
            if (liquidity > 0) _modify(lo, hi, -int256(uint256(liquidity)));
            liquidity = 0;
            _settleAll();
            uint256 n = address(this).balance;
            uint256 t = _tokenBal();
            if (t > 0) token.safeTransfer(to, t);
            if (n > 0) SafeTransfer.sendEth(to, n);
            emit Withdrawn(to, n, t);
        }
        busy = false;
        return "";
    }

    // ------------------------------------------------------------------ the move

    function _move(int24 tick) internal {
        busy = true;
        (int256 c0, int256 c1) = _modify(lo, hi, -int256(uint256(liquidity)));
        liquidity = 0;
        _settleAll();
        uint256 a0 = address(this).balance;
        uint256 a1 = _tokenBal();
        (uint160 sp, ) = _slot0();
        // the side holding more value decides where the new range sits
        uint256 v0 = Math.mulDiv(Math.mulDiv(a0, sp, Q96), sp, Q96);
        int24 floorTick = _floor(tick);
        if (a1 >= v0) {
            lo = floorTick - width;
            hi = floorTick;
        } else {
            lo = floorTick + spacing;
            hi = lo + width;
        }
        // a pool whose only liquidity is this one can be pushed to the edge of the price scale: keep the range inside it
        int24 minT = (TickMath.MIN_TICK / spacing) * spacing;
        int24 maxT = (TickMath.MAX_TICK / spacing) * spacing;
        if (lo < minT) (lo, hi) = (minT, minT + width);
        if (hi > maxT) (lo, hi) = (maxT - width, maxT);
        uint128 l = _liquidityFor(sp, lo, hi, a0, a1);
        if (l > 0) _modify(lo, hi, int256(uint256(l)));
        liquidity = l;
        _settleAll();
        busy = false;
        emit Moved(lo, hi, l, tick, c0 > 0 ? uint256(c0) : 0, c1 > 0 ? uint256(c1) : 0);
    }

    // ------------------------------------------------------------------ helpers

    function _modify(int24 l, int24 h, int256 delta) internal returns (int256 d0, int256 d1) {
        (int256 d, ) = pm.modifyLiquidity(poolKey(), ModifyLiquidityParams(l, h, delta, bytes32(0)), "");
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

    function _floor(int24 t) internal view returns (int24) {
        int24 c = t / spacing;
        if (t < 0 && t % spacing != 0) c--;
        return c * spacing;
    }

    function _around(int24 tick) internal view returns (int24 l, int24 h) {
        int24 f = _floor(tick);
        int24 half = (width / 2 / spacing) * spacing;
        l = f - half;
        h = l + width;
    }

    /// Liquidity that amounts a0 (native) and a1 (token) can fund in [l, h) at price sp, a hair under so it never owes more.
    function _liquidityFor(uint160 sp, int24 l, int24 h, uint256 a0, uint256 a1) internal pure returns (uint128) {
        uint256 sa = TickMath.getSqrtPriceAtTick(l);
        uint256 sb = TickMath.getSqrtPriceAtTick(h);
        uint256 out;
        if (sp <= sa) out = _l0(sa, sb, a0);
        else if (sp >= sb) out = _l1(sa, sb, a1);
        else out = Math.min(_l0(sp, sb, a0), _l1(sa, sp, a1));
        out = (out * 999_999) / 1_000_000;
        return out > type(uint128).max ? type(uint128).max : uint128(out);
    }

    function _l0(uint256 sa, uint256 sb, uint256 a0) private pure returns (uint256) {
        // a0 * sa * sb / Q96 / (sb - sa), in an order that keeps precision at very low prices
        return Math.mulDiv(Math.mulDiv(a0, sa, Q96), sb, sb - sa);
    }

    function _l1(uint256 sa, uint256 sb, uint256 a1) private pure returns (uint256) {
        return Math.mulDiv(a1, Q96, sb - sa);
    }

    function _tokenBal() internal view returns (uint256) {
        (bool ok, bytes memory r) = token.staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        return ok && r.length >= 32 ? abi.decode(r, (uint256)) : 0;
    }
}

/// Deploys the hook at a salt that gives the address its flag bits (CREATE2).
contract CorbelRangeHookDeployer {
    function deploy(bytes32 salt, IPoolManager pm, address token, uint24 fee, int24 spacing, int24 width, int24 trigger, address owner) external returns (CorbelRangeHook) {
        return new CorbelRangeHook{salt: salt}(pm, token, fee, spacing, width, trigger, owner);
    }

    function addressOf(bytes32 salt, IPoolManager pm, address token, uint24 fee, int24 spacing, int24 width, int24 trigger, address owner) external view returns (address) {
        bytes32 h = keccak256(abi.encodePacked(type(CorbelRangeHook).creationCode, abi.encode(pm, token, fee, spacing, width, trigger, owner)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, h)))));
    }
}
