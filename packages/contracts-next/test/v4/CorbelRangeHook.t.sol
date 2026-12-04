// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {V4Test, MockToken, Router} from "./utils/V4Test.sol";
import {CorbelRangeHook, CorbelRangeHookDeployer, RangeMath} from "../../src/v4/CorbelRangeHook.sol";
import {TickMath} from "../../src/v4/lib/TickMath.sol";
import {Math} from "../../src/v4/lib/Math.sol";
import {IPoolManager, PoolKey, SwapParams} from "../../src/v4/interfaces/External.sol";

abstract contract RangeSetup is V4Test {
    MockToken internal t;
    CorbelRangeHook internal hook;
    CorbelRangeHookDeployer internal dep;
    PoolKey internal key;
    Router internal r;
    address internal owner = address(0x0A11CE);
    address internal trader = address(0x7AADE);
    address internal lp = address(0x1A);

    function _deployHook(int24 width, int24 trigger) internal {
        _etchPoolManager();
        t = new MockToken(18);
        dep = new CorbelRangeHookDeployer();
        bytes32 h = keccak256(abi.encodePacked(type(CorbelRangeHook).creationCode, abi.encode(PM, address(t), uint24(3000), int24(60), width, trigger, owner)));
        bytes32 salt = _mine(address(dep), h, 1 << 6, 0);
        hook = dep.deploy(salt, PM, address(t), 3000, 60, width, trigger, owner);
        key = hook.poolKey();
        vm.prank(owner);
        hook.open(PRICE_1_1);
        r = new Router(PM);
        t.mint(owner, 1_000e18);
        t.mint(trader, 1_000_000e18);
        vm.deal(owner, 1_000 ether);
        vm.deal(trader, 1_000_000 ether);
        vm.prank(trader);
        t.approve(address(r), type(uint256).max);
        // other providers: full-range liquidity that sets the price the hook follows
        t.mint(lp, 1_000_000e18);
        vm.deal(lp, 1_000_000 ether);
        vm.prank(lp);
        t.approve(address(r), type(uint256).max);
        vm.prank(lp);
        r.add{value: 200_000 ether}(key, -887220, 887220, 10_000e18);
        vm.startPrank(owner);
        t.approve(address(hook), type(uint256).max);
        hook.deposit{value: 10 ether}(10e18, 0, type(uint160).max);
        vm.stopPrank();
    }

    function _sell(uint256 amt) internal returns (uint256) {
        vm.prank(trader);
        return r.swap{value: amt}(key, true, -int256(amt));
    }

    function _buy(uint256 amt) internal returns (uint256) {
        vm.prank(trader);
        return r.swap(key, false, -int256(amt));
    }

    /// Position liquidity the pool manager records for the hook's range (Pool.State.positions at offset 6).
    function _pmLiquidity() internal view returns (uint128) {
        bytes32 id = keccak256(abi.encode(key));
        bytes32 stateSlot = keccak256(abi.encode(id, uint256(6)));
        bytes32 pk = keccak256(abi.encodePacked(address(hook), hook.lo(), hook.hi(), bytes32(0)));
        bytes32 slot = keccak256(abi.encode(pk, bytes32(uint256(stateSlot) + 6)));
        return uint128(uint256(PM.extsload(slot)));
    }
}

