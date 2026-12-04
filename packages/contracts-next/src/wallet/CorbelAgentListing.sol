// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer} from "./lib/WalletLib.sol";

/// What the listing reads from a Corbel mandate.
interface IMandateView {
    function agent() external view returns (address);
    function strikes() external view returns (uint8);
}

/**
 * @title CorbelAgentListing
 * @notice Lock to list an agent. An agent offered for hire on Corbel is listed only while its maker keeps $CORBEL
 *         locked here; a broken mandate costs part of the lock.
 *   - The maker locks at least `minLock` for an agent address and the agent confirms the listing from its own key.
 *   - The agent is listed while the listing is confirmed, the lock is at least `minLock` and no unlock is running.
 *   - Every strike the agent takes in a Corbel mandate (a broken rule, counted by the mandate itself) burns
 *     `slashBps` of what is still locked. Anyone can report it with `poke`: the contract checks that the mandate was
 *     made by a Corbel mandate factory (its CREATE address), that the agent is the mandate's agent, and reads the
 *     strike count from the mandate. The first report for a (mandate, agent) only records the count it starts from.
 *   - The maker asks to unlock; the listing ends at once, and the lock comes back after UNLOCK_DELAY, still burnable
 *     until then for strikes that happen meanwhile.
 * @dev No owner and no admin: the token, the line, the burn share and the factories are fixed at deployment. Burned
 *      $CORBEL goes to the dead address, so nobody gains from a strike, which leaves a mandate owner no reason to
 *      provoke one.
 */
