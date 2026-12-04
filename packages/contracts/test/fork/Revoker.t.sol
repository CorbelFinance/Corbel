// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base} from "../Base.sol";
import {CorbelRevoker, IPermit2Lockdown} from "../../src/CorbelRevoker.sol";
import {IERC20Min} from "../../src/interfaces/External.sol";

interface IAllow {
    function allowance(address, address) external view returns (uint256);
}

/// Robinhood Chain fork, Prague rules: a wallet delegates to CorbelRevoker (EIP-7702) and its guardian revokes. Run with --evm-version prague.
contract RevokerForkTest is Base {
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    uint256 constant PK = 0xA11CE5;
    address wallet;
    address drainer = address(0xD8A1);
    address guard = address(0x6A8D);
    CorbelRevoker impl;

    function setUp() public {
        impl = new CorbelRevoker();
        wallet = vm.addr(PK);
        vm.startPrank(wallet);
        IERC20Min(USDG).approve(drainer, type(uint256).max);
        IERC20Min(WETH).approve(drainer, 5 ether);
        vm.stopPrank();
        (bool s, ) = address(vm).call(abi.encodeWithSignature("signAndAttachDelegation(address,uint256)", address(impl), PK));
        require(s, "delegation");
        ok(wallet.code.length > 0, "delegated");
    }

    function _one(address a) internal pure returns (address[] memory x) {
        x = new address[](1);
        x[0] = a;
    }

    function _none() internal pure returns (address[] memory x) {}

    function _arm() internal {
        vm.prank(wallet);
        CorbelRevoker(payable(wallet)).setGuardian(guard);
        eq(CorbelRevoker(payable(wallet)).guardian(), guard, "guardian set");
    }

    function test_guardian_revokes_everything_named() public {
        _arm();
        address[] memory tokens = new address[](2);
        tokens[0] = USDG;
        tokens[1] = WETH;
        address[] memory spenders = new address[](2);
        spenders[0] = drainer;
        spenders[1] = drainer;
        IPermit2Lockdown.TokenSpenderPair[] memory p2 = new IPermit2Lockdown.TokenSpenderPair[](0);
        vm.prank(guard);
        CorbelRevoker(payable(wallet)).revoke(tokens, spenders, _none(), _none(), p2);
        eq(IAllow(USDG).allowance(wallet, drainer), 0, "usdg revoked");
        eq(IAllow(WETH).allowance(wallet, drainer), 0, "weth revoked");
    }

    function test_strangers_cannot_revoke_and_guardian_cannot_rename() public {
        _arm();
        IPermit2Lockdown.TokenSpenderPair[] memory p2 = new IPermit2Lockdown.TokenSpenderPair[](0);
        vm.prank(drainer);
        vm.expectRevert(abi.encodeWithSelector(CorbelRevoker.NotGuardian.selector));
        CorbelRevoker(payable(wallet)).revoke(_one(USDG), _one(drainer), _none(), _none(), p2);
        vm.prank(guard);
        vm.expectRevert(abi.encodeWithSelector(CorbelRevoker.NotWallet.selector));
        CorbelRevoker(payable(wallet)).setGuardian(drainer);
        eq(IAllow(USDG).allowance(wallet, drainer), type(uint256).max, "untouched");
    }

    function test_no_guardian_no_revoke() public {
        IPermit2Lockdown.TokenSpenderPair[] memory p2 = new IPermit2Lockdown.TokenSpenderPair[](0);
        vm.prank(guard);
        vm.expectRevert(abi.encodeWithSelector(CorbelRevoker.NotGuardian.selector));
        CorbelRevoker(payable(wallet)).revoke(_one(USDG), _one(drainer), _none(), _none(), p2);
    }

    function test_wallet_still_receives_eth_and_keeps_its_coins() public {
        _arm();
        uint256 before = wallet.balance;
        vm.deal(address(this), 1 ether);
        (bool s, ) = wallet.call{value: 0.1 ether}("");
        ok(s, "eth in");
        eq(wallet.balance - before, 0.1 ether, "received");
        // the guardian has no way to move coins: the contract has no such function
        vm.prank(guard);
        (bool t, ) = wallet.call(abi.encodeWithSignature("transfer(address,uint256)", guard, 1));
        ok(!t, "no transfer function");
    }

    function test_permit2_lockdown_runs() public {
        _arm();
        IPermit2Lockdown.TokenSpenderPair[] memory p2 = new IPermit2Lockdown.TokenSpenderPair[](1);
        p2[0] = IPermit2Lockdown.TokenSpenderPair(USDG, drainer);
        address p = CorbelRevoker(payable(wallet)).PERMIT2();
        vm.prank(wallet);
        (bool set, ) = p.call(abi.encodeWithSignature("approve(address,address,uint160,uint48)", USDG, drainer, uint160(1e12), uint48(block.timestamp + 30 days)));
        ok(set, "permit2 allowance set");
        (, bytes memory r0) = p.staticcall(abi.encodeWithSignature("allowance(address,address,address)", wallet, USDG, drainer));
        (uint160 before, , ) = abi.decode(r0, (uint160, uint48, uint48));
        eq(before, 1e12, "allowance there before");
        vm.prank(guard);
        CorbelRevoker(payable(wallet)).revoke(_none(), _none(), _none(), _none(), p2);
        // Permit2 allowance(owner, token, spender) → (amount, expiration, nonce): zero after lockdown
        (bool s, bytes memory r) = CorbelRevoker(payable(wallet)).PERMIT2().staticcall(abi.encodeWithSignature("allowance(address,address,address)", wallet, USDG, drainer));
        ok(s, "permit2 present");
        (uint160 amount, , ) = abi.decode(r, (uint160, uint48, uint48));
        eq(amount, 0, "locked down");
    }
}
