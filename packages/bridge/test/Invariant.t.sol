// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {TestIsm} from "@hyperlane/test/TestIsm.sol";
import {MockMailbox} from "@hyperlane/mock/MockMailbox.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {Base, Corbel} from "./Corbel.t.sol";
import {CorbelLockbox} from "../src/CorbelLockbox.sol";
import {CorbelRemote} from "../src/CorbelRemote.sol";

/// Random sequences of sends, deliveries (in any order), time, pauses and limit changes by several users.
contract Handler is Test {
    using TypeCasts for address;

    uint32 constant RH = 4663;
    uint32 constant EL = 99901;

    Corbel corbel;
    CorbelLockbox box;
    CorbelRemote rem;
    MockMailbox mbRh;
    MockMailbox mbEl;
    address owner;
    address guardian;
    address[3] users = [address(0xA1), address(0xB2), address(0xC3)];

    struct Pending {
        uint32 nonce;
        uint256 amount;
        address to;
    }

    Pending[] public toEl; // locked at home, not yet minted
    Pending[] public toRh; // burned on Elysium, not yet unlocked
    uint256 public inFlightToEl;
    uint256 public inFlightToRh;
    uint256 public delivered;
    uint256 public held; // deliveries refused by pause or limit (retried later)

    constructor(
        Corbel c,
        CorbelLockbox b,
        CorbelRemote r,
        MockMailbox rh,
        MockMailbox el,
        address o,
        address g
    ) {
        (corbel, box, rem, mbRh, mbEl, owner, guardian) = (c, b, r, rh, el, o, g);
    }

    function user(uint256 i) external view returns (address) {
        return users[i];
    }

    function sendToEl(uint256 u, uint256 amount) external {
        address who = users[u % 3];
        uint256 bal = corbel.balanceOf(who);
        uint256 cap = box.capacity();
        uint256 max = bal < cap ? bal : cap;
        if (max == 0 || box.paused()) return;
        amount = bound(amount, 1, max);
        uint32 n = mbEl.inboundUnprocessedNonce();
        vm.prank(who);
        box.transferRemote(EL, who.addressToBytes32(), amount);
        toEl.push(Pending(n, amount, who));
        inFlightToEl += amount;
    }

    function sendToRh(uint256 u, uint256 amount) external {
        address who = users[u % 3];
        uint256 bal = rem.balanceOf(who);
        uint256 cap = rem.capacity();
        uint256 max = bal < cap ? bal : cap;
        if (max == 0 || rem.paused()) return;
        amount = bound(amount, 1, max);
        uint32 n = mbRh.inboundUnprocessedNonce();
        vm.prank(who);
        rem.transferRemote(RH, who.addressToBytes32(), amount);
        toRh.push(Pending(n, amount, who));
        inFlightToRh += amount;
    }

    function deliverEl(uint256 i) external {
        if (toEl.length == 0) return;
        i %= toEl.length;
        Pending memory p = toEl[i];
        try mbEl.processInboundMessage(p.nonce) {
            inFlightToEl -= p.amount;
            toEl[i] = toEl[toEl.length - 1];
            toEl.pop();
            delivered++;
        } catch {
            held++;
        }
    }

    function deliverRh(uint256 i) external {
        if (toRh.length == 0) return;
        i %= toRh.length;
        Pending memory p = toRh[i];
        try mbRh.processInboundMessage(p.nonce) {
            inFlightToRh -= p.amount;
            toRh[i] = toRh[toRh.length - 1];
            toRh.pop();
            delivered++;
        } catch {
            held++;
        }
    }

    function wait(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 1, 2 days));
    }

    function pauseOrUnpause(bool side, bool on) external {
        CorbelLockbox t = side ? box : CorbelLockbox(address(rem));
        vm.prank(on ? guardian : owner);
        if (on) t.pause();
        else t.unpause();
    }

    function setLimit(bool side, uint256 c) external {
        CorbelLockbox t = side ? box : CorbelLockbox(address(rem));
        c = bound(c, 1e18, 200_000_000e18);
        vm.prank(owner);
        t.setCapacity(c);
    }

    function guardianLowers(bool side, uint256 c) external {
        CorbelLockbox t = side ? box : CorbelLockbox(address(rem));
        c = bound(c, 0, t.capacity());
        vm.prank(guardian);
        t.lowerCapacity(c);
    }

    function pendingToEl() external view returns (uint256) {
        return toEl.length;
    }

    function pendingToRh() external view returns (uint256) {
        return toRh.length;
    }
}

contract CorbelInvariantTest is Base {
    Handler h;
    uint256 supply;

    function setUp() public {
        _deploy(address(new TestIsm()), address(new TestIsm()));
        supply = corbel.totalSupply();
        h = new Handler(corbel, box, rem, mbRh, mbEl, owner, guardian);
        for (uint256 i; i < 3; i++) {
            address u = h.user(i);
            corbel.transfer(u, 100_000_000e18);
            vm.prank(u);
            corbel.approve(address(box), type(uint256).max);
        }
        bytes4[] memory s = new bytes4[](8);
        (s[0], s[1], s[2], s[3]) = (Handler.sendToEl.selector, Handler.sendToRh.selector, Handler.deliverEl.selector, Handler.deliverRh.selector);
        (s[4], s[5], s[6], s[7]) = (Handler.wait.selector, Handler.pauseOrUnpause.selector, Handler.setLimit.selector, Handler.guardianLowers.selector);
        targetSelector(FuzzSelector(address(h), s));
        targetContract(address(h));
    }

    /// What is locked at home always equals what exists on Elysium plus what is on its way either direction.
    function invariant_backedOneToOne() public view {
        assertEq(corbel.balanceOf(address(box)), rem.totalSupply() + h.inFlightToEl() + h.inFlightToRh());
    }

    /// Nothing on Elysium without a lock at home: its supply never exceeds what is locked.
    function invariant_neverMoreOutThanLocked() public view {
        assertLe(rem.totalSupply(), corbel.balanceOf(address(box)));
    }

    /// CORBEL itself is never created or destroyed by the bridge.
    function invariant_homeSupplyUnchanged() public view {
        assertEq(corbel.totalSupply(), supply);
    }

    /// The window never offers more than the limit.
    function invariant_windowWithinLimit() public view {
        assertLe(box.available(), box.capacity());
        assertLe(rem.available(), rem.capacity());
    }

    function afterInvariant() public {
        // Drain: lift pause and limits, wait, deliver everything; every message sent must arrive.
        vm.startPrank(owner);
        box.unpause();
        rem.unpause();
        box.setCapacity(box.MAX_CAPACITY());
        rem.setCapacity(rem.MAX_CAPACITY());
        vm.stopPrank();
        vm.warp(block.timestamp + 1 days);
        for (uint256 k; k < 1000 && h.pendingToEl() > 0; k++) h.deliverEl(0);
        for (uint256 k; k < 1000 && h.pendingToRh() > 0; k++) h.deliverRh(0);
        assertEq(h.inFlightToEl() + h.inFlightToRh(), 0);
        assertEq(corbel.balanceOf(address(box)), rem.totalSupply());
        emit log_named_uint("delivered", h.delivered());
        emit log_named_uint("held then retried", h.held());
    }
}
