// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelRevoker, IPermit2Lockdown} from "../../src/wallet/CorbelRevoker.sol";
import {MockToken, MockNFT, MockNFTNo165} from "./utils/Mocks.sol";

/// The wallet's code is set to CorbelRevoker's (what an EIP-7702 delegation does), then the guardian acts.
contract CorbelRevokerTest is Test {
    uint256 constant PK = 0xA11CE5;
    address wallet;
    address guard = address(0x6A8D);
    address drainer = address(0xD8A1);
    MockToken usd;
    MockToken weth;
    MockNFT nft;
    MockNFTNo165 nft2;
    CorbelRevoker w;

    function setUp() public {
        wallet = vm.addr(PK);
        usd = new MockToken("USD");
        weth = new MockToken("WETH");
        nft = new MockNFT();
        nft2 = new MockNFTNo165();
        vm.startPrank(wallet);
        usd.approve(drainer, type(uint256).max);
        weth.approve(drainer, 5 ether);
        nft.setApprovalForAll(drainer, true);
        vm.stopPrank();
        nft.mint(wallet, 0);
        nft2.mint(wallet, 0);
        vm.etch(wallet, address(new CorbelRevoker()).code);
        w = CorbelRevoker(payable(wallet));
    }

    function _arm() internal {
        vm.prank(wallet);
        w.setGuardian(guard);
    }

    function _one(address a) internal pure returns (address[] memory x) {
        x = new address[](1);
        x[0] = a;
    }

    function _none() internal pure returns (address[] memory x) {}

    function _p2none() internal pure returns (IPermit2Lockdown.TokenSpenderPair[] memory x) {}

    function test_slot_is_the_namespaced_one() public pure {
        bytes32 s = keccak256(abi.encode(uint256(keccak256("corbel.revoker")) - 1)) & ~bytes32(uint256(0xff));
        assertEq(s, 0xe0d06c9cd8e98ee67ce25337896eb41b2ea565a0deb0ebd3ea58fd7c35865700);
    }

    function test_guardian_revokes_tokens_and_operators() public {
        _arm();
        address[] memory tokens = new address[](2);
        (tokens[0], tokens[1]) = (address(usd), address(weth));
        address[] memory spenders = new address[](2);
        (spenders[0], spenders[1]) = (drainer, drainer);
        vm.expectEmit(true, false, false, true, wallet);
        emit CorbelRevoker.Revoked(guard, 2, 1, 0);
        vm.prank(guard);
        w.revoke(tokens, spenders, _one(address(nft)), _one(drainer), _p2none());
        assertEq(usd.allowance(wallet, drainer), 0);
        assertEq(weth.allowance(wallet, drainer), 0);
        assertFalse(nft.isApprovedForAll(wallet, drainer));
    }

    /// approve(x, 0) on an NFT would give token id 0 away: the guardian cannot use the ERC-20 list for that
    function test_revoke_never_hands_out_nft_zero() public {
        _arm();
        vm.prank(guard);
        w.revoke(_one(address(nft)), _one(guard), _none(), _none(), _p2none());
        assertEq(nft.getApproved(0), address(0), "declared ERC-721 skipped");
        vm.prank(guard);
        w.revoke(_one(address(nft2)), _one(guard), _none(), _none(), _p2none());
        assertEq(nft2.getApproved(0), address(0), "ERC-721 without ERC-165 skipped");
    }

    function test_strangers_cannot_and_guardian_cannot_rename() public {
        _arm();
        vm.prank(drainer);
        vm.expectRevert(CorbelRevoker.NotGuardian.selector);
        w.revoke(_one(address(usd)), _one(drainer), _none(), _none(), _p2none());
        vm.prank(guard);
        vm.expectRevert(CorbelRevoker.NotWallet.selector);
        w.setGuardian(drainer);
        assertEq(usd.allowance(wallet, drainer), type(uint256).max, "untouched");
    }

    function test_no_guardian_no_revoke_but_wallet_can() public {
        vm.prank(guard);
        vm.expectRevert(CorbelRevoker.NotGuardian.selector);
        w.revoke(_one(address(usd)), _one(drainer), _none(), _none(), _p2none());
        vm.prank(wallet);
        w.revoke(_one(address(usd)), _one(drainer), _none(), _none(), _p2none());
        assertEq(usd.allowance(wallet, drainer), 0);
    }

    function test_odd_entries_skipped_not_blocking() public {
        _arm();
        address[] memory tokens = new address[](3);
        (tokens[0], tokens[1], tokens[2]) = (address(0x1234), wallet, address(usd));
        address[] memory spenders = new address[](3);
        (spenders[0], spenders[1], spenders[2]) = (drainer, drainer, drainer);
        vm.prank(guard);
        w.revoke(tokens, spenders, _none(), _none(), _p2none());
        assertEq(usd.allowance(wallet, drainer), 0, "the real one still revoked");
    }

    function test_lengths_and_caps() public {
        _arm();
        vm.prank(guard);
        vm.expectRevert(CorbelRevoker.Lengths.selector);
        w.revoke(_one(address(usd)), _none(), _none(), _none(), _p2none());
        address[] memory many = new address[](101);
        vm.prank(guard);
        vm.expectRevert(CorbelRevoker.Lengths.selector);
        w.revoke(many, many, _none(), _none(), _p2none());
    }

    function test_wallet_still_receives() public {
        vm.deal(address(this), 1 ether);
        (bool s,) = wallet.call{value: 0.1 ether}("");
        assertTrue(s);
        assertEq(w.onERC721Received(address(0), address(0), 0, ""), bytes4(0x150b7a02));
        assertTrue(w.supportsInterface(0x4e2312e0));
        vm.prank(guard);
        (bool t,) = wallet.call(abi.encodeWithSignature("transfer(address,uint256)", guard, 1));
        assertFalse(t, "no way to move coins");
    }

    function testFuzz_only_guardian_or_wallet(address caller) public {
        _arm();
        vm.assume(caller != guard && caller != wallet);
        vm.prank(caller);
        vm.expectRevert(CorbelRevoker.NotGuardian.selector);
        w.revoke(_one(address(usd)), _one(drainer), _none(), _none(), _p2none());
    }
}
