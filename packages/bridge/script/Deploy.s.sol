// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {CorbelLockbox} from "../src/CorbelLockbox.sol";
import {CorbelRemote} from "../src/CorbelRemote.sol";

interface IFactory {
    function deploy(address[] calldata values, uint8 threshold) external returns (address);
}

/// Addresses on both chains, read from the chains themselves on 3 Dec 2026.
library Net {
    uint32 constant RH = 4663;
    uint32 constant EL = 99901;
    address constant CORBEL = 0xAA1f4De6b9f7cDf11FB8AA97ce163D35D731CdB1;
    address constant MB_RH = 0x3a867fCfFeC2B790970eeBDC9023E75B0a172aa7;
    address constant MB_EL = 0x7f50C5776722630a0024fAE05fDe8b47571D7B39;
    // each chain's merkle tree hook: the only dispatch hook, no delivery fee (our relayer delivers)
    address constant MERKLE_RH = 0xF16E63B42Df7f2676B373979120BBf7e6298F473;
    address constant MERKLE_EL = 0xaE7BCf37D4541d3CFc46c1459829c1246E11aE08;
    // factories already deployed by the network, same address on both chains
    address constant AGG_F = 0x8F7454AC98228f3504Bb91eA3D8Adafe6406110A;
    address constant MID_F = 0x8b83fefd896fAa52057798f6426E9f0B080FCCcE;
    uint256 constant DEST_GAS = 120_000; // delivery measured at ~56k on each side
    uint256 constant DELAY = 48 hours;
    uint256 constant MIN = 25_000e18; // least one transfer may carry, about $1 at the 3 Dec 2026 price

    /// Verification for one side: the network's validators for messages from the other chain AND our validator.
    function ism(bool rh, address ours) internal returns (address) {
        (address[] memory net, uint8 t) = rh ? fromEl() : fromRh();
        address[] memory o = new address[](1);
        o[0] = ours;
        address[] memory m = new address[](2);
        (m[0], m[1]) = (IFactory(MID_F).deploy(net, t), IFactory(MID_F).deploy(o, 1));
        return IFactory(AGG_F).deploy(m, 2);
    }

    /// 48h timelock: the multisig proposes and executes, nobody administers it but itself.
    function timelock(address safe) internal returns (TimelockController) {
        address[] memory p = new address[](1);
        p[0] = safe;
        return new TimelockController(DELAY, p, p, address(0));
    }

    /// The network's validators that sign messages FROM Robinhood Chain (checked by Elysium), 3 of 4.
    function fromRh() internal pure returns (address[] memory v, uint8 t) {
        v = new address[](4);
        (v[0], v[1], v[2], v[3]) = (
            0x4f977A59fDc2D9e39f6D780A84D5b4aDD1495a36,
            0xa2AdC5fB1ECdBB65a4FfDc92A6FB6210a5181eee,
            0xA5962eFA3ec138Bf7CA8f7fDe86b7ee32E24bf03,
            0xc9eC22da8648563A42882dfE3dCFc004e2D1E842
        );
        t = 3;
    }

    /// The network's validators that sign messages FROM Elysium (checked by Robinhood Chain), 2 of 3.
    function fromEl() internal pure returns (address[] memory v, uint8 t) {
        v = new address[](3);
        (v[0], v[1], v[2]) = (
            0x49ED767E8e971Cf77413E3114f8de0b3c34205f9,
            0x4f977A59fDc2D9e39f6D780A84D5b4aDD1495a36,
            0xA5962eFA3ec138Bf7CA8f7fDe86b7ee32E24bf03
        );
        t = 2;
    }
}

/**
 * Step 1, run once on each chain: verification (network validators AND ours), the 48h timelock, the token
 * contract. The deployer is the owner only until step 2 on both chains.
 *
 * Env: SIDE (rh | el), SAFE (multisig: timelock proposer and executor, guardian), OUR_VALIDATOR (address of the key
 * our validator signs with), CAP (inbound limit per 24h, whole CORBEL).
 */
contract Step1 is Script {
    function run() external {
        bool rh = keccak256(bytes(vm.envString("SIDE"))) == keccak256("rh");
        address safe = vm.envAddress("SAFE");
        address ours = vm.envAddress("OUR_VALIDATOR");
        uint256 cap = vm.envUint("CAP") * 1e18;
        require(safe.code.length > 0, "SAFE must be a deployed multisig");

        vm.startBroadcast();
        address ism = Net.ism(rh, ours);
        TimelockController tl = Net.timelock(safe);

        address token = rh
            ? address(new CorbelLockbox(Net.CORBEL, Net.MB_RH, Net.EL, ism, Net.MERKLE_RH, msg.sender, safe, cap))
            : address(new CorbelRemote("Corbel", "CORBEL", Net.MB_EL, Net.RH, ism, Net.MERKLE_EL, msg.sender, safe, cap));
        vm.stopBroadcast();

        console2.log("ism", ism);
        console2.log("timelock", address(tl));
        console2.log(rh ? "lockbox" : "remote", token);
    }
}

/**
 * Step 2, run on each chain once both step-1 addresses exist: enrol the other side, set delivery gas and the
 * minimum transfer, hand the contract to the timelock. After this the deployer has no power over anything.
 *
 * Env: SIDE, TOKEN (this chain's contract), PEER (the other chain's contract), TIMELOCK (this chain's).
 */
contract Step2 is Script {
    using TypeCasts for address;

    function run() external {
        bool rh = keccak256(bytes(vm.envString("SIDE"))) == keccak256("rh");
        CorbelLockbox t = CorbelLockbox(vm.envAddress("TOKEN")); // both contracts share these functions
        address peer = vm.envAddress("PEER");
        address tl = vm.envAddress("TIMELOCK");
        uint32 other = rh ? Net.EL : Net.RH;

        vm.startBroadcast();
        t.enrollRemoteRouter(other, peer.addressToBytes32());
        t.setDestinationGas(other, Net.DEST_GAS);
        t.setMinAmount(Net.MIN);
        t.transferOwnership(tl);
        vm.stopBroadcast();
    }
}
