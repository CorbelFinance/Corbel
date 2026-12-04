// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IdentityRegistry} from "../../src/identity/IdentityRegistry.sol";
import {ValidationRegistry} from "../../src/identity/ValidationRegistry.sol";
import {CorbelValidator} from "../../src/identity/CorbelValidator.sol";

/// A contract wallet that accepts one digest through ERC-1271.
contract Wallet1271 {
    bytes32 public good;

    function setGood(bytes32 d) external {
        good = d;
    }

    function isValidSignature(bytes32 d, bytes calldata) external view returns (bytes4) {
        return d == good ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// A contract owner that registers agents (receives the ERC-721 through the safe-mint callback).
contract AgentOwner {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    function reg(IdentityRegistry r) external returns (uint256) {
        return r.register("ipfs://x");
    }
}

contract IdentityTest is Test {
    IdentityRegistry id;
    ValidationRegistry val;
    CorbelValidator cv;
    uint256 signerPk = 0xC0BE1;
    address signer;
    address owner = address(0x5AFE);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    bytes32 constant WALLET_TYPEHASH = keccak256("AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)");

    function setUp() public {
        vm.warp(1_800_000_000);
        signer = vm.addr(signerPk);
        id = new IdentityRegistry();
        val = new ValidationRegistry(address(id));
        cv = new CorbelValidator(address(val), owner, signer);
    }

    // ------------------------------------------------------------------ identity

    function test_registerSetsOwnerUriAndWallet() public {
        vm.prank(alice);
        uint256 a = id.register("ipfs://agent-a");
        assertEq(a, 0);
        assertEq(id.ownerOf(a), alice);
        assertEq(id.tokenURI(a), "ipfs://agent-a");
        assertEq(id.getAgentWallet(a), alice);
        vm.prank(bob);
        uint256 b = id.register();
        assertEq(b, 1);
        assertEq(id.tokenURI(b), "");
        assertEq(id.totalAgents(), 2);
        assertEq(id.getVersion(), "2.0.0");
    }

    function test_registerWithMetadataAndReservedKey() public {
        IdentityRegistry.MetadataEntry[] memory m = new IdentityRegistry.MetadataEntry[](2);
        m[0] = IdentityRegistry.MetadataEntry("mandate", abi.encode(address(0x1234)));
        m[1] = IdentityRegistry.MetadataEntry("chain", bytes("robinhood"));
        vm.prank(alice);
        uint256 a = id.register("u", m);
        assertEq(abi.decode(id.getMetadata(a, "mandate"), (address)), address(0x1234));
        assertEq(string(id.getMetadata(a, "chain")), "robinhood");

        m[1] = IdentityRegistry.MetadataEntry("agentWallet", abi.encodePacked(bob));
        vm.prank(alice);
        vm.expectRevert(IdentityRegistry.ReservedKey.selector);
        id.register("u", m);
    }

    function test_onlyOwnerOrApprovedEdits() public {
        vm.prank(alice);
        uint256 a = id.register("u");
        vm.prank(bob);
        vm.expectRevert(IdentityRegistry.NotAuthorized.selector);
        id.setMetadata(a, "k", "v");
        vm.prank(bob);
        vm.expectRevert(IdentityRegistry.NotAuthorized.selector);
        id.setAgentURI(a, "evil");
        vm.prank(alice);
        id.approve(bob, a);
        vm.prank(bob);
        id.setAgentURI(a, "new");
        assertEq(id.tokenURI(a), "new");
        vm.prank(alice);
        vm.expectRevert(IdentityRegistry.ReservedKey.selector);
        id.setMetadata(a, "agentWallet", abi.encodePacked(bob));
        vm.expectRevert(bytes("ERC721: invalid token ID"));
        id.setMetadata(99, "k", "v");
    }

    function _walletSig(uint256 pk, uint256 agentId, address wallet, address own, uint256 deadline) internal view returns (bytes memory) {
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", id.domainSeparator(), keccak256(abi.encode(WALLET_TYPEHASH, agentId, wallet, own, deadline)))
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_setAgentWalletNeedsTheWalletsSignature() public {
        vm.prank(alice);
        uint256 a = id.register("u");
        uint256 pk = 0xBEEF;
        address w = vm.addr(pk);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _walletSig(pk, a, w, alice, dl);

        vm.prank(bob);
        vm.expectRevert(IdentityRegistry.NotAuthorized.selector);
        id.setAgentWallet(a, w, dl, sig);

        bytes memory wrong = _walletSig(0xDEAD, a, w, alice, dl);
        vm.prank(alice);
        vm.expectRevert(IdentityRegistry.InvalidWalletSignature.selector);
        id.setAgentWallet(a, w, dl, wrong);

        bytes memory far = _walletSig(pk, a, w, alice, block.timestamp + 10 minutes);
        vm.prank(alice);
        vm.expectRevert(IdentityRegistry.DeadlineTooFar.selector);
        id.setAgentWallet(a, w, block.timestamp + 10 minutes, far);

        vm.prank(alice);
        id.setAgentWallet(a, w, dl, sig);
        assertEq(id.getAgentWallet(a), w);

        vm.warp(dl + 1);
        vm.prank(alice);
        vm.expectRevert(IdentityRegistry.Expired.selector);
        id.setAgentWallet(a, w, dl, sig);

        vm.prank(alice);
        id.unsetAgentWallet(a);
        assertEq(id.getAgentWallet(a), address(0));
    }

    function test_contractWalletThroughErc1271() public {
        vm.prank(alice);
        uint256 a = id.register("u");
        Wallet1271 w = new Wallet1271();
        uint256 dl = block.timestamp + 60;
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", id.domainSeparator(), keccak256(abi.encode(WALLET_TYPEHASH, a, address(w), alice, dl)))
        );
        vm.prank(alice);
        vm.expectRevert(IdentityRegistry.InvalidWalletSignature.selector);
        id.setAgentWallet(a, address(w), dl, hex"00");
        w.setGood(digest);
        vm.prank(alice);
        id.setAgentWallet(a, address(w), dl, hex"00");
        assertEq(id.getAgentWallet(a), address(w));
    }

    function test_transferClearsWallet() public {
        vm.prank(alice);
        uint256 a = id.register("u");
        assertEq(id.getAgentWallet(a), alice);
        vm.prank(alice);
        id.transferFrom(alice, bob, a);
        assertEq(id.ownerOf(a), bob);
        assertEq(id.getAgentWallet(a), address(0));
    }

    function test_contractOwnerRegistersThroughSafeMint() public {
        AgentOwner o = new AgentOwner();
        uint256 a = o.reg(id);
        assertEq(id.ownerOf(a), address(o));
        assertEq(id.tokenURI(a), "ipfs://x");
    }

    function testFuzz_walletSignatureBindsEveryField(uint256 pk, uint256 otherPk, uint32 ahead) public {
        pk = bound(pk, 1, 1e60);
        otherPk = bound(otherPk, 1, 1e60);
        vm.assume(pk != otherPk);
        ahead = uint32(bound(ahead, 0, 5 minutes));
        vm.prank(alice);
        uint256 a = id.register("u");
        address w = vm.addr(pk);
        uint256 dl = block.timestamp + ahead;
        // signed by someone else: refused
        bytes memory bad = _walletSig(otherPk, a, w, alice, dl);
        vm.prank(alice);
        vm.expectRevert(IdentityRegistry.InvalidWalletSignature.selector);
        id.setAgentWallet(a, w, dl, bad);
        // signed for another deadline: refused
        if (dl > block.timestamp) {
            bytes memory other = _walletSig(pk, a, w, alice, dl - 1);
            vm.prank(alice);
            vm.expectRevert(IdentityRegistry.InvalidWalletSignature.selector);
            id.setAgentWallet(a, w, dl, other);
        }
        bytes memory good = _walletSig(pk, a, w, alice, dl);
        vm.prank(alice);
        id.setAgentWallet(a, w, dl, good);
        assertEq(id.getAgentWallet(a), w);
    }

    // ------------------------------------------------------------------ validation registry

    function _agent(address who) internal returns (uint256 a) {
        vm.prank(who);
        a = id.register("u");
    }

    function test_requestOnlyByOwnerOrApproved() public {
        uint256 a = _agent(alice);
        vm.prank(bob);
        vm.expectRevert(ValidationRegistry.NotAuthorized.selector);
        val.validationRequest(address(cv), a, "ipfs://req", keccak256("r1"));
        vm.prank(alice);
        val.validationRequest(address(cv), a, "ipfs://req", keccak256("r1"));
        vm.prank(alice);
        vm.expectRevert(ValidationRegistry.RequestExists.selector);
        val.validationRequest(address(cv), a, "ipfs://req", keccak256("r1"));
        vm.prank(alice);
        vm.expectRevert(ValidationRegistry.BadValidator.selector);
        val.validationRequest(address(0), a, "ipfs://req", keccak256("r2"));
        vm.prank(alice);
        id.setApprovalForAll(bob, true);
        vm.prank(bob);
        val.validationRequest(address(cv), a, "ipfs://req", keccak256("r2"));
        assertEq(val.getAgentValidations(a).length, 2);
        assertEq(val.getValidatorRequests(address(cv)).length, 2);
    }

    function test_onlyNamedValidatorAnswers() public {
        uint256 a = _agent(alice);
        address v = address(0xFA11);
        vm.prank(alice);
        val.validationRequest(v, a, "u", keccak256("r"));
        vm.prank(bob);
        vm.expectRevert(ValidationRegistry.NotValidator.selector);
        val.validationResponse(keccak256("r"), 90, "", bytes32(0), "");
        vm.prank(v);
        vm.expectRevert(ValidationRegistry.ResponseOutOfRange.selector);
        val.validationResponse(keccak256("r"), 101, "", bytes32(0), "");
        vm.prank(v);
        vm.expectRevert(ValidationRegistry.UnknownRequest.selector);
        val.validationResponse(keccak256("nope"), 1, "", bytes32(0), "");
        vm.prank(v);
        val.validationResponse(keccak256("r"), 70, "ipfs://rep", keccak256("rep"), "soft");
        vm.prank(v);
        val.validationResponse(keccak256("r"), 90, "ipfs://rep2", keccak256("rep2"), "hard");
        (address va, uint256 ag, uint8 resp, bytes32 rh, string memory tag,) = val.getValidationStatus(keccak256("r"));
        assertEq(va, v);
        assertEq(ag, a);
        assertEq(resp, 90);
        assertEq(rh, keccak256("rep2"));
        assertEq(tag, "hard");
        assertTrue(val.hasResponse(keccak256("r")));
    }

    function test_summaryFiltersByValidatorAndTag() public {
        uint256 a = _agent(alice);
        address v1 = address(0x1001);
        address v2 = address(0x1002);
        vm.startPrank(alice);
        val.validationRequest(v1, a, "", keccak256("1"));
        val.validationRequest(v1, a, "", keccak256("2"));
        val.validationRequest(v2, a, "", keccak256("3"));
        val.validationRequest(v2, a, "", keccak256("4")); // never answered
        vm.stopPrank();
        vm.prank(v1);
        val.validationResponse(keccak256("1"), 100, "", 0, "check");
        vm.prank(v1);
        val.validationResponse(keccak256("2"), 50, "", 0, "other");
        vm.prank(v2);
        val.validationResponse(keccak256("3"), 30, "", 0, "check");

        address[] memory none = new address[](0);
        (uint64 c, uint8 avg) = val.getSummary(a, none, "");
        assertEq(c, 3);
        assertEq(avg, 60);
        (c, avg) = val.getSummary(a, none, "check");
        assertEq(c, 2);
        assertEq(avg, 65);
        address[] memory only1 = new address[](1);
        only1[0] = v1;
        (c, avg) = val.getSummary(a, only1, "");
        assertEq(c, 2);
        assertEq(avg, 75);
    }

    function testFuzz_summaryIsTheMean(uint8[8] memory rs, uint8 n) public {
        n = uint8(bound(n, 1, 8));
        uint256 a = _agent(alice);
        address v = address(0x77);
        uint256 sum;
        for (uint256 i; i < n; i++) {
            uint8 r = uint8(bound(rs[i], 0, 100));
            bytes32 h = keccak256(abi.encode(i));
            vm.prank(alice);
            val.validationRequest(v, a, "", h);
            vm.prank(v);
            val.validationResponse(h, r, "", 0, "");
            sum += r;
        }
        (uint64 c, uint8 avg) = val.getSummary(a, new address[](0), "");
        assertEq(c, n);
        assertEq(avg, sum / n);
    }

    // ------------------------------------------------------------------ Corbel validator

    function _sign(uint256 pk, bytes32 req, uint256 agentId, uint8 resp, string memory uri, bytes32 rh, string memory tag, uint64 at)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 d = cv.answerDigest(req, agentId, resp, keccak256(bytes(uri)), rh, keccak256(bytes(tag)), at);
        (v, r, s) = vm.sign(pk, d);
    }

    function test_validatorPostsSignedAnswer() public {
        uint256 a = _agent(alice);
        bytes32 req = keccak256("check me");
        vm.prank(alice);
        val.validationRequest(address(cv), a, "ipfs://req", req);
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _sign(signerPk, req, a, 84, "https://corbel/r/1", keccak256("report"), "corbel-check", at);
        vm.prank(bob); // anyone relays
        cv.answer(req, a, 84, "https://corbel/r/1", keccak256("report"), "corbel-check", at, v, r, s);
        (, , uint8 resp, bytes32 rh, string memory tag,) = val.getValidationStatus(req);
        assertEq(resp, 84);
        assertEq(rh, keccak256("report"));
        assertEq(tag, "corbel-check");
        assertEq(cv.lastIssued(req), at);

        // replay of the same answer is refused
        vm.expectRevert(CorbelValidator.NotNewer.selector);
        cv.answer(req, a, 84, "https://corbel/r/1", keccak256("report"), "corbel-check", at, v, r, s);

        // a newer answer replaces it
        uint64 at2 = at + 1 hours;
        vm.warp(at2);
        (v, r, s) = _sign(signerPk, req, a, 20, "u2", keccak256("report2"), "corbel-check", at2);
        cv.answer(req, a, 20, "u2", keccak256("report2"), "corbel-check", at2, v, r, s);
        (, , resp,,,) = val.getValidationStatus(req);
        assertEq(resp, 20);
    }

    function test_validatorRefusesWhatItShould() public {
        uint256 a = _agent(alice);
        uint256 b = _agent(bob);
        bytes32 req = keccak256("r");
        bytes32 elsewhere = keccak256("other validator");
        vm.prank(alice);
        val.validationRequest(address(cv), a, "", req);
        vm.prank(alice);
        val.validationRequest(address(0xABCD), a, "", elsewhere);
        uint64 at = uint64(block.timestamp);

        // wrong signer
        (uint8 v, bytes32 r, bytes32 s) = _sign(0xBAD, req, a, 50, "", 0, "", at);
        vm.expectRevert(CorbelValidator.BadSignature.selector);
        cv.answer(req, a, 50, "", 0, "", at, v, r, s);

        // a signed field changed (score)
        (v, r, s) = _sign(signerPk, req, a, 50, "", 0, "", at);
        vm.expectRevert(CorbelValidator.BadSignature.selector);
        cv.answer(req, a, 51, "", 0, "", at, v, r, s);

        // high-s twin of a valid signature
        bytes32 sHigh = bytes32(uint256(0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141) - uint256(s));
        vm.expectRevert(CorbelValidator.BadSignature.selector);
        cv.answer(req, a, 50, "", 0, "", at, v == 27 ? 28 : 27, r, sHigh);

        // request addressed to another validator
        (v, r, s) = _sign(signerPk, elsewhere, a, 50, "", 0, "", at);
        vm.expectRevert(CorbelValidator.NotForThisValidator.selector);
        cv.answer(elsewhere, a, 50, "", 0, "", at, v, r, s);

        // signed for another agent than the request's
        (v, r, s) = _sign(signerPk, req, b, 50, "", 0, "", at);
        vm.expectRevert(CorbelValidator.WrongAgent.selector);
        cv.answer(req, b, 50, "", 0, "", at, v, r, s);

        // dated in the future
        uint64 late = uint64(block.timestamp + 1 hours);
        (v, r, s) = _sign(signerPk, req, a, 50, "", 0, "", late);
        vm.expectRevert(CorbelValidator.FromTheFuture.selector);
        cv.answer(req, a, 50, "", 0, "", late, v, r, s);

        // over 100
        (v, r, s) = _sign(signerPk, req, a, 101, "", 0, "", at);
        vm.expectRevert(CorbelValidator.ResponseOutOfRange.selector);
        cv.answer(req, a, 101, "", 0, "", at, v, r, s);
    }

    function test_validatorOwnerRotatesSignerButCannotAnswer() public {
        uint256 a = _agent(alice);
        bytes32 req = keccak256("r");
        vm.prank(alice);
        val.validationRequest(address(cv), a, "", req);

        vm.prank(bob);
        vm.expectRevert(CorbelValidator.NotOwner.selector);
        cv.setSigner(bob);

        uint256 newPk = 0x5160;
        vm.prank(owner);
        cv.setSigner(vm.addr(newPk));
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _sign(signerPk, req, a, 99, "", 0, "", at);
        vm.expectRevert(CorbelValidator.BadSignature.selector); // old signer retired
        cv.answer(req, a, 99, "", 0, "", at, v, r, s);
        (v, r, s) = _sign(newPk, req, a, 99, "", 0, "", at);
        cv.answer(req, a, 99, "", 0, "", at, v, r, s);

        // the owner cannot answer in the registry directly: only this contract can, and only with a signature
        vm.prank(owner);
        vm.expectRevert(ValidationRegistry.NotValidator.selector);
        val.validationResponse(req, 0, "", 0, "");

        // two-step handover
        vm.prank(owner);
        cv.offerOwner(bob);
        assertEq(cv.owner(), owner);
        vm.prank(alice);
        vm.expectRevert(CorbelValidator.NotOwner.selector);
        cv.acceptOwner();
        vm.prank(bob);
        cv.acceptOwner();
        assertEq(cv.owner(), bob);
    }

    function test_zeroSignerStopsAnswers() public {
        uint256 a = _agent(alice);
        bytes32 req = keccak256("r");
        vm.prank(alice);
        val.validationRequest(address(cv), a, "", req);
        vm.prank(owner);
        cv.setSigner(address(0));
        // a garbage signature recovers to zero: still refused
        vm.expectRevert(CorbelValidator.BadSignature.selector);
        cv.answer(req, a, 1, "", 0, "", uint64(block.timestamp), 27, bytes32(uint256(1)), bytes32(uint256(1)));
    }

    function testFuzz_validatorAnswersAnyScore(uint8 score, uint64 at) public {
        score = uint8(bound(score, 0, 100));
        at = uint64(bound(at, 1, block.timestamp + 5 minutes));
        uint256 a = _agent(alice);
        bytes32 req = keccak256(abi.encode(score, at));
        vm.prank(alice);
        val.validationRequest(address(cv), a, "", req);
        (uint8 v, bytes32 r, bytes32 s) = _sign(signerPk, req, a, score, "u", bytes32(uint256(at)), "t", at);
        cv.answer(req, a, score, "u", bytes32(uint256(at)), "t", at, v, r, s);
        (, , uint8 resp,,,) = val.getValidationStatus(req);
        assertEq(resp, score);
    }
}
