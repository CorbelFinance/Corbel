// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// The part of an ERC-8004 validation registry the validator uses.
interface IValidationRegistry {
    function getValidationStatus(bytes32 requestHash)
        external
        view
        returns (address validatorAddress, uint256 agentId, uint8 response, bytes32 responseHash, string memory tag, uint256 lastUpdate);
    function validationResponse(bytes32 requestHash, uint8 response, string calldata responseURI, bytes32 responseHash, string calldata tag)
        external;
}

/**
 * @title CorbelValidator
 * @notice Corbel's checks as an ERC-8004 validator. An agent's owner asks this contract (its address is the
 *         validator address) to validate the agent through the validation registry. Corbel runs its checks off
 *         chain and its check signer signs the answer (EIP-712, domain "Corbel validator" v1 on this chain): the
 *         request, the agent, a score from 0 to 100, the URI and hash of the report, a tag and when it was signed.
 *         Anyone brings the signed answer on chain and pays the gas; this contract checks the signature and that the
 *         request is addressed to it and is about that agent, then answers in the registry.
 *
 *         A newer answer replaces an older one; an older, repeated or future-dated one is refused. The owner can
 *         change the signer and hand the contract on in two steps. The owner cannot answer without the signer's
 *         signature. The contract holds no funds.
 */
contract CorbelValidator {
    bytes32 public constant RESPONSE_TYPEHASH = keccak256(
        "Response(bytes32 requestHash,uint256 agentId,uint8 response,bytes32 responseURIHash,bytes32 responseHash,bytes32 tagHash,uint64 issuedAt)"
    );
    /// @notice A signature dated further ahead than this is refused.
    uint256 public constant MAX_AHEAD = 5 minutes;
    uint256 private constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    /// @notice The validation registry this validator answers in.
    IValidationRegistry public immutable registry;
    bytes32 public immutable DOMAIN;

    address public owner;
    address public pendingOwner;
    address public signer;
    /// @notice requestHash => the signing time of the last answer posted for it.
    mapping(bytes32 => uint64) public lastIssued;

    event SignerSet(address signer);
    event OwnerOffered(address to);
    event OwnerSet(address owner);
    /// @notice A signed answer was posted to the registry.
    event Answered(bytes32 indexed requestHash, uint256 indexed agentId, uint8 response, bytes32 responseHash, string tag, uint64 issuedAt, address relayer);

    error NotOwner();
    error BadSignature();
    error NotNewer();
    error FromTheFuture();
    error NotForThisValidator();
    error WrongAgent();
    error ResponseOutOfRange();
    error ZeroAddress();

    constructor(address registry_, address owner_, address signer_) {
        if (registry_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        registry = IValidationRegistry(registry_);
        owner = owner_;
        signer = signer_;
        DOMAIN = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Corbel validator"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
        emit OwnerSet(owner_);
        emit SignerSet(signer_);
    }

    /// @notice Post a signed answer for a request addressed to this validator. Anyone may call.
    function answer(
        bytes32 requestHash,
        uint256 agentId,
        uint8 response,
        string calldata responseURI,
        bytes32 responseHash,
        string calldata tag,
        uint64 issuedAt,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        if (response > 100) revert ResponseOutOfRange();
        bytes32 digest = answerDigest(requestHash, agentId, response, keccak256(bytes(responseURI)), responseHash, keccak256(bytes(tag)), issuedAt);
        address who = _recover(digest, v, r, s);
        if (who == address(0) || who != signer) revert BadSignature();
        if (issuedAt > block.timestamp + MAX_AHEAD) revert FromTheFuture();
        if (issuedAt <= lastIssued[requestHash]) revert NotNewer();
        (address validator, uint256 agent,,,,) = registry.getValidationStatus(requestHash);
        if (validator != address(this)) revert NotForThisValidator();
        if (agent != agentId) revert WrongAgent();
        lastIssued[requestHash] = issuedAt;
        registry.validationResponse(requestHash, response, responseURI, responseHash, tag);
        emit Answered(requestHash, agentId, response, responseHash, tag, issuedAt, msg.sender);
    }

    /// @notice The EIP-712 digest the check signer signs for an answer.
    function answerDigest(
        bytes32 requestHash,
        uint256 agentId,
        uint8 response,
        bytes32 responseURIHash,
        bytes32 responseHash,
        bytes32 tagHash,
        uint64 issuedAt
    ) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                "\x19\x01",
                DOMAIN,
                keccak256(abi.encode(RESPONSE_TYPEHASH, requestHash, agentId, response, responseURIHash, responseHash, tagHash, issuedAt))
            )
        );
    }

    // ------------------------------------------------------------------ owner

    /// @notice Replace the check signer (zero stops all answers).
    function setSigner(address signer_) external {
        if (msg.sender != owner) revert NotOwner();
        signer = signer_;
        emit SignerSet(signer_);
    }

    /// @notice Offer the owner role; the new owner accepts it.
    function offerOwner(address to) external {
        if (msg.sender != owner) revert NotOwner();
        pendingOwner = to;
        emit OwnerOffered(to);
    }

    /// @notice Accept the owner role offered to the caller.
    function acceptOwner() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnerSet(msg.sender);
    }

    function _recover(bytes32 digest, uint8 v, bytes32 r, bytes32 s) private pure returns (address) {
        // one signature, one form: the high-s twin of a signature is refused
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
