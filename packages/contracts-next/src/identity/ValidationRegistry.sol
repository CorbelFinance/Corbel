// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// The part of an ERC-8004 identity registry the validation registry reads.
interface IIdentityRegistry {
    function ownerOf(uint256 tokenId) external view returns (address);
    function getApproved(uint256 tokenId) external view returns (address);
    function isApprovedForAll(address owner, address operator) external view returns (bool);
}

/**
 * @title ValidationRegistry
 * @notice ERC-8004 validation registry. An agent's owner (or an approved operator) asks a named validator to check
 *         some work of the agent; the request is identified by `requestHash` (a commitment to the request data at
 *         `requestURI`). Only that validator can answer, with a score from 0 to 100, a URI and hash of its evidence
 *         and a tag. A validator may answer again (for example "soft" then "hard" finality); the last answer counts.
 *
 *         Same functions and events as the ERC-8004 reference registry (version 2.0.0), without the proxy: no owner,
 *         no upgrade. The identity registry is fixed at deployment.
 */
contract ValidationRegistry {
    struct ValidationStatus {
        address validatorAddress;
        uint256 agentId;
        uint8 response;
        bytes32 responseHash;
        string tag;
        uint256 lastUpdate;
        bool hasResponse;
    }

    /// @notice A validation was requested from `validatorAddress` for `agentId`.
    event ValidationRequest(address indexed validatorAddress, uint256 indexed agentId, string requestURI, bytes32 indexed requestHash);
    /// @notice The validator answered a request.
    event ValidationResponse(
        address indexed validatorAddress,
        uint256 indexed agentId,
        bytes32 indexed requestHash,
        uint8 response,
        string responseURI,
        bytes32 responseHash,
        string tag
    );

    error BadValidator();
    error RequestExists();
    error NotAuthorized();
    error UnknownRequest();
    error NotValidator();
    error ResponseOutOfRange();
    error ZeroIdentity();

    address private immutable _identityRegistry;
    mapping(bytes32 => ValidationStatus) private _validations;
    mapping(uint256 => bytes32[]) private _agentValidations;
    mapping(address => bytes32[]) private _validatorRequests;

    constructor(address identityRegistry_) {
        if (identityRegistry_ == address(0)) revert ZeroIdentity();
        _identityRegistry = identityRegistry_;
    }

    /// @notice The identity registry whose agents this registry validates.
    function getIdentityRegistry() external view returns (address) {
        return _identityRegistry;
    }

    /// @notice Ask `validatorAddress` to validate `agentId`. Owner or approved operator of the agent only. A request
    ///         hash can be used once.
    function validationRequest(address validatorAddress, uint256 agentId, string calldata requestURI, bytes32 requestHash) external {
        if (validatorAddress == address(0)) revert BadValidator();
        if (_validations[requestHash].validatorAddress != address(0)) revert RequestExists();
        IIdentityRegistry reg = IIdentityRegistry(_identityRegistry);
        address o = reg.ownerOf(agentId);
        if (msg.sender != o && !reg.isApprovedForAll(o, msg.sender) && reg.getApproved(agentId) != msg.sender) revert NotAuthorized();

        ValidationStatus storage s = _validations[requestHash];
        s.validatorAddress = validatorAddress;
        s.agentId = agentId;
        s.lastUpdate = block.timestamp;
        _agentValidations[agentId].push(requestHash);
        _validatorRequests[validatorAddress].push(requestHash);
        emit ValidationRequest(validatorAddress, agentId, requestURI, requestHash);
    }

    /// @notice Answer a request addressed to the caller: 0 (failed) to 100 (passed), with evidence and a tag.
    function validationResponse(bytes32 requestHash, uint8 response, string calldata responseURI, bytes32 responseHash, string calldata tag)
        external
    {
        ValidationStatus storage s = _validations[requestHash];
        if (s.validatorAddress == address(0)) revert UnknownRequest();
        if (msg.sender != s.validatorAddress) revert NotValidator();
        if (response > 100) revert ResponseOutOfRange();
        s.response = response;
        s.responseHash = responseHash;
        s.tag = tag;
        s.lastUpdate = block.timestamp;
        s.hasResponse = true;
        emit ValidationResponse(s.validatorAddress, s.agentId, requestHash, response, responseURI, responseHash, tag);
    }

    /// @notice A request and its last answer. Reverts for an unknown request.
    function getValidationStatus(bytes32 requestHash)
        external
        view
        returns (address validatorAddress, uint256 agentId, uint8 response, bytes32 responseHash, string memory tag, uint256 lastUpdate)
    {
        ValidationStatus storage s = _validations[requestHash];
        if (s.validatorAddress == address(0)) revert UnknownRequest();
        return (s.validatorAddress, s.agentId, s.response, s.responseHash, s.tag, s.lastUpdate);
    }

    /// @notice Whether the request has been answered at least once.
    function hasResponse(bytes32 requestHash) external view returns (bool) {
        return _validations[requestHash].hasResponse;
    }

    /// @notice Count and average score of the agent's answered requests, filtered by validators (none = all) and tag
    ///         (empty = all).
    function getSummary(uint256 agentId, address[] calldata validatorAddresses, string calldata tag)
        external
        view
        returns (uint64 count, uint8 avgResponse)
    {
        bytes32[] storage hashes = _agentValidations[agentId];
        bytes32 tagHash = keccak256(bytes(tag));
        bool anyTag = bytes(tag).length == 0;
        uint256 total;
        for (uint256 i; i < hashes.length; i++) {
            ValidationStatus storage s = _validations[hashes[i]];
            if (!s.hasResponse) continue;
            if (!anyTag && keccak256(bytes(s.tag)) != tagHash) continue;
            bool match_ = validatorAddresses.length == 0;
            for (uint256 j; !match_ && j < validatorAddresses.length; j++) {
                match_ = s.validatorAddress == validatorAddresses[j];
            }
            if (!match_) continue;
            total += s.response;
            count++;
        }
        avgResponse = count > 0 ? uint8(total / count) : 0;
    }

    /// @notice Every request hash made for the agent, oldest first.
    function getAgentValidations(uint256 agentId) external view returns (bytes32[] memory) {
        return _agentValidations[agentId];
    }

    /// @notice Every request hash addressed to the validator, oldest first.
    function getValidatorRequests(address validatorAddress) external view returns (bytes32[] memory) {
        return _validatorRequests[validatorAddress];
    }

    /// @notice The reference version whose behaviour this registry follows.
    function getVersion() external pure returns (string memory) {
        return "2.0.0";
    }
}
