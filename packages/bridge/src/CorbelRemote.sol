// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {HypERC20} from "@hyperlane/token/HypERC20.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {CorbelGuard} from "./CorbelGuard.sol";
import {IInterchainSecurityModule} from "@hyperlane/interfaces/IInterchainSecurityModule.sol";

/**
 * CORBEL on another chain (Elysium), 18 decimals like at home. Created only by a verified message saying CORBEL was
 * locked on Robinhood Chain, destroyed when it is sent back. Nothing is minted at deploy, and nobody (owner
 * included) can mint any other way. Not upgradeable. Verification must always be set, the dispatch
 * hook is fixed at deploy, and no second chain can be added. Minting passes the pause and the 24h inbound limit first.
 */
contract CorbelRemote is HypERC20, CorbelGuard {
    /// The one chain this token talks to: CORBEL's home.
    uint32 public immutable remoteDomain;

    error Fixed();
    error WrongDomain();
    error NoIsm();
    error NoHook();

    /// The verification set at deploy. If the stored one is ever cleared, this one answers, never the default.
    address private immutable _ism0;
    /// The dispatch hook, taken once during deploy.
    address private immutable _hook0;

    constructor(
        string memory name_,
        string memory symbol_,
        address mailbox_,
        uint32 remoteDomain_,
        address ism_,
        address hook_,
        address owner_,
        address guardian_,
        uint256 capacity_
    ) HypERC20(18, 1, 1, mailbox_) {
        if (ism_ == address(0)) revert NoIsm();
        if (hook_.code.length == 0) revert NoHook();
        _hook0 = hook_;
        _ism0 = ism_;
        remoteDomain = remoteDomain_;
        _init(name_, symbol_, ism_, hook_, owner_, guardian_, capacity_);
    }

    function _init(
        string memory name_,
        string memory symbol_,
        address ism_,
        address hook_,
        address owner_,
        address guardian_,
        uint256 capacity_
    ) private initializer {
        __ERC20_init(name_, symbol_);
        _guardInit(guardian_, capacity_);
        _MailboxClient_initialize(hook_, ism_, owner_);
    }

    /// Verification can be replaced by the owner (behind the timelock) but never emptied: an empty one would hand the
    /// check to the messaging layer's default, without our validator.
    function interchainSecurityModule() external view override returns (IInterchainSecurityModule) {
        address m = address(_interchainSecurityModule);
        return IInterchainSecurityModule(m == address(0) ? _ism0 : m);
    }

    function transferRemote(uint32 destination, bytes32 recipient, uint256 amount)
        public
        payable
        override
        returns (bytes32)
    {
        _checkOut(recipient, amount);
        return super.transferRemote(destination, recipient, amount);
    }

    function renounceOwnership() public view override(OwnableUpgradeable, CorbelGuard) onlyOwner {
        revert CannotRenounce();
    }

    /// The dispatch hook is the origin chain's merkle tree hook, set at deploy and never changed: messages enter the
    /// tree the validators sign, and no delivery fee is charged, because our own relayer delivers them.
    function setHook(address h) public override onlyOwner {
        if (h != _hook0 || address(hook) != address(0)) revert Fixed();
        super.setHook(h);
    }

    function enrollRemoteRouter(uint32 domain, bytes32 router) external override onlyOwner {
        if (domain != remoteDomain) revert WrongDomain();
        _enrollRemoteRouter(domain, router);
    }

    function enrollRemoteRouters(uint32[] calldata, bytes32[] calldata) external view override onlyOwner {
        revert Fixed();
    }

    function _handle(uint32 origin, bytes32 sender, bytes calldata message) internal override whenActive {
        _consume(_inboundAmount(uint256(bytes32(message[32:64]))));
        super._handle(origin, sender, message);
    }
}
