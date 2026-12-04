// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/**
 * Two safety switches that live inside the token contract itself, so they hold even if the messaging layer
 * underneath is changed or compromised:
 *  - a pause that stops sending and receiving;
 *  - a limit on what may come IN over any 24 hours (a sliding window that refills continuously: a transfer over
 *    the limit waits minutes or hours for room, never until the next calendar day, and is never lost: the message
 *    stays undelivered and is delivered again once there is room).
 * One transfer may not exceed the limit, so every transfer sent can be delivered. Both sides use the same limit.
 * A transfer must carry at least a minimum amount: delivery is paid by the bridge, so dust cannot be used to spend it.
 *
 * Roles:
 *  - owner (a timelock run by the multisig): every change that could make the bridge less safe, with a public delay;
 *  - guardian (the multisig, no delay): can only make it safer: pause, or lower the limit.
 * Ownership cannot be renounced: a pause must always be liftable.
 */
abstract contract CorbelGuard is OwnableUpgradeable {
    uint256 public constant WINDOW = 1 days;
    /// The limit can never be set above this (more than CORBEL's whole supply), so its arithmetic cannot overflow.
    uint256 public constant MAX_CAPACITY = 1_000_000_000e18;

    address public guardian;
    bool public paused;
    /// Most that may come in over any WINDOW, and the most one transfer may carry.
    uint256 public capacity;
    uint256 private _level;
    uint256 private _updated;
    /// Least one transfer may carry.
    uint256 public minAmount;

    event Paused(address by);
    event Unpaused();
    event GuardianSet(address guardian);
    event CapacitySet(uint256 capacity);
    event MinAmountSet(uint256 minAmount);

    error BridgePaused();
    error InboundLimit(uint256 amount, uint256 available);
    error OverTransferMax(uint256 amount, uint256 max);
    error BelowMin(uint256 amount, uint256 min);
    error MinOverCapacity();
    error OverMaxCapacity();
    error NotGuardian();
    error OnlyLower();
    error CannotRenounce();
    error BadRecipient();

    modifier whenActive() {
        if (paused) revert BridgePaused();
        _;
    }

    function _guardInit(address guardian_, uint256 capacity_) internal {
        if (capacity_ > MAX_CAPACITY) revert OverMaxCapacity();
        guardian = guardian_;
        capacity = capacity_;
        _level = capacity_;
        _updated = block.timestamp;
        emit GuardianSet(guardian_);
        emit CapacitySet(capacity_);
    }

    /// What may come in right now.
    function available() public view returns (uint256) {
        uint256 elapsed = block.timestamp - _updated;
        if (elapsed >= WINDOW) return capacity;
        uint256 l = _level + Math.mulDiv(elapsed, capacity, WINDOW);
        return l > capacity ? capacity : l;
    }

    function _consume(uint256 amount) internal {
        uint256 a = available();
        if (amount > a) revert InboundLimit(amount, a);
        _level = a - amount;
        _updated = block.timestamp;
    }

    /// Before sending: the bridge is running, the amount is at least the minimum and fits in one delivery, the
    /// recipient is a real address.
    function _checkOut(bytes32 recipient, uint256 amount) internal view {
        if (paused) revert BridgePaused();
        if (amount < minAmount) revert BelowMin(amount, minAmount);
        if (amount > capacity) revert OverTransferMax(amount, capacity);
        if (recipient == bytes32(0) || uint256(recipient) >> 160 != 0) revert BadRecipient();
    }

    function _setCapacity(uint256 c) private {
        if (c > MAX_CAPACITY) revert OverMaxCapacity();
        uint256 a = available();
        capacity = c;
        _level = a > c ? c : a;
        _updated = block.timestamp;
        emit CapacitySet(c);
    }

    // ---- guardian or owner: only safer ----

    function pause() external {
        if (msg.sender != guardian && msg.sender != owner()) revert NotGuardian();
        paused = true;
        emit Paused(msg.sender);
    }

    function lowerCapacity(uint256 c) external {
        if (msg.sender != guardian && msg.sender != owner()) revert NotGuardian();
        if (c > capacity) revert OnlyLower();
        _setCapacity(c);
    }

    // ---- owner (timelock): anything that could make it less safe ----

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused();
    }

    function setCapacity(uint256 c) external onlyOwner {
        _setCapacity(c);
    }

    function setMinAmount(uint256 m) external onlyOwner {
        if (m > capacity) revert MinOverCapacity();
        minAmount = m;
        emit MinAmountSet(m);
    }

    function setGuardian(address g) external onlyOwner {
        guardian = g;
        emit GuardianSet(g);
    }

    function renounceOwnership() public view virtual override onlyOwner {
        revert CannotRenounce();
    }
}
