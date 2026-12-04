// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelAgentListing} from "../../src/wallet/CorbelAgentListing.sol";
import {MockToken, MockMandate, MockMandateFactory} from "./utils/Mocks.sol";

contract CorbelAgentListingTest is Test {
    CorbelAgentListing list;
    MockToken corbel;
    MockMandateFactory factory;
    address maker = address(0x3A4E);
    address agent = address(0xA6E);
    address dead = 0x000000000000000000000000000000000000dEaD;
    uint128 constant MIN = 1000e18;

    function setUp() public {
        vm.warp(1_800_000_000);
        corbel = new MockToken("CORBEL");
        factory = new MockMandateFactory();
        list = new CorbelAgentListing(address(corbel), MIN, 1000, [address(factory), address(0), address(0)]);
        corbel.mint(maker, 100_000e18);
        vm.prank(maker);
        corbel.approve(address(list), type(uint256).max);
    }

    function _listed(uint128 amount) internal {
        vm.prank(maker);
        list.lock(agent, amount, keccak256("card"));
        vm.prank(agent);
        list.confirm();
    }

    /// the factory's first CREATE uses nonce 1
    function _mandate(uint256 nonce) internal returns (MockMandate m) {
        m = factory.create(agent);
        assertEq(address(m), list.createAddress(address(factory), nonce), "CREATE address");
    }

    function test_listed_only_with_lock_and_confirmation() public {
        vm.prank(maker);
        list.lock(agent, MIN, keccak256("card"));
        assertFalse(list.isListed(agent), "agent has not confirmed");
        vm.prank(agent);
        list.confirm();
        assertTrue(list.isListed(agent));
        assertEq(corbel.balanceOf(address(list)), MIN);
    }

    function test_below_the_line_not_listed() public {
        _listed(MIN - 1);
        assertFalse(list.isListed(agent));
        vm.prank(maker);
        list.lock(agent, 1, keccak256("card"));
        assertTrue(list.isListed(agent), "topped up");
    }

    function test_someone_else_cannot_take_or_add() public {
        _listed(MIN);
        corbel.mint(address(0xBAD), MIN);
        vm.startPrank(address(0xBAD));
        corbel.approve(address(list), MIN);
        vm.expectRevert(CorbelAgentListing.Taken.selector);
        list.lock(agent, MIN, bytes32(0));
        vm.expectRevert(CorbelAgentListing.NotMaker.selector);
        list.requestUnlock(agent);
        vm.expectRevert(CorbelAgentListing.NotMaker.selector);
        list.setMeta(agent, bytes32(0));
        vm.stopPrank();
    }

    function test_agent_rejects_a_squatter() public {
        vm.prank(maker);
        list.lock(agent, MIN, bytes32(0));
        vm.prank(agent);
        list.reject();
        assertEq(corbel.balanceOf(maker), 100_000e18, "lock back at once");
        (address m,,,,) = list.listings(agent);
        assertEq(m, address(0));
        _listed(MIN);
        vm.prank(agent);
        vm.expectRevert(CorbelAgentListing.Taken.selector);
        list.reject();
    }

    function test_unlock_ends_listing_and_waits() public {
        _listed(MIN);
        vm.prank(maker);
        list.requestUnlock(agent);
        assertFalse(list.isListed(agent), "off at once");
        vm.prank(maker);
        vm.expectRevert(CorbelAgentListing.NotYet.selector);
        list.withdraw(agent);
        vm.prank(maker);
        vm.expectRevert(CorbelAgentListing.Unlocking.selector);
        list.lock(agent, 1, bytes32(0));
        vm.warp(block.timestamp + 7 days);
        vm.prank(maker);
        list.withdraw(agent);
        assertEq(corbel.balanceOf(maker), 100_000e18);
        assertEq(corbel.balanceOf(address(list)), 0);
    }

    function test_strikes_burn_part_of_the_lock() public {
        _listed(10_000e18);
        MockMandate m = _mandate(1);
        assertEq(list.poke(agent, address(m), 0, 1), 0, "first report sets the start");
        m.strike();
        uint256 burned = list.poke(agent, address(m), 0, 1);
        assertEq(burned, 1000e18, "10% per strike");
        assertEq(corbel.balanceOf(dead), 1000e18, "burned");
        m.strike();
        m.strike();
        burned = list.poke(agent, address(m), 0, 1);
        assertEq(burned, 900e18 + 810e18, "two strikes compound");
        (,,, uint128 locked,) = list.listings(agent);
        assertEq(locked, 7290e18);
        assertEq(list.poke(agent, address(m), 0, 1), 0, "nothing twice");
    }

    function test_strikes_still_burn_while_unlocking() public {
        _listed(10_000e18);
        MockMandate m = _mandate(1);
        list.poke(agent, address(m), 0, 1);
        vm.prank(maker);
        list.requestUnlock(agent);
        m.strike();
        assertEq(list.poke(agent, address(m), 0, 1), 1000e18);
    }

    function test_only_corbel_mandates_and_their_agent() public {
        _listed(10_000e18);
        MockMandate fake = new MockMandate(agent); // not made by the factory
        vm.expectRevert(CorbelAgentListing.NotAMandate.selector);
        list.poke(agent, address(fake), 0, 1);
        MockMandate m = _mandate(1);
        vm.expectRevert(CorbelAgentListing.NotAMandate.selector);
        list.poke(agent, address(m), 0, 2); // wrong nonce
        vm.expectRevert(CorbelAgentListing.NotAMandate.selector);
        list.poke(agent, address(m), 1, 1); // empty factory slot
        vm.expectRevert(CorbelAgentListing.NotItsAgent.selector);
        list.poke(address(0xB0B), address(m), 0, 1);
    }

    function test_agent_replaced_resets_the_count() public {
        _listed(10_000e18);
        MockMandate m = _mandate(1);
        m.strike();
        list.poke(agent, address(m), 0, 1); // start at 1
        m.setAgent(agent); // owner re-sets the agent: the mandate's count goes to 0
        assertEq(list.poke(agent, address(m), 0, 1), 0);
        m.strike();
        assertEq(list.poke(agent, address(m), 0, 1), 1000e18, "counts from the reset");
    }

    function test_unconfirmed_lock_not_burned() public {
        vm.prank(maker);
        list.lock(agent, 10_000e18, bytes32(0));
        MockMandate m = _mandate(1);
        list.poke(agent, address(m), 0, 1);
        m.strike();
        assertEq(list.poke(agent, address(m), 0, 1), 0);
    }

    function test_create_address_matches_for_big_nonces() public {
        // the rule checked against forge's own CREATE address helper
        address d = address(factory);
        uint256[6] memory ns = [uint256(1), 0x7f, 0x80, 0xff, 0x100, 0xffff];
        for (uint256 i; i < ns.length; i++) {
            assertEq(list.createAddress(d, ns[i]), vm.computeCreateAddress(d, ns[i]));
        }
        assertEq(list.createAddress(d, 0x10000), vm.computeCreateAddress(d, 0x10000));
        assertEq(list.createAddress(d, 0xffffff), vm.computeCreateAddress(d, 0xffffff));
    }

    function test_config_checks() public {
        vm.expectRevert(CorbelAgentListing.BadConfig.selector);
        new CorbelAgentListing(address(corbel), MIN, 5001, [address(factory), address(0), address(0)]);
        vm.expectRevert(CorbelAgentListing.BadConfig.selector);
        new CorbelAgentListing(address(corbel), 0, 100, [address(factory), address(0), address(0)]);
        vm.expectRevert(CorbelAgentListing.BadConfig.selector);
        new CorbelAgentListing(address(corbel), MIN, 100, [address(0), address(0), address(0)]);
    }

    function test_taxed_lock_refused() public {
        corbel.setTax(100);
        vm.prank(maker);
        vm.expectRevert(CorbelAgentListing.Taxed.selector);
        list.lock(agent, MIN, bytes32(0));
    }

    function testFuzz_burn_never_exceeds_the_lock(uint128 amount, uint8 strikes) public {
        amount = uint128(bound(amount, 1, 100_000e18));
        strikes = uint8(bound(strikes, 1, 60));
        _listed(amount);
        MockMandate m = _mandate(1);
        list.poke(agent, address(m), 0, 1);
        for (uint256 i; i < strikes; i++) m.strike();
        uint256 burned = list.poke(agent, address(m), 0, 1);
        (,,, uint128 locked,) = list.listings(agent);
        assertEq(uint256(locked) + burned, amount, "burned plus left is the lock");
        assertEq(corbel.balanceOf(address(list)), locked, "held equals locked");
    }
}

