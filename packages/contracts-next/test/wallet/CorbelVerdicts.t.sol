// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelVerdicts} from "../../src/wallet/CorbelVerdicts.sol";

contract CorbelVerdictsTest is Test {
    CorbelVerdicts book;
    uint256 constant PK = 0xC0B;
    address signerAddr;
    address owner = address(0xA11CE);
    address token = address(0x7070);

    function setUp() public {
        signerAddr = vm.addr(PK);
        book = new CorbelVerdicts(owner, signerAddr);
        vm.warp(1_800_000_000);
    }

    function _signV(uint256 pk, address t, uint8 score, CorbelVerdicts.Result res, uint32 failed, uint64 blk, uint64 at) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        return vm.sign(pk, book.verdictDigest(t, score, res, failed, blk, at));
    }

    function test_post_and_read() public {
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _signV(PK, token, 72, CorbelVerdicts.Result.Pass, 0, 123, at);
        book.postVerdict(token, 72, CorbelVerdicts.Result.Pass, 0, 123, at, v, r, s);
        (CorbelVerdicts.Verdict memory d, bool fresh) = book.verdictOf(token, 1 hours);
        assertEq(d.score, 72, "score");
        assertTrue(d.result == CorbelVerdicts.Result.Pass, "result");
        assertEq(d.checkedBlock, 123, "block");
        assertTrue(fresh, "fresh");
        vm.warp(block.timestamp + 2 hours);
        (, fresh) = book.verdictOf(token, 1 hours);
        assertTrue(!fresh, "stale after an hour");
    }

    function test_wrong_signer_refused() public {
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _signV(0xBAD, token, 90, CorbelVerdicts.Result.Pass, 0, 1, at);
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.BadSignature.selector));
        book.postVerdict(token, 90, CorbelVerdicts.Result.Pass, 0, 1, at, v, r, s);
    }

    function test_changed_field_refused() public {
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _signV(PK, token, 20, CorbelVerdicts.Result.Fail, 1, 1, at);
        // a relayer raising the score breaks the signature
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.BadSignature.selector));
        book.postVerdict(token, 80, CorbelVerdicts.Result.Fail, 1, 1, at, v, r, s);
        // dropping the failed bits too
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.BadSignature.selector));
        book.postVerdict(token, 20, CorbelVerdicts.Result.Fail, 0, 1, at, v, r, s);
    }

    function test_older_cannot_replace_newer() public {
        uint64 t1 = uint64(block.timestamp) - 100;
        uint64 t2 = uint64(block.timestamp);
        (uint8 v2, bytes32 r2, bytes32 s2) = _signV(PK, token, 10, CorbelVerdicts.Result.Fail, 1, 2, t2);
        book.postVerdict(token, 10, CorbelVerdicts.Result.Fail, 1, 2, t2, v2, r2, s2);
        (uint8 v1, bytes32 r1, bytes32 s1) = _signV(PK, token, 85, CorbelVerdicts.Result.Pass, 0, 1, t1);
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.NotNewer.selector));
        book.postVerdict(token, 85, CorbelVerdicts.Result.Pass, 0, 1, t1, v1, r1, s1);
        // replaying the same one is refused as well
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.NotNewer.selector));
        book.postVerdict(token, 10, CorbelVerdicts.Result.Fail, 1, 2, t2, v2, r2, s2);
    }

    function test_future_refused() public {
        uint64 at = uint64(block.timestamp + 1 days);
        (uint8 v, bytes32 r, bytes32 s) = _signV(PK, token, 50, CorbelVerdicts.Result.Warn, 0, 1, at);
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.FromTheFuture.selector));
        book.postVerdict(token, 50, CorbelVerdicts.Result.Warn, 0, 1, at, v, r, s);
    }

    function test_high_s_refused() public {
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _signV(PK, token, 60, CorbelVerdicts.Result.Pass, 0, 1, at);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 s2 = bytes32(n - uint256(s));
        uint8 v2 = v == 27 ? 28 : 27;
        assertTrue(!book.check(token, 60, CorbelVerdicts.Result.Pass, 0, 1, at, v2, r, s2), "twin not valid");
        assertTrue(book.check(token, 60, CorbelVerdicts.Result.Pass, 0, 1, at, v, r, s), "original valid");
    }

    function test_no_signer_nothing_passes() public {
        vm.prank(owner);
        book.setSigner(address(0));
        uint64 at = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.BadSignature.selector));
        book.postVerdict(token, 90, CorbelVerdicts.Result.Pass, 0, 1, at, 27, bytes32(uint256(1)), bytes32(uint256(1)));
        assertTrue(!book.check(token, 90, CorbelVerdicts.Result.Pass, 0, 1, at, 27, bytes32(uint256(1)), bytes32(uint256(1))), "check false");
    }

    function test_signer_rotation_marks_old_records() public {
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _signV(PK, token, 70, CorbelVerdicts.Result.Pass, 0, 1, at);
        book.postVerdict(token, 70, CorbelVerdicts.Result.Pass, 0, 1, at, v, r, s);
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.NotOwner.selector));
        book.setSigner(address(0xBEEF));
        vm.prank(owner);
        book.setSigner(vm.addr(0xD00D));
        (CorbelVerdicts.Verdict memory d, bool fresh) = book.verdictOf(token, 1 days);
        assertEq(d.signer, signerAddr, "kept with its signer");
        assertTrue(!fresh, "not fresh under the new signer");
    }

    function test_creator_record() public {
        address c = address(0xC0FFEE);
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, book.creatorDigest(c, 14, 11, at));
        book.postCreator(c, 14, 11, at, v, r, s);
        (CorbelVerdicts.Creator memory d, bool fresh) = book.creatorOf(c, 1 days);
        assertEq(d.launches, 14, "launches");
        assertEq(d.drained, 11, "drained");
        assertTrue(fresh, "fresh");
        vm.expectRevert(abi.encodeWithSelector(CorbelVerdicts.BadSignature.selector));
        book.postCreator(c, 14, 0, at + 1, v, r, s);
    }

    function test_owner_two_steps() public {
        vm.prank(owner);
        book.offerOwner(address(0xB0B));
        assertEq(book.owner(), owner, "still owner");
        vm.prank(address(0xB0B));
        book.acceptOwner();
        assertEq(book.owner(), address(0xB0B), "new owner");
    }

    /// the digests the server signs (viem signTypedData, same domain and types) match the contract byte for byte
    function test_digest_matches_server() public view {
        assertEq(address(book), 0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f, "test address");
        assertTrue(book.verdictDigest(token, 72, CorbelVerdicts.Result.Pass, 129, 123, 1_800_000_000) == 0x7b90eb1a9e838b58dbcc6bbfabad37ae266a261a04d92ce9b3c5f412ba863d49, "verdict digest");
        assertTrue(book.creatorDigest(address(0xC0FFEE), 14, 11, 1_800_000_000) == 0x871fc02e31a1376942af3fd628b4399daf08e009fb931602f866e66dcfe6103c, "creator digest");
    }

    function testFuzz_any_field_change_breaks(uint8 score, uint32 failed, uint64 blk, uint8 delta) public {
        score = uint8(uint256(score) % 91);
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _signV(PK, token, score, CorbelVerdicts.Result.Warn, failed, blk, at);
        assertTrue(book.check(token, score, CorbelVerdicts.Result.Warn, failed, blk, at, v, r, s), "valid");
        if (delta == 0) delta = 1;
        assertTrue(!book.check(token, score, CorbelVerdicts.Result.Warn, failed ^ uint32(delta), blk, at, v, r, s), "failed bits changed");
        assertTrue(!book.check(token, score, CorbelVerdicts.Result.Warn, failed, blk ^ uint64(delta), at, v, r, s), "block changed");
    }

    function test_zero_owner_refused() public {
        vm.expectRevert(CorbelVerdicts.ZeroOwner.selector);
        new CorbelVerdicts(address(0), signerAddr);
    }

    /// after a chain split the same signature is not valid on the other chain
    function test_signature_bound_to_the_chain() public {
        uint64 at = uint64(block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = _signV(PK, token, 70, CorbelVerdicts.Result.Pass, 0, 1, at);
        assertTrue(book.check(token, 70, CorbelVerdicts.Result.Pass, 0, 1, at, v, r, s));
        vm.chainId(block.chainid + 1);
        assertFalse(book.check(token, 70, CorbelVerdicts.Result.Pass, 0, 1, at, v, r, s), "other chain");
    }

    function test_offer_can_be_withdrawn() public {
        vm.prank(owner);
        book.offerOwner(address(0xB0B));
        vm.prank(owner);
        book.offerOwner(address(0));
        vm.prank(address(0xB0B));
        vm.expectRevert(CorbelVerdicts.NotOwner.selector);
        book.acceptOwner();
    }

    function testFuzz_only_owner_sets_signer(address who) public {
        vm.assume(who != owner);
        vm.prank(who);
        vm.expectRevert(CorbelVerdicts.NotOwner.selector);
        book.setSigner(who);
    }
}
