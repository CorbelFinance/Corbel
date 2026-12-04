// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base} from "../Base.sol";
import {CorbelSellKey, IV2Router} from "../../src/CorbelSellKey.sol";
import {IERC20Min, IWETH} from "../../src/interfaces/External.sol";

/// CorbelSellKey on a fork of Robinhood Chain: a key sells the owner's WETH for USDG through the real V2 router.
contract SellKeyForkTest is Base {
    IV2Router constant ROUTER = IV2Router(0x89e5DB8B5aA49aA85AC63f691524311AEB649eba);
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    CorbelSellKey k;
    address owner = address(0x0A11CE);
    address key = address(0xB0B);
    address[] path;

    function setUp() public {
        k = new CorbelSellKey(ROUTER);
        vm.deal(owner, 10 ether);
        vm.startPrank(owner);
        IWETH(WETH).deposit{value: 5 ether}();
        IERC20Min(WETH).approve(address(k), 1 ether);
        vm.stopPrank();
        path.push(WETH);
        path.push(USDG);
    }

    function _grant(uint128 amount, uint128 floor, uint64 until) internal {
        vm.prank(owner);
        k.grant(key, WETH, USDG, amount, floor, until);
    }

    function test_the_key_sells_and_the_owner_gets_paid() public {
        _grant(0.5 ether, 100e6, uint64(block.timestamp + 1 days)); // at least 100 USDG per WETH
        uint256 u0 = IERC20Min(USDG).balanceOf(owner);
        uint256 kb = IERC20Min(USDG).balanceOf(key);
        vm.prank(key);
        uint256 got = k.sell(owner, 0.1 ether, path);
        gte(got, 10e6, "paid at the floor or better");
        eq(IERC20Min(USDG).balanceOf(owner) - u0, got, "the owner got the proceeds");
        eq(IERC20Min(USDG).balanceOf(key), kb, "the key got nothing");
        (,, uint128 left,,) = k.grants(owner, key);
        eq(uint256(left), 0.4 ether, "the allowance went down");
    }

    function test_never_below_the_floor() public {
        _grant(0.5 ether, 1_000_000e6, uint64(block.timestamp + 1 days)); // an impossible price
        vm.prank(key);
        vm.expectRevert();
        k.sell(owner, 0.1 ether, path);
    }

    function test_never_more_than_granted() public {
        _grant(0.1 ether, 100e6, uint64(block.timestamp + 1 days));
        vm.prank(key);
        vm.expectRevert(bytes("amount"));
        k.sell(owner, 0.2 ether, path);
    }

    function test_not_after_the_date() public {
        _grant(0.5 ether, 100e6, uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 2 hours);
        vm.prank(key);
        vm.expectRevert(bytes("expired"));
        k.sell(owner, 0.1 ether, path);
    }

    function test_only_into_the_owners_coin() public {
        _grant(0.5 ether, 1, uint64(block.timestamp + 1 days));
        address[] memory wrong = new address[](2);
        (wrong[0], wrong[1]) = (WETH, WETH);
        vm.prank(key);
        vm.expectRevert(bytes("path"));
        k.sell(owner, 0.1 ether, wrong);
    }

    function test_revoked_means_gone() public {
        _grant(0.5 ether, 100e6, uint64(block.timestamp + 1 days));
        vm.prank(owner);
        k.revoke(key);
        vm.prank(key);
        vm.expectRevert(bytes("no grant"));
        k.sell(owner, 0.1 ether, path);
    }

    function test_another_key_cannot_use_it() public {
        _grant(0.5 ether, 100e6, uint64(block.timestamp + 1 days));
        vm.prank(address(0xBAD));
        vm.expectRevert(bytes("no grant"));
        k.sell(owner, 0.1 ether, path);
    }
}
