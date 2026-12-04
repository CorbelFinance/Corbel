// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base} from "../Base.sol";
import {CorbelBuyAct, IV2RouterEth} from "../../src/CorbelBuyAct.sol";
import {IERC20Min} from "../../src/interfaces/External.sol";

interface IV2Factory2 {
    function getPair(address, address) external view returns (address);
}

/// Robinhood Chain fork: buy USDG with ETH on the live V2 pool and send, lock or add it, in one call.
contract BuyActForkTest is Base {
    address constant ROUTER = 0x89e5DB8B5aA49aA85AC63f691524311AEB649eba;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    CorbelBuyAct act;
    address buyer = address(0xB0B);
    address friend = address(0xF12);

    function setUp() public {
        act = new CorbelBuyAct(IV2RouterEth(ROUTER));
        vm.deal(buyer, 1 ether);
    }

    function _path() internal pure returns (address[] memory p) {
        p = new address[](2);
        p[0] = WETH;
        p[1] = USDG;
    }

    function test_buy_and_send() public {
        vm.prank(buyer);
        uint256 got = act.buyAndSend{value: 0.001 ether}(_path(), 1, friend, block.timestamp);
        ok(got > 0, "bought");
        eq(IERC20Min(USDG).balanceOf(friend), got, "friend got it all");
        eq(IERC20Min(USDG).balanceOf(address(act)), 0, "nothing stays");
    }

    function test_floor_holds() public {
        vm.prank(buyer);
        vm.expectRevert();
        act.buyAndSend{value: 0.001 ether}(_path(), 1e30, friend, block.timestamp);
    }

    function test_buy_and_lock_then_only_the_buyer_after_the_date() public {
        uint64 until = uint64(block.timestamp + 7 days);
        vm.prank(buyer);
        uint256 id = act.buyAndLock{value: 0.001 ether}(_path(), 1, until, block.timestamp);
        (address owner, address token, uint128 amount, uint64 at, ) = act.locks(id);
        eq(owner, buyer, "owner");
        eq(token, USDG, "token");
        eq(at, until, "date");
        eq(IERC20Min(USDG).balanceOf(address(act)), amount, "held");
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(CorbelBuyAct.NotYet.selector));
        act.unlock(id);
        vm.warp(until);
        vm.prank(friend);
        vm.expectRevert(abi.encodeWithSelector(CorbelBuyAct.NotYours.selector));
        act.unlock(id);
        vm.prank(buyer);
        act.unlock(id);
        eq(IERC20Min(USDG).balanceOf(buyer), amount, "buyer took it");
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(CorbelBuyAct.NotYours.selector));
        act.unlock(id);
    }

    function test_buy_and_add_gives_pool_shares_and_returns_the_rest() public {
        address pair = IV2Factory2(_factory()).getPair(WETH, USDG);
        uint256 ethBefore = buyer.balance;
        vm.prank(buyer);
        uint256 liq = act.buyAndAdd{value: 0.01 ether}(USDG, 5000, 1, 0, 0, block.timestamp);
        ok(liq > 0, "liquidity");
        eq(IERC20Min(pair).balanceOf(buyer), liq, "shares to the buyer");
        eq(IERC20Min(USDG).balanceOf(address(act)), 0, "no token stays");
        eq(address(act).balance, 0, "no ETH stays");
        ok(ethBefore - buyer.balance <= 0.01 ether, "spent at most what was sent");
    }

    function _factory() internal view returns (address f) {
        (bool s, bytes memory r) = ROUTER.staticcall(abi.encodeWithSignature("factory()"));
        require(s, "factory");
        f = abi.decode(r, (address));
    }
}
