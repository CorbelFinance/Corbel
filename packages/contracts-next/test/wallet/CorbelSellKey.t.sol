// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelSellKey, ISellRouter} from "../../src/wallet/CorbelSellKey.sol";
import {MockToken, MockRouter} from "./utils/Mocks.sol";

contract CorbelSellKeyTest is Test {
    CorbelSellKey k;
    MockRouter router;
    MockToken tok;
    MockToken usd;
    MockToken mid;
    address owner = address(0xA11CE);
    address key = address(0xB0B);
    address[] path;

    function setUp() public {
        vm.warp(1_800_000_000);
        tok = new MockToken("TOK");
        usd = new MockToken("USD");
        mid = new MockToken("MID");
        router = new MockRouter(address(0xEEEE));
        router.setRate(address(usd), 2e18); // 2 USD per TOK
        router.setRate(address(mid), 1e18);
        k = new CorbelSellKey(ISellRouter(address(router)));
        tok.mint(owner, 1000e18);
        vm.prank(owner);
        tok.approve(address(k), type(uint256).max);
        path.push(address(tok));
        path.push(address(usd));
    }

    function _grant(uint128 amount, uint128 floor, uint64 until) internal {
        vm.prank(owner);
        k.grant(key, address(tok), address(usd), amount, floor, until);
    }

    function test_key_sells_owner_is_paid() public {
        _grant(100e18, 1.5e18, uint64(block.timestamp + 1 days));
        vm.prank(key);
        uint256 got = k.sell(owner, 10e18, path);
        assertEq(got, 20e18, "paid at the rate");
        assertEq(usd.balanceOf(owner), 20e18, "owner got it");
        assertEq(usd.balanceOf(key), 0, "key got nothing");
        assertEq(tok.balanceOf(key), 0, "key holds no token");
        assertEq(k.remaining(owner, key), 90e18, "allowance down");
        assertEq(tok.balanceOf(address(k)), 0, "nothing stays");
        assertEq(tok.allowance(address(k), address(router)), 0, "router approval reset");
    }

    function test_floor_checked_by_the_contract_itself() public {
        _grant(100e18, 1.9e18, uint64(block.timestamp + 1 days));
        router.setShort(1000); // pays 10% less and ignores the floor it was given
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.BelowFloor.selector);
        k.sell(owner, 10e18, path);
    }

    function test_never_more_than_granted() public {
        _grant(10e18, 1e18, uint64(block.timestamp + 1 days));
        vm.prank(key);
        k.sell(owner, 6e18, path);
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.BadAmount.selector);
        k.sell(owner, 5e18, path);
    }

    function test_not_after_the_date() public {
        _grant(10e18, 1e18, uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 1 hours + 1);
        assertEq(k.remaining(owner, key), 0, "nothing after the date");
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.Expired.selector);
        k.sell(owner, 1e18, path);
    }

    function test_path_rules() public {
        _grant(10e18, 1e18, uint64(block.timestamp + 1 days));
        address[] memory p = new address[](2);
        (p[0], p[1]) = (address(usd), address(usd));
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.BadPath.selector);
        k.sell(owner, 1e18, p);
        (p[0], p[1]) = (address(tok), address(mid));
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.BadPath.selector);
        k.sell(owner, 1e18, p);
        address[] memory longP = new address[](5);
        longP[0] = address(tok);
        longP[1] = address(mid);
        longP[2] = address(mid);
        longP[3] = address(mid);
        longP[4] = address(usd);
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.BadPath.selector);
        k.sell(owner, 1e18, longP);
        // through a coin in between is fine
        address[] memory three = new address[](3);
        (three[0], three[1], three[2]) = (address(tok), address(mid), address(usd));
        vm.prank(key);
        k.sell(owner, 1e18, three);
        assertEq(usd.balanceOf(owner), 2e18, "paid via the middle coin");
    }

    function test_revoke_and_other_keys() public {
        _grant(10e18, 1e18, uint64(block.timestamp + 1 days));
        vm.prank(address(0xBAD));
        vm.expectRevert(CorbelSellKey.NoGrant.selector);
        k.sell(owner, 1e18, path);
        vm.prank(owner);
        k.revoke(key);
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.NoGrant.selector);
        k.sell(owner, 1e18, path);
    }

    function test_grant_checks() public {
        vm.startPrank(owner);
        vm.expectRevert(CorbelSellKey.BadGrant.selector);
        k.grant(owner, address(tok), address(usd), 1, 1, uint64(block.timestamp + 1));
        vm.expectRevert(CorbelSellKey.BadGrant.selector);
        k.grant(key, address(tok), address(tok), 1, 1, uint64(block.timestamp + 1));
        vm.expectRevert(CorbelSellKey.BadGrant.selector);
        k.grant(key, address(tok), address(usd), 0, 1, uint64(block.timestamp + 1));
        vm.expectRevert(CorbelSellKey.BadGrant.selector);
        k.grant(key, address(tok), address(usd), 1, 0, uint64(block.timestamp + 1));
        vm.expectRevert(CorbelSellKey.Expired.selector);
        k.grant(key, address(tok), address(usd), 1, 1, uint64(block.timestamp));
        vm.stopPrank();
    }

    function test_tiny_sale_refused() public {
        _grant(10e18, 1, uint64(block.timestamp + 1 days)); // 1 unit of out per 1e18 token
        vm.prank(key);
        vm.expectRevert(CorbelSellKey.TooSmall.selector);
        k.sell(owner, 1e17, path);
    }

    /// a balance someone sends to the contract can neither block sales nor be sold
    function test_a_donation_does_not_block_sales() public {
        _grant(10e18, 1e18, uint64(block.timestamp + 1 days));
        tok.mint(address(k), 1);
        vm.prank(key);
        k.sell(owner, 1e18, path);
        assertEq(tok.balanceOf(address(k)), 1, "donation untouched");
    }

    function test_taxed_token_sells_against_the_full_floor() public {
        tok.setTax(500); // 5% on every transfer
        _grant(10e18, 1.5e18, uint64(block.timestamp + 1 days));
        vm.prank(key);
        uint256 got = k.sell(owner, 1e18, path);
        // 1e18 leaves the owner, 0.95e18 reaches the contract and is sold whole (the mock prices what it is asked to pull)
        assertEq(got, 1.9e18, "sold what arrived");
        assertEq(tok.balanceOf(address(k)), 0, "nothing stays");
    }

    function testFuzz_sale_within_grant(uint128 amount, uint128 sale, uint64 rateBps) public {
        amount = uint128(bound(amount, 1e12, 1000e18));
        sale = uint128(bound(sale, 1e12, amount));
        rateBps = uint64(bound(rateBps, 1, 50_000));
        router.setRate(address(usd), uint256(rateBps) * 1e14);
        _grant(amount, 1e14, uint64(block.timestamp + 1 days)); // floor 0.0001 USD per TOK
        uint256 floor = k.floorFor(owner, key, sale);
        vm.prank(key);
        if (floor == 0) {
            vm.expectRevert(CorbelSellKey.TooSmall.selector);
            k.sell(owner, sale, path);
            return;
        }
        uint256 got = k.sell(owner, sale, path);
        assertGe(got, floor, "at least the floor");
        assertEq(usd.balanceOf(owner), got, "all to the owner");
        assertEq(k.remaining(owner, key), amount - sale, "left");
        assertEq(tok.balanceOf(owner), 1000e18 - sale, "exactly the sale left the owner");
    }
}

