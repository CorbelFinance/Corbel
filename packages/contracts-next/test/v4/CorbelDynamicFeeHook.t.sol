// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {V4Test, MockToken, Router} from "./utils/V4Test.sol";
import {CorbelDynamicFeeHook, CorbelDynamicFeeHookDeployer} from "../../src/v4/CorbelDynamicFeeHook.sol";
import {PoolKey, SwapParams} from "../../src/v4/interfaces/External.sol";

abstract contract FeeSetup is V4Test {
    MockToken internal t;
    CorbelDynamicFeeHook internal hook;
    CorbelDynamicFeeHookDeployer internal dep;
    Router internal r;
    PoolKey internal key;
    address internal lp = address(0x1A);
    address internal trader = address(0x7AADE);

    // base 0.30%, +0.002% per tick from the block's mark, +0.001% per tick of average move, half-life 10 min, cap 3%
    uint24 constant BASE = 3000;
    uint24 constant PER_TICK = 20;
    uint24 constant PER_VOL = 10;
    uint32 constant HALF = 600;
    uint24 constant CAP = 30_000;

    function _deploy() internal {
        vm.roll(nowBlock);
        vm.warp(nowTs);
        _etchPoolManager();
        t = new MockToken(18);
        dep = new CorbelDynamicFeeHookDeployer();
        bytes32 h = keccak256(abi.encodePacked(type(CorbelDynamicFeeHook).creationCode, abi.encode(PM, BASE, PER_TICK, PER_VOL, HALF, CAP)));
        hook = dep.deploy(_mine(address(dep), h, 1 << 7, 0), PM, BASE, PER_TICK, PER_VOL, HALF, CAP);
        key = PoolKey(address(0), address(t), 0x800000, 60, address(hook));
        PM.initialize(key, PRICE_1_1);
        r = new Router(PM);
        t.mint(lp, 10_000_000e18);
        t.mint(trader, 10_000_000e18);
        vm.deal(lp, 10_000_000 ether);
        vm.deal(trader, 10_000_000 ether);
        vm.prank(lp);
        t.approve(address(r), type(uint256).max);
        vm.prank(trader);
        t.approve(address(r), type(uint256).max);
        vm.prank(lp);
        r.add{value: 5_000_000 ether}(key, -6000, 6000, 10_000_000e18);
    }

    function _sell(uint256 amt) internal returns (uint256) {
        vm.prank(trader);
        return r.swap{value: amt}(key, true, -int256(amt));
    }

    function _buy(uint256 amt) internal returns (uint256) {
        vm.prank(trader);
        return r.swap(key, false, -int256(amt));
    }

    // time and block kept in storage: under via-IR a test reads block.timestamp once, so warps would not add up
    uint256 internal nowTs = 1_000_000;
    uint256 internal nowBlock = 100;

    function _next(uint256 secs) internal {
        nowTs += secs;
        nowBlock += 1;
        vm.roll(nowBlock);
        vm.warp(nowTs);
    }
}