contract CorbelRangeHookTest is RangeSetup {
    function setUp() public {
        _deployHook(1200, 300);
    }

    function test_address_carries_only_afterSwap() public view {
        assertEq(uint160(address(hook)) & 0x3FFF, uint160(1 << 6));
    }

    function test_first_deposit_sits_around_the_price() public view {
        assertGt(hook.liquidity(), 0);
        assertTrue(hook.lo() <= 0 && hook.hi() > 0);
        assertEq(int256(hook.hi() - hook.lo()), 1200);
        assertLe(address(hook).balance, 0.001 ether);
        assertLe(t.balanceOf(address(hook)), 0.001e18);
        assertEq(_pmLiquidity(), hook.liquidity());
    }

    function test_small_swap_inside_the_trigger_does_not_arm() public {
        _sell(0.05 ether);
        assertEq(hook.armedBlock(), 0);
    }

    function test_push_out_arms_but_does_not_move_in_the_same_block() public {
        int24 lo0 = hook.lo();
        _sell(3_000 ether);
        assertLt(_tickOf(key), hook.lo() - 300, "past the trigger");
        assertEq(hook.armedBlock(), block.number);
        assertEq(hook.armedSide(), -1);
        assertEq(hook.lo(), lo0, "not moved yet");
        // a second swap in the same block, still out: still no move
        _sell(1 ether);
        assertEq(hook.lo(), lo0);
    }

    function test_sandwich_in_one_block_never_moves_the_range() public {
        int24 lo0 = hook.lo();
        uint256 got = _sell(3_000 ether);
        _buy(got);
        assertEq(hook.lo(), lo0);
        assertEq(hook.armedBlock(), 0, "pulled back: disarmed");
    }

    function test_held_past_the_trigger_into_the_next_block_moves() public {
        _sell(3_000 ether);
        vm.roll(block.number + 1);
        _sell(0.1 ether);
        int24 tick = _tickOf(key);
        assertGt(hook.lo(), tick, "native-heavy: new range above the price");
        assertEq(int256(hook.hi() - hook.lo()), 1200);
        assertEq(hook.lo() % 60, 0);
        assertGt(hook.liquidity(), 0);
        assertEq(hook.armedBlock(), 0);
        assertEq(_pmLiquidity(), hook.liquidity());
        // the moved range trades when the price comes back
        assertGt(_buy(5e18), 0);
    }

    function test_price_up_moves_range_below() public {
        _buy(3_000e18);
        vm.roll(block.number + 1);
        _buy(0.1e18);
        int24 tick = _tickOf(key);
        assertLe(hook.hi(), tick + 60, "token-heavy: new range below the price");
        assertGt(hook.liquidity(), 0);
    }

    function test_poke_moves_a_due_range_without_a_swap() public {
        _sell(3_000 ether);
        vm.roll(block.number + 1);
        int24 lo0 = hook.lo();
        hook.poke();
        assertTrue(hook.lo() != lo0);
        assertGt(hook.liquidity(), 0);
    }

    function test_poke_in_range_puts_fees_back() public {
        for (uint256 i; i < 10; i++) {
            uint256 got = _sell(2 ether);
            _buy(got);
        }
        uint128 l0 = hook.liquidity();
        hook.poke();
        assertGt(hook.liquidity(), l0, "fees went back into the position");
        assertEq(_pmLiquidity(), hook.liquidity());
    }

    function test_deposit_refuses_a_moved_price() public {
        uint160 sp = _sqrtOf(key);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(CorbelRangeHook.PriceOutOfBounds.selector, sp));
        hook.deposit{value: 1 ether}(0, sp + 1, type(uint160).max);
    }

    function test_withdraw_takes_everything_back() public {
        _sell(2 ether);
        _buy(2e18);
        uint256 n0 = owner.balance;
        uint256 t0 = t.balanceOf(owner);
        vm.prank(owner);
        hook.withdrawAll(owner, 0, 0);
        assertEq(hook.liquidity(), 0);
        assertEq(address(hook).balance, 0);
        assertEq(t.balanceOf(address(hook)), 0);
        assertGe((owner.balance - n0) + (t.balanceOf(owner) - t0), 20e18 - 0.01e18);
    }

    function test_withdraw_minimums_hold() public {
        vm.prank(owner);
        vm.expectRevert();
        hook.withdrawAll(owner, 1_000 ether, 0);
    }

    function test_only_the_owner() public {
        vm.startPrank(trader);
        vm.expectRevert(CorbelRangeHook.NotOwner.selector);
        hook.withdrawAll(trader, 0, 0);
        vm.expectRevert(CorbelRangeHook.NotOwner.selector);
        hook.deposit(0, 0, type(uint160).max);
        vm.expectRevert(CorbelRangeHook.NotOwner.selector);
        hook.offerOwner(trader);
        vm.stopPrank();
    }

    function test_ownership_moves_in_two_steps() public {
        vm.prank(owner);
        hook.offerOwner(trader);
        assertEq(hook.owner(), owner);
        vm.prank(trader);
        hook.acceptOwner();
        assertEq(hook.owner(), trader);
        vm.prank(owner);
        vm.expectRevert(CorbelRangeHook.NotOwner.selector);
        hook.withdrawAll(owner, 0, 0);
    }

    function test_callbacks_only_from_the_pool_manager() public {
        vm.expectRevert(CorbelRangeHook.NotPool.selector);
        hook.afterSwap(address(this), key, SwapParams(true, -1, 0), 0, "");
        vm.expectRevert(CorbelRangeHook.NotPool.selector);
        hook.unlockCallback(abi.encode(uint8(2), address(this), uint256(0), uint256(0)));
    }

    function test_open_only_once() public {
        vm.prank(owner);
        vm.expectRevert(CorbelRangeHook.BadTerms.selector);
        hook.open(PRICE_1_1);
    }

    function test_wrong_address_is_refused() public {
        vm.expectRevert(CorbelRangeHook.BadAddress.selector);
        new CorbelRangeHook(PM, address(t), 3000, 60, 1200, 300, owner);
    }

    function test_bad_terms_are_refused() public {
        vm.expectRevert(CorbelRangeHook.BadTerms.selector);
        dep.deploy(bytes32(0), PM, address(t), 3000, 60, 1201, 300, owner);
    }

    /// Fuzz: any swap pushed out and held one block, then withdrawn, gives the owner back every coin the hook held.
    function testFuzz_move_then_withdraw_leaves_nothing(uint96 amt, bool down) public {
        uint256 a = bound(uint256(amt), 1 ether, 20_000 ether);
        if (down) _sell(a);
        else _buy(a);
        vm.roll(block.number + 1);
        if (down) _sell(0.01 ether);
        else _buy(0.01e18);
        assertEq(_pmLiquidity(), hook.liquidity());
        vm.prank(owner);
        hook.withdrawAll(owner, 0, 0);
        assertEq(address(hook).balance, 0);
        assertEq(t.balanceOf(address(hook)), 0);
        assertEq(hook.liquidity(), 0);
    }
}

