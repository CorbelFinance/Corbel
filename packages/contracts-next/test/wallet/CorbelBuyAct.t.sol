// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelBuyAct, IBuyRouter} from "../../src/wallet/CorbelBuyAct.sol";
import {MockToken, MockRouter} from "./utils/Mocks.sol";

/// A smart wallet that accepts a signature when its key signed the hash (ERC-1271).
contract Wallet1271 {
    address public immutable key;

    constructor(address k) {
        key = k;
    }

    function approve(address token, address spender) external {
        MockToken(token).approve(spender, type(uint256).max);
    }

    function isValidSignature(bytes32 h, bytes calldata sig) external view returns (bytes4) {
        (bytes32 r, bytes32 s) = abi.decode(sig[0:64], (bytes32, bytes32));
        return ecrecover(h, uint8(sig[64]), r, s) == key ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

contract CorbelBuyActTest is Test {
    CorbelBuyAct act;
    MockRouter router;
    MockToken weth;
    MockToken usd;
    MockToken tok;
    uint256 constant PK = 0xB0B;
    address buyer;
    address friend = address(0xF12);
    address relayer = address(0x7E1A7);

    function setUp() public {
        vm.warp(1_800_000_000);
        weth = new MockToken("WETH");
        usd = new MockToken("USD");
        tok = new MockToken("TOK");
        router = new MockRouter(address(weth));
        router.setRate(address(tok), 1000e18); // 1000 TOK per unit in
        act = new CorbelBuyAct(IBuyRouter(address(router)));
        buyer = vm.addr(PK);
        vm.deal(buyer, 10 ether);
        usd.mint(buyer, 1000e18);
        vm.prank(buyer);
        usd.approve(address(act), type(uint256).max);
    }

    function _ethPath() internal view returns (address[] memory p) {
        p = new address[](2);
        (p[0], p[1]) = (address(weth), address(tok));
    }

    function _coinPath() internal view returns (address[] memory p) {
        p = new address[](2);
        (p[0], p[1]) = (address(usd), address(tok));
    }

    function _intent(CorbelBuyAct.Action a, uint256 nonce) internal view returns (CorbelBuyAct.Intent memory it) {
        it.action = a;
        it.buyer = buyer;
        it.path = _coinPath();
        it.amountIn = 10e18;
        it.minOut = 1;
        it.nonce = nonce;
        it.deadline = block.timestamp + 1 hours;
        if (a == CorbelBuyAct.Action.Send) it.to = friend;
        if (a == CorbelBuyAct.Action.Lock) it.unlockAt = uint64(block.timestamp + 7 days);
        if (a == CorbelBuyAct.Action.Add) it.buyBps = 5000;
    }

    function _sign(uint256 pk, CorbelBuyAct.Intent memory it) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, act.digest(it));
        return abi.encodePacked(r, s, v);
    }

    // ------------------------------------------------ with ETH

    function test_eth_buy_and_send() public {
        vm.prank(buyer);
        uint256 got = act.buyAndSend{value: 0.01 ether}(_ethPath(), 1, friend, block.timestamp);
        assertEq(got, 10e18);
        assertEq(tok.balanceOf(friend), got, "friend got all");
        assertEq(tok.balanceOf(address(act)), 0, "nothing stays");
    }

    function test_eth_floor_holds() public {
        vm.prank(buyer);
        vm.expectRevert();
        act.buyAndSend{value: 0.01 ether}(_ethPath(), 11e18, friend, block.timestamp);
        router.setShort(5000); // a router that ignores the floor
        vm.prank(buyer);
        vm.expectRevert(CorbelBuyAct.BadTerms.selector);
        act.buyAndSend{value: 0.01 ether}(_ethPath(), 6e18, friend, block.timestamp);
    }

    function test_eth_lock_then_only_buyer_after_date() public {
        uint64 until = uint64(block.timestamp + 7 days);
        vm.prank(buyer);
        uint256 id = act.buyAndLock{value: 0.01 ether}(_ethPath(), 1, until, block.timestamp);
        assertEq(act.lockedTotal(address(tok)), 10e18);
        vm.prank(buyer);
        vm.expectRevert(CorbelBuyAct.NotYet.selector);
        act.unlock(id);
        vm.warp(until);
        vm.prank(friend);
        vm.expectRevert(CorbelBuyAct.NotYours.selector);
        act.unlock(id);
        vm.prank(buyer);
        act.unlock(id);
        assertEq(tok.balanceOf(buyer), 10e18);
        assertEq(act.lockedTotal(address(tok)), 0);
        vm.prank(buyer);
        vm.expectRevert(CorbelBuyAct.NotYours.selector);
        act.unlock(id);
    }

    function test_eth_lock_terms() public {
        vm.startPrank(buyer);
        vm.expectRevert(CorbelBuyAct.BadTerms.selector);
        act.buyAndLock{value: 0.01 ether}(_ethPath(), 1, uint64(block.timestamp), block.timestamp);
        vm.expectRevert(CorbelBuyAct.BadTerms.selector);
        act.buyAndLock{value: 0.01 ether}(_ethPath(), 1, uint64(block.timestamp + 3651 days), block.timestamp);
        vm.stopPrank();
    }

    function test_eth_buy_and_add_returns_the_rest() public {
        router.setPoolTake(8000); // the pool takes 80% of the token offered
        vm.prank(buyer);
        uint256 liq = act.buyAndAdd{value: 0.02 ether}(address(tok), 5000, 1, 0, 0, block.timestamp);
        assertEq(liq, 0.01 ether, "shares for the ETH paired");
        assertEq(router.lp(address(weth), address(tok)).balanceOf(buyer), liq, "shares to the buyer");
        assertEq(tok.balanceOf(buyer), 2e18, "token the pool did not take came back");
        assertEq(tok.balanceOf(address(act)), 0);
        assertEq(address(act).balance, 0);
    }

    function test_eth_paths_refused() public {
        address[] memory p = _coinPath();
        vm.prank(buyer);
        vm.expectRevert(CorbelBuyAct.BadPath.selector);
        act.buyAndSend{value: 0.01 ether}(p, 1, friend, block.timestamp);
        vm.prank(buyer);
        vm.expectRevert(CorbelBuyAct.BadTerms.selector);
        act.buyAndSend{value: 0.01 ether}(_ethPath(), 1, address(act), block.timestamp);
    }

    function test_only_router_sends_eth() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(act).call{value: 1}("");
        assertFalse(ok);
    }

    // ------------------------------------------------ with one signature

    function test_sig_send_by_a_relayer() public {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 1);
        bytes memory sig = _sign(PK, it);
        vm.prank(relayer);
        uint256 got = act.actWithSig(it, sig);
        assertEq(got, 10_000e18);
        assertEq(tok.balanceOf(friend), got, "sent where signed");
        assertEq(usd.balanceOf(buyer), 990e18, "paid exactly amountIn");
        assertEq(tok.balanceOf(relayer) + usd.balanceOf(relayer), 0, "relayer gets nothing");
        assertTrue(act.nonceUsed(buyer, 1));
    }

    function test_sig_lock() public {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Lock, 2);
        uint256 id = act.actWithSig(it, _sign(PK, it));
        (address o, address t, uint128 amount, uint64 at, bool taken) = act.locks(id);
        assertEq(o, buyer);
        assertEq(t, address(tok));
        assertEq(amount, 10_000e18);
        assertEq(at, it.unlockAt);
        assertFalse(taken);
        vm.warp(at);
        vm.prank(buyer);
        act.unlock(id);
        assertEq(tok.balanceOf(buyer), 10_000e18);
    }

    function test_sig_add() public {
        router.setPoolTake(9000);
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Add, 3);
        uint256 liq = act.actWithSig(it, _sign(PK, it));
        assertEq(liq, 5e18, "shares for the coin paired");
        assertEq(router.lp(address(usd), address(tok)).balanceOf(buyer), liq);
        assertEq(tok.balanceOf(buyer), 500e18, "token not taken came back");
        assertEq(usd.balanceOf(address(act)) + tok.balanceOf(address(act)), 0, "nothing stays");
    }

    function test_sig_replay_and_cancel() public {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 4);
        bytes memory sig = _sign(PK, it);
        act.actWithSig(it, sig);
        vm.expectRevert(CorbelBuyAct.NonceSpent.selector);
        act.actWithSig(it, sig);
        CorbelBuyAct.Intent memory it2 = _intent(CorbelBuyAct.Action.Send, 5);
        bytes memory sig2 = _sign(PK, it2);
        vm.prank(buyer);
        act.cancel(5);
        vm.expectRevert(CorbelBuyAct.NonceSpent.selector);
        act.actWithSig(it2, sig2);
    }

    function test_sig_changed_or_wrong_signer_refused() public {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 6);
        bytes memory sig = _sign(PK, it);
        it.to = relayer; // a relayer redirecting the tokens
        vm.expectRevert(CorbelBuyAct.BadSignature.selector);
        act.actWithSig(it, sig);
        it.to = friend;
        it.amountIn = 20e18;
        vm.expectRevert(CorbelBuyAct.BadSignature.selector);
        act.actWithSig(it, sig);
        it.amountIn = 10e18;
        bytes memory other = _sign(0xBAD, it);
        vm.expectRevert(CorbelBuyAct.BadSignature.selector);
        act.actWithSig(it, other);
        act.actWithSig(it, sig);
    }

    function test_sig_high_s_twin_refused() public {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 7);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, act.digest(it));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory twin = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        vm.expectRevert(CorbelBuyAct.BadSignature.selector);
        act.actWithSig(it, twin);
    }

    function test_sig_deadline_and_terms() public {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 8);
        bytes memory sig = _sign(PK, it);
        vm.warp(it.deadline + 1);
        vm.expectRevert(CorbelBuyAct.Late.selector);
        act.actWithSig(it, sig);
        vm.warp(it.deadline);
        CorbelBuyAct.Intent memory bad = _intent(CorbelBuyAct.Action.Lock, 9);
        bad.to = relayer; // a lock never names a receiver
        bytes memory sigBad = _sign(PK, bad);
        vm.expectRevert(CorbelBuyAct.BadTerms.selector);
        act.actWithSig(bad, sigBad);
        CorbelBuyAct.Intent memory bad2 = _intent(CorbelBuyAct.Action.Add, 10);
        bad2.buyBps = 9500;
        bytes memory sigBad2 = _sign(PK, bad2);
        vm.expectRevert(CorbelBuyAct.BadTerms.selector);
        act.actWithSig(bad2, sigBad2);
    }

    function test_sig_smart_wallet_1271() public {
        Wallet1271 w = new Wallet1271(buyer);
        usd.mint(address(w), 100e18);
        w.approve(address(usd), address(act));
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 11);
        it.buyer = address(w);
        act.actWithSig(it, _sign(PK, it));
        assertEq(tok.balanceOf(friend), 10_000e18);
        assertEq(usd.balanceOf(address(w)), 90e18);
    }

    function test_sig_does_not_touch_locked_tokens() public {
        // tokens locked for someone else stay put while a signed buy runs through the same token
        vm.prank(buyer);
        act.buyAndLock{value: 0.01 ether}(_ethPath(), 1, uint64(block.timestamp + 1 days), block.timestamp);
        uint256 lockedBefore = tok.balanceOf(address(act));
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 12);
        act.actWithSig(it, _sign(PK, it));
        assertEq(tok.balanceOf(address(act)), lockedBefore);
        assertEq(tok.balanceOf(address(act)), act.lockedTotal(address(tok)));
    }

    function test_digest_is_eip712() public view {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 1);
        bytes32 dom = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("CorbelBuyAct"),
                keccak256("1"),
                block.chainid,
                address(act)
            )
        );
        assertEq(act.domainSeparator(), dom);
        bytes32 sh = keccak256(
            abi.encode(
                act.INTENT_TYPEHASH(),
                uint8(it.action),
                it.buyer,
                keccak256(abi.encodePacked(it.path)),
                it.amountIn,
                it.minOut,
                it.to,
                it.unlockAt,
                it.buyBps,
                it.minA,
                it.minB,
                it.nonce,
                it.deadline
            )
        );
        assertEq(act.digest(it), keccak256(abi.encodePacked("\x19\x01", dom, sh)));
    }

    function testFuzz_signed_amount_is_exactly_what_is_pulled(uint96 amountIn, uint256 nonce) public {
        amountIn = uint96(bound(amountIn, 1, 1000e18));
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, nonce);
        it.amountIn = amountIn;
        uint256 expect = (uint256(amountIn) * 1000e18) / 1e18;
        if (expect == 0) return;
        act.actWithSig(it, _sign(PK, it));
        assertEq(usd.balanceOf(buyer), 1000e18 - amountIn);
        assertEq(tok.balanceOf(friend), expect);
    }

    function testFuzz_any_signed_field_change_breaks(uint256 newMin, address newTo) public {
        CorbelBuyAct.Intent memory it = _intent(CorbelBuyAct.Action.Send, 99);
        bytes memory sig = _sign(PK, it);
        vm.assume(newMin != it.minOut);
        vm.assume(newTo != it.to && newTo != address(0) && newTo != address(act));
        CorbelBuyAct.Intent memory a = _intent(CorbelBuyAct.Action.Send, 99);
        a.minOut = newMin;
        vm.expectRevert(CorbelBuyAct.BadSignature.selector);
        act.actWithSig(a, sig);
        CorbelBuyAct.Intent memory b = _intent(CorbelBuyAct.Action.Send, 99);
        b.to = newTo;
        vm.expectRevert(CorbelBuyAct.BadSignature.selector);
        act.actWithSig(b, sig);
    }
}

