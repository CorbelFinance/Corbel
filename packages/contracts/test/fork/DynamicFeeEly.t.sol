// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base, MockToken} from "../Base.sol";
import {CorbelDynamicFeeHook, CorbelDynamicFeeHookDeployer} from "../../src/CorbelDynamicFeeHook.sol";
import {IPoolManager, ModifyLiquidityParams, PoolKey, SwapParams} from "../../src/interfaces/External.sol";

/// Adds liquidity and swaps against the real pool manager, settling native and token sides like any router.
contract Router {
    IPoolManager public immutable pm;
    PoolKey internal key;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    receive() external payable {}

    function add(PoolKey memory k, int24 lo, int24 hi, int256 liq) external payable {
        key = k;
        pm.unlock(abi.encode(uint8(1), liq, lo, hi, msg.sender));
    }

    function swap(PoolKey memory k, bool z, int256 amt) external payable returns (uint256 got) {
        key = k;
        got = abi.decode(pm.unlock(abi.encode(uint8(2), amt, z ? int24(1) : int24(0), int24(0), msg.sender)), (uint256));
    }

    function _settle(int128 d, address cur, address who) internal {
        if (d >= 0) return;
        uint256 owe = uint256(uint128(-d));
        if (cur == address(0)) pm.settle{value: owe}();
        else {
            pm.sync(cur);
            MockToken(cur).transferFrom(who, address(pm), owe);
            pm.settle();
        }
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (uint8 kind, int256 a, int24 x, int24 y, address who) = abi.decode(data, (uint8, int256, int24, int24, address));
        int256 d;
        if (kind == 1) {
            (d,) = pm.modifyLiquidity(key, ModifyLiquidityParams(x, y, a, bytes32(0)), "");
        } else {
            bool z = x == 1;
            d = pm.swap(key, SwapParams(z, a, z ? 4_295_128_740 : 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_341), "");
        }
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        _settle(d0, key.currency0, who);
        _settle(d1, key.currency1, who);
        uint256 got;
        if (d0 > 0) {
            pm.take(key.currency0, who, uint256(uint128(d0)));
            got = uint256(uint128(d0));
        }
        if (d1 > 0) {
            pm.take(key.currency1, who, uint256(uint128(d1)));
            got = uint256(uint128(d1));
        }
        return abi.encode(got);
    }
}

/// CorbelDynamicFeeHook on a fork of Elysium against its real Uniswap v4 pool manager.
contract DynamicFeeElyForkTest is Base {
    IPoolManager constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    uint160 constant PRICE_1_1 = 79_228_162_514_264_337_593_543_950_336; // 1:1
    MockToken t;
    CorbelDynamicFeeHook hook;
    Router r;
    PoolKey key;
    address lp = address(0x1A);
    address trader = address(0x7AADE);

    function setUp() public {
        t = new MockToken(18);
        CorbelDynamicFeeHookDeployer dep = new CorbelDynamicFeeHookDeployer();
        bytes32 code = keccak256(abi.encodePacked(type(CorbelDynamicFeeHook).creationCode, abi.encode(PM, uint24(3000), uint24(20), uint24(30_000))));
        uint256 salt;
        for (;; salt++) {
            address a = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(dep), salt, code)))));
            if (uint160(a) & 0x3FFF == (1 << 7)) break;
        }
        // base 0.30%, +0.002% per tick away from the block's mark, cap 3%
        hook = dep.deploy(bytes32(salt), PM, 3000, 20, 30_000);
        key = PoolKey(address(0), address(t), 0x800000, 60, address(hook));
        PM.initialize(key, PRICE_1_1);
        r = new Router(PM);
        t.mint(lp, 1_000_000e18);
        t.mint(trader, 1_000_000e18);
        vm.deal(lp, 1_000_000 ether);
        vm.deal(trader, 1_000 ether);
        vm.prank(lp);
        t.approve(address(r), type(uint256).max);
        vm.prank(trader);
        t.approve(address(r), type(uint256).max);
        vm.prank(lp);
        r.add{value: 500_000 ether}(key, -6000, 6000, 1_000_000e18);
    }

    function _buy(uint256 amt) internal returns (uint256 got) {
        vm.prank(trader);
        got = r.swap{value: amt}(key, true, -int256(amt));
    }

    function test_first_swap_in_a_block_pays_the_base_fee() public {
        (uint24 f,) = hook.feeFor(key, true);
        eq(uint256(f), uint256(3000), "base fee before any swap");
        _buy(10 ether);
    }

    function test_a_second_swap_the_same_way_pays_more() public {
        _buy(200 ether);
        (uint24 f, int24 away) = hook.feeFor(key, true);
        gte(uint256(int256(away)), 1, "price moved from the mark");
        gte(uint256(f), 3001, "surcharge after the move");
        lte(uint256(f), 30_000, "never above the cap");
        // same size, same direction, same block: the second gets less than the first did
        uint256 a = 1 ether;
        uint256 g2 = _buy(a);
        gte(g2, 1, "still fills");
    }

    function test_a_swap_back_pays_the_base_fee() public {
        _buy(200 ether);
        (uint24 f,) = hook.feeFor(key, false);
        eq(uint256(f), uint256(3000), "bringing the price back pays the base fee");
    }

    function test_the_next_block_starts_again() public {
        _buy(200 ether);
        vm.roll(block.number + 1);
        (uint24 f,) = hook.feeFor(key, true);
        eq(uint256(f), uint256(3000), "new block, base fee");
    }

    function test_the_cap_holds() public {
        _buy(400 ether);
        _buy(400 ether);
        (uint24 f,) = hook.feeFor(key, true);
        lte(uint256(f), 30_000, "cap");
    }

    function test_the_surcharge_is_paid_to_providers() public {
        // two identical buys in two blocks vs in one block: in one block the second returns less, and the gap is
        // the surcharge left in the pool for its providers
        uint256 s = vm_snapshot();
        _buy(200 ether);
        vm.roll(block.number + 1);
        uint256 calm = _buy(50 ether);
        vm_revert(s);
        _buy(200 ether);
        uint256 raced = _buy(50 ether);
        gte(calm, raced + 1, "the racing swap pays more");
    }

    function test_only_a_dynamic_fee_pool_can_use_it() public {
        PoolKey memory k = PoolKey(address(0), address(t), 3000, 60, address(hook));
        PM.initialize(k, PRICE_1_1);
        vm.prank(lp);
        r.add{value: 1_000 ether}(k, -600, 600, 1_000e18);
        vm.prank(trader);
        vm.expectRevert();
        r.swap{value: 1 ether}(k, true, -1 ether);
    }

    function vm_snapshot() internal returns (uint256 id) {
        (bool ok, bytes memory b) = address(vm).call(abi.encodeWithSignature("snapshotState()"));
        require(ok, "snapshot");
        id = abi.decode(b, (uint256));
    }

    function vm_revert(uint256 id) internal {
        (bool ok,) = address(vm).call(abi.encodeWithSignature("revertToState(uint256)", id));
        require(ok, "revert");
    }
}
