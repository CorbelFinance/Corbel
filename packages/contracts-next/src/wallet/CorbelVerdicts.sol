// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/**
 * @title CorbelVerdicts
 * @notice Corbel check results kept on chain, for any contract or agent to read and verify.
 *
 *  Two records, both signed by Corbel's check signer (EIP-712, domain "Corbel verdicts" v1 on this chain) and brought
 *  on chain by anyone, who pays the gas:
 *   - a token verdict: the score (0 to 90, the checks part), the overall result (pass, warn, fail), which checks
 *     failed as bits, the block the check read, and when it was signed;
 *   - a creator record: how many tokens a wallet launched and how many of them were drained, and when it was signed.
 *
 *  A newer signature replaces an older one; an older or a future one is refused. Nothing here decides anything for a
 *  reader: verdictOf returns the record and whether it is younger than the age the reader asks for, and the reader
 *  sets its own line. `check` verifies a signed verdict without storing it, for a contract that only needs to see it
 *  once.
 *
 *  The owner can change the signer (the old signer's records stay readable, marked by who signed them, and are no
 *  longer fresh) and hand the contract on in two steps. The owner cannot write or change a record itself; every record
 *  needs the signer's key. No funds are held.
 */
contract CorbelVerdicts {
    // check bits: which checks failed in a verdict
    uint32 public constant HONEYPOT = 1 << 0;
    uint32 public constant TAX = 1 << 1;
    uint32 public constant EXIT = 1 << 2;
    uint32 public constant OWNER = 1 << 3;
    uint32 public constant LIQUIDITY = 1 << 4;
    uint32 public constant HOLDERS = 1 << 5;
    uint32 public constant CREATOR = 1 << 6;
    uint32 public constant FAILED_SELLS = 1 << 7;
    uint32 public constant SIM_SPLIT = 1 << 8;

    enum Result {
        Unknown,
        Pass,
        Warn,
        Fail
    }

    struct Verdict {
        uint8 score;
        Result result;
        uint32 failed;
        uint64 checkedBlock;
        uint64 issuedAt;
        address signer;
    }

    struct Creator {
        uint32 launches;
        uint32 drained;
        uint64 issuedAt;
        address signer;
    }

    bytes32 public constant VERDICT_TYPEHASH = keccak256("Verdict(address token,uint8 score,uint8 result,uint32 failed,uint64 checkedBlock,uint64 issuedAt)");
    bytes32 public constant CREATOR_TYPEHASH = keccak256("Creator(address creator,uint32 launches,uint32 drained,uint64 issuedAt)");
    /// EIP-712 domain separator for the chain this contract was made on.
    bytes32 public immutable DOMAIN;
    uint256 private immutable _chainId;
    /// a signature dated further ahead than this is refused (clocks differ a little, not by days)
    uint256 public constant MAX_AHEAD = 5 minutes;
    uint256 private constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    address public owner;
    address public pendingOwner;
    address public signer;

    mapping(address => Verdict) private verdicts;
    mapping(address => Creator) private creators;

    event SignerSet(address signer);
    event OwnerOffered(address to);
    event OwnerSet(address owner);
    event VerdictPosted(address indexed token, uint8 score, Result result, uint32 failed, uint64 checkedBlock, uint64 issuedAt);
    event CreatorPosted(address indexed creator, uint32 launches, uint32 drained, uint64 issuedAt);

    error NotOwner();
    error BadSignature();
    error NotNewer();
    error FromTheFuture();
    error BadScore();
    error ZeroOwner();

    /// @param owner_ who may change the signer and hand the contract on (not zero)
    /// @param signer_ the check signer whose signatures are accepted (zero: nothing passes until one is set)
    constructor(address owner_, address signer_) {
        if (owner_ == address(0)) revert ZeroOwner();
        owner = owner_;
        signer = signer_;
        _chainId = block.chainid;
        DOMAIN = _domain();
        emit OwnerSet(owner_);
        emit SignerSet(signer_);
    }

    // ------------------------------------------------------------------ write (anyone, with Corbel's signature)

    /// @notice Stores a token verdict signed by the current signer. Anyone may submit it; a newer one replaces it.
    function postVerdict(address token, uint8 score, Result result, uint32 failed, uint64 checkedBlock, uint64 issuedAt, uint8 v, bytes32 r, bytes32 s) external {
        if (score > 90) revert BadScore();
        address who = _recover(verdictDigest(token, score, result, failed, checkedBlock, issuedAt), v, r, s);
        // a bad signature recovers to zero: with no signer set nothing may pass
        if (who == address(0) || who != signer) revert BadSignature();
        if (issuedAt > block.timestamp + MAX_AHEAD) revert FromTheFuture();
        if (issuedAt <= verdicts[token].issuedAt) revert NotNewer();
        verdicts[token] = Verdict(score, result, failed, checkedBlock, issuedAt, signer);
        emit VerdictPosted(token, score, result, failed, checkedBlock, issuedAt);
    }

    /// @notice Stores a creator record signed by the current signer. Anyone may submit it; a newer one replaces it.
    function postCreator(address creator, uint32 launches, uint32 drained, uint64 issuedAt, uint8 v, bytes32 r, bytes32 s) external {
        address who = _recover(creatorDigest(creator, launches, drained, issuedAt), v, r, s);
        if (who == address(0) || who != signer) revert BadSignature();
        if (issuedAt > block.timestamp + MAX_AHEAD) revert FromTheFuture();
        if (issuedAt <= creators[creator].issuedAt) revert NotNewer();
        creators[creator] = Creator(launches, drained, issuedAt, signer);
        emit CreatorPosted(creator, launches, drained, issuedAt);
    }

    // ------------------------------------------------------------------ read

    /// @notice The token's last verdict, and whether it is no older than `maxAge` seconds and signed by the current signer.
    function verdictOf(address token, uint256 maxAge) external view returns (Verdict memory v, bool fresh) {
        v = verdicts[token];
        fresh = v.issuedAt != 0 && v.signer == signer && block.timestamp <= uint256(v.issuedAt) + maxAge;
    }

    /// @notice The creator's last record, and whether it is no older than `maxAge` seconds and signed by the current signer.
    function creatorOf(address creator, uint256 maxAge) external view returns (Creator memory c, bool fresh) {
        c = creators[creator];
        fresh = c.issuedAt != 0 && c.signer == signer && block.timestamp <= uint256(c.issuedAt) + maxAge;
    }

    /// @notice Verifies a signed verdict without storing it: true when the current signer signed exactly these fields.
    function check(address token, uint8 score, Result result, uint32 failed, uint64 checkedBlock, uint64 issuedAt, uint8 v, bytes32 r, bytes32 s) external view returns (bool) {
        address who = _recover(verdictDigest(token, score, result, failed, checkedBlock, issuedAt), v, r, s);
        return who != address(0) && who == signer;
    }

    /// @notice The EIP-712 digest the signer signs for a verdict.
    function verdictDigest(address token, uint8 score, Result result, uint32 failed, uint64 checkedBlock, uint64 issuedAt) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", _sep(), keccak256(abi.encode(VERDICT_TYPEHASH, token, score, uint8(result), failed, checkedBlock, issuedAt))));
    }

    /// @notice The EIP-712 digest the signer signs for a creator record.
    function creatorDigest(address creator, uint32 launches, uint32 drained, uint64 issuedAt) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", _sep(), keccak256(abi.encode(CREATOR_TYPEHASH, creator, launches, drained, issuedAt))));
    }

    // ------------------------------------------------------------------ owner

    /// @notice Owner only: sets the signer whose signatures are accepted (zero stops all posting).
    function setSigner(address signer_) external {
        if (msg.sender != owner) revert NotOwner();
        signer = signer_;
        emit SignerSet(signer_);
    }

    /// @notice Owner only: offers the contract to `to` (zero withdraws an offer); `to` must accept.
    function offerOwner(address to) external {
        if (msg.sender != owner) revert NotOwner();
        pendingOwner = to;
        emit OwnerOffered(to);
    }

    /// @notice The offered address takes the contract over.
    function acceptOwner() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnerSet(msg.sender);
    }

    function _domain() private view returns (bytes32) {
        return keccak256(abi.encode(keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"), keccak256("Corbel verdicts"), keccak256("1"), block.chainid, address(this)));
    }

    /// the domain for the current chain: a signature never carries over to a split chain
    function _sep() private view returns (bytes32) {
        return block.chainid == _chainId ? DOMAIN : _domain();
    }

    function _recover(bytes32 digest, uint8 v, bytes32 r, bytes32 s) private pure returns (address) {
        // one signature, one form: the high-s twin of a signature is refused
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
