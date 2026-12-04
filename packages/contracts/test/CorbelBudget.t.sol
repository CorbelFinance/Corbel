// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base, MockToken} from "./Base.sol";
import {CorbelBudget} from "../src/CorbelBudget.sol";

contract CorbelBudgetTest is Base {
    CorbelBudget b;
    MockToken usdg;
    address owner = address(0x0A11CE);
    address payee = address(0x5E7C1CE);
    uint256 constant AGENT_PK = 0xA6E;
    address agent;
    uint256 id;

    function setUp() public {
        vm.warp(1_800_000_000);
        b = new CorbelBudget();
        usdg = new MockToken(6);
        agent = vm.addr(AGENT_PK);
        usdg.mint(owner, 1_000e6);
        vm.startPrank(owner);
        usdg.approve(address(b), type(uint256).max);
        id = b.open(agent, payee, address(usdg), 10e6, 0.05e6, uint64(block.timestamp + 30 days));
        vm.stopPrank();
    }

    function _voucher(uint256 pk, uint256 bid, address to, uint256 amount, uint256 nonce) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        return vm.sign(pk, b.chargeDigest(bid, to, amount, nonce));
    }

    function test_payee_is_paid_for_a_signed_call() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, 0.01e6, 1);
        ok(b.wouldPay(id, 0.01e6, 1, v, r, s), "would pay");
        vm.prank(payee);
        b.charge(id, 0.01e6, 1, v, r, s);
        eq(usdg.balanceOf(payee), 0.01e6, "paid");
        eq(b.budget(id).left, 10e6 - 0.01e6, "left");
    }

    /// the voucher an agent signs with viem signTypedData (same domain and type) is the digest the contract checks
    function test_digest_matches_viem() public view {
        eq(address(b), 0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f, "test address");
        ok(b.chargeDigest(0, payee, 0.01e6, 1) == 0xd0a6bddf3786aa144187ea6ed9c972435a26a117c83f1b33cf244fcc057b24d7, "charge digest");
    }

    function test_voucher_used_twice_refused() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, 0.01e6, 7);
        vm.startPrank(payee);
        b.charge(id, 0.01e6, 7, v, r, s);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.BadVoucher.selector));
        b.charge(id, 0.01e6, 7, v, r, s);
        vm.stopPrank();
    }

    function test_over_the_per_call_cap_refused() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, 0.06e6, 1);
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.Over.selector));
        b.charge(id, 0.06e6, 1, v, r, s);
    }

    function test_payee_cannot_raise_the_amount() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, 0.01e6, 1);
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.BadVoucher.selector));
        b.charge(id, 0.05e6, 1, v, r, s);
    }

    function test_another_payee_cannot_use_it() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, 0.01e6, 1);
        vm.prank(address(0xBAD));
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.BadVoucher.selector));
        b.charge(id, 0.01e6, 1, v, r, s);
    }

    function test_someone_else_signing_refused() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(0xBAD, id, payee, 0.01e6, 1);
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.BadVoucher.selector));
        b.charge(id, 0.01e6, 1, v, r, s);
    }

    function test_after_the_end_date_refused() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, 0.01e6, 1);
        vm.warp(block.timestamp + 31 days);
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.Ended.selector));
        b.charge(id, 0.01e6, 1, v, r, s);
    }

    function test_close_returns_the_rest_and_voids_vouchers() public {
        (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, 0.01e6, 1);
        uint256 before = usdg.balanceOf(owner);
        vm.prank(owner);
        b.close(id);
        eq(usdg.balanceOf(owner) - before, 10e6, "all back");
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.Ended.selector));
        b.charge(id, 0.01e6, 1, v, r, s);
    }

    function test_only_the_owner_changes_terms() public {
        vm.startPrank(payee);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.NotOwner.selector));
        b.extend(id, uint64(block.timestamp + 60 days));
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.NotOwner.selector));
        b.close(id);
        vm.stopPrank();
        vm.startPrank(owner);
        // the per-call cap only goes down
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.BadTerms.selector));
        b.lowerPerCall(id, 0.1e6);
        b.lowerPerCall(id, 0.02e6);
        b.extend(id, uint64(block.timestamp + 60 days));
        b.topUp(id, 5e6);
        vm.stopPrank();
        eq(b.budget(id).perCall, 0.02e6, "lowered");
        eq(b.budget(id).left, 15e6, "topped up");
    }

    function test_taxed_token_refused() public {
        MockToken t = new MockToken(6);
        t.setTax(100);
        t.mint(owner, 100e6);
        vm.startPrank(owner);
        t.approve(address(b), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(CorbelBudget.BadTerms.selector));
        b.open(agent, payee, address(t), 10e6, 1e6, uint64(block.timestamp + 1 days));
        vm.stopPrank();
    }

    /// whatever the calls, the payee never gets more than the budget and owner plus payee always hold everything
    function testFuzz_never_more_than_the_budget(uint8 calls, uint32 seed) public {
        uint256 paid;
        for (uint256 i = 0; i < uint256(calls) % 40; i++) {
            uint256 amt = (uint256(keccak256(abi.encode(seed, i))) % 0.05e6) + 1;
            (uint8 v, bytes32 r, bytes32 s) = _voucher(AGENT_PK, id, payee, amt, i);
            if (!b.wouldPay(id, uint128(amt), i, v, r, s)) continue;
            vm.prank(payee);
            b.charge(id, uint128(amt), i, v, r, s);
            paid += amt;
        }
        lte(paid, 10e6, "within the budget");
        eq(usdg.balanceOf(payee), paid, "payee got the vouchers");
        eq(usdg.balanceOf(address(b)), b.budget(id).left, "contract holds exactly what is left");
    }
}
