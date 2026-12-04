// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelOne, CorbelOneSpender} from "../../src/one/CorbelOne.sol";
import {OneToken, MockLendingVault, MockRouter} from "./OneMocks.sol";

contract CorbelOneTest is Test {
    OneToken usdg;
    OneToken weth;
    MockLendingVault lv;
    CorbelOne one;
    MockRouter router;
    address guardian = address(0x6A2D);
    address alice = address(0xA1);
    address bob = address(0xB0);
    address eve = address(0xE7E);

    function setUp() public {
        usdg = new OneToken(6);
        weth = new OneToken(18);
        lv = new MockLendingVault(usdg);
        one = new CorbelOne(address(usdg), address(lv), guardian, 1_000_000e6);
        router = new MockRouter(usdg, weth, 0.0004e18 * 1e12); // 1 USDG (1e6) -> 0.0004 WETH (4e14)
        address[3] memory us = [alice, bob, eve];
        for (uint256 i; i < 3; i++) {
            usdg.mint(us[i], 2_000_000e6);
            vm.prank(us[i]);
            usdg.approve(address(one), type(uint256).max);
        }
    }

    function _dep(address who, uint256 a) internal returns (uint256 s) {
        vm.prank(who);
        s = one.deposit(a, who);
    }

    // ------------------------------------------------------------------ earn

    function test_depositGoesToTheLendingVaultAndComesBack() public {
        uint256 s = _dep(alice, 1_000e6);
        assertEq(one.decimals(), 12);
        assertEq(one.idleAssets(), 0);
        (uint256 held, uint256 val) = one.earningAssets();
        assertEq(held, 1_000e6);
        assertEq(val, 1_000e6);
        vm.prank(alice);
        uint256 back = one.redeem(s, alice, alice);
        assertLe(back, 1_000e6);
        assertGe(back, 1_000e6 - 1);
    }

    function test_interestAccruesToShares() public {
        uint256 sa = _dep(alice, 1_000e6);
        uint256 sb = _dep(bob, 3_000e6);
        usdg.mint(address(lv), 400e6); // 10% interest on 4,000
        vm.prank(alice);
        uint256 a = one.redeem(sa, alice, alice);
        vm.prank(bob);
        uint256 b = one.redeem(sb, bob, bob);
        assertApproxEqAbs(a, 1_100e6, 2);
        assertApproxEqAbs(b, 3_300e6, 2);
    }

    function test_refusedDepositWaitsIdleAndStillCounts() public {
        lv.setRefuse(true);
        uint256 s = _dep(alice, 500e6);
        assertEq(one.idleAssets(), 500e6);
        assertEq(one.totalAssets(), 500e6);
        vm.prank(alice);
        uint256 back = one.redeem(s, alice, alice);
        assertGe(back, 500e6 - 1);
    }

    function test_illiquidVaultExitInKindStillWorks() public {
        uint256 s = _dep(alice, 1_000e6);
        _dep(bob, 1_000e6);
        lv.lend(2_000e6); // all cash lent out
        vm.prank(alice);
        vm.expectRevert(bytes("no cash"));
        one.redeem(s, alice, alice);
        vm.prank(alice);
        (uint256 assetsOut, uint256 lvShares) = one.exitInKind(s, alice, alice);
        assertEq(assetsOut, 0);
        assertApproxEqAbs(lvShares, 1_000e6, 1);
        assertEq(lv.balanceOf(alice), lvShares);
        assertEq(one.balanceOf(alice), 0);
    }

    function test_inflationAttackDoesNotPay() public {
        _dep(eve, 1);
        vm.prank(eve);
        usdg.transfer(address(one), 100_000e6); // donation
        uint256 s = _dep(alice, 10_000e6);
        assertGt(s, 0);
        vm.prank(alice);
        uint256 back = one.redeem(s, alice, alice);
        assertGe(back, (10_000e6 * 9_990) / 10_000);
        uint256 es = one.balanceOf(eve);
        vm.prank(eve);
        uint256 eb = one.redeem(es, eve, eve);
        assertLe(eb, 100_000e6);
    }

    // ------------------------------------------------------------------ guardian

    function test_pauseBlocksDepositsNeverWithdrawals() public {
        uint256 s = _dep(alice, 500e6);
        vm.prank(guardian);
        one.setDepositsPaused(true);
        vm.prank(bob);
        vm.expectRevert(CorbelOne.DepositLimit.selector);
        one.deposit(1e6, bob);
        vm.prank(alice);
        uint256 back = one.redeem(s, alice, alice);
        assertGe(back, 500e6 - 1);
    }

    function test_capAndGuardianOnly() public {
        vm.prank(alice);
        vm.expectRevert(CorbelOne.DepositLimit.selector);
        one.deposit(1_000_001e6, alice);
        vm.prank(alice);
        vm.expectRevert(CorbelOne.NotGuardian.selector);
        one.setCap(0);
        vm.prank(guardian);
        one.setGuardian(address(0));
        vm.prank(guardian);
        vm.expectRevert(CorbelOne.NotGuardian.selector);
        one.setDepositsPaused(true);
    }

    function test_allowanceForThirdParty() public {
        uint256 s = _dep(alice, 100e6);
        vm.prank(bob);
        vm.expectRevert(CorbelOne.Allowance.selector);
        one.redeem(s, bob, alice);
        vm.prank(bob);
        vm.expectRevert(CorbelOne.Allowance.selector);
        one.exitInKind(s, bob, alice);
        vm.prank(alice);
        one.approve(bob, s);
        vm.prank(bob);
        one.redeem(s, bob, alice);
        assertEq(one.balanceOf(alice), 0);
    }

    function test_taxedAssetRejected() public {
        usdg.setTax(100);
        vm.prank(alice);
        vm.expectRevert(CorbelOne.AssetTaxed.selector);
        one.deposit(100e6, alice);
    }

    function test_wrongVaultAssetRejected() public {
        MockLendingVault other = new MockLendingVault(weth);
        vm.expectRevert(CorbelOne.WrongVaultAsset.selector);
        new CorbelOne(address(usdg), address(other), guardian, 1);
    }

    function test_mintAndWithdrawExact() public {
        vm.prank(alice);
        uint256 paid = one.mint(1e18, alice);
        assertGt(paid, 0);
        vm.prank(alice);
        uint256 burned = one.withdraw(paid - 1, alice, alice);
        assertLe(burned, 1e18);
    }

    // ------------------------------------------------------------------ spend

    function _swap(bytes memory data, bool payFirst, uint256 minOut, address receiver) internal view returns (CorbelOne.Swap memory) {
        return CorbelOne.Swap({target: address(router), payFirst: payFirst, data: data, tokenOut: address(weth), minOut: minOut, receiver: receiver});
    }

    function test_spendRedeemsAndSwapsInOneStep() public {
        _dep(alice, 1_000e6);
        uint256 sharesBefore = one.balanceOf(alice);
        CorbelOne.Swap memory s = _swap(abi.encodeCall(MockRouter.swapPull, (100e6, bob)), false, 0.04e18, bob);
        vm.prank(alice);
        uint256 out = one.spend(100e6, alice, s);
        assertEq(out, 0.04e18);
        assertEq(weth.balanceOf(bob), 0.04e18);
        assertLt(one.balanceOf(alice), sharesBefore);
        assertApproxEqAbs(one.maxWithdraw(alice), 900e6, 2);
        // the executor keeps nothing and no allowance
        assertEq(usdg.balanceOf(address(one.spender())), 0);
        assertEq(usdg.allowance(address(one.spender()), address(router)), 0);
    }

    function test_spendPayFirst() public {
        _dep(alice, 1_000e6);
        CorbelOne.Swap memory s = _swap(abi.encodeCall(MockRouter.swapHeld, (alice)), true, 1, alice);
        vm.prank(alice);
        uint256 out = one.spend(50e6, alice, s);
        assertEq(out, 0.02e18);
    }

    function test_spendRefundsUnusedInput() public {
        _dep(alice, 1_000e6);
        uint256 cash = usdg.balanceOf(alice);
        CorbelOne.Swap memory s = _swap(abi.encodeCall(MockRouter.swapHalf, (100e6, alice)), false, 1, alice);
        vm.prank(alice);
        one.spend(100e6, alice, s);
        assertEq(usdg.balanceOf(alice), cash + 50e6);
    }

    function test_spendGuards() public {
        _dep(alice, 1_000e6);
        // below minOut
        CorbelOne.Swap memory s = _swap(abi.encodeCall(MockRouter.swapPull, (100e6, bob)), false, 1e18, bob);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CorbelOneSpender.TooLittle.selector, 0.04e18, 1e18));
        one.spend(100e6, alice, s);
        // a target that tries to pull more than this spend
        s = _swap(abi.encodeCall(MockRouter.greedy, (address(one.spender()), 100e6)), false, 0, bob);
        vm.prank(alice);
        vm.expectRevert();
        one.spend(100e6, alice, s);
        // the asset, the vault, the lending vault and the executor are never targets
        address[4] memory bad = [address(usdg), address(one), address(lv), address(one.spender())];
        for (uint256 i; i < 4; i++) {
            s.target = bad[i];
            vm.prank(alice);
            vm.expectRevert(CorbelOne.BadTarget.selector);
            one.spend(1e6, alice, s);
        }
        // someone else's balance needs their approval
        s = _swap(abi.encodeCall(MockRouter.swapPull, (100e6, bob)), false, 0, bob);
        vm.prank(bob);
        vm.expectRevert(CorbelOne.Allowance.selector);
        one.spend(100e6, alice, s);
        // the executor only obeys its vault
        CorbelOneSpender sp = one.spender();
        vm.prank(eve);
        vm.expectRevert(CorbelOneSpender.NotOne.selector);
        sp.run(address(usdg), 1, s, eve);
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzz_roundTripNeverPaysMore(uint256 a, uint256 b, uint256 interest) public {
        a = bound(a, 1, 900_000e6);
        b = bound(b, 1, 900_000e6 - a + 1);
        interest = bound(interest, 0, 100_000e6);
        uint256 sa = _dep(alice, a);
        uint256 sb = _dep(bob, b);
        usdg.mint(address(lv), interest);
        uint256 total = a + b + interest;
        vm.prank(alice);
        uint256 ra = one.redeem(sa, alice, alice);
        uint256 rb;
        if (one.previewRedeem(sb) > 0) {
            vm.prank(bob);
            rb = one.redeem(sb, bob, bob);
        }
        assertLe(ra + rb, total, "never more than went in");
        // each gets at least its deposit back when interest is not negative (minus rounding)
        assertGe(ra + 2, a);
    }

    function testFuzz_withdrawExactAssets(uint256 a, uint256 w, uint256 interest) public {
        a = bound(a, 2, 900_000e6);
        interest = bound(interest, 0, 10_000e6);
        _dep(alice, a);
        _dep(bob, 1_000e6);
        usdg.mint(address(lv), interest);
        w = bound(w, 1, one.maxWithdraw(alice));
        uint256 cash = usdg.balanceOf(alice);
        uint256 valueBefore = one.maxWithdraw(alice);
        vm.prank(alice);
        one.withdraw(w, alice, alice);
        assertEq(usdg.balanceOf(alice), cash + w);
        assertLe(one.maxWithdraw(alice) + w, valueBefore + 1, "no value created");
    }
}

