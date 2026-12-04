// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TestIsm} from "@hyperlane/test/TestIsm.sol";
import {TestPostDispatchHook} from "@hyperlane/test/TestPostDispatchHook.sol";

import {Test, Vm} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {CheckpointLib} from "@hyperlane/libs/CheckpointLib.sol";
import {MockMailbox} from "@hyperlane/mock/MockMailbox.sol";
import {Base} from "./Corbel.t.sol";
import {CorbelLockbox} from "../src/CorbelLockbox.sol";
import {CorbelRemote} from "../src/CorbelRemote.sol";

interface IMerkle {
    function count() external view returns (uint32);
}

contract FeeToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {
        _mint(msg.sender, 1e30);
    }

    function _transfer(address f, address t, uint256 a) internal override {
        super._transfer(f, address(0xdead), a / 100);
        super._transfer(f, t, a - a / 100);
    }
}

/// A token that takes a cut on transfer would let the other side mint more than is locked: refused.
contract FeeOnTransferTest is Test {
    using TypeCasts for address;

    function test_feeOnTransferRefused() public {
        MockMailbox mb = new MockMailbox(4663);
        mb.addRemoteMailbox(99901, new MockMailbox(99901));
        FeeToken t = new FeeToken();
        CorbelLockbox box = new CorbelLockbox(address(t), address(mb), 99901, address(new TestIsm()), address(new TestPostDispatchHook()), address(this), address(this), 1e24);
        box.enrollRemoteRouter(99901, bytes32(uint256(1)));
        t.approve(address(box), type(uint256).max);
        vm.expectRevert(CorbelLockbox.InexactTransfer.selector);
        box.transferRemote(99901, address(this).addressToBytes32(), 1000e18);
    }
}

/// The owner is a timelock run by the multisig: anything that could make the bridge less safe is public for 48h
/// before it can happen. The multisig as guardian can still pause at once.
contract TimelockTest is Base {
    TimelockController tl;
    address multisig = address(0x5AFE);

    function setUp() public {
        address[] memory p = new address[](1);
        p[0] = multisig;
        tl = new TimelockController(48 hours, p, p, address(0));
        owner = address(tl);
        guardian = multisig;
        _deploy(address(new TestIsm()), address(new TestIsm()));
    }

    function test_changesWait48h() public {
        bytes memory call = abi.encodeWithSignature("setCapacity(uint256)", CAP * 2);
        vm.prank(multisig);
        vm.expectRevert("Ownable: caller is not the owner");
        rem.setCapacity(CAP * 2);

        vm.prank(multisig);
        tl.schedule(address(rem), 0, call, bytes32(0), bytes32(0), 48 hours);
        vm.warp(block.timestamp + 47 hours);
        vm.prank(multisig);
        vm.expectRevert("TimelockController: operation is not ready");
        tl.execute(address(rem), 0, call, bytes32(0), bytes32(0));

        vm.warp(block.timestamp + 1 hours);
        vm.prank(multisig);
        tl.execute(address(rem), 0, call, bytes32(0), bytes32(0));
        assertEq(rem.capacity(), CAP * 2);
    }

    function test_guardianPausesAtOnce() public {
        vm.prank(multisig);
        rem.pause();
        assertTrue(rem.paused());
    }

    function test_rerouteWaits48h() public {
        // pointing the token at a different "lockbox" is the most dangerous change: it waits like the rest
        vm.prank(multisig);
        vm.expectRevert("Ownable: caller is not the owner");
        rem.enrollRemoteRouter(RH, bytes32(uint256(0xbad)));
    }
}

interface IMailboxLive {
    function process(bytes calldata metadata, bytes calldata message) external payable;
    function delivered(bytes32 id) external view returns (bool);
}

interface IFactory {
    function deploy(address[] calldata values, uint8 threshold) external returns (address);
}

