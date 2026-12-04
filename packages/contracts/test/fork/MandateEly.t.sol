// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base} from "../Base.sol";
import {CorbelMandate, CorbelMandates} from "../../src/CorbelMandate.sol";
import {ElysiumNoV2} from "../../src/ElysiumNoV2.sol";
import {IERC20Min, IPoolManager, IV2Router, IWETH, PoolKey} from "../../src/interfaces/External.sol";

/// The unchanged mandate on a fork of Elysium: the v4 pool manager there, no V2 venue (ElysiumNoV2), a WHYPE bond.
/// Run: forge test --match-contract MandateElyForkTest --fork-url http://127.0.0.1:8547 (the read-only relay).
contract MandateElyForkTest is Base {
    IPoolManager constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    address constant WHYPE = 0xbA876237B0F021A6c6D852d6c26E107997cC5E81;
    address constant TOKEN = 0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0;
    address constant HOOK = 0xd47020285b80Bb3f4a4BcbDf4f4D2891ba24BDe3;

    address owner = address(0x0A11CE);
    address agent = address(0xA6E47);
    ElysiumNoV2 noV2;
    CorbelMandates factory;
    CorbelMandate m;

    function plain() internal pure returns (PoolKey memory) {
        return PoolKey(address(0), TOKEN, 3000, 60, address(0));
    }

    function hooked() internal pure returns (PoolKey memory) {
        return PoolKey(WHYPE, TOKEN, 0x800000, 50, HOOK);
    }

    /// Next Wednesday 12:00 UTC (inside the window, a weekday).
    function _wednesdayNoon() internal {
        uint256 t = block.timestamp - (block.timestamp % 1 days) + 12 hours + 1 days;
        while ((t / 1 days + 4) % 7 != 3) t += 1 days;
        vm.warp(t);
    }

    function setUp() public {
        noV2 = new ElysiumNoV2(WHYPE);
        factory = new CorbelMandates(IV2Router(address(noV2)), PM, WHYPE);
        CorbelMandate.Rules memory r = CorbelMandate.Rules({maxSlippageBps: 300, hourFrom: 0, hourTo: 0, weekdaysOnly: true, cooldown: 0, minBond: 0.1 ether, slashBps: 1_000, strikesToFreeze: 3});
        vm.prank(owner);
        m = factory.create(agent, r);
        vm.startPrank(owner);
        m.setLimit(address(0), true, 0.2 ether, 0.5 ether);
        m.setLimit(TOKEN, true, type(uint128).max, type(uint128).max);
        m.setLimit(WHYPE, true, 0.2 ether, 0.5 ether);
        vm.stopPrank();
        // the owner's trading money: 1 HYPE in the vault
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        (bool sent,) = address(m).call{value: 1 ether}("");
        ok(sent, "vault funded");
        // the agent's bond: 0.5 WHYPE
        vm.deal(agent, 0.5 ether);
        vm.startPrank(agent);
        IWETH(WHYPE).deposit{value: 0.5 ether}();
        IERC20Min(WHYPE).approve(address(m), 0.5 ether);
        m.postBond(0.5 ether);
        vm.stopPrank();
        vm.prank(owner);
        m.approveV4Pool(plain());
        _wednesdayNoon();
    }

    function test_reads_elysium_wiring() public view {
        eq(m.weth(), WHYPE, "wrapped coin is WHYPE");
        eq(address(m.pm()), address(PM), "Elysium's v4 pool manager");
        eq(uint256(m.v2PoolId(WHYPE, TOKEN)), 0, "no V2 pair");
    }

    function test_agent_buys_within_the_mandate() public {
        uint256 kBefore = IERC20Min(TOKEN).balanceOf(address(m));
        vm.prank(agent);
        (bool traded, uint256 out) = m.tradeV4(plain(), address(0), 0.1 ether, "buy TOKEN");
        ok(traded, "traded");
        gte(out, 1, "got TOKEN");
        eq(IERC20Min(TOKEN).balanceOf(address(m)) - kBefore, out, "output stays in the vault");
        eq(m.strikes(), 0, "no strike");
    }

    function test_too_big_is_stopped_and_slashed() public {
        uint256 ob = IERC20Min(WHYPE).balanceOf(owner);
        vm.prank(agent);
        (bool traded,) = m.tradeV4(plain(), address(0), 0.5 ether, "too big");
        ok(!traded, "no trade");
        eq(m.strikes(), 1, "one strike");
        eq(IERC20Min(WHYPE).balanceOf(owner) - ob, 0.05 ether, "10% of the bond to the owner");
        eq(address(m).balance, 1 ether, "owner's HYPE untouched");
    }

    function test_hook_pool_with_dynamic_fee_is_refused() public {
        vm.prank(owner);
        m.approveV4Pool(hooked());
        vm.deal(owner, 0.1 ether);
        vm.startPrank(owner);
        IWETH(WHYPE).deposit{value: 0.1 ether}();
        IERC20Min(WHYPE).transfer(address(m), 0.1 ether);
        vm.stopPrank();
        vm.prank(agent);
        (bool traded,) = m.tradeV4(hooked(), WHYPE, 0.1 ether, "hook pool");
        ok(!traded, "a hook that sets its own fee is not a pool a mandate trades in");
        eq(uint256(m.strikes()), 1, "a strike for the agent");
    }

    function test_unapproved_pool_is_a_violation() public {
        PoolKey memory other = PoolKey(address(0), TOKEN, 10_000, 200, address(0));
        vm.prank(agent);
        (bool traded,) = m.tradeV4(other, address(0), 0.05 ether, "pool the owner never approved");
        ok(!traded, "refused");
        eq(m.strikes(), 1, "strike");
    }

    function test_no_v2_path_on_elysium() public {
        address[] memory p = new address[](2);
        p[0] = WHYPE;
        p[1] = TOKEN;
        vm.prank(owner);
        vm.expectRevert(bytes("no pair"));
        m.approveV2Pool(WHYPE, TOKEN);
        // no approved V2 pool can exist, so a V2 trade is a pool violation: no trade, and a strike for the agent
        vm.prank(agent);
        (bool traded,) = m.tradeV2(p, 0.05 ether, 1, "V2 on Elysium");
        ok(!traded, "no V2 trade");
        eq(m.strikes(), 1, "strike");
    }

    function test_weekend_is_a_rule() public {
        vm.warp(block.timestamp + 3 days); // Wednesday -> Saturday
        vm.prank(agent);
        (bool traded,) = m.tradeV4(plain(), address(0), 0.05 ether, "weekend");
        ok(!traded, "stopped on Saturday");
    }

    function test_three_strikes_freeze_and_owner_gets_bond() public {
        uint256 ob = IERC20Min(WHYPE).balanceOf(owner);
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(agent);
            m.tradeV4(plain(), address(0), 0.5 ether, "again");
        }
        ok(m.frozen(), "frozen");
        eq(m.bond(), 0, "bond gone");
        eq(IERC20Min(WHYPE).balanceOf(owner) - ob, 0.5 ether, "whole bond to the owner");
    }

    function test_owner_withdraws_but_never_the_bond() public {
        vm.prank(owner);
        vm.expectRevert(bytes("bond is not the owner's"));
        m.withdraw(WHYPE, owner, 0.1 ether);
        uint256 b = owner.balance;
        vm.prank(owner);
        m.withdraw(address(0), owner, 1 ether);
        eq(owner.balance - b, 1 ether, "HYPE back");
    }
}
