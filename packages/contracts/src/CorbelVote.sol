// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/**
 * Holder vote. Every vote is a record on chain; nothing about the tally is kept off it.
 *
 *  - The proposer opens a vote with a title hash, its number of options, a snapshot block that is already in the past
 *    and an end time. Nothing about a vote can change after it is opened.
 *  - A holder votes for one option with a transaction, or signs the vote (EIP-712) and anyone submits it, so a relayer
 *    can pay the gas. A new vote before the end replaces the holder's earlier one; the last one counts.
 *  - The weight of a vote is not computed here: it is the voter's $CORBEL balance at the snapshot block, which anyone
 *    reads from an archive node. The rule is fixed in WEIGHT_RULE and in each Opened event, so every tally can be redone
 *    from the chain alone.
 *
 * The proposer can only open votes. It cannot cast, change or remove a vote, close a vote early or move its end.
 */
contract CorbelVote {
    string public constant WEIGHT_RULE = "balanceOf(voter) on TOKEN at snapshotBlock";

    address public immutable TOKEN;
    address public immutable PROPOSER;
    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant VOTE_TYPEHASH = keccak256("Vote(uint256 id,uint8 option,uint256 nonce,uint256 deadline)");

    struct Proposal {
        bytes32 title; // keccak256 of the published text of the question and its options
        uint8 options;
        uint64 snapshotBlock;
        uint64 endsAt;
    }

    Proposal[] internal _proposals;
    /// option + 1 for the voter's current vote, 0 when the voter has not voted
    mapping(uint256 => mapping(address => uint8)) public voteOf;
    mapping(address => uint256) public nonces;

    event Opened(uint256 indexed id, bytes32 title, uint8 options, uint64 snapshotBlock, uint64 endsAt, string weightRule);
    event Voted(uint256 indexed id, address indexed voter, uint8 option);

    error NotProposer();
    error BadProposal();
    error NoSuchVote();
    error VoteEnded();
    error BadOption();
    error Expired();
    error BadSignature();

    constructor(address token, address proposer) {
        if (token == address(0) || proposer == address(0)) revert BadProposal();
        TOKEN = token;
        PROPOSER = proposer;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Corbel holder vote"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function open(bytes32 title, uint8 options, uint64 snapshotBlock, uint64 endsAt) external returns (uint256 id) {
        if (msg.sender != PROPOSER) revert NotProposer();
        // the snapshot is fixed before anyone can move coins for it; at least two options; the vote runs for a while
        if (options < 2 || snapshotBlock >= block.number || endsAt <= block.timestamp + 1 hours) revert BadProposal();
        id = _proposals.length;
        _proposals.push(Proposal(title, options, snapshotBlock, endsAt));
        emit Opened(id, title, options, snapshotBlock, endsAt, WEIGHT_RULE);
    }

    function vote(uint256 id, uint8 option) external {
        _vote(id, msg.sender, option);
    }

    function voteBySig(uint256 id, uint8 option, address voter, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external {
        if (block.timestamp > deadline) revert Expired();
        uint256 nonce = nonces[voter]++;
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, keccak256(abi.encode(VOTE_TYPEHASH, id, option, nonce, deadline))));
        // s in the lower half: a signature has exactly one valid form
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) revert BadSignature();
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0) || signer != voter) revert BadSignature();
        _vote(id, voter, option);
    }

    function _vote(uint256 id, address voter, uint8 option) internal {
        if (id >= _proposals.length) revert NoSuchVote();
        Proposal memory p = _proposals[id];
        if (block.timestamp >= p.endsAt) revert VoteEnded();
        if (option >= p.options) revert BadOption();
        voteOf[id][voter] = option + 1;
        emit Voted(id, voter, option);
    }

    function proposal(uint256 id) external view returns (Proposal memory) {
        if (id >= _proposals.length) revert NoSuchVote();
        return _proposals[id];
    }

    function count() external view returns (uint256) {
        return _proposals.length;
    }
}
