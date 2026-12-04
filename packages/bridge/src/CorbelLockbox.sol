// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TokenRouter} from "@hyperlane/token/libs/TokenRouter.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {CorbelGuard} from "./CorbelGuard.sol";
import {IInterchainSecurityModule} from "@hyperlane/interfaces/IInterchainSecurityModule.sol";

/**
 * Robinhood Chain: CORBEL's home. Sending CORBEL to another chain locks it here; a message back unlocks it.
 * Everything that exists of CORBEL on other chains is backed one to one by what is locked here.
 *
 * Deliberately minimal: no rebalancing, no liquidity deposits, no way for anyone to move the locked CORBEL except a
 * verified message from the enrolled router on the one other chain. Not upgradeable: the code deployed is the code
 * that runs. Verification must always be set (an empty one would fall back to the messaging layer's default), the
 * dispatch hook is fixed at deploy, and no second chain can be added. Unlocking passes the pause and the 24h inbound
 * limit first.
 */
contract CorbelLockbox is TokenRouter, CorbelGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable wrappedToken;
    /// The one chain this lockbox talks to.
    uint32 public immutable remoteDomain;

    error InexactTransfer();
    error Fixed();
    error WrongDomain();
    error NoIsm();
    error NoHook();

    /// The verification set at deploy. If the stored one is ever cleared, this one answers, never the default.
    address private immutable _ism0;
    /// The dispatch hook, taken once during deploy.
    address private immutable _hook0;

    constructor(
        address token_,
        address mailbox_,
        uint32 remoteDomain_,
        address ism_,
        address hook_,
        address owner_,
        address guardian_,
        uint256 capacity_
    ) TokenRouter(1, 1, mailbox_) {
        require(token_.code.length > 0, "token");
        if (ism_ == address(0)) revert NoIsm();
        if (hook_.code.length == 0) revert NoHook();
        _hook0 = hook_;
        _ism0 = ism_;
        wrappedToken = IERC20(token_);
        remoteDomain = remoteDomain_;
        _init(ism_, hook_, owner_, guardian_, capacity_);
    }

    /// Set up in the deploy transaction itself, so nobody can initialise it first.
    function _init(address ism_, address hook_, address owner_, address guardian_, uint256 capacity_) private initializer {
        _guardInit(guardian_, capacity_);
        _MailboxClient_initialize(hook_, ism_, owner_);
    }

    /// Verification can be replaced by the owner (behind the timelock) but never emptied: an empty one would hand the
    /// check to the messaging layer's default, without our validator.
    function interchainSecurityModule() external view override returns (IInterchainSecurityModule) {
        address m = address(_interchainSecurityModule);
        return IInterchainSecurityModule(m == address(0) ? _ism0 : m);
    }

    function token() public view override returns (address) {
        return address(wrappedToken);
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

    function _transferFromSender(uint256 amount) internal override {
        uint256 before = wrappedToken.balanceOf(address(this));
        wrappedToken.safeTransferFrom(msg.sender, address(this), amount);
        if (wrappedToken.balanceOf(address(this)) - before != amount) revert InexactTransfer();
    }

    function _transferTo(address recipient, uint256 amount) internal override {
        wrappedToken.safeTransfer(recipient, amount);
    }

    function _handle(uint32 origin, bytes32 sender, bytes calldata message) internal override whenActive {
        // amount sits at bytes 32..64 of a token message
        _consume(_inboundAmount(uint256(bytes32(message[32:64]))));
        super._handle(origin, sender, message);
    }
}