/// Invariant: whatever mix of locks, unlocks and signed buys runs, the contract holds at least every open lock and
/// no ETH or paid coin is left behind.
contract BuyActHandler is Test {
    CorbelBuyAct public act;
    MockToken public usd;
    MockToken public tok;
    MockToken public weth;
    uint256 constant PK = 0xB0B;
    address public buyer;
    uint256 public nonce;
    uint256[] public ids;

    constructor(CorbelBuyAct a, MockToken w, MockToken u, MockToken t) {
        (act, weth, usd, tok) = (a, w, u, t);
        buyer = vm.addr(PK);
    }

    function lockEth(uint256 v, uint32 secs) external {
        v = bound(v, 1e9, 1 ether);
        vm.deal(buyer, v);
        address[] memory p = new address[](2);
        (p[0], p[1]) = (address(weth), address(tok));
        vm.prank(buyer);
        ids.push(act.buyAndLock{value: v}(p, 1, uint64(block.timestamp + bound(secs, 1, 30 days)), block.timestamp));
    }

    function signedSend(uint256 amountIn) external {
        amountIn = bound(amountIn, 1e9, 10e18);
        CorbelBuyAct.Intent memory it;
        it.action = CorbelBuyAct.Action.Send;
        it.buyer = buyer;
        it.path = new address[](2);
        (it.path[0], it.path[1]) = (address(usd), address(tok));
        it.amountIn = amountIn;
        it.minOut = 1;
        it.to = address(0xF12);
        it.nonce = ++nonce;
        it.deadline = block.timestamp;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, act.digest(it));
        act.actWithSig(it, abi.encodePacked(r, s, v));
    }

    function unlock(uint256 i, uint32 wait) external {
        if (ids.length == 0) return;
        uint256 id = ids[bound(i, 0, ids.length - 1)];
        (,,, uint64 at, bool taken) = act.locks(id);
        if (taken) return;
        vm.warp(block.timestamp + bound(wait, 0, 31 days));
        if (block.timestamp < at) return;
        vm.prank(buyer);
        act.unlock(id);
    }
}

contract CorbelBuyActInvariant is Test {
    CorbelBuyAct act;
    MockToken usd;
    MockToken tok;
    BuyActHandler h;

    function setUp() public {
        MockToken weth = new MockToken("WETH");
        usd = new MockToken("USD");
        tok = new MockToken("TOK");
        MockRouter router = new MockRouter(address(weth));
        router.setRate(address(tok), 1000e18);
        act = new CorbelBuyAct(IBuyRouter(address(router)));
        h = new BuyActHandler(act, weth, usd, tok);
        usd.mint(h.buyer(), 1e30);
        vm.prank(h.buyer());
        usd.approve(address(act), type(uint256).max);
        targetContract(address(h));
    }

    function invariant_holds_every_open_lock() public view {
        assertEq(tok.balanceOf(address(act)), act.lockedTotal(address(tok)));
    }

    function invariant_keeps_no_coin_or_eth() public view {
        assertEq(usd.balanceOf(address(act)), 0);
        assertEq(address(act).balance, 0);
    }
}
