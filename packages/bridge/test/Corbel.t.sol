// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TestIsm} from "@hyperlane/test/TestIsm.sol";
import {TestPostDispatchHook} from "@hyperlane/test/TestPostDispatchHook.sol";

import {Test} from "forge-std/Test.sol";
import {MockMailbox} from "@hyperlane/mock/MockMailbox.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {Message} from "@hyperlane/libs/Message.sol";
import {CheckpointLib} from "@hyperlane/libs/CheckpointLib.sol";
import {StaticMessageIdMultisigIsmFactory} from "@hyperlane/isms/multisig/StaticMultisigIsm.sol";
import {StaticAggregationIsmFactory} from "@hyperlane/isms/aggregation/StaticAggregationIsmFactory.sol";
import {TokenMessage} from "@hyperlane/token/libs/TokenMessage.sol";
import {CorbelLockbox} from "../src/CorbelLockbox.sol";
import {CorbelRemote} from "../src/CorbelRemote.sol";
import {CorbelGuard} from "../src/CorbelGuard.sol";

contract Corbel is ERC20 {
    constructor() ERC20("Corbel", "CORBEL") {
        _mint(msg.sender, 1_000_000_000e18);
    }
}

contract Base is Test {
    using TypeCasts for address;

    uint32 constant RH = 4663;
    uint32 constant EL = 99901;
    uint256 constant CAP = 50_000_000e18; // 5% of supply per 24h

    MockMailbox mbRh;
    MockMailbox mbEl;
    Corbel corbel;
    CorbelLockbox box;
    CorbelRemote rem;

    address owner = address(0x7110CC); // stands in for the timelock
    address guardian = address(0x6A2D);
    address alice = address(0xA11CE);

    function _deploy(address ismRh, address ismEl) internal {
        mbRh = new MockMailbox(RH);
        mbEl = new MockMailbox(EL);
        mbRh.addRemoteMailbox(EL, mbEl);
        mbEl.addRemoteMailbox(RH, mbRh);
        corbel = new Corbel();
        box = new CorbelLockbox(address(corbel), address(mbRh), EL, ismRh, address(new TestPostDispatchHook()), owner, guardian, CAP);
        rem = new CorbelRemote("Corbel", "CORBEL", address(mbEl), RH, ismEl, address(new TestPostDispatchHook()), owner, guardian, CAP);
        vm.startPrank(owner);
        box.enrollRemoteRouter(EL, address(rem).addressToBytes32());
        rem.enrollRemoteRouter(RH, address(box).addressToBytes32());
        vm.stopPrank();
        corbel.transfer(alice, 200_000_000e18);
        vm.prank(alice);
        corbel.approve(address(box), type(uint256).max);
    }

    function _toEl(uint256 a) internal {
        vm.prank(alice);
        box.transferRemote(EL, alice.addressToBytes32(), a);
        mbEl.processNextInboundMessage();
    }

    function _toRh(uint256 a) internal {
        vm.prank(alice);
        rem.transferRemote(RH, alice.addressToBytes32(), a);
        mbRh.processNextInboundMessage();
    }
}