/// Pure sizing and range math.
contract RangeMathTest is V4Test {
    uint256 constant Q96 = 1 << 96;

    function _need(uint160 sp, int24 l, int24 h, uint128 liq) internal pure returns (uint256 a0, uint256 a1) {
        uint256 sa = TickMath.getSqrtPriceAtTick(l);
        uint256 sb = TickMath.getSqrtPriceAtTick(h);
        uint256 p = sp < sa ? sa : (sp > sb ? sb : sp);
        // amounts the pool manager asks for, rounded up
        if (p < sb) a0 = _divUp(_mulDivUp(uint256(liq) << 96, sb - p, sb), p); // liq < 2^128, so liq << 96 fits
        if (p > sa) a1 = _mulDivUp(liq, p - sa, Q96);
    }

    function _mulDivUp(uint256 a, uint256 b, uint256 d) internal pure returns (uint256) {
        return Math.mulDivUp(a, b, d);
    }

    function _divUp(uint256 a, uint256 b) internal pure returns (uint256) {
        return (a + b - 1) / b;
    }

    function testFuzz_liquidity_never_asks_for_more_than_given(int24 tick, int24 offLo, uint16 widthSteps, uint64 a0, uint64 a1) public pure {
        tick = int24(bound(tick, -200_000, 200_000));
        int24 w = int24(int256(bound(widthSteps, 1, 200))) * 60;
        int24 l = RangeMath.floorTick(tick, 60) - int24(int256(bound(offLo, 0, 100))) * 60;
        int24 h = l + w;
        uint160 sp = TickMath.getSqrtPriceAtTick(tick);
        uint128 liq = RangeMath.liquidityFor(sp, l, h, a0, a1);
        (uint256 n0, uint256 n1) = _need(sp, l, h, liq);
        assertLe(n0, a0);
        assertLe(n1, a1);
    }

    function testFuzz_next_range_is_aligned_and_beside_the_price(int24 tick, uint16 widthSteps, bool tokenHeavy) public pure {
        tick = int24(bound(tick, TickMath.MIN_TICK, TickMath.MAX_TICK - 1));
        int24 w = int24(int256(bound(widthSteps, 1, 1000))) * 60;
        (int24 lo, int24 hi) = RangeMath.nextRange(tick, 60, w, tokenHeavy);
        assertEq(hi - lo, w);
        assertEq(lo % 60, 0);
        assertGe(lo, (TickMath.MIN_TICK / 60) * 60);
        assertLe(hi, (TickMath.MAX_TICK / 60) * 60);
        bool clamped = lo == (TickMath.MIN_TICK / 60) * 60 || hi == (TickMath.MAX_TICK / 60) * 60;
        if (!clamped) {
            if (tokenHeavy) assertLe(hi, tick);
            else assertGt(lo, tick);
        }
    }

    function testFuzz_floor_tick(int24 t) public pure {
        t = int24(bound(t, TickMath.MIN_TICK, TickMath.MAX_TICK));
        int24 f = RangeMath.floorTick(t, 60);
        assertLe(f, t);
        assertGt(f + 60, t);
        assertEq(f % 60, 0);
    }
}

/// Random swaps, blocks and pokes; the hook's books must always match the pool manager's.
contract RangeHandler is V4Test {
    CorbelRangeHook internal hook;
    Router internal r;
    PoolKey internal key;
    uint256 public moves;

    constructor(CorbelRangeHook h, Router r_, PoolKey memory k) {
        hook = h;
        r = r_;
        key = k;
    }

    receive() external payable {}

    function swap(uint256 amt, bool down) external {
        amt = bound(amt, 0.01 ether, 5_000 ether);
        int24 lo0 = hook.lo();
        if (down) r.swap{value: amt}(key, true, -int256(amt));
        else r.swap(key, false, -int256(amt));
        if (hook.lo() != lo0) moves++;
    }

    function nextBlock(uint8 n) external {
        vm.roll(block.number + bound(n, 1, 5));
    }

    function poke() external {
        hook.poke();
    }
}

contract CorbelRangeHookInvariantTest is RangeSetup {
    RangeHandler internal h;

    function setUp() public {
        _deployHook(1200, 300);
        h = new RangeHandler(hook, r, key);
        t.mint(address(h), 10_000_000e18);
        vm.deal(address(h), 10_000_000 ether);
        vm.prank(address(h));
        t.approve(address(r), type(uint256).max);
        targetContract(address(h));
    }

    function invariant_books_match_the_pool_manager() public view {
        assertEq(_pmLiquidity(), hook.liquidity());
    }

    function invariant_range_is_aligned_and_keeps_its_width() public view {
        assertEq(int256(hook.hi() - hook.lo()), 1200);
        assertEq(hook.lo() % 60, 0);
    }

    function invariant_position_stays_in_the_pool() public view {
        assertGt(hook.liquidity(), 0);
    }
}
