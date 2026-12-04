// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {CorbelRevoker} from "./CorbelRevoker.sol";

/**
 * @title CorbelShield
 * @notice A wallet that refuses to sign a transaction that drains it. The wallet delegates its code to this contract
 *         through EIP-7702 and then:
 *   - sends its transactions through `execute`: after the calls run, every coin the wallet watches is measured, and
 *     the whole transaction is undone if more left than the wallet's cap per transaction or per day;
 *   - inside `execute`, an approval (ERC-20 approve or increaseAllowance, NFT approval for all, Permit2 approve) is
 *     refused unless the spender is one the wallet trusted at least a day earlier;
 *   - answers ERC-1271 signature checks only for messages the wallet allowed on chain first, so an off-chain
 *     signature a drainer asks for (a Permit2 transfer, a marketplace listing) is refused wherever the verifier asks
 *     the wallet (Permit2 does, for any address with code);
 *   - keeps the revoke-only guardian of CorbelRevoker: the guardian takes approvals back, and may also make the
 *     shield stricter (cancel a pending raise or trust, close signatures), never looser.
 * @dev Anything that loosens the shield (a higher cap, a new trusted spender, open signatures) waits DELAY before it
 *      counts, so a drainer who gets one transaction signed cannot open the wallet and empty it in the same breath.
 *      Making it stricter takes effect at once. Limits of the design: a transaction the key signs directly to another
 *      contract (not through `execute`) is not checked, and coins the wallet does not watch are not capped. Storage
 *      sits in its own namespaced slot.
 */
