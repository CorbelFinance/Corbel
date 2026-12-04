// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base, MockToken} from "../Base.sol";
import {Router} from "./DynamicFeeEly.t.sol";
import {CorbelRangeHook, CorbelRangeHookDeployer} from "../../src/CorbelRangeHook.sol";
import {IPoolManager, PoolKey} from "../../src/interfaces/External.sol";

/// CorbelRangeHook on a fork of Elysium against its real Uniswap v4 pool manager.
contract RangeHookElyTest is Base {
    IPoolManager constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    uint160 constant PRICE_1_1 = 79_228_162_514_264_337_593_543_950_336;
    MockToken t;
    CorbelRangeHook hook;
    PoolKey key;
    Router r;
    address owner = address(0x0A11CE);
    address trader = address(0x7AADE);

    function setUp() public {
        t = new MockToken(18);
        CorbelRangeHookDeployer dep = new CorbelRangeHookDeployer();
        uint256 salt;
        for (;; salt++) {
            address a = dep.addressOf(bytes32(salt), PM, address(t), 3000, 60, 1200, 300, owner);
            if (uint160(a) & 0x3FFF == hook_flags()) break;
        }
        hook = dep.deploy(bytes32(salt), PM, address(t), 3000, 60, 1200, 300, owner);
        key = hook.poolKey();
        vm.prank(owner);
        hook.open(PRICE_1_1);
        t.mint(owner, 1_000e18);
        t.mint(trader, 1_000e18);
        vm.deal(owner, 1_000 ether);
        vm.deal(trader, 10_000 ether);
        r = new Router(PM);
        vm.prank(trader);
        t.approve(address(r), type(uint256).max);
        // other providers: deep full-range liquidity that sets the price the hook follows
        address lp = address(0x1A);
        t.mint(lp, 1_000_000e18);
        vm.deal(lp, 1_000_000 ether);
        vm.prank(lp);
        t.approve(address(r), type(uint256).max);
        vm.prank(lp);
        r.add{value: 200_000 ether}(key, -887220, 887220, 100_000e18);
        vm.startPrank(owner);
        t.approve(address(hook), type(uint256).max);
        hook.deposit{value: 10 ether}(10e18);
        vm.stopPrank();
    }

    function hook_flags() internal pure returns (uint160) {
        return 1 << 6;
    }

    function _tick() internal view returns (int24) {
        bytes32 id = keccak256(abi.encode(key));
        return int24(int256(uint256(PM.extsload(keccak256(abi.encode(id, uint256(6))))) >> 160));
    }

    function test_first_deposit_sits_around_the_price() public view {
        ok(hook.liquidity() > 0, "liquidity in");
        ok(hook.lo() <= 0 && hook.hi() > 0, "range around tick 0");
        eq(uint256(int256(hook.hi() - hook.lo())), 1200, "width");
        // almost everything went in: what waits is a hair
        lte(address(hook).balance, 0.001 ether, "native waiting");
        lte(t.balanceOf(address(hook)), 0.001e18, "token waiting");
    }

    function test_others_share_the_pool() public view {
        // the outside full-range liquidity sits in the same pool next to the hook's own range
        ok(hook.liquidity() > 0 && hook.liquidity() < 100_000e18, "hook holds its own position only");
    }

    function test_small_swap_inside_the_trigger_does_not_move() public {
        int24 lo0 = hook.lo();
        vm.prank(trader);
        r.swap{value: 0.05 ether}(key, true, -0.05 ether);
        eq(uint256(int256(hook.lo() - lo0 + 1_000_000)), 1_000_000, "same range");
    }

    function test_price_runs_away_and_the_range_follows_with_the_fees() public {
        // sell native hard: the price of native falls, the tick drops below the range and past the trigger
        vm.prank(trader);
        r.swap{value: 8_000 ether}(key, true, -8_000 ether);
        int24 tick = _tick();
        ok(tick < -900 && tick > -100_000, "tick fell past the trigger, to a real price");
        // the hook now holds mostly native: the new range sits just above the price, and the position is back in
        ok(hook.lo() > tick, "range above the price");
        ok(hook.liquidity() > 0, "back in the pool");
        eq(uint256(int256(hook.hi() - hook.lo())), 1200, "same width");
        // and when the price comes back, the moved position trades: a swap the other way fills against it
        vm.prank(trader);
        uint256 got = r.swap(key, false, -5e18);
        ok(got > 0, "swap back filled");
    }

    function test_withdraw_takes_everything_back() public {
        vm.prank(trader);
        r.swap{value: 2 ether}(key, true, -2 ether);
        vm.prank(trader);
        r.swap(key, false, -2e18);
        uint256 n0 = owner.balance;
        uint256 t0 = t.balanceOf(owner);
        vm.prank(owner);
        hook.withdrawAll(owner);
        eq(hook.liquidity(), 0, "position closed");
        eq(address(hook).balance, 0, "no native left");
        eq(t.balanceOf(address(hook)), 0, "no token left");
        // 10 + 10 went in; two swaps paid 0.3% each way: the owner gets back at least what went in, in value at ~1:1
        ok((owner.balance - n0) + (t.balanceOf(owner) - t0) >= 20e18 - 0.01e18, "principal back");
    }

    function test_only_the_owner_withdraws() public {
        vm.prank(trader);
        vm.expectRevert(abi.encodeWithSelector(CorbelRangeHook.NotOwner.selector));
        hook.withdrawAll(trader);
    }
}
