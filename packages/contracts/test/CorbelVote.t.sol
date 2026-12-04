// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base} from "./Base.sol";
import {CorbelVote} from "../src/CorbelVote.sol";

contract CorbelVoteTest is Base {
    CorbelVote v;
    address token = address(0x70CE);
    address proposer = address(0xB0A5);
    uint256 alicePk = 0xA11CE;
    address alice;
    address bob = address(0xB0B);
    bytes32 title = keccak256("Which tool ships first? 0: A, 1: B, 2: C");

    function setUp() public {
        alice = vm.addr(alicePk);
        v = new CorbelVote(token, proposer);
        vm.roll(1000);
        vm.warp(1_800_000_000);
    }

    function _open() internal returns (uint256 id) {
        vm.prank(proposer);
        id = v.open(title, 3, 990, uint64(block.timestamp + 7 days));
    }

    function _sig(uint256 pk, uint256 id, uint8 option, uint256 nonce, uint256 deadline) internal returns (uint8, bytes32, bytes32) {
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", v.DOMAIN_SEPARATOR(), keccak256(abi.encode(v.VOTE_TYPEHASH(), id, option, nonce, deadline))));
        return vm.sign(pk, digest);
    }

    function test_onlyTheProposerOpens() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.NotProposer.selector));
        v.open(title, 3, 990, uint64(block.timestamp + 7 days));
    }

    function test_snapshotMustBeInThePast() public {
        vm.startPrank(proposer);
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.BadProposal.selector));
        v.open(title, 3, 1000, uint64(block.timestamp + 7 days));
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.BadProposal.selector));
        v.open(title, 1, 990, uint64(block.timestamp + 7 days));
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.BadProposal.selector));
        v.open(title, 3, 990, uint64(block.timestamp + 30 minutes));
        vm.stopPrank();
    }

    function test_voteAndChangeIt() public {
        uint256 id = _open();
        vm.prank(bob);
        v.vote(id, 2);
        eq(v.voteOf(id, bob), 3, "first vote");
        vm.prank(bob);
        v.vote(id, 0);
        eq(v.voteOf(id, bob), 1, "the last vote counts");
    }

    function test_noVoteAfterTheEndOrOutOfRange() public {
        uint256 id = _open();
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.BadOption.selector));
        v.vote(id, 3);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.NoSuchVote.selector));
        v.vote(id + 1, 0);
        vm.warp(block.timestamp + 7 days);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.VoteEnded.selector));
        v.vote(id, 0);
    }

    function test_signedVoteCountsOnceAndOnlyForItsSigner() public {
        uint256 id = _open();
        uint256 deadline = block.timestamp + 1 days;
        (uint8 a, bytes32 r, bytes32 s) = _sig(alicePk, id, 1, 0, deadline);
        vm.prank(bob); // anyone may submit it
        v.voteBySig(id, 1, alice, deadline, a, r, s);
        eq(v.voteOf(id, alice), 2, "signed vote");
        eq(v.voteOf(id, bob), 0, "the submitter did not vote");
        // the same signature again: the nonce moved on
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.BadSignature.selector));
        v.voteBySig(id, 1, alice, deadline, a, r, s);
        // alice's signature cannot vote for bob
        (a, r, s) = _sig(alicePk, id, 0, 0, deadline);
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.BadSignature.selector));
        v.voteBySig(id, 0, bob, deadline, a, r, s);
    }

    function test_expiredSignatureFails() public {
        uint256 id = _open();
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 a, bytes32 r, bytes32 s) = _sig(alicePk, id, 1, 0, deadline);
        vm.warp(deadline + 1);
        vm.expectRevert(abi.encodeWithSelector(CorbelVote.Expired.selector));
        v.voteBySig(id, 1, alice, deadline, a, r, s);
    }

    function test_proposerCannotVoteForSomeoneElse() public {
        uint256 id = _open();
        vm.prank(proposer);
        v.vote(id, 0);
        eq(v.voteOf(id, proposer), 1, "the proposer votes only as itself");
        eq(v.voteOf(id, alice), 0, "nobody else moved");
    }

    function testFuzz_optionInRange(uint8 option) public {
        uint256 id = _open();
        vm.prank(bob);
        if (option >= 3) {
            vm.expectRevert(abi.encodeWithSelector(CorbelVote.BadOption.selector));
            v.vote(id, option);
        } else {
            v.vote(id, option);
            eq(v.voteOf(id, bob), uint256(option) + 1, "stored option");
        }
    }
}
