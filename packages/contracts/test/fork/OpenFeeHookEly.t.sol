// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base, MockToken} from "../Base.sol";
import {CorbelOpenFeeHook, CorbelOpenFeeHookDeployer} from "../../src/CorbelOpenFeeHook.sol";
import {IPoolManager, ModifyLiquidityParams, PoolKey} from "../../src/interfaces/External.sol";
import {Swapper} from "./Swapper.sol";

/// An outside liquidity provider, the way any position manager reaches the pool: unlock, modify, settle, take.
contract Provider {
    IPoolManager public immutable pm;
    PoolKey internal key;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    receive() external payable {}

    /// Returns (native paid in, token paid in, native got back, token got back)
    function modify(PoolKey memory k, int24 lo, int24 hi, int256 liq) external payable returns (uint256, uint256, uint256, uint256) {
        key = k;
        return abi.decode(pm.unlock(abi.encode(lo, hi, liq)), (uint256, uint256, uint256, uint256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        (int24 lo, int24 hi, int256 liq) = abi.decode(data, (int24, int24, int256));
        (int256 d,) = pm.modifyLiquidity(key, ModifyLiquidityParams(lo, hi, liq, bytes32(0)), "");
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        uint256 np = d0 < 0 ? uint256(uint128(-d0)) : 0;
        uint256 tp = d1 < 0 ? uint256(uint128(-d1)) : 0;
        uint256 ng = d0 > 0 ? uint256(uint128(d0)) : 0;
        uint256 tg = d1 > 0 ? uint256(uint128(d1)) : 0;
        if (np > 0) pm.settle{value: np}();
        if (tp > 0) {
            pm.sync(key.currency1);
            MockToken(key.currency1).transfer(address(pm), tp);
            pm.settle();
        }
        if (ng > 0) pm.take(address(0), address(this), ng);
        if (tg > 0) pm.take(key.currency1, address(this), tg);
        return abi.encode(np, tp, ng, tg);
    }
}

/// CorbelOpenFeeHook on a fork of Elysium (chain 99901), against its real Uniswap v4 pool manager.
/// Run: forge test --match-contract OpenFeeHookElyForkTest --fork-url http://127.0.0.1:8547 (a read-only relay).
contract OpenFeeHookElyForkTest is Base {
    IPoolManager constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    uint160 constant PRICE = 79_228_162_514_264_337_593_543_950_336_000; // 1 native = 1,000,000 token

    address owner = address(0x0A11CE);
    address feeTo = address(0xFEE);
    address trader = address(0x7AADE);
    MockToken t;
    CorbelOpenFeeHook hook;
    Swapper s;
    Provider lp;
    PoolKey key;

    function _deploy() internal returns (CorbelOpenFeeHook h) {
        CorbelOpenFeeHookDeployer dep = new CorbelOpenFeeHookDeployer();
        bytes32 code = keccak256(abi.encodePacked(type(CorbelOpenFeeHook).creationCode, abi.encode(PM, address(t), owner, feeTo)));
        uint256 salt;
        for (;; salt++) {
            address a = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(dep), salt, code)))));
            if (uint160(a) & 0x3FFF == (1 << 13) | (1 << 6) | (1 << 2)) break;
        }
        h = dep.deploy(bytes32(salt), PM, address(t), owner, feeTo);
    }

    function setUp() public {
        t = new MockToken(18);
        hook = _deploy();
        s = new Swapper(PM);
        lp = new Provider(PM);
        key = hook.poolKey();
        t.mint(owner, 2_000_000_000e18);
        t.mint(trader, 100_000_000e18);
        t.mint(address(lp), 100_000_000e18);
        vm.deal(owner, 2_000 ether);
        vm.deal(trader, 1_000 ether);
        vm.deal(address(lp), 100 ether);
        vm.startPrank(owner);
        hook.open(PRICE);
        t.approve(address(hook), type(uint256).max);
        hook.addLiquidity{value: 100 ether}(-887_200, 887_200, 100_000e18, 150_000_000e18);
        vm.stopPrank();
        vm.prank(trader);
        t.approve(address(s), type(uint256).max);
    }

    function _buy(uint256 amt) internal returns (uint256 got) {
        vm.prank(trader);
        (,,, got) = s.swap{value: amt}(key, true, -int256(amt));
    }

    function _sell(uint256 amt) internal returns (uint256 got) {
        vm.prank(trader);
        (,, got,) = s.swap(key, false, -int256(amt));
    }

    // -------------------------------------------------------------- 3% in all: 2% creator, 1% to providers

    function test_buy_fee_arrives_as_native() public {
        _buy(1 ether);
        // 2% of the buy, sold back through the 1% LP fee: about 0.0198 native
        gte(hook.fees(), 0.0195 ether, "about 2% of the buy, in native");
        lte(hook.fees(), 0.02 ether, "never more than 2%");
        eq(hook.tokenFees(), uint256(0), "no CORBEL left over");
    }

    function test_a_trade_never_leaves_corbel_in_the_hook() public {
        _buy(50 ether);
        vm.prank(trader);
        s.swap(key, false, int256(0.3 ether)); // exact native out: CORBEL is the open side
        eq(hook.tokenFees(), uint256(0), "no CORBEL kept from trades");
        eq(t.balanceOf(address(hook)), uint256(0), "the hook holds no CORBEL");
    }

    function test_exact_out_buy_pays_on_top_of_the_native_in() public {
        vm.prank(trader);
        (uint256 paid,,, uint256 got) = s.swap{value: 5 ether}(key, true, int256(500_000e18));
        eq(got, uint256(500_000e18), "buyer gets exactly the CORBEL asked for");
        lte(hook.fees() - (paid * 200) / 10_000, 1, "fee = 2% of all the buyer paid");
    }

    function test_nothing_runs_before_a_swap() public view {
        // a hook that can change a swap before it runs (flag bit 3) is hidden by ladder builders until reviewed
        eq(uint256(uint160(address(hook)) & (1 << 3)), uint256(0), "no beforeSwapReturnDelta");
        eq(uint256(uint160(address(hook)) & (1 << 7)), uint256(0), "no beforeSwap");
        eq(uint256(uint160(address(hook)) & ((1 << 11) | (1 << 9))), uint256(0), "adds and removes are never checked");
    }

    function test_total_cost_is_about_3pct() public {
        // a tiny buy and sell back loses the two fees each way: about 1 - 0.97^2 = 5.9%
        uint256 got = _buy(0.01 ether);
        uint256 back = _sell(got);
        uint256 lossBps = ((0.01 ether - back) * 10_000) / 0.01 ether;
        gte(lossBps, 585, "round trip >= 5.85%");
        lte(lossBps, 595, "round trip <= 5.95%");
    }

    function test_pool_key_has_1pct_lp_fee() public view {
        eq(uint256(key.fee), uint256(10_000), "1% LP fee in the key");
    }

    // -------------------------------------------------------------- anyone can provide and withdraw

    function test_outsider_adds_earns_and_removes() public {
        (uint256 np, uint256 tp,,) = lp.modify(key, -887_200, 887_200, 10_000e18);
        gte(np, 1, "paid native in");
        gte(tp, 1, "paid token in");
        for (uint256 i; i < 5; i++) {
            uint256 got = _buy(2 ether);
            _sell(got);
        }
        (,, uint256 ng, uint256 tg) = lp.modify(key, -887_200, 887_200, -10_000e18);
        // value both legs at the current price (1e6 token per native, roughly): the position must be worth more
        uint256 inV = np * 1e6 + tp;
        uint256 outV = ng * 1e6 + tg;
        gte(outV, inV, "the provider got back more than it put in");
    }

    function test_single_sided_corbel_add_like_a_ladder() public {
        // a CORBEL-only band below the current price, the shape a ladder builds from one coin
        int24 now_ = hook.tick();
        int24 hi = (now_ / 200) * 200 - 200;
        (uint256 np, uint256 tp,,) = lp.modify(key, hi - 4_000, hi, 1_000e18);
        eq(np, uint256(0), "no native needed");
        gte(tp, 1, "CORBEL only");
    }

    function test_outsider_cannot_take_the_project_liquidity() public {
        vm.expectRevert();
        lp.modify(key, -887_200, 887_200, -1e18);
    }

    function test_no_second_pool_with_this_hook() public {
        PoolKey memory k = PoolKey(address(0), address(t), 3000, 60, address(hook));
        vm.expectRevert();
        PM.initialize(k, PRICE);
    }

    // -------------------------------------------------------------- the creator fee refills the pool

    function test_refill_puts_native_under_the_hours_low() public {
        for (uint256 i; i < 30; i++) _sell(2_000_000e18); // about 0.37 native of fees
        vm.roll(block.number + 1);
        uint256 f = hook.pot();
        (int24 lo,) = hook.refillBand();
        require(lo > hook.tick(), "band starts above the tick: native only, under the price");
        uint256 used = hook.refill();
        lte(f - used, 1_000, "the pot went in");
        eq(hook.refilled(), used, "counted");
        lte(hook.pot(), uint256(1_000), "pot empty but dust");
    }

    function test_pumping_before_a_refill_does_not_lift_the_band() public {
        for (uint256 i; i < 30; i++) _sell(2_000_000e18);
        vm.roll(block.number + 1);
        (int24 high,) = hook.settledHigh();
        // someone pumps CORBEL (tick down) and calls refill in the same block: the band stays under the old low
        _buy(30 ether);
        (int24 lo,) = hook.refillBand();
        require(lo > high, "band under the low of finished blocks");
        hook.refill();
    }

    function test_dumping_and_refilling_in_one_block_must_wait() public {
        // block numbers kept in a local: with via-ir a second block.number read can return the cached first one
        uint256 b = block.number;
        for (uint256 i; i < 30; i++) _sell(2_000_000e18);
        vm.roll(++b);
        // a seller pushes CORBEL down past the settled low and calls refill at once: refused
        _sell(20_000_000e18);
        vm.expectRevert(bytes("price moved in this block"));
        hook.refill();
        // a block later the move is history and refill runs
        vm.roll(++b);
        hook.refill();
    }

    function test_refill_needs_a_minimum() public {
        _sell(1_000_000e18); // about 0.02 native of fees
        vm.expectRevert(bytes("too little"));
        hook.refill();
    }

    function test_creator_fee_splits_80_to_feeTo_20_to_the_pool() public {
        _sell(1_000_000e18);
        uint256 total = hook.fees();
        gte(total, 1, "a fee was taken");
        lte(hook.pot() * 10_000, total * 2_000 + 10_000, "pool share about 20%");
        gte(hook.pot() * 10_000 + 10_000, total * 2_000, "pool share about 20%");
        eq(hook.owed(), total - hook.pot(), "the rest is owed to feeTo");
    }

    function test_collect_pays_feeTo_from_the_first_trade_and_keeps_the_pot() public {
        _sell(1_000_000e18);
        uint256 o = hook.owed();
        uint256 p = hook.pot();
        (uint256 a,) = hook.collect();
        eq(a, o, "everything owed went out");
        eq(feeTo.balance, o, "to the recipient");
        eq(hook.owed(), uint256(0), "nothing owed now");
        eq(hook.pot(), p, "the pot stays for the pool");
    }

    function test_the_pot_never_goes_to_feeTo() public {
        vm.deal(trader, 2_000 ether);
        uint256 b = block.number;
        for (uint256 i; i < 5; i++) {
            uint256 got = _buy(100 ether);
            _sell(got);
            vm.roll(++b);
            hook.refill();
            hook.collect();
        }
        lte(hook.pot(), uint256(1_000), "the pot went into the pool, not out");
        gte(hook.refilled(), 1 ether, "refills add up");
        eq(hook.owed(), uint256(0), "all owed paid");
    }

    function test_harvest_takes_project_lp_fees_into_the_pot() public {
        for (uint256 i; i < 3; i++) {
            uint256 got = _buy(2 ether);
            _sell(got);
        }
        uint256 f0 = hook.fees();
        hook.harvest(-887_200, 887_200);
        gte(hook.fees(), f0 + 1, "native LP fees in the pot");
        gte(hook.tokenFees(), 1, "CORBEL LP fees kept for feeTo");
    }

    function test_open_once_and_owner_only() public {
        vm.expectRevert(bytes("owner"));
        hook.open(PRICE);
        vm.prank(owner);
        vm.expectRevert(bytes("opened"));
        hook.open(PRICE);
        vm.expectRevert(bytes("owner"));
        hook.addLiquidity(-887_200, 887_200, 1, 0);
    }

    function test_fee_recipient_change_waits_two_days() public {
        vm.prank(owner);
        hook.announceFeeTo(address(0xBEEF));
        vm.expectRevert(bytes("not yet"));
        hook.applyFeeTo();
        vm.warp(block.timestamp + 2 days);
        hook.applyFeeTo();
        eq(hook.feeTo(), address(0xBEEF), "changed");
    }

    /// fuzz: the creator fee on an exact-in buy is 2% of the CORBEL out for any size
    function testFuzz_buy_fee_exact(uint96 raw) public {
        uint256 amt = (uint256(raw) % 20 ether) + 1_000;
        vm.deal(trader, amt);
        _buy(amt);
        // the fee is 2% of the CORBEL out, sold at the price after the buy: on a big buy that price is above the
        // average the buyer paid, so the native it fetches can pass 2% of the buy, never by much
        lte(hook.fees(), (amt * 250) / 10_000, "close to 2% of the buy");
        gte(hook.fees() * 10_000, (amt * 195) - 10_000, "at least 1.95% of the buy");
    }

    function test_renounce_leaves_no_owner() public {
        vm.prank(owner);
        hook.renounce();
        eq(hook.owner(), address(0), "no owner");
        vm.prank(owner);
        vm.expectRevert(bytes("owner"));
        hook.announceFeeTo(address(0xBEEF));
        // trading, providing and refills go on
        _sell(1_000_000e18);
        lp.modify(key, -887_200, 887_200, 1_000e18);
    }
}