/// Behaviour of the token contracts, with the mailbox's test ISM (accepts everything) so only our logic is tested.
contract CorbelTest is Base {
    using TypeCasts for address;

    function setUp() public {
        _deploy(address(new TestIsm()), address(new TestIsm()));
    }

    function test_roundTrip() public {
        _toEl(1_000e18);
        assertEq(rem.balanceOf(alice), 1_000e18);
        assertEq(corbel.balanceOf(address(box)), 1_000e18);
        assertEq(rem.totalSupply(), 1_000e18);
        _toRh(400e18);
        assertEq(rem.totalSupply(), 600e18);
        assertEq(corbel.balanceOf(address(box)), 600e18);
        assertEq(corbel.balanceOf(alice), 200_000_000e18 - 600e18);
    }

    function test_cannotInitialiseAgain() public {
        vm.expectRevert("Initializable: contract is already initialized");
        rem.initialize(1e30, "x", "x", address(0), address(0), alice);
    }

    function test_nothingMintedAtDeploy() public view {
        assertEq(rem.totalSupply(), 0);
    }

    function test_inboundLimitSlides() public {
        _toEl(CAP); // uses all of today's room
        vm.prank(alice);
        box.transferRemote(EL, alice.addressToBytes32(), 1e18);
        vm.expectRevert(abi.encodeWithSelector(CorbelGuard.InboundLimit.selector, 1e18, 0));
        mbEl.processNextInboundMessage();
        // 6 hours later a quarter of the room is back; the stuck message goes through on retry
        vm.warp(block.timestamp + 6 hours);
        assertEq(rem.available(), CAP / 4);
        mbEl.processInboundMessage(1);
        assertEq(rem.balanceOf(alice), CAP + 1e18);
    }

    function test_outboundNotLimitedPerDay() public {
        // sending is not counted against a daily limit: three full-size transfers leave in the same block
        vm.startPrank(alice);
        box.transferRemote(EL, alice.addressToBytes32(), CAP);
        box.transferRemote(EL, alice.addressToBytes32(), CAP);
        box.transferRemote(EL, alice.addressToBytes32(), CAP);
        vm.stopPrank();
        assertEq(corbel.balanceOf(address(box)), 3 * CAP);
    }

    function test_pauseStopsBothWays() public {
        _toEl(10e18);
        vm.prank(guardian);
        rem.pause();
        vm.prank(alice);
        vm.expectRevert(CorbelGuard.BridgePaused.selector);
        rem.transferRemote(RH, alice.addressToBytes32(), 1e18);
        vm.prank(alice);
        box.transferRemote(EL, alice.addressToBytes32(), 1e18);
        vm.expectRevert(CorbelGuard.BridgePaused.selector);
        mbEl.processNextInboundMessage();
        // guardian cannot undo it, only the owner (timelock) can
        vm.prank(guardian);
        vm.expectRevert("Ownable: caller is not the owner");
        rem.unpause();
        vm.prank(owner);
        rem.unpause();
        mbEl.processInboundMessage(1);
        assertEq(rem.balanceOf(alice), 11e18);
    }

    function test_guardianOnlyLowers() public {
        vm.startPrank(guardian);
        rem.lowerCapacity(CAP / 2);
        vm.expectRevert(CorbelGuard.OnlyLower.selector);
        rem.lowerCapacity(CAP);
        vm.expectRevert("Ownable: caller is not the owner");
        rem.setCapacity(CAP * 10);
        vm.expectRevert("Ownable: caller is not the owner");
        rem.enrollRemoteRouter(RH, bytes32(uint256(1)));
        vm.expectRevert("Ownable: caller is not the owner");
        rem.setInterchainSecurityModule(address(0));
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(CorbelGuard.NotGuardian.selector);
        rem.pause();
    }

    function test_verificationCannotBeEmptied() public {
        address before = address(rem.interchainSecurityModule());
        address beforeBox = address(box.interchainSecurityModule());
        vm.startPrank(owner);
        rem.setInterchainSecurityModule(address(0));
        box.setInterchainSecurityModule(address(0));
        vm.stopPrank();
        assertEq(address(rem.interchainSecurityModule()), before);
        assertEq(address(box.interchainSecurityModule()), beforeBox);
        assertTrue(before != address(0) && beforeBox != address(0));
    }

    function test_hookFixedAtDeploy() public {
        address h = address(box.hook());
        address hr = address(rem.hook());
        assertTrue(h.code.length > 0 && hr.code.length > 0);
        vm.startPrank(owner);
        vm.expectRevert(CorbelLockbox.Fixed.selector);
        box.setHook(address(0));
        vm.expectRevert(CorbelLockbox.Fixed.selector);
        box.setHook(address(0xBAD));
        vm.expectRevert(CorbelRemote.Fixed.selector);
        rem.setHook(address(0));
        vm.stopPrank();
        assertEq(address(box.hook()), h);
        assertEq(address(rem.hook()), hr);
        assertEq(box.quoteGasPayment(EL), 0);
        assertEq(rem.quoteGasPayment(RH), 0);
    }

    function test_minimumTransfer() public {
        vm.prank(owner);
        vm.expectRevert(CorbelGuard.MinOverCapacity.selector);
        box.setMinAmount(CAP + 1);
        vm.prank(alice);
        vm.expectRevert("Ownable: caller is not the owner");
        box.setMinAmount(1);
        vm.prank(owner);
        box.setMinAmount(25_000e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CorbelGuard.BelowMin.selector, 24_999e18, 25_000e18));
        box.transferRemote(EL, address(alice).addressToBytes32(), 24_999e18);
        _toEl(25_000e18);
        assertEq(rem.balanceOf(alice), 25_000e18);
    }

    function test_hookRequired() public {
        address ism = address(new TestIsm());
        vm.expectRevert(CorbelLockbox.NoHook.selector);
        new CorbelLockbox(address(corbel), address(mbRh), EL, ism, address(0), owner, guardian, CAP);
        vm.expectRevert(CorbelRemote.NoHook.selector);
        new CorbelRemote("Corbel", "CORBEL", address(mbEl), RH, ism, address(0xBEEF), owner, guardian, CAP);
    }

    function test_forgedSenderRejected() public {
        // a message to the Elysium token from anything other than the enrolled lockbox
        bytes memory body = TokenMessage.format(alice.addressToBytes32(), 1e24);
        vm.prank(alice);
        mbRh.dispatch(EL, address(rem).addressToBytes32(), body);
        vm.expectRevert("Enrolled router does not match sender");
        mbEl.processNextInboundMessage();
    }

    function test_onlyMailboxCanDeliver() public {
        bytes memory body = TokenMessage.format(alice.addressToBytes32(), 1e24);
        vm.prank(alice);
        vm.expectRevert("MailboxClient: sender not mailbox");
        rem.handle(RH, address(box).addressToBytes32(), body);
    }

    function test_compromisedMailboxStillCapped() public {
        // even if the messaging layer were replaced and called us directly, no more than the limit comes in a day
        bytes memory body = TokenMessage.format(alice.addressToBytes32(), CAP);
        vm.prank(address(mbEl));
        rem.handle(RH, address(box).addressToBytes32(), body);
        body = TokenMessage.format(alice.addressToBytes32(), 1);
        vm.prank(address(mbEl));
        vm.expectRevert(abi.encodeWithSelector(CorbelGuard.InboundLimit.selector, 1, 0));
        rem.handle(RH, address(box).addressToBytes32(), body);
    }

    /// Whatever happens, CORBEL on Elysium never exceeds what is locked on Robinhood Chain.
    function testFuzz_backedOneToOne(uint96[8] memory amounts, bool[8] memory dir, uint32[8] memory gaps) public {
        for (uint256 i; i < 8; i++) {
            vm.warp(block.timestamp + (gaps[i] % 2 days));
            uint256 a = uint256(amounts[i]) % (CAP + 1);
            if (dir[i]) {
                if (a == 0 || a > corbel.balanceOf(alice) || a > rem.available()) continue;
                _toEl(a);
            } else {
                if (a == 0 || a > rem.balanceOf(alice) || a > box.available()) continue;
                _toRh(a);
            }
            assertEq(rem.totalSupply(), corbel.balanceOf(address(box)));
        }
    }
}

