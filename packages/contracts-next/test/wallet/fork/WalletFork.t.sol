// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CorbelSellKey, ISellRouter} from "../../../src/wallet/CorbelSellKey.sol";
import {CorbelBuyAct, IBuyRouter} from "../../../src/wallet/CorbelBuyAct.sol";
import {CorbelRevoker, IPermit2Lockdown} from "../../../src/wallet/CorbelRevoker.sol";
import {CorbelShield} from "../../../src/wallet/CorbelShield.sol";
import {CorbelReceipts} from "../../../src/wallet/CorbelReceipts.sol";
import {CorbelAgentListing} from "../../../src/wallet/CorbelAgentListing.sol";

interface IERC20F {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function allowance(address, address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

interface IWETHF {
    function deposit() external payable;
}

interface IPermit2F {
    struct TokenPermissions {
        address token;
        uint256 amount;
    }

    struct PermitTransferFrom {
        TokenPermissions permitted;
        uint256 nonce;
        uint256 deadline;
    }

    struct SignatureTransferDetails {
        address to;
        uint256 requestedAmount;
    }

    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function permitTransferFrom(PermitTransferFrom calldata permit, SignatureTransferDetails calldata transferDetails, address owner, bytes calldata signature)
        external;
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
    function allowance(address, address, address) external view returns (uint160, uint48, uint48);
}

interface IMandateF {
    function agent() external view returns (address);
    function strikes() external view returns (uint8);
    function frozen() external view returns (bool);
    function tradeV2(address[] calldata path, uint256 amountIn, uint256 minOut, string calldata memo) external returns (bool ok, uint256 out);
}

/// Robinhood Chain fork (chain 4663) at the latest block (the node keeps no old state), read through the local relay: the wallet contracts against the
/// live V2 router, WETH, USDG, Permit2, CORBEL and a live mandate.
contract WalletForkTest is Test {
    address constant ROUTER = 0x89e5DB8B5aA49aA85AC63f691524311AEB649eba;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address constant CORBEL = 0xAA1f4De6b9f7cDf11FB8AA97ce163D35D731CdB1;
    address constant MANDATE_FACTORY = 0x9E72135ED1E82830Eb2705C263033648738637DF;
    address constant MANDATE = 0x17569593Fcff8e1924F627d11114ff0481808fB7;

    uint256 constant PK = 0xA11CE5;
    address user;

    function setUp() public {
        // the relay keeps recent state only: pass a recent head as RH_FORK_BLOCK (its eth_blockNumber can lag)
        uint256 b = vm.envOr("RH_FORK_BLOCK", uint256(0));
        if (b == 0) vm.createSelectFork("robinhood");
        else vm.createSelectFork("robinhood", b);
        user = vm.addr(PK);
        vm.deal(user, 10 ether);
    }

    function _wrap(address who, uint256 v) internal {
        vm.prank(who);
        IWETHF(WETH).deposit{value: v}();
    }

    function _path(address a, address b) internal pure returns (address[] memory p) {
        p = new address[](2);
        (p[0], p[1]) = (a, b);
    }

    // ------------------------------------------------ sell-only key

    function test_sellkey_sells_weth_for_usdg_to_the_owner() public {
        CorbelSellKey k = new CorbelSellKey(ISellRouter(ROUTER));
        address key = address(0xB0B);
        _wrap(user, 1 ether);
        vm.startPrank(user);
        IERC20F(WETH).approve(address(k), 1 ether);
        k.grant(key, WETH, USDG, 0.5 ether, 100e6, uint64(block.timestamp + 1 days)); // at least 100 USDG per WETH
        vm.stopPrank();
        // a donation to the contract does not block the sale
        _wrap(address(this), 1);
        IERC20F(WETH).transfer(address(k), 1);
        uint256 u0 = IERC20F(USDG).balanceOf(user);
        vm.prank(key);
        uint256 got = k.sell(user, 0.1 ether, _path(WETH, USDG));
        assertGe(got, 10e6, "at the floor or better");
        assertEq(IERC20F(USDG).balanceOf(user) - u0, got, "owner paid");
        assertEq(IERC20F(USDG).balanceOf(key), 0, "key paid nothing");
        assertEq(k.remaining(user, key), 0.4 ether);
        assertEq(IERC20F(WETH).balanceOf(address(k)), 1, "donation untouched");
        // an impossible floor
        vm.prank(user);
        k.grant(key, WETH, USDG, 0.5 ether, 1_000_000e6, uint64(block.timestamp + 1 days));
        vm.prank(key);
        vm.expectRevert();
        k.sell(user, 0.1 ether, _path(WETH, USDG));
    }

    // ------------------------------------------------ buy and act

    function test_buyact_eth_send_lock_add() public {
        CorbelBuyAct act = new CorbelBuyAct(IBuyRouter(ROUTER));
        address friend = address(0xF12);
        vm.prank(user);
        uint256 got = act.buyAndSend{value: 0.001 ether}(_path(WETH, USDG), 1, friend, block.timestamp);
        assertEq(IERC20F(USDG).balanceOf(friend), got);
        vm.prank(user);
        uint256 id = act.buyAndLock{value: 0.001 ether}(_path(WETH, USDG), 1, uint64(block.timestamp + 1 days), block.timestamp);
        (,, uint128 amount,,) = act.locks(id);
        assertEq(IERC20F(USDG).balanceOf(address(act)), amount);
        vm.prank(user);
        uint256 liq = act.buyAndAdd{value: 0.01 ether}(USDG, 5000, 1, 0, 0, block.timestamp);
        assertGt(liq, 0);
        assertEq(IERC20F(USDG).balanceOf(address(act)), amount, "only the lock stays");
        assertEq(address(act).balance, 0);
    }

    function test_buyact_one_signature_relayed() public {
        CorbelBuyAct act = new CorbelBuyAct(IBuyRouter(ROUTER));
        _wrap(user, 0.01 ether);
        vm.prank(user);
        IERC20F(WETH).approve(address(act), type(uint256).max);
        CorbelBuyAct.Intent memory it;
        it.action = CorbelBuyAct.Action.Send;
        it.buyer = user;
        it.path = _path(WETH, USDG);
        it.amountIn = 0.005 ether;
        it.minOut = 1;
        it.to = address(0xF12);
        it.nonce = 1;
        it.deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, act.digest(it));
        vm.prank(address(0x7E1A7));
        uint256 got = act.actWithSig(it, abi.encodePacked(r, s, v));
        assertGt(got, 0);
        assertEq(IERC20F(USDG).balanceOf(address(0xF12)), got);
        assertEq(IERC20F(WETH).balanceOf(user), 0.005 ether);
        // the add form, paired with WETH in the live pool
        it.action = CorbelBuyAct.Action.Add;
        it.to = address(0);
        it.buyBps = 5000;
        it.nonce = 2;
        (v, r, s) = vm.sign(PK, act.digest(it));
        uint256 liq = act.actWithSig(it, abi.encodePacked(r, s, v));
        assertGt(liq, 0);
        assertEq(IERC20F(WETH).balanceOf(address(act)) + IERC20F(USDG).balanceOf(address(act)), 0, "nothing stays");
    }

    // ------------------------------------------------ revoker and shield (EIP-7702)

    /// Attaches `impl` as the user's code: a real 7702 delegation when the cheatcode exists, else the same code.
    function _delegate(address impl) internal {
        (bool ok,) = address(vm).call(abi.encodeWithSignature("signAndAttachDelegation(address,uint256)", impl, PK));
        if (ok) {
            // the delegation lands with the next call; make a no-op call so it is in place
            vm.prank(user);
            (bool s,) = user.call("");
            s;
        }
        if (user.code.length == 0) vm.etch(user, impl.code);
        emit log_named_string("delegation", ok ? "EIP-7702 cheatcode" : "code set directly");
    }

    function test_revoker_guardian_clears_erc20_and_permit2() public {
        address drainer = address(0xD8A1);
        address guard = address(0x6A8D);
        _wrap(user, 1 ether);
        vm.startPrank(user);
        IERC20F(USDG).approve(drainer, type(uint256).max);
        IERC20F(WETH).approve(drainer, 5 ether);
        IPermit2F(PERMIT2).approve(USDG, drainer, uint160(1e12), uint48(block.timestamp + 30 days));
        vm.stopPrank();
        _delegate(address(new CorbelRevoker()));
        vm.prank(user);
        CorbelRevoker(payable(user)).setGuardian(guard);
        address[] memory tokens = new address[](2);
        (tokens[0], tokens[1]) = (USDG, WETH);
        address[] memory spenders = new address[](2);
        (spenders[0], spenders[1]) = (drainer, drainer);
        IPermit2Lockdown.TokenSpenderPair[] memory p2 = new IPermit2Lockdown.TokenSpenderPair[](1);
        p2[0] = IPermit2Lockdown.TokenSpenderPair(USDG, drainer);
        address[] memory none;
        vm.prank(guard);
        CorbelRevoker(payable(user)).revoke(tokens, spenders, none, none, p2);
        assertEq(IERC20F(USDG).allowance(user, drainer), 0);
        assertEq(IERC20F(WETH).allowance(user, drainer), 0);
        (uint160 amt,,) = IPermit2F(PERMIT2).allowance(user, USDG, drainer);
        assertEq(amt, 0, "permit2 locked down");
    }

    function _permitDigest(uint256 amount, address spender, uint256 nonce, uint256 deadline) internal view returns (bytes32) {
        bytes32 tp = keccak256(abi.encode(keccak256("TokenPermissions(address token,uint256 amount)"), WETH, amount));
        bytes32 h = keccak256(
            abi.encode(
                keccak256("PermitTransferFrom(TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline)TokenPermissions(address token,uint256 amount)"),
                tp,
                spender,
                nonce,
                deadline
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", IPermit2F(PERMIT2).DOMAIN_SEPARATOR(), h));
    }

    /// The drain most wallets fall to: one off-chain Permit2 signature. A shielded wallet's signature is refused.
    function test_shield_refuses_a_permit2_drain_signature() public {
        address drainer = address(0xD8A1);
        _wrap(user, 1 ether);
        vm.prank(user);
        IERC20F(WETH).approve(PERMIT2, type(uint256).max); // the usual one-time Permit2 approval
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 d = _permitDigest(1 ether, drainer, 7, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, d);
        bytes memory sig = abi.encodePacked(r, s, v);
        IPermit2F.PermitTransferFrom memory permit = IPermit2F.PermitTransferFrom(IPermit2F.TokenPermissions(WETH, 1 ether), 7, deadline);
        IPermit2F.SignatureTransferDetails memory det = IPermit2F.SignatureTransferDetails(drainer, 1 ether);

        // without the shield the same signature empties the wallet (checked on a snapshot, then rolled back)
        uint256 snap = vm.snapshot();
        vm.prank(drainer);
        IPermit2F(PERMIT2).permitTransferFrom(permit, det, user, sig);
        assertEq(IERC20F(WETH).balanceOf(drainer), 1 ether, "unshielded: drained");
        vm.revertTo(snap);

        _delegate(address(new CorbelShield()));
        vm.prank(drainer);
        vm.expectRevert();
        IPermit2F(PERMIT2).permitTransferFrom(permit, det, user, sig);
        assertEq(IERC20F(WETH).balanceOf(user), 1 ether, "shielded: refused");

        // the wallet can still allow one message it means to sign
        vm.prank(user);
        CorbelShield(payable(user)).allowHash(d, true);
        vm.prank(drainer);
        IPermit2F(PERMIT2).permitTransferFrom(permit, det, user, sig);
        assertEq(IERC20F(WETH).balanceOf(drainer), 1 ether, "allowed on chain first");
    }

    function test_shield_caps_a_swap_through_execute() public {
        _delegate(address(new CorbelShield()));
        CorbelShield w = CorbelShield(payable(user));
        vm.prank(user);
        w.watch(address(0), 0.01 ether, 0.02 ether);
        CorbelShield.Call[] memory c = new CorbelShield.Call[](1);
        c[0] = CorbelShield.Call(
            ROUTER,
            0.005 ether,
            abi.encodeWithSignature("swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)", 1, _path(WETH, USDG), user, block.timestamp)
        );
        vm.prank(user);
        w.execute(c);
        assertGt(IERC20F(USDG).balanceOf(user), 0, "swapped within the cap");
        c[0].value = 0.05 ether;
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(CorbelShield.Drain.selector, address(0), 0.05 ether));
        w.execute(c);
    }

    // ------------------------------------------------ receipts

    function test_receipts_snapshot_matches_the_chain() public {
        CorbelReceipts rc = new CorbelReceipts();
        address[] memory toks = new address[](3);
        (toks[0], toks[1], toks[2]) = (address(0), WETH, USDG);
        uint256[] memory b = rc.snapshot(MANDATE, toks);
        assertEq(b[0], MANDATE.balance);
        assertEq(b[1], IERC20F(WETH).balanceOf(MANDATE));
        assertEq(b[2], IERC20F(USDG).balanceOf(MANDATE));
    }

    // ------------------------------------------------ lock to list an agent

    function _mandateNonce() internal view returns (uint256 n) {
        for (n = 1; n < 2000; n++) if (vm.computeCreateAddress(MANDATE_FACTORY, n) == MANDATE) return n;
        revert("mandate not from the factory");
    }

    function test_listing_against_the_live_mandate_and_corbel() public {
        CorbelAgentListing list = new CorbelAgentListing(CORBEL, 1000e18, 1000, [MANDATE_FACTORY, address(0), address(0)]);
        address agent = IMandateF(MANDATE).agent();
        assertTrue(agent != address(0), "live mandate has an agent");
        address maker = address(0x3A4E);
        deal(CORBEL, maker, 10_000e18);
        vm.startPrank(maker);
        IERC20F(CORBEL).approve(address(list), 10_000e18);
        list.lock(agent, 10_000e18, keccak256("card"));
        vm.stopPrank();
        vm.prank(agent);
        list.confirm();
        assertTrue(list.isListed(agent));
        uint256 nonce = _mandateNonce();
        assertEq(list.createAddress(MANDATE_FACTORY, nonce), MANDATE);
        list.poke(agent, MANDATE, 0, nonce);
        (bool set, uint8 start) = list.seen(MANDATE, agent);
        assertTrue(set);
        assertEq(start, IMandateF(MANDATE).strikes(), "start read from the mandate");
        // a mandate the factory did not make is refused
        vm.expectRevert(CorbelAgentListing.NotAMandate.selector);
        list.poke(agent, MANDATE, 0, nonce + 1);

        // the agent breaks a rule on the live mandate (a token the owner never listed): the mandate counts a strike
        if (IMandateF(MANDATE).frozen()) return;
        vm.prank(agent);
        (bool traded,) = IMandateF(MANDATE).tradeV2(_path(USDG, address(0xdead00)), 1, 0, "fork test");
        assertFalse(traded);
        assertEq(IMandateF(MANDATE).strikes(), start + 1, "the mandate counted it");
        uint256 burned = list.poke(agent, MANDATE, 0, nonce);
        assertEq(burned, 1000e18, "10% burned");
        assertEq(IERC20F(CORBEL).balanceOf(address(list)), 9000e18);
    }
}
