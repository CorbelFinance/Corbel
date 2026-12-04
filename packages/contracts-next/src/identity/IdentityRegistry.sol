// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/**
 * @title IdentityRegistry
 * @notice ERC-8004 agent identity registry: every agent is an ERC-721 token whose id is the agent id and whose
 *         token URI points to the agent's registration file. Owners keep free-form metadata per agent under string
 *         keys. The key "agentWallet" is reserved: it holds the address the agent is paid at, and changes only with
 *         a signature from that wallet (EIP-712 for accounts, ERC-1271 for contract wallets). A transfer of the
 *         agent clears it, so a verified wallet never passes to a new owner.
 *
 *         Same functions, events and signed struct as the ERC-8004 reference registry (version 2.0.0), without the
 *         proxy: no owner, no upgrade, no pause. Use it on a chain where the shared registry is not deployed.
 */
contract IdentityRegistry is ERC721, EIP712 {
    struct MetadataEntry {
        string metadataKey;
        bytes metadataValue;
    }

    /// @notice An agent was registered with this URI (empty when none was given).
    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    /// @notice A metadata value was set (an empty value clears it).
    event MetadataSet(uint256 indexed agentId, string indexed indexedMetadataKey, string metadataKey, bytes metadataValue);
    /// @notice The agent URI was replaced.
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);

    error NotAuthorized();
    error ReservedKey();
    error BadWallet();
    error Expired();
    error DeadlineTooFar();
    error InvalidWalletSignature();

    bytes32 public constant AGENT_WALLET_SET_TYPEHASH =
        keccak256("AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)");
    /// @notice A wallet signature is valid for at most this long.
    uint256 public constant MAX_DEADLINE_DELAY = 5 minutes;
    string private constant AGENT_WALLET = "agentWallet";
    bytes32 private constant AGENT_WALLET_HASH = keccak256("agentWallet");

    uint256 private _lastId;
    mapping(uint256 => mapping(string => bytes)) private _metadata;
    mapping(uint256 => string) private _uris;

    constructor() ERC721("AgentIdentity", "AGENT") EIP712("ERC8004IdentityRegistry", "1") {}

    // ------------------------------------------------------------------ register

    /// @notice Register a new agent owned by the caller, with no URI. The caller becomes its agent wallet.
    /// @return agentId The new agent id (ids start at 0).
    function register() external returns (uint256 agentId) {
        agentId = _register("");
        _safeMint(msg.sender, agentId);
    }

    /// @notice Register a new agent owned by the caller, pointing at its registration file.
    function register(string calldata agentURI) external returns (uint256 agentId) {
        agentId = _register(agentURI);
        _safeMint(msg.sender, agentId);
    }

    /// @notice Register a new agent with a URI and metadata. The key "agentWallet" cannot be set this way.
    function register(string calldata agentURI, MetadataEntry[] calldata metadata) external returns (uint256 agentId) {
        agentId = _register(agentURI);
        for (uint256 i; i < metadata.length; i++) {
            if (keccak256(bytes(metadata[i].metadataKey)) == AGENT_WALLET_HASH) revert ReservedKey();
            _metadata[agentId][metadata[i].metadataKey] = metadata[i].metadataValue;
            emit MetadataSet(agentId, metadata[i].metadataKey, metadata[i].metadataKey, metadata[i].metadataValue);
        }
        _safeMint(msg.sender, agentId);
    }

    /// Every effect of a registration except the mint, so the mint's receiver callback comes last.
    function _register(string memory agentURI) private returns (uint256 agentId) {
        agentId = _lastId++;
        bytes memory wallet = abi.encodePacked(msg.sender);
        _metadata[agentId][AGENT_WALLET] = wallet;
        if (bytes(agentURI).length != 0) _uris[agentId] = agentURI;
        emit Registered(agentId, agentURI, msg.sender);
        emit MetadataSet(agentId, AGENT_WALLET, AGENT_WALLET, wallet);
    }

    // ------------------------------------------------------------------ owner or approved

    function _onlyAuthorized(uint256 agentId) private view {
        address o = ownerOf(agentId); // reverts for an agent that does not exist
        if (msg.sender != o && !isApprovedForAll(o, msg.sender) && getApproved(agentId) != msg.sender) revert NotAuthorized();
    }

    /// @notice Set or clear (empty value) a metadata entry. Owner or approved only; "agentWallet" is reserved.
    function setMetadata(uint256 agentId, string calldata metadataKey, bytes calldata metadataValue) external {
        _onlyAuthorized(agentId);
        if (keccak256(bytes(metadataKey)) == AGENT_WALLET_HASH) revert ReservedKey();
        _metadata[agentId][metadataKey] = metadataValue;
        emit MetadataSet(agentId, metadataKey, metadataKey, metadataValue);
    }

    /// @notice Replace the agent's registration file URI. Owner or approved only.
    function setAgentURI(uint256 agentId, string calldata newURI) external {
        _onlyAuthorized(agentId);
        _uris[agentId] = newURI;
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    /// @notice Point the agent at a new wallet. The wallet itself signs AgentWalletSet(agentId, newWallet, owner,
    ///         deadline) under this registry's EIP-712 domain; a contract wallet answers through ERC-1271.
    function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes calldata signature) external {
        _onlyAuthorized(agentId);
        if (newWallet == address(0)) revert BadWallet();
        if (block.timestamp > deadline) revert Expired();
        if (deadline > block.timestamp + MAX_DEADLINE_DELAY) revert DeadlineTooFar();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(AGENT_WALLET_SET_TYPEHASH, agentId, newWallet, ownerOf(agentId), deadline)));
        if (!SignatureChecker.isValidSignatureNow(newWallet, digest, signature)) revert InvalidWalletSignature();
        bytes memory w = abi.encodePacked(newWallet);
        _metadata[agentId][AGENT_WALLET] = w;
        emit MetadataSet(agentId, AGENT_WALLET, AGENT_WALLET, w);
    }

    /// @notice Clear the agent wallet. Owner or approved only.
    function unsetAgentWallet(uint256 agentId) external {
        _onlyAuthorized(agentId);
        _metadata[agentId][AGENT_WALLET] = "";
        emit MetadataSet(agentId, AGENT_WALLET, AGENT_WALLET, "");
    }

    // ------------------------------------------------------------------ read

    /// @notice A metadata value (empty when unset).
    function getMetadata(uint256 agentId, string calldata metadataKey) external view returns (bytes memory) {
        return _metadata[agentId][metadataKey];
    }

    /// @notice The agent's verified wallet, or zero when cleared.
    function getAgentWallet(uint256 agentId) external view returns (address) {
        bytes memory w = _metadata[agentId][AGENT_WALLET];
        return w.length == 20 ? address(bytes20(w)) : address(0);
    }

    /// @notice True when `spender` is the owner or approved for the agent. Reverts for an agent that does not exist.
    function isAuthorizedOrOwner(address spender, uint256 agentId) external view returns (bool) {
        address o = ownerOf(agentId);
        return spender == o || isApprovedForAll(o, spender) || getApproved(agentId) == spender;
    }

    /// @notice The agent's registration file URI.
    function tokenURI(uint256 agentId) public view override returns (string memory) {
        _requireMinted(agentId);
        return _uris[agentId];
    }

    /// @notice How many agents were registered (ids run from 0 to this minus one).
    function totalAgents() external view returns (uint256) {
        return _lastId;
    }

    /// @notice The EIP-712 domain separator wallet signatures are made under.
    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice The reference version whose behaviour this registry follows.
    function getVersion() external pure returns (string memory) {
        return "2.0.0";
    }

    /// A transfer between owners clears the verified wallet before the token moves.
    function _beforeTokenTransfer(address from, address to, uint256 firstTokenId, uint256 batchSize) internal override {
        if (from != address(0) && to != address(0) && _metadata[firstTokenId][AGENT_WALLET].length != 0) {
            _metadata[firstTokenId][AGENT_WALLET] = "";
            emit MetadataSet(firstTokenId, AGENT_WALLET, AGENT_WALLET, "");
        }
        super._beforeTokenTransfer(from, to, firstTokenId, batchSize);
    }
}
