// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";
import {IERC20Min} from "./interfaces/External.sol";

/**
 * @title CorbelBudget
 * @notice A budget for an agent's paid calls, set once by its owner.
 *
 *  The owner opens a budget: the coins go in, and the terms are fixed with them: which agent key may spend, which payee
 *  it may pay (the service it calls), the most per call, the whole amount and the end date. The agent never holds the
 *  coins and never sends a transaction: for each call it signs a voucher (EIP-712: budget id, payee, amount, nonce),
 *  and the payee brings the voucher in to be paid. A voucher over the per-call cap, past the end date, beyond what is
 *  left, for another payee or used twice is refused.
 *
 *  Terms cannot be changed by anyone but the owner, and only by a new transaction (a new yes): top up, extend, lower
 *  the per-call cap, or close. Raising the per-call cap or naming a new agent or payee means closing and opening anew.
 *  Closing returns what is left to the owner at once; vouchers not yet brought in are void from then on.
 */
contract CorbelBudget is ReentrancyGuard {
    using SafeTransfer for address;

    struct Budget {
        address owner;
        address agent;
        address payee;
        address token;
        uint128 perCall;
        uint128 left;
        uint128 spent;
        uint64 until;
        bool closed;
    }

    bytes32 public constant CHARGE_TYPEHASH = keccak256("Charge(uint256 budget,address payee,uint256 amount,uint256 nonce)");
    bytes32 public immutable DOMAIN;
    uint256 private constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    Budget[] private budgets;
    mapping(uint256 => mapping(uint256 => bool)) public used;

    event Opened(uint256 indexed id, address indexed owner, address indexed agent, address payee, address token, uint256 amount, uint256 perCall, uint64 until);
    event Charged(uint256 indexed id, address indexed payee, uint256 amount, uint256 nonce, uint256 left);
    event ToppedUp(uint256 indexed id, uint256 amount, uint256 left);
    event Extended(uint256 indexed id, uint64 until);
    event PerCallLowered(uint256 indexed id, uint256 perCall);
    event Closed(uint256 indexed id, uint256 refunded);

    error NotOwner();
    error BadTerms();
    error BadVoucher();
    error Over();
    error Ended();

    constructor() {
        DOMAIN = keccak256(abi.encode(keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"), keccak256("Corbel budget"), keccak256("1"), block.chainid, address(this)));
    }

    // ------------------------------------------------------------------ owner

    function open(address agent, address payee, address token, uint128 amount, uint128 perCall, uint64 until) external nonReentrant returns (uint256 id) {
        if (agent == address(0) || payee == address(0) || amount == 0 || perCall == 0 || perCall > amount || until <= block.timestamp) revert BadTerms();
        uint256 had = IERC20Min(token).balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        // a token that takes a fee on transfer would leave the budget short of its terms: refused
        if (IERC20Min(token).balanceOf(address(this)) - had != amount) revert BadTerms();
        id = budgets.length;
        budgets.push(Budget(msg.sender, agent, payee, token, perCall, amount, 0, until, false));
        emit Opened(id, msg.sender, agent, payee, token, amount, perCall, until);
    }

    function topUp(uint256 id, uint128 amount) external nonReentrant {
        Budget storage b = _own(id);
        uint256 had = IERC20Min(b.token).balanceOf(address(this));
        b.token.safeTransferFrom(msg.sender, address(this), amount);
        if (IERC20Min(b.token).balanceOf(address(this)) - had != amount) revert BadTerms();
        b.left += amount;
        emit ToppedUp(id, amount, b.left);
    }

    function extend(uint256 id, uint64 until) external {
        Budget storage b = _own(id);
        if (until <= b.until) revert BadTerms();
        b.until = until;
        emit Extended(id, until);
    }

    function lowerPerCall(uint256 id, uint128 perCall) external {
        Budget storage b = _own(id);
        if (perCall == 0 || perCall >= b.perCall) revert BadTerms();
        b.perCall = perCall;
        emit PerCallLowered(id, perCall);
    }

    function close(uint256 id) external nonReentrant {
        Budget storage b = _own(id);
        uint256 back = b.left;
        b.left = 0;
        b.closed = true;
        if (back > 0) b.token.safeTransfer(b.owner, back);
        emit Closed(id, back);
    }

    // ------------------------------------------------------------------ payee

    /// The payee brings in the agent's voucher and is paid from the budget.
    function charge(uint256 id, uint128 amount, uint256 nonce, uint8 v, bytes32 r, bytes32 s) external nonReentrant {
        Budget storage b = budgets[id];
        if (b.closed || block.timestamp > b.until) revert Ended();
        if (msg.sender != b.payee || used[id][nonce]) revert BadVoucher();
        if (amount == 0 || amount > b.perCall || amount > b.left) revert Over();
        address who = _recover(chargeDigest(id, b.payee, amount, nonce), v, r, s);
        if (who == address(0) || who != b.agent) revert BadVoucher();
        used[id][nonce] = true;
        b.left -= amount;
        b.spent += amount;
        b.token.safeTransfer(b.payee, amount);
        emit Charged(id, b.payee, amount, nonce, b.left);
    }

    // ------------------------------------------------------------------ read

    function budget(uint256 id) external view returns (Budget memory) {
        return budgets[id];
    }

    function count() external view returns (uint256) {
        return budgets.length;
    }

    /// Whether a voucher would be paid now, without paying it (for the payee to check before it serves the call).
    function wouldPay(uint256 id, uint128 amount, uint256 nonce, uint8 v, bytes32 r, bytes32 s) external view returns (bool) {
        if (id >= budgets.length) return false;
        Budget memory b = budgets[id];
        if (b.closed || block.timestamp > b.until || used[id][nonce] || amount == 0 || amount > b.perCall || amount > b.left) return false;
        address who = _recover(chargeDigest(id, b.payee, amount, nonce), v, r, s);
        return who != address(0) && who == b.agent;
    }

    function chargeDigest(uint256 id, address payee, uint256 amount, uint256 nonce) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN, keccak256(abi.encode(CHARGE_TYPEHASH, id, payee, amount, nonce))));
    }

    function _own(uint256 id) private view returns (Budget storage b) {
        b = budgets[id];
        if (msg.sender != b.owner) revert NotOwner();
        if (b.closed) revert Ended();
    }

    function _recover(bytes32 digest, uint8 v, bytes32 r, bytes32 s) private pure returns (address) {
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