/// On copies of the live chains: the real Hyperlane mailboxes and gas payment on Robinhood Chain and Elysium, the
/// real CORBEL, and verification built from the factories already deployed there. Validator keys are test keys
/// (the real network validators cannot be signed for), so this checks everything except the off-chain agents.
contract LiveForkTest is Test {
    using TypeCasts for address;

    uint32 constant RH = 4663;
    uint32 constant EL = 99901;
    address constant CORBEL = 0xAA1f4De6b9f7cDf11FB8AA97ce163D35D731CdB1;
    address constant MB_RH = 0x3a867fCfFeC2B790970eeBDC9023E75B0a172aa7;
    address constant MB_EL = 0x7f50C5776722630a0024fAE05fDe8b47571D7B39;
    address constant MERKLE_RH = 0xF16E63B42Df7f2676B373979120BBf7e6298F473;
    address constant MERKLE_EL = 0xaE7BCf37D4541d3CFc46c1459829c1246E11aE08;
    address constant AGG_F = 0x8F7454AC98228f3504Bb91eA3D8Adafe6406110A;
    address constant MID_F = 0x8b83fefd896fAa52057798f6426E9f0B080FCCcE;
    bytes32 constant DISPATCH = keccak256("Dispatch(address,uint32,bytes32,bytes)");
    uint256 constant CAP = 50_000_000e18;

    uint256 rhFork;
    uint256 elFork;
    uint256[] keys;
    uint256 ourKey = 0xC0BE1;
    address alice = address(0xA11CE);
    CorbelLockbox box;
    CorbelRemote rem;

    function _ism() internal returns (address) {
        address[] memory v = new address[](4);
        for (uint256 i; i < 4; i++) v[i] = vm.addr(keys[i]);
        address net = IFactory(MID_F).deploy(v, 3);
        address[] memory o = new address[](1);
        o[0] = vm.addr(ourKey);
        address ours = IFactory(MID_F).deploy(o, 1);
        address[] memory m = new address[](2);
        (m[0], m[1]) = (net, ours);
        return IFactory(AGG_F).deploy(m, 2);
    }

    function setUp() public {
        for (uint256 i = 1; i <= 4; i++) keys.push(i * 1111);
        for (uint256 i; i < 4; i++) for (uint256 j = i + 1; j < 4; j++) if (vm.addr(keys[j]) < vm.addr(keys[i])) (keys[i], keys[j]) = (keys[j], keys[i]);
        rhFork = vm.createFork("http://127.0.0.1:8550");
        elFork = vm.createFork("http://127.0.0.1:8548");

        vm.selectFork(elFork);
        rem = new CorbelRemote("Corbel", "CORBEL", MB_EL, RH, _ism(), MERKLE_EL, address(this), address(this), CAP);
        vm.selectFork(rhFork);
        box = new CorbelLockbox(CORBEL, MB_RH, EL, _ism(), MERKLE_RH, address(this), address(this), CAP);
        box.enrollRemoteRouter(EL, address(rem).addressToBytes32());
        vm.selectFork(elFork);
        rem.enrollRemoteRouter(RH, address(box).addressToBytes32());
    }

    function _meta(uint32 origin, address merkle, bytes memory message) internal view returns (bytes memory) {
        bytes32 root = keccak256("root");
        bytes32 d = CheckpointLib.digest(origin, merkle.addressToBytes32(), root, 0, keccak256(message));
        bytes memory net = abi.encodePacked(merkle.addressToBytes32(), root, uint32(0));
        for (uint256 i; i < 3; i++) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[i], d);
            net = abi.encodePacked(net, r, s, v);
        }
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(ourKey, d);
        bytes memory ours = abi.encodePacked(merkle.addressToBytes32(), root, uint32(0), r2, s2, v2);
        uint32 h = 16;
        return abi.encodePacked(h, h + uint32(net.length), h + uint32(net.length), h + uint32(net.length + ours.length), net, ours);
    }

    function _dispatched() internal returns (bytes memory message) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) if (logs[i].topics[0] == DISPATCH) return abi.decode(logs[i].data, (bytes));
        revert("no dispatch");
    }

    function test_liveRoundTrip() public {
        // Robinhood Chain: lock real CORBEL, pay the real gas quote
        vm.selectFork(rhFork);
        deal(CORBEL, alice, 1_000e18);
        uint256 fee = box.quoteGasPayment(EL);
        emit log_named_uint("RH -> Elysium gas payment, wei ETH", fee);
        assertEq(fee, 0, "no delivery fee: our relayer delivers");
        uint32 n1 = IMerkle(MERKLE_RH).count();
        vm.deal(alice, 1 ether);
        vm.startPrank(alice);
        IERC20(CORBEL).approve(address(box), 1_000e18);
        vm.recordLogs();
        box.transferRemote{value: fee}(EL, alice.addressToBytes32(), 1_000e18);
        vm.stopPrank();
        bytes memory m1 = _dispatched();
        assertEq(IMerkle(MERKLE_RH).count(), n1 + 1, "message entered the signed tree");
        assertEq(IERC20(CORBEL).balanceOf(address(box)), 1_000e18);

        // Elysium: the real mailbox delivers it through our verification
        vm.selectFork(elFork);
        IMailboxLive(MB_EL).process(_meta(RH, MERKLE_RH, m1), m1);
        assertEq(rem.balanceOf(alice), 1_000e18);
        // the same message cannot be delivered twice
        vm.expectRevert("Mailbox: already delivered");
        IMailboxLive(MB_EL).process(_meta(RH, MERKLE_RH, m1), m1);

        // back: burn on Elysium, pay the real gas quote there
        uint256 fee2 = rem.quoteGasPayment(RH);
        emit log_named_uint("Elysium -> RH gas payment, wei HYPE", fee2);
        assertEq(fee2, 0, "no delivery fee: our relayer delivers");
        uint32 n2 = IMerkle(MERKLE_EL).count();
        vm.deal(alice, 1 ether);
        vm.recordLogs();
        vm.prank(alice);
        rem.transferRemote{value: fee2}(RH, alice.addressToBytes32(), 400e18);
        bytes memory m2 = _dispatched();
        assertEq(IMerkle(MERKLE_EL).count(), n2 + 1, "message entered the signed tree");
        assertEq(rem.totalSupply(), 600e18);

        vm.selectFork(rhFork);
        IMailboxLive(MB_RH).process(_meta(EL, MERKLE_EL, m2), m2);
        assertEq(IERC20(CORBEL).balanceOf(alice), 400e18);
        assertEq(IERC20(CORBEL).balanceOf(address(box)), 600e18);
    }
}