/// Random deposits, withdrawals, exits, spends and interest; the vault must always cover every holder.
contract OneHandler is Test {
    CorbelOne one;
    OneToken usdg;
    MockLendingVault lv;
    MockRouter router;
    address[3] users = [address(0x1001), address(0x1002), address(0x1003)];

    constructor(CorbelOne o, OneToken u, MockLendingVault l, MockRouter r) {
        (one, usdg, lv, router) = (o, u, l, r);
        for (uint256 i; i < 3; i++) {
            u.mint(users[i], 10_000_000e6);
            vm.prank(users[i]);
            u.approve(address(o), type(uint256).max);
        }
    }

    function deposit(uint256 u, uint256 a) external {
        address who = users[u % 3];
        a = bound(a, 1, 100_000e6);
        if (a > one.maxDeposit(who) || one.previewDeposit(a) == 0) return;
        vm.prank(who);
        one.deposit(a, who);
    }

    function redeem(uint256 u, uint256 s) external {
        address who = users[u % 3];
        uint256 bal = one.balanceOf(who);
        if (bal == 0) return;
        s = bound(s, 1, bal);
        if (one.previewRedeem(s) == 0) return;
        vm.prank(who);
        one.redeem(s, who, who);
    }

    function withdraw(uint256 u, uint256 a) external {
        address who = users[u % 3];
        uint256 m = one.maxWithdraw(who);
        if (m == 0) return;
        a = bound(a, 1, m);
        vm.prank(who);
        one.withdraw(a, who, who);
    }

    function exit(uint256 u, uint256 s) external {
        address who = users[u % 3];
        uint256 bal = one.balanceOf(who);
        if (bal == 0) return;
        s = bound(s, 1, bal);
        vm.prank(who);
        one.exitInKind(s, who, who);
    }

    function spend(uint256 u, uint256 a) external {
        address who = users[u % 3];
        uint256 m = one.maxWithdraw(who);
        if (m == 0) return;
        a = bound(a, 1, m);
        CorbelOne.Swap memory s = CorbelOne.Swap({
            target: address(router),
            payFirst: false,
            data: abi.encodeCall(MockRouter.swapPull, (a, who)),
            tokenOut: address(router.outToken()),
            minOut: 0,
            receiver: who
        });
        vm.prank(who);
        one.spend(a, who, s);
    }

    function interest(uint256 a) external {
        usdg.mint(address(lv), bound(a, 0, 10_000e6));
    }

    function donate(uint256 a) external {
        usdg.mint(address(one), bound(a, 0, 1_000e6));
    }
}