/// The verification in front of the tokens: a message must carry signatures from the network's validators AND from
/// our own validator. Either alone is refused.
contract CorbelIsmTest is Base {
    using TypeCasts for address;

    uint256[] hlKeys;
    address[] hl;
    uint256 ourKey = 0xC0BE1;
    address ours;
    address merkle = address(0x3E4C1E); // the origin's merkle tree hook, part of what is signed

    function setUp() public {
        for (uint256 i = 1; i <= 4; i++) hlKeys.push(i * 1111);
        // the multisig wants validators sorted, and signatures in the same order
        for (uint256 i; i < 4; i++) for (uint256 j = i + 1; j < 4; j++) if (vm.addr(hlKeys[j]) < vm.addr(hlKeys[i])) (hlKeys[i], hlKeys[j]) = (hlKeys[j], hlKeys[i]);
        for (uint256 i; i < 4; i++) hl.push(vm.addr(hlKeys[i]));
        ours = vm.addr(ourKey);

        StaticMessageIdMultisigIsmFactory mf = new StaticMessageIdMultisigIsmFactory();
        StaticAggregationIsmFactory af = new StaticAggregationIsmFactory();
        address hlIsm = mf.deploy(hl, 3);
        address[] memory o = new address[](1);
        o[0] = ours;
        address ourIsm = mf.deploy(o, 1);
        address[] memory mods = new address[](2);
        (mods[0], mods[1]) = (hlIsm, ourIsm);
        address agg = af.deploy(mods, 2); // both required
        _deploy(agg, agg);
    }

    function _sigs(uint256[] memory keys, bytes memory message) internal view returns (bytes memory meta) {
        bytes32 root = keccak256("root");
        uint32 index = 0;
        bytes32 d = CheckpointLib.digest(RH, merkle.addressToBytes32(), root, index, keccak256(message));
        meta = abi.encodePacked(merkle.addressToBytes32(), root, index);
        for (uint256 i; i < keys.length; i++) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[i], d);
            meta = abi.encodePacked(meta, r, s, v);
        }
    }

    function _agg(bytes memory a, bytes memory b) internal pure returns (bytes memory) {
        uint32 h = 16;
        uint32 aStart = a.length == 0 ? 0 : h;
        uint32 aEnd = a.length == 0 ? 0 : h + uint32(a.length);
        uint32 bStart = b.length == 0 ? 0 : h + uint32(a.length);
        uint32 bEnd = b.length == 0 ? 0 : bStart + uint32(b.length);
        return abi.encodePacked(aStart, aEnd, bStart, bEnd, a, b);
    }

    function _send() internal returns (bytes memory message) {
        vm.prank(alice);
        box.transferRemote(EL, alice.addressToBytes32(), 5e18);
        message = mbEl.inboundMessages(0);
    }

    function _hlKeys(uint256 n) internal view returns (uint256[] memory k) {
        k = new uint256[](n);
        for (uint256 i; i < n; i++) k[i] = hlKeys[i];
    }

    function _ourKey() internal view returns (uint256[] memory k) {
        k = new uint256[](1);
        k[0] = ourKey;
    }

    function test_needsBoth() public {
        bytes memory m = _send();
        mbEl.addInboundMetadata(0, _agg(_sigs(_hlKeys(3), m), _sigs(_ourKey(), m)));
        mbEl.processNextInboundMessage();
        assertEq(rem.balanceOf(alice), 5e18);
    }

    function test_networkAloneRefused() public {
        bytes memory m = _send();
        mbEl.addInboundMetadata(0, _agg(_sigs(_hlKeys(4), m), ""));
        vm.expectRevert();
        mbEl.processNextInboundMessage();
        assertEq(rem.balanceOf(alice), 0);
    }

    function test_oursAloneRefused() public {
        bytes memory m = _send();
        mbEl.addInboundMetadata(0, _agg("", _sigs(_ourKey(), m)));
        vm.expectRevert();
        mbEl.processNextInboundMessage();
    }

    function test_tooFewNetworkSignaturesRefused() public {
        bytes memory m = _send();
        mbEl.addInboundMetadata(0, _agg(_sigs(_hlKeys(2), m), _sigs(_ourKey(), m)));
        vm.expectRevert();
        mbEl.processNextInboundMessage();
    }

    function test_signatureForAnotherMessageRefused() public {
        bytes memory m = _send();
        bytes memory other = abi.encodePacked(m, bytes1(0x01));
        mbEl.addInboundMetadata(0, _agg(_sigs(_hlKeys(3), m), _sigs(_ourKey(), other)));
        vm.expectRevert();
        mbEl.processNextInboundMessage();
    }
}
