// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {Net} from "./Deploy.s.sol";

interface IBridge {
    function owner() external view returns (address);
    function guardian() external view returns (address);
    function paused() external view returns (bool);
    function capacity() external view returns (uint256);
    function minAmount() external view returns (uint256);
    function routers(uint32) external view returns (bytes32);
    function domains() external view returns (uint32[] memory);
    function interchainSecurityModule() external view returns (address);
    function hook() external view returns (address);
    function feeRecipient() external view returns (address);
    function feeHook() external view returns (address);
    function destinationGas(uint32) external view returns (uint256);
    function mailbox() external view returns (address);
    function token() external view returns (address);
    function totalSupply() external view returns (uint256);
}

interface IAgg {
    function modulesAndThreshold(bytes calldata) external view returns (address[] memory, uint8);
}

interface IMulti {
    function validatorsAndThreshold(bytes calldata) external view returns (address[] memory, uint8);
}

/// Every setting a deployed side must have. Reverts on the first one that differs.
library CheckLib {
    using TypeCasts for address;

    function check(bool rh, address token, address tl, address safe, address peer, address ours, uint256 cap) internal view {
        _control(token, tl, safe);
        _wiring(rh, token, peer, cap);
        _verification(rh, token, ours);
    }

    /// Who controls it: the timelock owns it, the multisig guards it, nobody administers the timelock.
    function _control(address token, address tl, address safe) private view {
        IBridge b = IBridge(token);
        require(b.owner() == tl, "owner is not the timelock");
        require(b.guardian() == safe, "guardian is not the multisig");
        TimelockController t = TimelockController(payable(tl));
        require(t.getMinDelay() == Net.DELAY, "timelock delay");
        require(t.hasRole(t.PROPOSER_ROLE(), safe) && t.hasRole(t.EXECUTOR_ROLE(), safe), "timelock roles");
        require(!t.hasRole(t.TIMELOCK_ADMIN_ROLE(), safe) && !t.hasRole(t.TIMELOCK_ADMIN_ROLE(), msg.sender), "timelock has an admin");
        require(t.hasRole(t.TIMELOCK_ADMIN_ROLE(), tl), "timelock must administer itself");
    }

    /// What it talks to, and its limits.
    function _wiring(bool rh, address token, address peer, uint256 cap) private view {
        IBridge b = IBridge(token);
        uint32 other = rh ? Net.EL : Net.RH;
        require(b.mailbox() == (rh ? Net.MB_RH : Net.MB_EL), "mailbox");
        uint32[] memory d = b.domains();
        require(d.length == 1 && d[0] == other, "exactly one remote");
        require(b.routers(other) == peer.addressToBytes32(), "remote router");
        require(b.destinationGas(other) == Net.DEST_GAS, "destination gas");
        require(b.hook() == (rh ? Net.MERKLE_RH : Net.MERKLE_EL), "hook must be the merkle tree hook");
        require(b.feeRecipient() == address(0) && b.feeHook() == address(0), "a fee is set");
        if (rh) require(b.token() == Net.CORBEL, "locked token");
        require(!b.paused(), "paused");
        require(b.capacity() == cap, "capacity");
        require(b.minAmount() == Net.MIN, "minimum transfer");
    }

    /// Verification: the network's validators AND ours, nothing else.
    function _verification(bool rh, address token, address ours) private view {
        (address[] memory mods, uint8 th) = IAgg(IBridge(token).interchainSecurityModule()).modulesAndThreshold("");
        require(mods.length == 2 && th == 2, "aggregation must need both");
        (address[] memory nv, uint8 nt) = IMulti(mods[0]).validatorsAndThreshold("");
        (address[] memory ev, uint8 et) = rh ? Net.fromEl() : Net.fromRh();
        require(nt == et && nv.length == ev.length, "network threshold");
        for (uint256 i; i < nv.length; i++) require(nv[i] == ev[i], "network validator");
        (address[] memory ov, uint8 ot) = IMulti(mods[1]).validatorsAndThreshold("");
        require(ot == 1 && ov.length == 1 && ov[0] == ours, "our validator");
    }
}

/// Env: SIDE, TOKEN, TIMELOCK, SAFE, PEER, OUR_VALIDATOR, CAP (whole CORBEL).
contract Check is Script {
    function run() external view {
        bool rh = keccak256(bytes(vm.envString("SIDE"))) == keccak256("rh");
        CheckLib.check(
            rh,
            vm.envAddress("TOKEN"),
            vm.envAddress("TIMELOCK"),
            vm.envAddress("SAFE"),
            vm.envAddress("PEER"),
            vm.envAddress("OUR_VALIDATOR"),
            vm.envUint("CAP") * 1e18
        );
        console2.log("all settings as intended");
    }
}
