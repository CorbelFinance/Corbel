// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {MockToken, Router} from "../utils/V4Test.sol";
import {CorbelRangeHook, CorbelRangeHookDeployer} from "../../../src/v4/CorbelRangeHook.sol";
import {CorbelDynamicFeeHook, CorbelDynamicFeeHookDeployer} from "../../../src/v4/CorbelDynamicFeeHook.sol";
import {IPoolManager, PoolKey} from "../../../src/v4/interfaces/External.sol";

/// Both hooks against the live Uniswap v4 PoolManagers. Skipped unless run on a fork of the right chain:
///   forge test --match-path "test/v4/fork/*" --fork-url http://127.0.0.1:8548   (Elysium, 99901)
///   forge test --match-path "test/v4/fork/*" --fork-url http://127.0.0.1:8550   (Robinhood Chain, 4663)
contract V4HooksForkTest is Test {
    uint160 constant PRICE_1_1 = 79_228_162_514_264_337_593_543_950_336;
    IPoolManager pm;
    MockToken t;
    Router r;
    address owner = address(0x0A11CE);
    address trader = address(0x7AADE);
    address lp = address(0x1A);

    function setUp() public {
        if (block.chainid == 99901) pm = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
        else if (block.chainid == 4663) pm = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
        else {
            vm.skip(true);
            return;
        }
        require(address(pm).code.length > 0, "no pool manager on this fork");
        t = new MockToken(18);
        r = new Router(pm);
        t.mint(lp, 10_000_000e18);
        t.mint(trader, 10_000_000e18);
        vm.deal(lp, 10_000_000 ether);
        vm.deal(trader, 10_000_000 ether);
        vm.deal(owner, 100 ether);
        t.mint(owner, 100e18);
        vm.prank(lp);
        t.approve(address(r), type(uint256).max);
        vm.prank(trader);
        t.approve(address(r), type(uint256).max);
    }

    function _mine(address dep, bytes32 initHash, uint160 flags) internal pure returns (bytes32) {
        for (uint256 s;; s++) {
            address a = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), dep, s, initHash)))));
            if (uint160(a) & 0x3FFF == flags) return bytes32(s);
        }
        revert();
    }

    function _tick(PoolKey memory k) internal view returns (int24) {
        bytes32 id = keccak256(abi.encode(k));
        return int24(int256(uint256(pm.extsload(keccak256(abi.encode(id, uint256(6))))) >> 160));
    }

    function test_fork_range_hook_arms_moves_and_returns_everything() public {
        CorbelRangeHookDeployer dep = new CorbelRangeHookDeployer();
        bytes32 h = keccak256(abi.encodePacked(type(CorbelRangeHook).creationCode, abi.encode(pm, address(t), uint24(3000), int24(60), int24(1200), int24(300), owner)));
        CorbelRangeHook hook = dep.deploy(_mine(address(dep), h, 1 << 6), pm, address(t), 3000, 60, 1200, 300, owner);
        PoolKey memory key = hook.poolKey();
        vm.prank(owner);
        hook.open(PRICE_1_1);
        vm.prank(lp);
        r.add{value: 200_000 ether}(key, -887220, 887220, 10_000e18);
        vm.startPrank(owner);
        t.approve(address(hook), type(uint256).max);
        hook.deposit{value: 10 ether}(10e18, 0, type(uint160).max);
        vm.stopPrank();
        int24 lo0 = hook.lo();

        // pushed out and pulled back in one block: no move
        vm.prank(trader);
        uint256 got = r.swap{value: 3_000 ether}(key, true, -3_000 ether);
        vm.prank(trader);
        r.swap(key, false, -int256(got));
        assertEq(hook.lo(), lo0);

        // pushed out and held into the next block: the range follows
        vm.prank(trader);
        r.swap{value: 3_000 ether}(key, true, -3_000 ether);
        vm.roll(block.number + 1);
        hook.poke();
        assertGt(hook.lo(), _tick(key));
        assertGt(hook.liquidity(), 0);

        uint256 n0 = owner.balance;
        vm.prank(owner);
        hook.withdrawAll(owner, 0, 0);
        assertEq(address(hook).balance, 0);
        assertEq(t.balanceOf(address(hook)), 0);
        assertGt(owner.balance, n0);
    }

    function test_fork_dynamic_fee_race_and_movement() public {
        CorbelDynamicFeeHookDeployer dep = new CorbelDynamicFeeHookDeployer();
        bytes32 h = keccak256(abi.encodePacked(type(CorbelDynamicFeeHook).creationCode, abi.encode(pm, uint24(3000), uint24(20), uint24(10), uint32(600), uint24(30_000))));
        CorbelDynamicFeeHook hook = dep.deploy(_mine(address(dep), h, 1 << 7), pm, 3000, 20, 10, 600, 30_000);
        PoolKey memory key = PoolKey(address(0), address(t), 0x800000, 60, address(hook));
        pm.initialize(key, PRICE_1_1);
        vm.prank(lp);
        r.add{value: 5_000_000 ether}(key, -6000, 6000, 10_000_000e18);

        (uint24 f0,,) = hook.feeFor(key, true);
        assertEq(f0, 3000);
        vm.prank(trader);
        r.swap{value: 200_000 ether}(key, true, -200_000 ether);
        (uint24 race,,) = hook.feeFor(key, true);
        assertGt(race, 3000);
        (uint24 back,,) = hook.feeFor(key, false);
        assertEq(back, 3000);
        vm.roll(block.number + 1);
        (uint24 next,, uint24 vol) = hook.feeFor(key, true);
        assertGt(vol, 0, "the last block's move counts");
        assertGt(next, 3000);
        assertLe(next, 30_000);
    }
}
