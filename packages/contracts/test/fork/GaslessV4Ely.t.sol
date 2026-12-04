// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Base} from "../Base.sol";
import {CorbelGaslessV4} from "../../src/CorbelGaslessV4.sol";
import {CorbelOrdersV4} from "../../src/CorbelOrdersV4.sol";
import {IERC20Min, IPoolManager, PoolKey} from "../../src/interfaces/External.sol";

interface IPermitToken {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function nonces(address) external view returns (uint256);
}

/// Swap without gas on a fork of Elysium: a wallet holding only USDC signs a permit and an intent, a relayer pays the
/// gas, the wallet receives native HYPE. Run with --fork-url http://127.0.0.1:8547 (the read-only relay).
contract GaslessV4ElyForkTest is Base {
    IPoolManager constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    address constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;
    bytes32 constant PERMIT_TYPEHASH = keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    uint256 constant PK = 0xA11CE;
    address owner;
    address relayer = address(0xBEEF);
    CorbelGaslessV4 g;

    /// native HYPE / USDC, fees taken by its hook
    function pool() internal pure returns (PoolKey memory) {
        return PoolKey(address(0), USDC, 0, 400, 0x506F3dFBa030AbD60f1e5c9ac0815d67Aff614C0);
    }

    function setUp() public {
        owner = vm.addr(PK);
        g = new CorbelGaslessV4(PM);
        // the owner gets USDC: a one-slice order through the same pool, then it holds no HYPE at all
        CorbelOrdersV4 o = new CorbelOrdersV4(PM);
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        uint256 id = o.place{value: 1 ether}(address(0), USDC, 1, 1 ether, 1, 0, 0, 0);
        o.fill(id, pool());
        ok(owner.balance == 0, "owner has no HYPE");
        gte(IERC20Min(USDC).balanceOf(owner), 1e6, "owner holds USDC");
    }

    function _signed(uint256 amount, uint256 fee, uint256 minOut, uint256 nonce) internal view returns (CorbelGaslessV4.Intent memory it, uint8 v, bytes32 r, bytes32 s, uint8 pv, bytes32 pr, bytes32 ps) {
        uint256 deadline = block.timestamp + 1 hours;
        it = CorbelGaslessV4.Intent(owner, USDC, amount, keccak256(abi.encode(pool())), minOut, fee, deadline, nonce);
        (v, r, s) = vm.sign(PK, g.digest(it));
        bytes32 ph = keccak256(abi.encode(PERMIT_TYPEHASH, owner, address(g), amount, IPermitToken(USDC).nonces(owner), deadline));
        (pv, pr, ps) = vm.sign(PK, keccak256(abi.encodePacked("\x19\x01", IPermitToken(USDC).DOMAIN_SEPARATOR(), ph)));
    }

    function test_usdc_to_native_hype_without_gas() public {
        uint256 amount = IERC20Min(USDC).balanceOf(owner) / 2;
        (CorbelGaslessV4.Intent memory it, uint8 v, bytes32 r, bytes32 s, uint8 pv, bytes32 pr, bytes32 ps) = _signed(amount, 10_000, 1, 1);
        vm.prank(relayer);
        uint256 out = g.swap(it, pool(), v, r, s, pv, pr, ps);
        gte(owner.balance, 1, "owner received HYPE");
        eq(owner.balance, out, "measured out");
        eq(IERC20Min(USDC).balanceOf(relayer), 10_000, "relayer fee in USDC");
        eq(IERC20Min(USDC).balanceOf(address(g)), 0, "nothing kept");
    }

    function test_nonce_works_once() public {
        uint256 amount = IERC20Min(USDC).balanceOf(owner) / 4;
        (CorbelGaslessV4.Intent memory it, uint8 v, bytes32 r, bytes32 s, uint8 pv, bytes32 pr, bytes32 ps) = _signed(amount, 0, 1, 7);
        vm.prank(relayer);
        g.swap(it, pool(), v, r, s, pv, pr, ps);
        vm.prank(relayer);
        vm.expectRevert(bytes("nonce used"));
        g.swap(it, pool(), v, r, s, pv, pr, ps);
    }

    function test_floor_holds() public {
        uint256 amount = IERC20Min(USDC).balanceOf(owner) / 4;
        (CorbelGaslessV4.Intent memory it, uint8 v, bytes32 r, bytes32 s, uint8 pv, bytes32 pr, bytes32 ps) = _signed(amount, 0, type(uint128).max, 2);
        vm.prank(relayer);
        vm.expectRevert(bytes("below floor"));
        g.swap(it, pool(), v, r, s, pv, pr, ps);
    }

    function test_relayer_cannot_change_pool_or_fee() public {
        uint256 amount = IERC20Min(USDC).balanceOf(owner) / 4;
        (CorbelGaslessV4.Intent memory it, uint8 v, bytes32 r, bytes32 s, uint8 pv, bytes32 pr, bytes32 ps) = _signed(amount, 0, 1, 3);
        PoolKey memory other = PoolKey(USDC, 0xbA876237B0F021A6c6D852d6c26E107997cC5E81, 0x800000, 10, 0xBA9D1F542E82289aA658049Aaa8C575340D43DE3);
        vm.prank(relayer);
        vm.expectRevert(bytes("pool"));
        g.swap(it, other, v, r, s, pv, pr, ps);
        it.fee = amount / 2; // a bigger fee than signed
        vm.prank(relayer);
        vm.expectRevert(bytes("intent"));
        g.swap(it, pool(), v, r, s, pv, pr, ps);
    }

    function test_expired() public {
        uint256 amount = IERC20Min(USDC).balanceOf(owner) / 4;
        (CorbelGaslessV4.Intent memory it, uint8 v, bytes32 r, bytes32 s, uint8 pv, bytes32 pr, bytes32 ps) = _signed(amount, 0, 1, 4);
        vm.warp(block.timestamp + 2 hours);
        vm.prank(relayer);
        vm.expectRevert(bytes("expired"));
        g.swap(it, pool(), v, r, s, pv, pr, ps);
    }

    function test_callback_only_from_pool_manager() public {
        vm.expectRevert(bytes("pm"));
        g.unlockCallback("");
    }
}