/// Invariant: what the contract holds is exactly the sum of open locks.
contract ListingHandler is Test {
    CorbelAgentListing public list;
    MockToken public corbel;
    MockMandateFactory public factory;
    address[3] public agents = [address(0xA1), address(0xA2), address(0xA3)];
    MockMandate[3] public mandates;
    uint256 public made;

    constructor(CorbelAgentListing l, MockToken c, MockMandateFactory f) {
        (list, corbel, factory) = (l, c, f);
        for (uint256 i; i < 3; i++) mandates[i] = f.create(agents[i]);
        made = 3;
    }

    function lock(uint256 i, uint128 amount) external {
        address a = agents[i % 3];
        amount = uint128(bound(amount, 1, 1e24));
        corbel.mint(address(this), amount);
        corbel.approve(address(list), amount);
        (address m,, uint64 unlockAt,,) = list.listings(a);
        if ((m != address(0) && m != address(this)) || unlockAt != 0) return;
        list.lock(a, amount, bytes32(0));
        vm.prank(a);
        list.confirm();
    }

    function strike(uint256 i) external {
        mandates[i % 3].strike();
    }

    function poke(uint256 i) external {
        list.poke(agents[i % 3], address(mandates[i % 3]), 0, (i % 3) + 1);
    }

    function unlock(uint256 i) external {
        address a = agents[i % 3];
        (address m,, uint64 unlockAt,,) = list.listings(a);
        if (m != address(this)) return;
        if (unlockAt == 0) list.requestUnlock(a);
        vm.warp(block.timestamp + 7 days);
        list.withdraw(a);
    }

    function lockedSum() external view returns (uint256 s) {
        for (uint256 i; i < 3; i++) {
            (,,, uint128 l,) = list.listings(agents[i]);
            s += l;
        }
    }
}

contract CorbelAgentListingInvariant is Test {
    CorbelAgentListing list;
    MockToken corbel;
    ListingHandler h;

    function setUp() public {
        corbel = new MockToken("CORBEL");
        MockMandateFactory f = new MockMandateFactory();
        list = new CorbelAgentListing(address(corbel), 1e18, 1000, [address(f), address(0), address(0)]);
        h = new ListingHandler(list, corbel, f);
        targetContract(address(h));
    }

    function invariant_holds_exactly_the_locks() public view {
        assertEq(corbel.balanceOf(address(list)), h.lockedSum());
    }
}