contract CorbelDynamicFeeHookTest is FeeSetup {
    function setUp() public {
        _deploy();
    }

    function test_address_carries_only_beforeSwap() public view {
        assertEq(uint160(address(hook)) & 0x3FFF, uint160(1 << 7));
    }

    function test_calm_pool_pays_the_base_fee() public {
        (uint24 f,,) = hook.feeFor(key, true);
        assertEq(f, BASE);
        _sell(1 ether);
        _next(12);
        (f,,) = hook.feeFor(key, true);
        // a tiny move last block barely lifts the average
        assertLe(f, BASE + 10);
    }

    function test_second_swap_same_way_same_block_pays_more() public {
        _sell(200_000 ether);
        (uint24 f, int24 away,) = hook.feeFor(key, true);
        assertGe(away, 1);
        assertGt(f, BASE);
        assertLe(f, CAP);
        (uint24 back,,) = hook.feeFor(key, false);
        assertEq(back, BASE, "bringing the price back pays no race surcharge");
    }

    function test_racing_swap_returns_less_than_a_calm_one() public {
        uint256 s = vm.snapshot();
        _sell(200_000 ether);
        _next(3600); // long enough for the average to decay
        uint256 calm = _sell(50_000 ether);
        vm.revertTo(s);
        _sell(200_000 ether);
        uint256 raced = _sell(50_000 ether);
        assertGt(calm, raced);
    }

    function test_movement_lifts_the_fee_and_it_decays_when_calm() public {
        // several blocks of large one-way moves
        for (uint256 i; i < 4; i++) {
            if (i % 2 == 0) _sell(300_000 ether);
            else _buy(300_000e18);
            _next(2);
        }
        (uint24 moving,, uint24 vol) = hook.feeFor(key, true);
        assertGt(vol, 50);
        assertGt(moving, BASE);
        // an hour later with no swaps: six half-lives, the average is near zero
        nowTs += 3600;
        vm.warp(nowTs);
        (uint24 calm,, uint24 vol2) = hook.feeFor(key, true);
        assertLt(vol2, vol / 32 + 2);
        assertLt(calm, moving);
    }

    function test_mark_is_recorded_once_per_block() public {
        _sell(10 ether);
        bytes32 id = keccak256(abi.encode(key));
        (uint64 b,, int24 tick0,) = hook.marks(id);
        assertEq(b, block.number);
        _sell(100_000 ether);
        (, , int24 tick1,) = hook.marks(id);
        assertEq(tick1, tick0, "same block keeps the first mark");
    }

    function test_only_a_dynamic_fee_pool_can_use_it() public {
        PoolKey memory k = PoolKey(address(0), address(t), 3000, 60, address(hook));
        PM.initialize(k, PRICE_1_1);
        vm.prank(lp);
        r.add{value: 1_000 ether}(k, -600, 600, 1_000e18);
        vm.prank(trader);
        vm.expectRevert();
        r.swap{value: 1 ether}(k, true, -1 ether);
    }

    function test_only_the_pool_manager_calls_it() public {
        vm.expectRevert(CorbelDynamicFeeHook.NotPool.selector);
        hook.beforeSwap(address(this), key, SwapParams(true, -1, 0), "");
    }

    function test_terms_are_checked() public {
        vm.expectRevert(CorbelDynamicFeeHook.BadAddress.selector);
        new CorbelDynamicFeeHook(PM, BASE, PER_TICK, PER_VOL, HALF, CAP);
        bytes32 h = keccak256(abi.encodePacked(type(CorbelDynamicFeeHook).creationCode, abi.encode(PM, uint24(3000), uint24(1), uint24(1), uint32(60), uint24(200_000))));
        bytes32 salt = _mine(address(dep), h, 1 << 7, 0);
        vm.expectRevert(CorbelDynamicFeeHook.BadTerms.selector);
        dep.deploy(salt, PM, 3000, 1, 1, 60, 200_000);
    }

    /// Fuzz: whatever the flow, the quoted fee never leaves [base, cap].
    function testFuzz_fee_stays_between_base_and_cap(uint96[6] memory amts, bool[6] memory dirs, uint16[6] memory gaps) public {
        for (uint256 i; i < 6; i++) {
            uint256 a = bound(uint256(amts[i]), 0.01 ether, 500_000 ether);
            if (dirs[i]) _sell(a);
            else _buy(a);
            if (gaps[i] % 3 != 0) _next(bound(gaps[i], 1, 7200));
            (uint24 f0,,) = hook.feeFor(key, true);
            (uint24 f1,,) = hook.feeFor(key, false);
            assertGe(f0, BASE);
            assertGe(f1, BASE);
            assertLe(f0, CAP);
            assertLe(f1, CAP);
        }
    }
}

contract FeeHandler is V4Test {
    Router internal r;
    PoolKey internal key;

    constructor(Router r_, PoolKey memory k) {
        r = r_;
        key = k;
    }

    receive() external payable {}

    function swap(uint256 amt, bool down) external {
        amt = bound(amt, 0.01 ether, 300_000 ether);
        if (down) r.swap{value: amt}(key, true, -int256(amt));
        else r.swap(key, false, -int256(amt));
    }

    function wait(uint16 secs) external {
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + bound(secs, 1, 7200));
    }
}

contract CorbelDynamicFeeHookInvariantTest is FeeSetup {
    FeeHandler internal h;

    function setUp() public {
        _deploy();
        h = new FeeHandler(r, key);
        t.mint(address(h), 100_000_000e18);
        vm.deal(address(h), 100_000_000 ether);
        vm.prank(address(h));
        t.approve(address(r), type(uint256).max);
        targetContract(address(h));
    }

    function invariant_fee_within_bounds() public view {
        (uint24 f0,,) = hook.feeFor(key, true);
        (uint24 f1,,) = hook.feeFor(key, false);
        assertGe(f0, BASE);
        assertLe(f0, CAP);
        assertGe(f1, BASE);
        assertLe(f1, CAP);
    }

    function invariant_average_move_within_tick_scale() public view {
        (,,, uint24 vol) = hook.marks(keccak256(abi.encode(key)));
        assertLe(vol, 887_272);
    }
}
