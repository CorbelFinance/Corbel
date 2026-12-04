// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelShield} from "../../src/wallet/CorbelShield.sol";
import {CorbelRevoker, IPermit2Lockdown} from "../../src/wallet/CorbelRevoker.sol";
import {MockToken, MockNFT} from "./utils/Mocks.sol";

/// A contract that takes whatever it is approved for, the way a drainer does.
contract Drainer {
    function take(MockToken t, address from) external {
        t.transferFrom(from, address(this), t.balanceOf(from));
    }
}

/// The wallet's code is set to CorbelShield's (what an EIP-7702 delegation does).
contract CorbelShieldTest is Test {
    uint256 constant PK = 0x5A1E;
    address wallet;
    address guard = address(0x6A8D);
    address shop = address(0x5409);
    address friend = address(0xF12);
    MockToken usd;
    MockNFT nft;
    Drainer drainer;
    CorbelShield w;

    function setUp() public {
        vm.warp(1_800_000_000);
        wallet = vm.addr(PK);
        usd = new MockToken("USD");
        nft = new MockNFT();
        drainer = new Drainer();
        usd.mint(wallet, 1000e18);
        vm.deal(wallet, 10 ether);
        vm.etch(wallet, address(new CorbelShield()).code);
        w = CorbelShield(payable(wallet));
        vm.startPrank(wallet);
        w.setGuardian(guard);
        w.watch(address(usd), 100e18, 150e18);
        w.watch(address(0), 1 ether, 2 ether);
        vm.stopPrank();
    }

    function _call(address to, uint256 value, bytes memory data) internal pure returns (CorbelShield.Call[] memory c) {
        c = new CorbelShield.Call[](1);
        c[0] = CorbelShield.Call(to, value, data);
    }

    function _exec(CorbelShield.Call[] memory c) internal {
        vm.prank(wallet);
        w.execute(c);
    }

    function test_slot_is_the_namespaced_one() public pure {
        bytes32 s = keccak256(abi.encode(uint256(keccak256("corbel.shield")) - 1)) & ~bytes32(uint256(0xff));
        assertEq(s, 0x5c362fb2b9901d60683a1789544a8f1a6954e4fc1c15e6d4abdbae92a3b8ac00);
    }

    function test_spend_within_caps() public {
        _exec(_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 60e18))));
        assertEq(usd.balanceOf(friend), 60e18);
        assertEq(w.spentToday(address(usd)), 60e18);
        _exec(_call(friend, 0.5 ether, ""));
        assertEq(friend.balance, 0.5 ether);
    }

    function test_over_the_tx_cap_is_undone() public {
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.Drain.selector, address(usd), 101e18));
        w.execute(_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 101e18))));
        assertEq(usd.balanceOf(wallet), 1000e18, "nothing left");
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.Drain.selector, address(0), 1.5 ether));
        w.execute(_call(friend, 1.5 ether, ""));
    }

    function test_day_cap_adds_up_and_resets() public {
        _exec(_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 100e18))));
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.Drain.selector, address(usd), 60e18));
        w.execute(_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 60e18))));
        _exec(_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 50e18))));
        vm.warp(block.timestamp + 1 days);
        _exec(_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 100e18))));
        assertEq(usd.balanceOf(friend), 250e18);
    }

    function test_approval_to_a_stranger_refused() public {
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.NotTrusted.selector, address(drainer)));
        w.execute(_call(address(usd), 0, abi.encodeCall(MockToken.approve, (address(drainer), type(uint256).max))));
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.NotTrusted.selector, address(drainer)));
        w.execute(_call(address(usd), 0, abi.encodeCall(MockToken.increaseAllowance, (address(drainer), 1))));
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.NotTrusted.selector, address(drainer)));
        w.execute(_call(address(nft), 0, abi.encodeCall(MockNFT.setApprovalForAll, (address(drainer), true))));
        address p2 = w.PERMIT2();
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.NotTrusted.selector, address(drainer)));
        w.execute(_call(p2, 0, abi.encodeWithSelector(0x87517c45, address(usd), address(drainer), uint160(1), uint48(1))));
    }

    function test_revokes_and_operator_off_always_pass() public {
        _exec(_call(address(usd), 0, abi.encodeCall(MockToken.approve, (address(drainer), 0))));
        _exec(_call(address(nft), 0, abi.encodeCall(MockNFT.setApprovalForAll, (address(drainer), false))));
    }

    /// approve(x, 0) on an NFT gives token id 0 away: treated as a grant
    function test_nft_zero_approval_is_a_grant() public {
        nft.mint(wallet, 0);
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.NotTrusted.selector, address(drainer)));
        w.execute(_call(address(nft), 0, abi.encodeCall(MockNFT.approve, (address(drainer), 0))));
    }

    function test_trust_waits_a_day() public {
        vm.prank(wallet);
        w.trust(shop);
        assertFalse(w.isTrusted(shop));
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.NotTrusted.selector, shop));
        w.execute(_call(address(usd), 0, abi.encodeCall(MockToken.approve, (shop, 50e18))));
        vm.warp(block.timestamp + 1 days);
        _exec(_call(address(usd), 0, abi.encodeCall(MockToken.approve, (shop, 50e18))));
        assertEq(usd.allowance(wallet, shop), 50e18);
        vm.prank(guard);
        w.untrust(shop);
        assertFalse(w.isTrusted(shop));
    }

    function test_drainer_through_an_approval_is_capped() public {
        vm.prank(wallet);
        w.trust(address(drainer));
        vm.warp(block.timestamp + 1 days);
        CorbelShield.Call[] memory c = new CorbelShield.Call[](2);
        c[0] = CorbelShield.Call(address(usd), 0, abi.encodeCall(MockToken.approve, (address(drainer), type(uint256).max)));
        c[1] = CorbelShield.Call(address(drainer), 0, abi.encodeCall(Drainer.take, (usd, wallet)));
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.Drain.selector, address(usd), 1000e18));
        w.execute(c);
        assertEq(usd.balanceOf(wallet), 1000e18);
    }

    function test_raise_waits_lower_is_instant_guardian_cancels() public {
        vm.prank(wallet);
        w.watch(address(usd), 50e18, 50e18);
        (CorbelShield.Cap memory cap,,) = w.capOf(address(usd));
        assertEq(cap.perTx, 50e18, "lower at once");
        vm.prank(wallet);
        w.watch(address(usd), 500e18, 500e18);
        (cap,,) = w.capOf(address(usd));
        assertEq(cap.perTx, 50e18, "higher waits");
        vm.expectRevert(CorbelShield.NotReady.selector);
        w.applyRaise(address(usd));
        vm.warp(block.timestamp + 1 days);
        w.applyRaise(address(usd));
        (cap,,) = w.capOf(address(usd));
        assertEq(cap.perTx, 500e18, "applied after a day");
        vm.prank(wallet);
        w.watch(address(usd), 900e18, 900e18);
        vm.prank(guard);
        w.cancelRaise(address(usd));
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(CorbelShield.NotReady.selector);
        w.applyRaise(address(usd));
    }

    function test_only_the_wallet_loosens() public {
        vm.startPrank(guard);
        vm.expectRevert(CorbelRevoker.NotWallet.selector);
        w.execute(_call(friend, 0, ""));
        vm.expectRevert(CorbelRevoker.NotWallet.selector);
        w.watch(address(usd), 1e30, 1e30);
        vm.expectRevert(CorbelRevoker.NotWallet.selector);
        w.trust(guard);
        vm.expectRevert(CorbelRevoker.NotWallet.selector);
        w.openSignatures();
        vm.expectRevert(CorbelRevoker.NotWallet.selector);
        w.allowHash(bytes32(uint256(1)), true);
        vm.stopPrank();
        vm.prank(friend);
        vm.expectRevert(CorbelRevoker.NotGuardian.selector);
        w.closeSignatures();
    }

    function test_no_calls_into_itself() public {
        vm.prank(wallet);
        vm.expectRevert(CorbelShield.SelfCall.selector);
        w.execute(_call(wallet, 0, abi.encodeCall(CorbelShield.trust, (friend))));
    }

    function test_failed_call_undoes_all() public {
        CorbelShield.Call[] memory c = new CorbelShield.Call[](2);
        c[0] = CorbelShield.Call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 1e18)));
        c[1] = CorbelShield.Call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 1e30)));
        vm.prank(wallet);
        vm.expectRevert();
        w.execute(c);
        assertEq(usd.balanceOf(friend), 0);
    }

    function test_signatures_closed_until_allowed() public {
        bytes32 h = keccak256("a permit a drainer asked for");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, h);
        bytes memory sig = abi.encodePacked(r, s, v);
        assertEq(w.isValidSignature(h, sig), bytes4(0xffffffff), "closed by default");
        vm.prank(wallet);
        w.allowHash(h, true);
        assertEq(w.isValidSignature(h, sig), bytes4(0x1626ba7e), "allowed one");
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(0xBAD, h);
        assertEq(w.isValidSignature(h, abi.encodePacked(r2, s2, v2)), bytes4(0xffffffff), "other key");
        bytes32 h2 = keccak256("another");
        (v, r, s) = vm.sign(PK, h2);
        vm.prank(wallet);
        w.openSignatures();
        assertEq(w.isValidSignature(h2, abi.encodePacked(r, s, v)), bytes4(0xffffffff), "open waits");
        vm.warp(block.timestamp + 1 days);
        assertEq(w.isValidSignature(h2, abi.encodePacked(r, s, v)), bytes4(0x1626ba7e), "open after a day");
        vm.prank(guard);
        w.closeSignatures();
        assertEq(w.isValidSignature(h2, abi.encodePacked(r, s, v)), bytes4(0xffffffff), "guardian closed");
    }

    function test_still_a_revoker() public {
        vm.prank(wallet);
        usd.approve(address(drainer), 5); // signed directly, outside the shield
        address[] memory t = new address[](1);
        t[0] = address(usd);
        address[] memory sp = new address[](1);
        sp[0] = address(drainer);
        address[] memory none;
        IPermit2Lockdown.TokenSpenderPair[] memory p;
        vm.prank(guard);
        w.revoke(t, sp, none, none, p);
        assertEq(usd.allowance(wallet, address(drainer)), 0);
    }

    function test_watch_limit() public {
        vm.startPrank(wallet);
        for (uint160 i = 1; i <= 14; i++) w.watch(address(i + 1000), 1, 1);
        vm.expectRevert(CorbelShield.TooMany.selector);
        w.watch(address(9999), 1, 1);
        vm.stopPrank();
    }

    function testFuzz_outflow_vs_caps(uint256 a, uint256 b) public {
        a = bound(a, 0, 1000e18);
        b = bound(b, 0, 1000e18);
        vm.prank(wallet);
        (bool ok1,) = address(w).call(abi.encodeCall(CorbelShield.execute, (_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, a))))));
        assertEq(ok1, a <= 100e18, "per tx cap decides the first");
        uint256 spent = ok1 ? a : 0;
        vm.prank(wallet);
        (bool ok2,) = address(w).call(abi.encodeCall(CorbelShield.execute, (_call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, b))))));
        assertEq(ok2, b <= 100e18 && spent + b <= 150e18, "both caps decide the second");
        assertLe(1000e18 - usd.balanceOf(wallet), 150e18, "never more than a day's cap");
    }

    /// gas of the main calls as they run from the wallet (the gas report cannot see code set on a wallet address)
    function test_gas_of_main_calls() public {
        CorbelShield.Call[] memory c = _call(address(usd), 0, abi.encodeCall(MockToken.transfer, (friend, 1e18)));
        vm.prank(wallet);
        uint256 g = gasleft();
        w.execute(c);
        emit log_named_uint("execute, one transfer, two coins watched", g - gasleft());
        bytes32 h = keccak256("x");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, h);
        bytes memory sig = abi.encodePacked(r, s, v);
        g = gasleft();
        w.isValidSignature(h, sig);
        emit log_named_uint("isValidSignature", g - gasleft());
        vm.prank(wallet);
        g = gasleft();
        w.trust(shop);
        emit log_named_uint("trust", g - gasleft());
        address[] memory t = new address[](1);
        t[0] = address(usd);
        address[] memory sp = new address[](1);
        sp[0] = address(drainer);
        address[] memory none;
        IPermit2Lockdown.TokenSpenderPair[] memory p;
        vm.prank(guard);
        g = gasleft();
        w.revoke(t, sp, none, none, p);
        emit log_named_uint("guardian revoke, one ERC-20", g - gasleft());
    }
}
