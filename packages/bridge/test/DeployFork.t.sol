// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {CorbelLockbox} from "../src/CorbelLockbox.sol";
import {CorbelRemote} from "../src/CorbelRemote.sol";
import {Net} from "../script/Deploy.s.sol";
import {CheckLib} from "../script/Check.s.sol";

/// The deploy sequence of script/Deploy.s.sol on copies of both live chains, with the network's own ISM factories
/// and validator lists, then every setting checked by script/Check.s.sol. Also: the deployer keeps no power.
contract DeployForkTest is Test {
    using TypeCasts for address;

    address deployer = address(0xDE9107);
    address ours = address(0x0C0BE1);
    uint256 cap = 49_000_000e18;
    address safeRh;
    address safeEl;

    function _side(bool rh, address safe) internal returns (address token, address tl) {
        vm.startPrank(deployer);
        address ism = Net.ism(rh, ours);
        tl = address(Net.timelock(safe));
        token = rh
            ? address(new CorbelLockbox(Net.CORBEL, Net.MB_RH, Net.EL, ism, Net.MERKLE_RH, deployer, safe, cap))
            : address(new CorbelRemote("Corbel", "CORBEL", Net.MB_EL, Net.RH, ism, Net.MERKLE_EL, deployer, safe, cap));
        vm.stopPrank();
    }

    function _step2(address token, uint32 other, address peer, address tl) internal {
        vm.startPrank(deployer);
        CorbelLockbox(token).enrollRemoteRouter(other, peer.addressToBytes32());
        CorbelLockbox(token).setDestinationGas(other, Net.DEST_GAS);
        CorbelLockbox(token).setMinAmount(Net.MIN);
        CorbelLockbox(token).transferOwnership(tl);
        vm.stopPrank();
    }

    function test_deployAndCheckBothSides() public {
        uint256 rhFork = vm.createFork("http://127.0.0.1:8550");
        uint256 elFork = vm.createFork("http://127.0.0.1:8548");
        safeRh = Net.MB_RH; // any deployed contract stands in for the multisig here
        safeEl = Net.MB_EL;

        vm.selectFork(rhFork);
        (address box, address tlRh) = _side(true, safeRh);
        vm.selectFork(elFork);
        (address rem, address tlEl) = _side(false, safeEl);
        _step2(rem, Net.RH, box, tlEl);
        vm.selectFork(rhFork);
        _step2(box, Net.EL, rem, tlRh);

        CheckLib.check(true, box, tlRh, safeRh, rem, ours, cap);
        vm.selectFork(elFork);
        CheckLib.check(false, rem, tlEl, safeEl, box, ours, cap);

        // the deployer can do nothing any more
        vm.startPrank(deployer);
        vm.expectRevert("Ownable: caller is not the owner");
        CorbelRemote(rem).enrollRemoteRouter(Net.RH, bytes32(uint256(1)));
        vm.expectRevert();
        CorbelRemote(rem).pause();
        vm.stopPrank();
    }

    function test_checkCatchesAWrongSetting() public {
        uint256 elFork = vm.createFork("http://127.0.0.1:8548");
        vm.selectFork(elFork);
        (address rem, address tl) = _side(false, Net.MB_EL);
        _step2(rem, Net.RH, address(0xB0C5), tl);
        vm.expectRevert(bytes("remote router"));
        this.checkExt(rem, tl, address(0xBAD));
    }

    function checkExt(address rem, address tl, address peer) external view {
        CheckLib.check(false, rem, tl, Net.MB_EL, peer, ours, cap);
    }
}