/// Handler for the invariant run: random keys sell random amounts, the owner regrants and revokes.
contract SellKeyHandler is Test {
    CorbelSellKey public k;
    MockToken public tok;
    MockToken public usd;
    address public owner = address(0xA11CE);
    address public key = address(0xB0B);
    uint256 public sold;

    constructor(CorbelSellKey k_, MockToken tok_, MockToken usd_) {
        (k, tok, usd) = (k_, tok_, usd_);
    }

    function grant(uint128 amount) external {
        amount = uint128(bound(amount, 1e18, 100e18));
        vm.prank(owner);
        k.grant(key, address(tok), address(usd), amount, 1e18, uint64(block.timestamp + 1 days));
    }

    function sell(uint256 amount) external {
        uint256 left = k.remaining(owner, key);
        if (left < 1e18) return;
        amount = bound(amount, 1e18, left);
        address[] memory p = new address[](2);
        (p[0], p[1]) = (address(tok), address(usd));
        vm.prank(key);
        k.sell(owner, amount, p);
        sold += amount;
    }

    function revoke() external {
        vm.prank(owner);
        k.revoke(key);
    }
}

contract CorbelSellKeyInvariant is Test {
    CorbelSellKey k;
    MockToken tok;
    MockToken usd;
    SellKeyHandler h;

    function setUp() public {
        tok = new MockToken("TOK");
        usd = new MockToken("USD");
        MockRouter router = new MockRouter(address(0xEEEE));
        router.setRate(address(usd), 2e18);
        k = new CorbelSellKey(ISellRouter(address(router)));
        h = new SellKeyHandler(k, tok, usd);
        tok.mint(h.owner(), 1e30);
        vm.prank(h.owner());
        tok.approve(address(k), type(uint256).max);
        targetContract(address(h));
    }

    function invariant_contract_holds_nothing() public view {
        assertEq(tok.balanceOf(address(k)), 0);
        assertEq(usd.balanceOf(address(k)), 0);
    }

    function invariant_key_never_gains() public view {
        assertEq(tok.balanceOf(h.key()), 0);
        assertEq(usd.balanceOf(h.key()), 0);
    }

    function invariant_owner_paid_for_every_sale() public view {
        assertEq(usd.balanceOf(h.owner()), h.sold() * 2, "2 USD per TOK sold");
        assertEq(tok.balanceOf(h.owner()), 1e30 - h.sold());
    }
}
