// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TestIsm} from "@hyperlane/test/TestIsm.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {Base} from "../Corbel.t.sol";
import {CorbelGuard} from "../../src/CorbelGuard.sol";
import {CorbelLockbox} from "../../src/CorbelLockbox.sol";
import {CorbelRemote} from "../../src/CorbelRemote.sol";

/// Failure cases the bridge must never allow, each shown not to happen.
contract PropertiesTest is Base {
    using TypeCasts for address;

    function setUp() public {
        _deploy(address(new TestIsm()), address(new TestIsm()));
    }

    /// 1. A huge limit cannot be set, and the limiter math stays safe at the largest allowed one, for years.
    function test_fixed_noHugeCapacity() public {
        vm.startPrank(owner);
        vm.expectRevert(CorbelGuard.OverMaxCapacity.selector);
        rem.setCapacity(type(uint256).max);
        rem.setCapacity(rem.MAX_CAPACITY());
        vm.stopPrank();
        vm.warp(block.timestamp + 3650 days);
        assertEq(rem.available(), rem.MAX_CAPACITY());
        _toEl(1e18);
        vm.prank(guardian);
        rem.lowerCapacity(CAP); // still adjustable
    }

    /// 2. A transfer bigger than one delivery can carry is refused before anything moves.
    function test_fixed_oversizeRefusedAtSource() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CorbelGuard.OverTransferMax.selector, CAP + 1, CAP));
        box.transferRemote(EL, alice.addressToBytes32(), CAP + 1);
        assertEq(corbel.balanceOf(address(box)), 0);
    }

    /// 2b. Lowering the limit holds a bigger in-flight transfer, which is delivered once the owner restores it.
    function test_fixed_heldTransferDeliveredAfterRestore() public {
        vm.prank(alice);
        box.transferRemote(EL, alice.addressToBytes32(), 10_000_000e18);
        vm.prank(guardian);
        rem.lowerCapacity(1_000_000e18);
        vm.expectRevert(abi.encodeWithSelector(CorbelGuard.InboundLimit.selector, 10_000_000e18, 1_000_000e18));
        mbEl.processNextInboundMessage();
        vm.prank(owner);
        rem.setCapacity(CAP);
        vm.warp(block.timestamp + 1 days);
        mbEl.processInboundMessage(0);
        assertEq(rem.balanceOf(alice), 10_000_000e18);
    }

    /// 3. Empty or malformed recipients are refused before anything moves.
    function test_fixed_badRecipientRefused() public {
        vm.startPrank(alice);
        vm.expectRevert(CorbelGuard.BadRecipient.selector);
        box.transferRemote(EL, bytes32(0), 5e18);
        vm.expectRevert(CorbelGuard.BadRecipient.selector);
        box.transferRemote(EL, bytes32(uint256(1) << 160), 5e18);
        vm.stopPrank();
        _toEl(10e18);
        vm.prank(alice);
        vm.expectRevert(CorbelGuard.BadRecipient.selector);
        rem.transferRemote(RH, bytes32(uint256(1) << 160), 3e18);
        assertEq(rem.balanceOf(alice), 10e18);
    }

    /// 5. Ownership cannot be renounced, so a pause can always be lifted.
    function test_fixed_cannotRenounce() public {
        vm.prank(owner);
        vm.expectRevert(CorbelGuard.CannotRenounce.selector);
        box.renounceOwnership();
        vm.prank(owner);
        vm.expectRevert(CorbelGuard.CannotRenounce.selector);
        rem.renounceOwnership();
    }

    /// 6. Verification can never be empty at deploy.
    function test_fixed_needsIsm() public {
        vm.expectRevert(CorbelRemote.NoIsm.selector);
        new CorbelRemote("Corbel", "CORBEL", address(mbEl), RH, address(0), address(mbEl), owner, guardian, CAP);
        vm.expectRevert(CorbelLockbox.NoIsm.selector);
        new CorbelLockbox(address(corbel), address(mbRh), EL, address(0), address(mbRh), owner, guardian, CAP);
    }

    /// 7. The dispatch hook is fixed at deploy, no second chain.
    function test_fixed_noHookNoSecondChain() public {
        vm.startPrank(owner);
        vm.expectRevert(CorbelRemote.Fixed.selector);
        rem.setHook(address(this));
        vm.expectRevert(CorbelRemote.WrongDomain.selector);
        rem.enrollRemoteRouter(1, bytes32(uint256(1)));
        uint32[] memory d = new uint32[](1);
        bytes32[] memory r = new bytes32[](1);
        vm.expectRevert(CorbelRemote.Fixed.selector);
        rem.enrollRemoteRouters(d, r);
        vm.expectRevert(CorbelLockbox.WrongDomain.selector);
        box.enrollRemoteRouter(1, bytes32(uint256(1)));
        vm.stopPrank();
        assertEq(rem.decimals(), 18);
    }

    /// 4. (design trade-off, kept) anyone can use up the shared window by round-tripping; it refills over 24h.
    function test_known_limitCanBeFilled() public {
        _toEl(CAP);
        assertEq(rem.available(), 0);
        vm.warp(block.timestamp + 12 hours);
        assertEq(rem.available(), CAP / 2);
    }
}
