// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/**
 * @title CorbelReceipts
 * @notice Receipts on the chain that anyone can check later.
 *   - Paid requests: every closed UTC hour, a publisher anchors one Merkle root over that hour's paid requests (each
 *     request is a leaf). A root is written once and never changed. Anyone holding a receipt (its leaf and proof)
 *     checks it against the anchored root with `verify`, without anyone else's requests being shown.
 *   - Agent balances: anyone can record what an account (an agent's vault) holds; the contract reads every balance
 *     itself at that block and emits it, so a snapshot cannot be made up. Next to the vault's own fill events, it
 *     shows what the vault held hour by hour.
 * @dev No owner, no admin, nothing payable. Roots are kept per publisher: a reader trusts the publisher address it
 *      knows (for paid requests, the service's anchor key) and ignores others. Merkle rule: pairs are hashed in sorted
 *      order, an odd node is carried up as it is.
 */
contract CorbelReceipts {
    /// One anchored hour.
    struct Batch {
        bytes32 root;
        uint32 count; // how many requests the hour had
        uint64 anchoredAt; // when the root was written (late anchors stay visible)
    }

    /// Most tokens one snapshot reads, so a call always fits in a block.
    uint256 public constant MAX_TOKENS = 32;
    /// Most hours one `anchorMany` call writes.
    uint256 public constant MAX_BATCH = 48;

    /// publisher => UTC hour index (unix seconds / 3600) => batch
    mapping(address publisher => mapping(uint64 hour => Batch)) public batches;
    /// publisher => how many hours it anchored
    mapping(address publisher => uint256) public anchored;

    event Anchored(address indexed publisher, uint64 indexed hour, bytes32 root, uint32 count);
    /// `tokens[i]` is a token address, or zero for the chain's coin (ETH); `balances[i]` its balance at this block.
    event Snapshot(address indexed account, uint64 indexed hour, address indexed by, address[] tokens, uint256[] balances);

    error HourOpen();
    error AlreadyAnchored();
    error Empty();
    error TooMany();
    error Lengths();

    /**
     * @notice Anchors the Merkle root of the caller's paid requests in UTC hour `hour` (unix seconds / 3600).
     * @dev The hour must be over; each (caller, hour) is written once.
     */
    function anchor(uint64 hour, uint32 count, bytes32 root) external {
        _anchor(hour, count, root);
    }

    /// @notice Anchors several closed hours at once (for hours a run missed).
    function anchorMany(uint64[] calldata hours_, uint32[] calldata counts, bytes32[] calldata roots) external {
        uint256 n = hours_.length;
        if (n != counts.length || n != roots.length) revert Lengths();
        if (n == 0 || n > MAX_BATCH) revert TooMany();
        for (uint256 i; i < n; i++) _anchor(hours_[i], counts[i], roots[i]);
    }

    /// @notice True when `leaf` with `proof` hashes up to the root `publisher` anchored for `hour`.
    function verify(address publisher, uint64 hour, bytes32 leaf, bytes32[] calldata proof) external view returns (bool) {
        bytes32 root = batches[publisher][hour].root;
        return root != bytes32(0) && rootFrom(leaf, proof) == root;
    }

    /// @notice The root a leaf and its proof hash up to (pairs in sorted order).
    function rootFrom(bytes32 leaf, bytes32[] calldata proof) public pure returns (bytes32 h) {
        h = leaf;
        for (uint256 i; i < proof.length; i++) {
            bytes32 p = proof[i];
            h = h < p ? keccak256(abi.encodePacked(h, p)) : keccak256(abi.encodePacked(p, h));
        }
    }

    /**
     * @notice Reads and emits what `account` holds of each of `tokens` (zero address: ETH) at this block.
     * @dev A token that does not answer `balanceOf` is recorded as zero. Anyone may call; the values come from the
     *      chain, not from the caller.
     */
    function snapshot(address account, address[] calldata tokens) external returns (uint256[] memory balances) {
        balances = _snapshot(account, tokens);
    }

    /// @notice `snapshot` for several accounts in one call.
    function snapshotMany(address[] calldata accounts, address[][] calldata tokens) external {
        if (accounts.length != tokens.length) revert Lengths();
        if (accounts.length == 0 || accounts.length > MAX_BATCH) revert TooMany();
        for (uint256 i; i < accounts.length; i++) _snapshot(accounts[i], tokens[i]);
    }

    /// @notice The current UTC hour index (unix seconds / 3600).
    function currentHour() public view returns (uint64) {
        return uint64(block.timestamp / 3600);
    }

    function _anchor(uint64 hour, uint32 count, bytes32 root) private {
        if (uint256(hour) >= block.timestamp / 3600) revert HourOpen();
        if (root == bytes32(0) || count == 0) revert Empty();
        Batch storage b = batches[msg.sender][hour];
        if (b.root != bytes32(0)) revert AlreadyAnchored();
        b.root = root;
        b.count = count;
        b.anchoredAt = uint64(block.timestamp);
        anchored[msg.sender] += 1;
        emit Anchored(msg.sender, hour, root, count);
    }

    function _snapshot(address account, address[] calldata tokens) private returns (uint256[] memory balances) {
        uint256 n = tokens.length;
        if (n == 0 || n > MAX_TOKENS) revert TooMany();
        balances = new uint256[](n);
        for (uint256 i; i < n; i++) {
            address t = tokens[i];
            if (t == address(0)) {
                balances[i] = account.balance;
            } else if (t.code.length > 0) {
                (bool ok, bytes memory r) = t.staticcall{gas: 100_000}(abi.encodeWithSelector(0x70a08231, account));
                if (ok && r.length >= 32) balances[i] = abi.decode(r, (uint256));
            }
        }
        emit Snapshot(account, currentHour(), msg.sender, tokens, balances);
    }
}
