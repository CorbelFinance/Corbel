// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelOne} from "../../../src/one/CorbelOne.sol";

interface IERC20F {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

interface IWETHF {
    function deposit() external payable;
}

interface IRouterF {
    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        returns (uint256[] memory);
    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory);
}

interface IVaultF {
    function asset() external view returns (address);
    function balanceOf(address) external view returns (uint256);
    function previewRedeem(uint256) external view returns (uint256);
}

/// Corbel One on a fork of Robinhood Chain: USDG earns in the live Steakhouse USDG Morpho vault and is spent through
/// the live V2 router in one step.
contract OneRobinhoodForkTest is Test {
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant ROUTER = 0x89e5DB8B5aA49aA85AC63f691524311AEB649eba;
    address constant STEAK_USDG = 0xBeEff033F34C046626B8D0A041844C5d1A5409dd;
    address alice = address(0xA11CE0002);
    address bob = address(0xB0B0002);
    CorbelOne one;

    function setUp() public {
        // the relay serves recent state only: fork the head unless a block is given (RH_FORK_BLOCK)
        uint256 b = vm.envOr("RH_FORK_BLOCK", uint256(0));
        if (b == 0) vm.createSelectFork("robinhood");
        else vm.createSelectFork("robinhood", b);
        one = new CorbelOne(USDG, STEAK_USDG, address(this), 1_000_000e6);
    }

    function _usdg(address who, uint256 ethIn) internal returns (uint256 got) {
        vm.deal(who, ethIn);
        vm.startPrank(who);
        IWETHF(WETH).deposit{value: ethIn}();
        IERC20F(WETH).approve(ROUTER, ethIn);
        address[] memory p = new address[](2);
        p[0] = WETH;
        p[1] = USDG;
        got = IRouterF(ROUTER).swapExactTokensForTokens(ethIn, 1, p, who, block.timestamp)[1];
        IERC20F(USDG).approve(address(one), type(uint256).max);
        vm.stopPrank();
    }

    function test_depositEarnsInTheMorphoVaultAndComesBack() public {
        assertEq(IVaultF(STEAK_USDG).asset(), USDG);
        uint256 got = _usdg(alice, 0.5 ether);
        uint256 amt = got / 2;
        vm.prank(alice);
        uint256 s = one.deposit(amt, alice);
        assertEq(one.idleAssets(), 0, "all placed in the vault");
        (uint256 held, uint256 val) = one.earningAssets();
        assertGt(held, 0);
        assertApproxEqAbs(val, amt, 2);

        vm.warp(block.timestamp + 30 days);
        (, uint256 later) = one.earningAssets();
        assertGe(later + 2, amt, "never less after a month (no loss in the vault)");

        uint256 cash = IERC20F(USDG).balanceOf(alice);
        vm.prank(alice);
        uint256 back = one.redeem(s, alice, alice);
        assertEq(IERC20F(USDG).balanceOf(alice), cash + back);
        assertGe(back + 2, amt);
    }

    function test_exitInKindHandsOverVaultShares() public {
        uint256 got = _usdg(alice, 0.2 ether);
        vm.prank(alice);
        uint256 s = one.deposit(got, alice);
        vm.prank(alice);
        (, uint256 vs) = one.exitInKind(s, alice, alice);
        assertEq(IVaultF(STEAK_USDG).balanceOf(alice), vs);
        assertApproxEqRel(IVaultF(STEAK_USDG).previewRedeem(vs), got, 1e15); // within 0.1%
    }

    function test_spendSwapsFromTheBalanceInOneStep() public {
        uint256 got = _usdg(alice, 0.5 ether);
        vm.prank(alice);
        one.deposit(got, alice);
        uint256 amt = got / 4;
        address[] memory p = new address[](2);
        p[0] = USDG;
        p[1] = WETH;
        uint256 quote = IRouterF(ROUTER).getAmountsOut(amt, p)[1];
        CorbelOne.Swap memory sw = CorbelOne.Swap({
            target: ROUTER,
            payFirst: false,
            data: abi.encodeCall(IRouterF.swapExactTokensForTokens, (amt, (quote * 99) / 100, p, bob, block.timestamp)),
            tokenOut: WETH,
            minOut: (quote * 99) / 100,
            receiver: bob
        });
        vm.prank(alice);
        uint256 out = one.spend(amt, alice, sw);
        assertEq(IERC20F(WETH).balanceOf(bob), out);
        assertGe(out, (quote * 99) / 100);
        assertApproxEqAbs(one.maxWithdraw(alice), got - amt, 3);
        assertEq(IERC20F(USDG).balanceOf(address(one.spender())), 0);
    }
}
