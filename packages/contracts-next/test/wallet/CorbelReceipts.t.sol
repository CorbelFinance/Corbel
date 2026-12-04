// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelReceipts} from "../../src/wallet/CorbelReceipts.sol";
import {MockToken} from "./utils/Mocks.sol";

contract CorbelReceiptsTest is Test {
    CorbelReceipts rc;
    address pub = address(0xA2C4);
    uint64 hour;

    function setUp() public {
        vm.warp(1_800_000_000);
        rc = new CorbelReceipts();
        hour = uint64(block.timestamp / 3600) - 1; // the last closed hour
    }

    // the app's tree: pairs hashed in sorted order, an odd node carried up as it is
    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _next(bytes32[] memory cur) internal pure returns (bytes32[] memory nxt) {
        nxt = new bytes32[]((cur.length + 1) / 2);
        for (uint256 i; i < cur.length; i += 2) nxt[i / 2] = i + 1 < cur.length ? _pair(cur[i], cur[i + 1]) : cur[i];
    }

    function _root(bytes32[] memory leaves) internal pure returns (bytes32) {
        bytes32[] memory cur = leaves;
        while (cur.length > 1) cur = _next(cur);
        return cur[0];
    }

    function _proof(bytes32[] memory leaves, uint256 index) internal pure returns (bytes32[] memory out) {
        bytes32[] memory tmp = new bytes32[](64);
        uint256 n;
        bytes32[] memory cur = leaves;
        uint256 i = index;
        while (cur.length > 1) {
            uint256 sib = i % 2 == 0 ? i + 1 : i - 1;
            if (sib < cur.length) tmp[n++] = cur[sib];
            cur = _next(cur);
            i /= 2;
        }
        out = new bytes32[](n);
        for (uint256 k; k < n; k++) out[k] = tmp[k];
    }

    /// the leaf the app builds: keccak256(utf8("corbel-receipt v1|id|wallet|kind|usd to 6 places|at ms"))
    function _leaves(uint256 n) internal pure returns (bytes32[] memory l) {
        l = new bytes32[](n);
        for (uint256 i; i < n; i++) l[i] = keccak256(abi.encodePacked("corbel-receipt v1|", vm.toString(i + 1), "|0xabc|chat|0.010000|1800000000000"));
    }

    function test_anchor_and_verify_every_leaf() public {
        bytes32[] memory l = _leaves(7);
        bytes32 root = _root(l);
        vm.prank(pub);
        rc.anchor(hour, 7, root);
        (bytes32 r, uint32 count, uint64 at) = rc.batches(pub, hour);
        assertEq(r, root);
        assertEq(count, 7);
        assertEq(at, block.timestamp);
        for (uint256 i; i < l.length; i++) assertTrue(rc.verify(pub, hour, l[i], _proof(l, i)), "each leaf proves");
        assertFalse(rc.verify(pub, hour, keccak256("not in it"), _proof(l, 0)), "a stranger does not");
        assertFalse(rc.verify(address(0xBAD), hour, l[0], _proof(l, 0)), "only under its publisher");
    }

    function test_single_leaf_hour() public {
        bytes32[] memory l = _leaves(1);
        vm.prank(pub);
        rc.anchor(hour, 1, l[0]);
        assertTrue(rc.verify(pub, hour, l[0], new bytes32[](0)));
    }

    function test_open_hour_refused_written_once() public {
        vm.prank(pub);
        vm.expectRevert(CorbelReceipts.HourOpen.selector);
        rc.anchor(hour + 1, 1, bytes32(uint256(1)));
        vm.prank(pub);
        rc.anchor(hour, 1, bytes32(uint256(1)));
        vm.prank(pub);
        vm.expectRevert(CorbelReceipts.AlreadyAnchored.selector);
        rc.anchor(hour, 2, bytes32(uint256(2)));
        vm.prank(pub);
        vm.expectRevert(CorbelReceipts.Empty.selector);
        rc.anchor(hour - 1, 0, bytes32(uint256(2)));
        // another publisher has its own book
        vm.prank(address(0xBAD));
        rc.anchor(hour, 1, bytes32(uint256(3)));
    }

    function test_anchor_many_backfills() public {
        uint64[] memory hs = new uint64[](3);
        uint32[] memory cs = new uint32[](3);
        bytes32[] memory rs = new bytes32[](3);
        for (uint256 i; i < 3; i++) {
            hs[i] = hour - uint64(i);
            cs[i] = uint32(i + 1);
            rs[i] = bytes32(i + 10);
        }
        vm.prank(pub);
        rc.anchorMany(hs, cs, rs);
        assertEq(rc.anchored(pub), 3);
        uint64[] memory bad = new uint64[](2);
        vm.expectRevert(CorbelReceipts.Lengths.selector);
        rc.anchorMany(bad, cs, rs);
    }

    function test_snapshot_reads_the_chain() public {
        MockToken a = new MockToken("A");
        address vault = address(0x7A017);
        a.mint(vault, 123);
        vm.deal(vault, 4 ether);
        address[] memory toks = new address[](4);
        (toks[0], toks[1], toks[2], toks[3]) = (address(0), address(a), address(0x1234), address(rc));
        uint256[] memory want = new uint256[](4);
        (want[0], want[1]) = (4 ether, 123);
        vm.expectEmit(true, true, true, true, address(rc));
        emit CorbelReceipts.Snapshot(vault, rc.currentHour(), address(this), toks, want);
        uint256[] memory got = rc.snapshot(vault, toks);
        assertEq(got[0], 4 ether);
        assertEq(got[1], 123);
        assertEq(got[2], 0, "no code: zero");
        assertEq(got[3], 0, "no balanceOf: zero");
    }

    function test_snapshot_limits() public {
        vm.expectRevert(CorbelReceipts.TooMany.selector);
        rc.snapshot(address(1), new address[](0));
        vm.expectRevert(CorbelReceipts.TooMany.selector);
        rc.snapshot(address(1), new address[](33));
        address[] memory accts = new address[](2);
        address[][] memory toks = new address[][](2);
        toks[0] = new address[](1);
        toks[1] = new address[](1);
        rc.snapshotMany(accts, toks);
    }

    /// values from the app's own receipts code (viem) for five spends: the contract accepts its proofs as they are
    function test_proofs_from_the_app_verify() public {
        bytes32 root = 0x1632a2d769d0027a9e819a4ee9cdfbbe416d575f0b9bffd5b1728a48727b8d06;
        vm.prank(pub);
        rc.anchor(hour, 5, root);
        bytes32 leaf5 = keccak256("corbel-receipt v1|5|0x00000000000000000000000000000000000a11ce|chat|0.050000|1800000000005");
        assertEq(leaf5, 0x8ed19f376d7b5d531761d69d433e115181601681975c02e8dfdf2bcaa48fd3a2, "leaf rule");
        bytes32[] memory p4 = new bytes32[](1);
        p4[0] = 0x05b4f41d6719814dc037e40d1dd981ed3ab0ea0b46e57ad4ee569b04bf75f861;
        assertTrue(rc.verify(pub, hour, leaf5, p4), "odd last leaf");
        bytes32[] memory p2 = new bytes32[](3);
        p2[0] = 0xe684835845d6f5d7cd1b6e4fdfb1e05c8757b2d2879dd3006e4bfe6d949f8b65;
        p2[1] = 0x94203da6579d981512c3e2ba4308a689385408c9a10f1e2736a519cebe2d6dad;
        p2[2] = 0x8ed19f376d7b5d531761d69d433e115181601681975c02e8dfdf2bcaa48fd3a2;
        assertTrue(rc.verify(pub, hour, 0x1e2f8fc0cb49fc04ed16c0cd5d0784f94bcb76f02956bbe7d56f298d52e270d8, p2), "middle leaf");
    }

    function testFuzz_every_leaf_of_any_tree_proves(uint8 n, uint8 pick) public {
        n = uint8(bound(n, 1, 70));
        uint256 i = bound(pick, 0, n - 1);
        bytes32[] memory l = _leaves(n);
        bytes32 root = _root(l);
        vm.prank(pub);
        rc.anchor(hour, n, root);
        assertTrue(rc.verify(pub, hour, l[i], _proof(l, i)));
        // a flipped proof element fails
        bytes32[] memory p = _proof(l, i);
        if (p.length > 0) {
            p[0] = bytes32(uint256(p[0]) ^ 1);
            assertFalse(rc.verify(pub, hour, l[i], p));
        }
    }
}
