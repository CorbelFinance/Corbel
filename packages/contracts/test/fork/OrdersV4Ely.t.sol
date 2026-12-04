// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base} from "../Base.sol";
import {CorbelOrdersV4} from "../../src/CorbelOrdersV4.sol";
import {IERC20Min, IPoolManager, IWETH, PoolKey} from "../../src/interfaces/External.sol";

/// CorbelOrdersV4 on a fork of Elysium (chain 99901), against its real Uniswap v4 pool manager and real TOKEN pools.
/// Run: forge test --match-contract OrdersV4ElyForkTest --fork-url http://127.0.0.1:8547 (the read-only relay).
contract OrdersV4ElyForkTest is Base {
    IPoolManager constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    address constant WHYPE = 0xbA876237B0F021A6c6D852d6c26E107997cC5E81;
    address constant TOKEN = 0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0;
    address constant HOOK = 0xd47020285b80Bb3f4a4BcbDf4f4D2891ba24BDe3;

    address owner = address(0x0A11CE);
    address filler = address(0xF111E5);
    CorbelOrdersV4 o;

    function setUp() public {
        o = new CorbelOrdersV4(PM);
        vm.deal(owner, 10 ether);
        vm.deal(filler, 1 ether);
    }

    /// TOKEN / native HYPE, fee 0.3%, no hook
    function plain() internal pure returns (PoolKey memory) {
        return PoolKey(address(0), TOKEN, 3000, 60, address(0));
    }

    /// TOKEN / WHYPE, the deepest TOKEN pool: dynamic fee set by its hook
    function hooked() internal pure returns (PoolKey memory) {
        return PoolKey(WHYPE, TOKEN, 0x800000, 50, HOOK);
    }

    function _buy(uint128 amt) internal returns (uint256 got) {
        vm.prank(owner);
        uint256 id = o.place{value: amt}(address(0), TOKEN, 1, amt, 1, 0, 0, 30);
        uint256 before = IERC20Min(TOKEN).balanceOf(owner);
        vm.prank(filler);
        o.fill(id, plain());
        got = IERC20Min(TOKEN).balanceOf(owner) - before;
    }

    function test_native_in_fills_to_owner_and_pays_tip() public {
        uint256 fb = filler.balance;
        uint256 got = _buy(0.1 ether);
        gte(got, 1, "owner got TOKEN");
        eq(filler.balance - fb, (0.1 ether * 30) / 10_000, "tip in HYPE");
        eq(address(o).balance, 0, "nothing left in the contract");
        (,,, uint96 left,,,,,,) = o.orders(1);
        eq(left, 0, "order done");
    }

    function test_floor_holds() public {
        vm.prank(owner);
        uint256 id = o.place{value: 0.1 ether}(address(0), TOKEN, 1, 0.1 ether, type(uint128).max, 0, 0, 0);
        vm.prank(filler);
        vm.expectRevert(bytes("below limit"));
        o.fill(id, plain());
        (,,, uint96 left,,,,,,) = o.orders(id);
        eq(left, 1, "order untouched");
        eq(address(o).balance, 0.1 ether, "input still escrowed");
    }

    function test_cancel_refunds_native() public {
        uint256 b = owner.balance;
        vm.startPrank(owner);
        uint256 id = o.place{value: 0.3 ether}(address(0), TOKEN, 3, 0.1 ether, 1, 1 days, 0, 0);
        o.cancel(id);
        vm.stopPrank();
        eq(owner.balance, b, "all back");
        eq(address(o).balance, 0, "empty");
    }

    function test_only_owner_cancels() public {
        vm.prank(owner);
        uint256 id = o.place{value: 0.1 ether}(address(0), TOKEN, 1, 0.1 ether, 1, 0, 0, 0);
        vm.prank(filler);
        vm.expectRevert(bytes("owner"));
        o.cancel(id);
    }

    function test_token_in_native_out() public {
        uint256 k = _buy(0.2 ether);
        vm.startPrank(owner);
        IERC20Min(TOKEN).approve(address(o), k);
        uint256 id = o.place(TOKEN, address(0), 1, uint128(k), 1, 0, 0, 30);
        vm.stopPrank();
        uint256 b = owner.balance;
        vm.prank(filler);
        uint256 out = o.fill(id, plain());
        gte(owner.balance - b, 1, "owner got HYPE");
        eq(owner.balance - b, out, "measured out");
        eq(IERC20Min(TOKEN).balanceOf(address(o)), 0, "no TOKEN left");
        gte(IERC20Min(TOKEN).balanceOf(filler), 1, "tip in TOKEN");
    }

    function test_hook_pool_with_whype() public {
        vm.startPrank(owner);
        IWETH(WHYPE).deposit{value: 0.2 ether}();
        IERC20Min(WHYPE).approve(address(o), 0.2 ether);
        uint256 id = o.place(WHYPE, TOKEN, 1, 0.2 ether, 1, 0, 0, 0);
        vm.stopPrank();
        uint256 before = IERC20Min(TOKEN).balanceOf(owner);
        vm.prank(filler);
        o.fill(id, hooked());
        gte(IERC20Min(TOKEN).balanceOf(owner) - before, 1, "owner got TOKEN through the hook pool");
        eq(IERC20Min(WHYPE).balanceOf(address(o)), 0, "no WHYPE left");
    }

    function test_wrong_pool_refused() public {
        vm.startPrank(owner);
        IWETH(WHYPE).deposit{value: 0.1 ether}();
        IERC20Min(WHYPE).approve(address(o), 0.1 ether);
        uint256 id = o.place(WHYPE, TOKEN, 1, 0.1 ether, 1, 0, 0, 0);
        vm.stopPrank();
        vm.prank(filler);
        vm.expectRevert(bytes("pool"));
        o.fill(id, plain()); // native HYPE pool for a WHYPE order
    }

    function test_dca_waits_for_its_interval() public {
        vm.prank(owner);
        uint256 id = o.place{value: 0.2 ether}(address(0), TOKEN, 2, 0.1 ether, 1, 1 days, 0, 0);
        vm.prank(filler);
        o.fill(id, plain());
        vm.prank(filler);
        vm.expectRevert(bytes("not yet"));
        o.fill(id, plain());
        vm.warp(block.timestamp + 1 days);
        vm.prank(filler);
        o.fill(id, plain());
        eq(address(o).balance, 0, "both slices spent");
    }

    function test_expiry() public {
        vm.prank(owner);
        uint256 id = o.place{value: 0.1 ether}(address(0), TOKEN, 1, 0.1 ether, 1, 0, uint32(block.timestamp + 1 hours), 0);
        vm.warp(block.timestamp + 2 hours);
        vm.prank(filler);
        vm.expectRevert(bytes("expired"));
        o.fill(id, plain());
    }

    function test_callback_only_from_pool_manager() public {
        vm.expectRevert(bytes("pm"));
        o.unlockCallback("");
    }

    function test_refuses_stray_native() public {
        vm.prank(owner);
        (bool sent,) = address(o).call{value: 1}("");
        ok(!sent, "stray HYPE refused");
    }

    function test_value_must_match() public {
        vm.prank(owner);
        vm.expectRevert(bytes("value"));
        o.place{value: 0.05 ether}(address(0), TOKEN, 1, 0.1 ether, 1, 0, 0, 0);
        vm.prank(owner);
        vm.expectRevert(bytes("value"));
        o.place{value: 1}(TOKEN, address(0), 1, 1, 1, 0, 0, 0);
    }

    /// Money: for any size, number of slices and tip, filling some slices and cancelling the rest leaves the contract
    /// empty, pays the filler exactly its tips and returns the owner exactly the unfilled input.
    function testFuzz_fill_then_cancel_settles_exactly(uint96 fillsIn, uint128 amtIn, uint16 tipIn, uint8 doneIn) public {
        uint96 fills = uint96(1 + (fillsIn % 4));
        uint128 amt = uint128(0.001 ether + (amtIn % 0.05 ether));
        uint16 tip = uint16(tipIn % 101);
        uint256 done = doneIn % (uint256(fills) + 1);
        uint256 total = uint256(fills) * amt;
        vm.deal(owner, total);
        vm.prank(owner);
        uint256 id = o.place{value: total}(address(0), TOKEN, fills, amt, 1, fills == 1 ? 0 : 1 hours, 0, tip);
        uint256 fb = filler.balance;
        // time kept in a local: with via-ir, block.timestamp read in a loop can stay at its first value
        uint256 t = block.timestamp;
        for (uint256 i = 0; i < done; i++) {
            vm.prank(filler);
            o.fill(id, plain());
            t += 1 hours;
            vm.warp(t);
        }
        eq(filler.balance - fb, done * ((uint256(amt) * tip) / 10_000), "filler got exactly its tips");
        uint256 ob = owner.balance;
        vm.prank(owner);
        o.cancel(id);
        eq(owner.balance - ob, (uint256(fills) - done) * amt, "owner got exactly the unfilled input");
        eq(address(o).balance, 0, "contract empty");
    }
}