contract CorbelAgentListing is ReentrancyGuard {
    using SafeTransfer for address;

    struct Listing {
        address maker;
        bool confirmed; // the agent's own key accepted the listing
        uint64 unlockAt; // zero: no unlock running
        uint128 locked;
        bytes32 meta; // hash of the agent's public card (name, strategy, links)
    }

    struct Seen {
        bool set;
        uint8 strikes;
    }

    address public constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant UNLOCK_DELAY = 7 days;
    uint16 public constant MAX_SLASH_BPS = 5000;

    /// The token locked ($CORBEL).
    address public immutable token;
    /// Least lock for a listing.
    uint128 public immutable minLock;
    /// Share of the lock burned per strike, in basis points.
    uint16 public immutable slashBps;
    address public immutable factory0;
    address public immutable factory1;
    address public immutable factory2;

    mapping(address agent => Listing) public listings;
    /// mandate => agent => strike count already accounted for
    mapping(address mandate => mapping(address agent => Seen)) public seen;

    event Locked(address indexed agent, address indexed maker, uint256 amount, uint256 locked, bytes32 meta);
    event Confirmed(address indexed agent, address indexed maker);
    event MetaSet(address indexed agent, bytes32 meta);
    event UnlockRequested(address indexed agent, address indexed maker, uint64 unlockAt);
    event Withdrawn(address indexed agent, address indexed maker, uint256 amount);
    event Baseline(address indexed agent, address indexed mandate, uint8 strikes);
    event Slashed(address indexed agent, address indexed mandate, uint256 strikes, uint256 burned, uint256 locked);

    error BadConfig();
    error NotMaker();
    error Taken();
    error NoListing();
    error Unlocking();
    error NotYet();
    error NotAMandate();
    error NotItsAgent();
    error Taxed();
    error Zero();

    /// @param token_ the token locked ($CORBEL)
    /// @param minLock_ least lock for a listing
    /// @param slashBps_ share burned per strike (at most 50%)
    /// @param factories the Corbel mandate factories (unused slots zero)
    constructor(address token_, uint128 minLock_, uint16 slashBps_, address[3] memory factories) {
        if (token_ == address(0) || minLock_ == 0 || slashBps_ == 0 || slashBps_ > MAX_SLASH_BPS) revert BadConfig();
        if (factories[0] == address(0)) revert BadConfig();
        token = token_;
        minLock = minLock_;
        slashBps = slashBps_;
        factory0 = factories[0];
        factory1 = factories[1];
        factory2 = factories[2];
    }

    // ---------------------------------------------------------------- maker and agent

    /**
     * @notice Locks `amount` for `agent` and sets its card hash. The first lock makes the caller the maker; later
     *         calls by the maker add to the lock. The agent is listed once it confirms and the lock reaches minLock.
     */
    function lock(address agent, uint128 amount, bytes32 meta) external nonReentrant {
        if (agent == address(0) || amount == 0) revert Zero();
        Listing storage l = listings[agent];
        if (l.maker == address(0)) {
            l.maker = msg.sender;
            l.confirmed = agent == msg.sender;
            if (l.confirmed) emit Confirmed(agent, msg.sender);
        } else if (l.maker != msg.sender) {
            revert Taken();
        }
        if (l.unlockAt != 0) revert Unlocking();
        uint256 had = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) - had != amount) revert Taxed();
        l.locked += amount;
        l.meta = meta;
        emit Locked(agent, msg.sender, amount, l.locked, meta);
    }

    /// @notice The agent accepts the listing its maker made for it.
    function confirm() external {
        Listing storage l = listings[msg.sender];
        if (l.maker == address(0)) revert NoListing();
        l.confirmed = true;
        emit Confirmed(msg.sender, l.maker);
    }

    /// @notice The agent turns down a listing it never confirmed: the lock goes back to whoever made it, at once.
    function reject() external nonReentrant {
        Listing storage l = listings[msg.sender];
        if (l.maker == address(0)) revert NoListing();
        if (l.confirmed) revert Taken();
        address maker = l.maker;
        uint256 amount = l.locked;
        delete listings[msg.sender];
        if (amount > 0) token.safeTransfer(maker, amount);
        emit Withdrawn(msg.sender, maker, amount);
    }

    /// @notice The maker changes the agent's card hash.
    function setMeta(address agent, bytes32 meta) external {
        Listing storage l = _makerOf(agent);
        l.meta = meta;
        emit MetaSet(agent, meta);
    }

    /// @notice The maker ends the listing; the lock can be withdrawn after UNLOCK_DELAY.
    function requestUnlock(address agent) external {
        Listing storage l = _makerOf(agent);
        if (l.unlockAt != 0) revert Unlocking();
        uint64 at = uint64(block.timestamp + UNLOCK_DELAY);
        l.unlockAt = at;
        emit UnlockRequested(agent, msg.sender, at);
    }

    /// @notice The maker takes back what is left of the lock after the delay; the listing is removed.
    function withdraw(address agent) external nonReentrant {
        Listing storage l = _makerOf(agent);
        if (l.unlockAt == 0 || block.timestamp < l.unlockAt) revert NotYet();
        uint256 amount = l.locked;
        delete listings[agent];
        if (amount > 0) token.safeTransfer(msg.sender, amount);
        emit Withdrawn(agent, msg.sender, amount);
    }

    // ---------------------------------------------------------------- strikes

    /**
     * @notice Reports `agent`'s strikes in `mandate`, which factory `factoryIndex` made with CREATE nonce `nonce`.
     *         Burns `slashBps` of the lock per new strike. Anyone may call.
     * @return burned how much was burned by this call
     */
    function poke(address agent, address mandate, uint8 factoryIndex, uint256 nonce) external nonReentrant returns (uint256 burned) {
        address f = factoryIndex == 0 ? factory0 : factoryIndex == 1 ? factory1 : factoryIndex == 2 ? factory2 : address(0);
        if (f == address(0) || createAddress(f, nonce) != mandate || mandate.code.length == 0) revert NotAMandate();
        if (IMandateView(mandate).agent() != agent) revert NotItsAgent();
        uint8 s = IMandateView(mandate).strikes();
        Seen storage b = seen[mandate][agent];
        if (!b.set) {
            b.set = true;
            b.strikes = s;
            emit Baseline(agent, mandate, s);
            return 0;
        }
        if (s <= b.strikes) {
            // the owner replaced the agent in between, which resets the count
            b.strikes = s;
            return 0;
        }
        uint256 fresh = s - b.strikes;
        b.strikes = s;
        Listing storage l = listings[agent];
        if (!l.confirmed || l.locked == 0) return 0;
        uint256 left = l.locked;
        for (uint256 i; i < fresh; i++) left -= (left * slashBps) / 10_000;
        burned = l.locked - left;
        l.locked = uint128(left);
        if (burned > 0) token.safeTransfer(BURN, burned);
        emit Slashed(agent, mandate, fresh, burned, left);
    }

    // ---------------------------------------------------------------- reads

    /// @notice Whether `agent` is listed now: confirmed, locked at least minLock, no unlock running.
    function isListed(address agent) external view returns (bool) {
        Listing storage l = listings[agent];
        return l.confirmed && l.unlockAt == 0 && l.locked >= minLock;
    }

    /// @notice The address CREATE gives a contract that `deployer` makes with `nonce` (nonce below 2^24).
    function createAddress(address deployer, uint256 nonce) public pure returns (address) {
        bytes memory d;
        if (nonce == 0) d = abi.encodePacked(bytes1(0xd6), bytes1(0x94), deployer, bytes1(0x80));
        else if (nonce <= 0x7f) d = abi.encodePacked(bytes1(0xd6), bytes1(0x94), deployer, uint8(nonce));
        else if (nonce <= 0xff) d = abi.encodePacked(bytes1(0xd7), bytes1(0x94), deployer, bytes1(0x81), uint8(nonce));
        else if (nonce <= 0xffff) d = abi.encodePacked(bytes1(0xd8), bytes1(0x94), deployer, bytes1(0x82), uint16(nonce));
        else if (nonce <= 0xffffff) d = abi.encodePacked(bytes1(0xd9), bytes1(0x94), deployer, bytes1(0x83), uint24(nonce));
        else revert NotAMandate();
        return address(uint160(uint256(keccak256(d))));
    }

    function _makerOf(address agent) private view returns (Listing storage l) {
        l = listings[agent];
        if (l.maker == address(0)) revert NoListing();
        if (l.maker != msg.sender) revert NotMaker();
    }
}