contract CorbelOneInvariantTest is Test {
    CorbelOne one;
    OneHandler h;
    address[3] users = [address(0x1001), address(0x1002), address(0x1003)];

    function setUp() public {
        OneToken usdg = new OneToken(6);
        OneToken weth = new OneToken(18);
        MockLendingVault lv = new MockLendingVault(usdg);
        one = new CorbelOne(address(usdg), address(lv), address(this), type(uint256).max);
        MockRouter r = new MockRouter(usdg, weth, 1e18);
        h = new OneHandler(one, usdg, lv, r);
        targetContract(address(h));
    }

    /// What all holders can redeem together never exceeds what the vault holds.
    function invariant_holdersAreCovered() public view {
        uint256 sum;
        for (uint256 i; i < 3; i++) sum += one.previewRedeem(one.balanceOf(users[i]));
        assertLe(sum, one.totalAssets());
    }

    /// Shares in circulation are exactly the holders' balances.
    function invariant_supplyIsHolders() public view {
        uint256 sum;
        for (uint256 i; i < 3; i++) sum += one.balanceOf(users[i]);
        assertEq(sum, one.totalSupply());
    }

    /// The executor never keeps anything between calls.
    function invariant_spenderEmpty() public view {
        assertEq(OneToken(one.asset()).balanceOf(address(one.spender())), 0);
    }
}