contract CorbelShield is CorbelRevoker {
    struct Cap {
        uint128 perTx; // most that may leave in one `execute`
        uint128 perDay; // most that may leave through `execute` in one UTC day
    }

    struct Raise {
        uint128 perTx;
        uint128 perDay;
        uint64 readyAt; // zero: nothing pending
    }

    /// One call made by `execute`.
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    /// @custom:storage-location erc7201:corbel.shield
    struct Layout {
        address[] watched;
        mapping(address asset => bool) isWatched;
        mapping(address asset => Cap) caps;
        mapping(address asset => Raise) raises;
        mapping(address asset => mapping(uint256 day => uint256)) spent;
        mapping(address spender => uint64) trustedFrom; // zero: not trusted
        mapping(bytes32 hash => bool) allowedHash;
        uint64 openSigsFrom; // zero: signatures closed
    }

    /// keccak256(abi.encode(uint256(keccak256("corbel.shield")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant SHIELD_SLOT = 0x5c362fb2b9901d60683a1789544a8f1a6954e4fc1c15e6d4abdbae92a3b8ac00;
    /// How long anything that loosens the shield waits.
    uint256 public constant DELAY = 1 days;
    /// Most coins one wallet watches (each is read twice per `execute`).
    uint256 public constant MAX_WATCHED = 16;
    /// Most calls in one `execute`.
    uint256 public constant MAX_CALLS = 32;
    /// The chain's coin in `watch` and in events.
    address public constant ETH = address(0);
    uint256 private constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    event Watched(address indexed asset, uint128 perTx, uint128 perDay);
    event RaiseQueued(address indexed asset, uint128 perTx, uint128 perDay, uint64 readyAt);
    event RaiseCancelled(address indexed asset, address indexed by);
    event TrustQueued(address indexed spender, uint64 from);
    event Untrusted(address indexed spender, address indexed by);
    event HashAllowed(bytes32 indexed hash, bool allowed);
    event SignaturesOpened(uint64 from);
    event SignaturesClosed(address indexed by);
    event Executed(uint256 calls);
    event Outflow(address indexed asset, uint256 amount, uint256 spentToday);

    error Drain(address asset, uint256 amount);
    error NotTrusted(address spender);
    error SelfCall();
    error TooMany();
    error NotReady();
    error CallFailed(uint256 index, bytes reason);

    // ---------------------------------------------------------------- execute

    /**
     * @notice Runs the wallet's calls in order, then undoes everything if a watched coin lost more than its caps or
     *         if any call granted an approval to a spender the wallet does not trust.
     * @dev Only the wallet itself (a transaction from the wallet to its own address).
     */
    function execute(Call[] calldata calls) external payable {
        _onlySelf();
        if (calls.length == 0 || calls.length > MAX_CALLS) revert TooMany();
        Layout storage l = _l();
        uint256 n = l.watched.length;
        uint256[] memory before = new uint256[](n);
        for (uint256 i; i < n; i++) before[i] = _balance(l.watched[i]);

        for (uint256 i; i < calls.length; i++) {
            Call calldata c = calls[i];
            if (c.to == address(this)) revert SelfCall();
            _checkApproval(l, c.to, c.data);
            (bool ok, bytes memory ret) = c.to.call{value: c.value}(c.data);
            if (!ok) revert CallFailed(i, ret);
        }

        uint256 day = block.timestamp / 1 days;
        for (uint256 i; i < n; i++) {
            address a = l.watched[i];
            uint256 nowBal = _balance(a);
            if (nowBal >= before[i]) continue;
            uint256 out = before[i] - nowBal;
            Cap memory cap = l.caps[a];
            uint256 today = l.spent[a][day] + out;
            if (out > cap.perTx || today > cap.perDay) revert Drain(a, out);
            l.spent[a][day] = today;
            emit Outflow(a, out, today);
        }
        emit Executed(calls.length);
    }

    // ---------------------------------------------------------------- caps

    /**
     * @notice Watches `asset` (zero: ETH) with these caps. A first watch or a lower cap counts at once; a higher cap
     *         waits DELAY and then anyone may apply it with `applyRaise`.
     */
    function watch(address asset, uint128 perTx, uint128 perDay) external {
        _onlySelf();
        Layout storage l = _l();
        if (!l.isWatched[asset]) {
            if (l.watched.length >= MAX_WATCHED) revert TooMany();
            l.watched.push(asset);
            l.isWatched[asset] = true;
            _setCap(l, asset, perTx, perDay);
            return;
        }
        Cap memory cur = l.caps[asset];
        if (perTx <= cur.perTx && perDay <= cur.perDay) {
            delete l.raises[asset];
            _setCap(l, asset, perTx, perDay);
        } else {
            uint64 at = uint64(block.timestamp + DELAY);
            l.raises[asset] = Raise(perTx, perDay, at);
            emit RaiseQueued(asset, perTx, perDay, at);
        }
    }

    /// @notice Applies a queued higher cap once its delay is over (anyone may call).
    function applyRaise(address asset) external {
        Layout storage l = _l();
        Raise memory r = l.raises[asset];
        if (r.readyAt == 0 || block.timestamp < r.readyAt) revert NotReady();
        delete l.raises[asset];
        _setCap(l, asset, r.perTx, r.perDay);
    }

    /// @notice The wallet or its guardian drops a queued higher cap.
    function cancelRaise(address asset) external {
        _onlySelfOrGuardian();
        delete _l().raises[asset];
        emit RaiseCancelled(asset, msg.sender);
    }

    // ---------------------------------------------------------------- trusted spenders

    /// @notice Trusts `spender` to receive approvals through `execute`, from DELAY after now.
    function trust(address spender) external {
        _onlySelf();
        Layout storage l = _l();
        if (spender == address(0) || spender == address(this)) revert NotTrusted(spender);
        uint64 cur = l.trustedFrom[spender];
        if (cur != 0 && cur <= block.timestamp + DELAY) return;
        uint64 from = uint64(block.timestamp + DELAY);
        l.trustedFrom[spender] = from;
        emit TrustQueued(spender, from);
    }

    /// @notice The wallet or its guardian stops trusting `spender` at once (approvals already given stay until revoked).
    function untrust(address spender) external {
        _onlySelfOrGuardian();
        delete _l().trustedFrom[spender];
        emit Untrusted(spender, msg.sender);
    }

    // ---------------------------------------------------------------- signatures (ERC-1271)

    /// @notice Allows (or stops allowing) one message hash to pass `isValidSignature`.
    function allowHash(bytes32 hash, bool allowed) external {
        _onlySelf();
        _l().allowedHash[hash] = allowed;
        emit HashAllowed(hash, allowed);
    }

    /// @notice Lets every message the wallet's key signs pass `isValidSignature`, from DELAY after now.
    function openSignatures() external {
        _onlySelf();
        Layout storage l = _l();
        if (l.openSigsFrom != 0 && l.openSigsFrom <= block.timestamp + DELAY) return;
        uint64 from = uint64(block.timestamp + DELAY);
        l.openSigsFrom = from;
        emit SignaturesOpened(from);
    }

    /// @notice The wallet or its guardian closes signatures at once: only allowed hashes pass again.
    function closeSignatures() external {
        _onlySelfOrGuardian();
        _l().openSigsFrom = 0;
        emit SignaturesClosed(msg.sender);
    }

    /**
     * @notice ERC-1271: valid only when the wallet's own key signed `hash` and the wallet allowed it (one hash at a
     *         time, or all once signatures are open).
     */
    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        Layout storage l = _l();
        bool allowed = l.allowedHash[hash] || (l.openSigsFrom != 0 && block.timestamp >= l.openSigsFrom);
        if (allowed && _signedByWallet(hash, sig)) return 0x1626ba7e;
        return 0xffffffff;
    }

    // ---------------------------------------------------------------- reads

    /// @notice The coins this wallet watches.
    function watchedAssets() external view returns (address[] memory) {
        return _l().watched;
    }

    /// @notice The caps of `asset` and any raise waiting for it.
    function capOf(address asset) external view returns (Cap memory cap, Raise memory pending, bool watched) {
        Layout storage l = _l();
        return (l.caps[asset], l.raises[asset], l.isWatched[asset]);
    }

    /// @notice How much of `asset` left through `execute` today.
    function spentToday(address asset) external view returns (uint256) {
        return _l().spent[asset][block.timestamp / 1 days];
    }

    /// @notice Whether `spender` may receive approvals through `execute` now.
    function isTrusted(address spender) public view returns (bool) {
        uint64 f = _l().trustedFrom[spender];
        return f != 0 && block.timestamp >= f;
    }

    /// @notice When `spender` is (or becomes) trusted; zero when it is not.
    function trustedFrom(address spender) external view returns (uint64) {
        return _l().trustedFrom[spender];
    }

    /// @notice Whether `hash` is allowed one by one, and from when all signatures are open (zero: closed).
    function signatureState(bytes32 hash) external view returns (bool allowed, uint64 openFrom) {
        Layout storage l = _l();
        return (l.allowedHash[hash], l.openSigsFrom);
    }

    // ---------------------------------------------------------------- internals

    function _checkApproval(Layout storage l, address to, bytes calldata data) private view {
        if (data.length < 4) return;
        bytes4 sel = bytes4(data[:4]);
        address spender;
        bool grants;
        if (sel == 0x095ea7b3) {
            // approve(address,uint256): ERC-20 allowance, or ERC-721 single-token approval
            (address a, uint256 v) = abi.decode(data[4:], (address, uint256));
            spender = a;
            // setting an ERC-20 allowance to zero is a revoke; anything else grants
            grants = a != address(0) && !(v == 0 && _isErc20(to, a));
        } else if (sel == 0x39509351) {
            // increaseAllowance(address,uint256)
            (address a, uint256 v) = abi.decode(data[4:], (address, uint256));
            (spender, grants) = (a, v != 0);
        } else if (sel == 0xa22cb465) {
            // setApprovalForAll(address,bool)
            (address a, bool on) = abi.decode(data[4:], (address, bool));
            (spender, grants) = (a, on);
        } else if (sel == 0x87517c45) {
            // Permit2 approve(address token,address spender,uint160 amount,uint48 expiration)
            (, address a, uint160 v,) = abi.decode(data[4:], (address, address, uint160, uint48));
            (spender, grants) = (a, v != 0);
        }
        if (grants) {
            uint64 f = l.trustedFrom[spender];
            if (f == 0 || block.timestamp < f) revert NotTrusted(spender);
        }
    }

    function _isErc20(address token, address spender) private view returns (bool) {
        if (token.code.length == 0) return false;
        (bool ok, bytes memory r) = token.staticcall{gas: 50_000}(abi.encodeWithSelector(0x01ffc9a7, bytes4(0x80ac58cd)));
        if (ok && r.length >= 32 && abi.decode(r, (uint256)) != 0) return false;
        (ok, r) = token.staticcall{gas: 50_000}(abi.encodeWithSelector(0x6352211e, uint256(0)));
        if (ok && r.length >= 32 && abi.decode(r, (uint256)) == uint256(uint160(address(this)))) return false;
        (ok, r) = token.staticcall(abi.encodeWithSelector(0xdd62ed3e, address(this), spender));
        return ok && r.length >= 32;
    }

    function _balance(address asset) private view returns (uint256) {
        if (asset == ETH) return address(this).balance;
        (bool ok, bytes memory r) = asset.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        return ok && r.length >= 32 ? abi.decode(r, (uint256)) : 0;
    }

    function _signedByWallet(bytes32 hash, bytes calldata sig) private view returns (bool) {
        if (sig.length != 65) return false;
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) return false;
        address who = ecrecover(hash, v, r, s);
        return who != address(0) && who == address(this);
    }

    function _setCap(Layout storage l, address asset, uint128 perTx, uint128 perDay) private {
        l.caps[asset] = Cap(perTx, perDay);
        emit Watched(asset, perTx, perDay);
    }

    function _onlySelf() private view {
        if (msg.sender != address(this)) revert NotWallet();
    }

    function _onlySelfOrGuardian() private view {
        if (msg.sender != address(this) && msg.sender != guardian()) revert NotGuardian();
    }

    function _l() private pure returns (Layout storage l) {
        bytes32 s = SHIELD_SLOT;
        assembly {
            l.slot := s
        }
    }
}
