// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base, MockToken} from "./Base.sol";
import {CorbelWeekendCover} from "../src/CorbelWeekendCover.sol";

/// A price feed with rounds set by the test.
contract Feed {
    struct R {
        int256 p;
        uint256 at;
    }
    mapping(uint80 => R) public rounds;
    uint80 public last;

    function push(int256 p, uint256 at) external returns (uint80) {
        last++;
        rounds[last] = R(p, at);
        return last;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        R memory r = rounds[last];
        return (last, r.p, r.at, r.at, last);
    }

    function getRoundData(uint80 id) external view returns (uint80, int256, uint256, uint256, uint80) {
        R memory r = rounds[id];
        return (id, r.p, r.at, r.at, id);
    }
}

contract CorbelWeekendCoverTest is Base {
    CorbelWeekendCover w;
    MockToken usdg;
    Feed feed;
    address uw = address(0xA11CE);
    address buyer = address(0xB0B);
    uint64 closeAt;
    uint64 openAt;

    function setUp() public {
        vm.warp(1_800_000_000);
        usdg = new MockToken(6);
        w = new CorbelWeekendCover(address(usdg));
        feed = new Feed();
        feed.push(100e8, block.timestamp - 60);
        closeAt = uint64(block.timestamp + 1 days);
        openAt = closeAt + 2 days + 17 hours;
        usdg.mint(uw, 10_000e6);
        usdg.mint(buyer, 1_000e6);
        vm.prank(uw);
        usdg.approve(address(w), type(uint256).max);
        vm.prank(buyer);
        usdg.approve(address(w), type(uint256).max);
    }

    /// cover: down 5%, premium 0.08 USDG per unit, 1000 units; buyer takes 100 units
    function _open() internal returns (uint256 id) {
        vm.prank(uw);
        id = w.open(address(feed), closeAt, openAt, CorbelWeekendCover.Side.Down, 500, 80_000, 1_000);
        vm.prank(buyer);
        w.buy(id, 100);
    }

    /// the feed's last update before the close, an update during the closed weekend gap, then Monday's first update
    function _weekend(int256 closeP, int256 openP) internal returns (uint80 rc, uint80 ro) {
        rc = feed.push(closeP, closeAt - 30);
        feed.push(closeP, closeAt + 10 minutes); // after-hours print
        ro = feed.push(openP, openAt + 5);
        vm.warp(openAt + 1 hours);
    }

    function test_fully_backed_and_premium_paid() public {
        uint256 id = _open();
        eq(usdg.balanceOf(address(w)), 1_000e6 + 8e6, "1000 USDG backing plus 8 USDG premium");
        eq(usdg.balanceOf(buyer), 992e6, "premium left the buyer");
    }

    function test_a_gap_down_pays_each_unit_one_usdg() public {
        uint256 id = _open();
        (uint80 rc, uint80 ro) = _weekend(100e8, 93e8); // -7%
        w.settle(id, rc, ro);
        vm.prank(buyer);
        eq(w.claim(id), 100e6, "100 units pay 100 USDG");
        vm.prank(uw);
        eq(w.claim(id), 1_000e6 - 100e6 + 8e6, "underwriter keeps the rest and the premium");
        eq(usdg.balanceOf(address(w)), 0, "nothing left behind");
    }

    function test_a_small_gap_pays_nothing_to_buyers() public {
        uint256 id = _open();
        (uint80 rc, uint80 ro) = _weekend(100e8, 97e8); // -3%, below 5%
        w.settle(id, rc, ro);
        vm.prank(buyer);
        vm.expectRevert(bytes("nothing"));
        w.claim(id);
        vm.prank(uw);
        eq(w.claim(id), 1_000e6 + 8e6, "deposit and premium back");
    }

    function test_a_gap_up_does_not_trigger_a_down_cover() public {
        uint256 id = _open();
        (uint80 rc, uint80 ro) = _weekend(100e8, 110e8);
        w.settle(id, rc, ro);
        (,,,,,,,,,, bool triggered,,,,) = w.covers(id);
        ok(!triggered, "up move, down cover");
    }

    function test_the_wrong_rounds_are_refused() public {
        uint256 id = _open();
        (uint80 rc, uint80 ro) = _weekend(100e8, 90e8);
        vm.expectRevert(bytes("not the close round"));
        w.settle(id, rc + 1, ro); // the after-hours print is not the close
        vm.expectRevert(bytes("not the open round"));
        w.settle(id, rc, ro - 1); // a weekend print is not the open
    }

    function test_no_buying_after_the_close() public {
        uint256 id = _open();
        vm.warp(closeAt);
        vm.prank(buyer);
        vm.expectRevert(bytes("closed"));
        w.buy(id, 1);
    }

    function test_late_settlement_refunds_everyone() public {
        uint256 id = _open();
        _weekend(100e8, 80e8);
        vm.warp(openAt + 7 days);
        vm.expectRevert(bytes("window"));
        w.settle(id, 2, 4);
        w.refund(id);
        vm.prank(buyer);
        eq(w.claim(id), 8e6, "premium back");
        vm.prank(uw);
        eq(w.claim(id), 1_000e6, "deposit back");
    }

    function test_no_double_claim() public {
        uint256 id = _open();
        (uint80 rc, uint80 ro) = _weekend(100e8, 90e8);
        w.settle(id, rc, ro);
        vm.prank(buyer);
        w.claim(id);
        vm.prank(buyer);
        vm.expectRevert(bytes("nothing"));
        w.claim(id);
    }

    /// fuzz: whatever Monday does, the contract pays out exactly what it holds
    function testFuzz_books_balance(int64 move, uint64 bought) public {
        uint64 units = uint64(bound(uint256(bought), 1, 1_000));
        vm.prank(uw);
        uint256 id = w.open(address(feed), closeAt, openAt, CorbelWeekendCover.Side.Either, 300, 50_000, 1_000);
        usdg.mint(buyer, 1_000e6);
        vm.prank(buyer);
        w.buy(id, units);
        int256 openP = 100e8 + (int256(move) % 30e8);
        (uint80 rc, uint80 ro) = _weekend(100e8, openP > 0 ? openP : int256(1));
        w.settle(id, rc, ro);
        (,,,,,,,,,, bool t,,,,) = w.covers(id);
        if (t) {
            vm.prank(buyer);
            w.claim(id);
        }
        vm.prank(uw);
        w.claim(id);
        eq(usdg.balanceOf(address(w)), 0, "everything paid out");
    }

    function bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        return lo + (x % (hi - lo + 1));
    }
}
