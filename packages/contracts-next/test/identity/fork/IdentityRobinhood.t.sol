// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IdentityRegistry} from "../../../src/identity/IdentityRegistry.sol";
import {ValidationRegistry} from "../../../src/identity/ValidationRegistry.sol";
import {CorbelValidator} from "../../../src/identity/CorbelValidator.sol";

interface ILiveIdentity {
    function register(string calldata agentURI) external returns (uint256);
    function ownerOf(uint256) external view returns (address);
    function tokenURI(uint256) external view returns (string memory);
    function getAgentWallet(uint256) external view returns (address);
    function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes calldata signature) external;
    function setMetadata(uint256 agentId, string calldata key, bytes calldata value) external;
    function getMetadata(uint256 agentId, string calldata key) external view returns (bytes memory);
    function getVersion() external view returns (string memory);
}

/// Robinhood Chain already has the shared ERC-8004 identity registry (proxy, version 2.0.0) but no validation registry.
/// These tests fork the chain at a fixed block and check that (1) our validation registry and validator work against
/// the live identity registry, and (2) our own identity registry signs and answers like the live one.
contract IdentityRobinhoodForkTest is Test {
    ILiveIdentity constant LIVE = ILiveIdentity(0x8004A169FB4a3325136EB29fA0ceB6D2e539a432);
    bytes32 constant WALLET_TYPEHASH = keccak256("AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)");
    address alice = address(0xA11CE0001);

    function setUp() public {
        // the relay serves recent state only: fork the head unless a block is given (RH_FORK_BLOCK)
        uint256 b = vm.envOr("RH_FORK_BLOCK", uint256(0));
        if (b == 0) vm.createSelectFork("robinhood");
        else vm.createSelectFork("robinhood", b);
    }

    function _domain(address registry) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ERC8004IdentityRegistry"),
                keccak256("1"),
                block.chainid,
                registry
            )
        );
    }

    function test_validatorAnswersForAnAgentOfTheLiveRegistry() public {
        assertEq(LIVE.getVersion(), "2.0.0");
        vm.prank(alice);
        uint256 agentId = LIVE.register("ipfs://corbel-fork-agent");
        assertEq(LIVE.ownerOf(agentId), alice);

        uint256 signerPk = 0xC0BE1;
        ValidationRegistry val = new ValidationRegistry(address(LIVE));
        CorbelValidator cv = new CorbelValidator(address(val), address(this), vm.addr(signerPk));

        bytes32 req = keccak256("fork request");
        vm.prank(address(0xBAD)); // not the agent's owner
        vm.expectRevert(ValidationRegistry.NotAuthorized.selector);
        val.validationRequest(address(cv), agentId, "ipfs://req", req);
        vm.prank(alice);
        val.validationRequest(address(cv), agentId, "ipfs://req", req);

        uint64 at = uint64(block.timestamp);
        bytes32 d = cv.answerDigest(req, agentId, 88, keccak256("https://r"), keccak256("report"), keccak256("corbel-check"), at);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, d);
        cv.answer(req, agentId, 88, "https://r", keccak256("report"), "corbel-check", at, v, r, s);
        (address va, uint256 ag, uint8 resp,,,) = val.getValidationStatus(req);
        assertEq(va, address(cv));
        assertEq(ag, agentId);
        assertEq(resp, 88);
    }

    function test_ourRegistryMatchesTheLiveOne() public {
        IdentityRegistry ours = new IdentityRegistry();
        assertEq(ours.domainSeparator(), _domain(address(ours)));

        uint256 pk = 0xBEEF;
        address w = vm.addr(pk);
        uint256 dl = block.timestamp + 60;
        address[2] memory regs = [address(LIVE), address(ours)];
        for (uint256 i; i < 2; i++) {
            ILiveIdentity reg = ILiveIdentity(regs[i]);
            vm.prank(alice);
            uint256 a = reg.register("ipfs://same");
            assertEq(reg.tokenURI(a), "ipfs://same");
            assertEq(reg.getAgentWallet(a), alice);
            vm.prank(alice);
            reg.setMetadata(a, "mandate", abi.encode(uint256(7)));
            assertEq(abi.decode(reg.getMetadata(a, "mandate"), (uint256)), 7);
            // the same struct, signed under each registry's own domain, is accepted by both
            bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domain(regs[i]), keccak256(abi.encode(WALLET_TYPEHASH, a, w, alice, dl))));
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
            vm.prank(alice);
            reg.setAgentWallet(a, w, dl, abi.encodePacked(r, s, v));
            assertEq(reg.getAgentWallet(a), w);
        }
    }
}
