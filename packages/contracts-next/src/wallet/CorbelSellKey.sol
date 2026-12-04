// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer} from "./lib/WalletLib.sol";

/// The V2 router call a sale uses (the fee-on-transfer form, so taxed tokens sell too).
interface ISellRouter {
    function swapExactTokensForTokensSupportingFeeOnTransferTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external;
}

/**
 * @title CorbelSellKey
 * @notice A sell-only key. A token owner lets a second key (a bot, a phone, an agent) sell one token for them: no more
 *         than a set amount, at no less than a set price, until a set date, and only into the coin the owner chose.
 *         The proceeds always go to the owner, never to the key. The key cannot buy, cannot move the token anywhere
 *         else, and cannot touch any other token. The owner revokes the key at any time in one call.
 * @dev Setup: the owner approves this contract for the token (up to what the key may sell), then calls `grant`.
 *      Each sale pulls exactly the amount sold, swaps it on the chain's V2 router along a path the key picks (it must
 *      start with the token and end with the owner's coin, at most 4 addresses long), sends the output straight to
 *      the owner, and checks what reached the owner against the floor. No owner of this contract, no fee, nothing
 *      held between calls.
 */
contract CorbelSellKey is ReentrancyGuard {
    using SafeTransfer for address;

    /// One key's right over one owner's token.
    struct Grant {
        address token; // the token the key may sell
        address out; // the coin the owner is paid in
        uint128 left; // how much of `token` the key may still sell
        uint128 minOutPerToken; // floor: units of `out` per 1e18 units of `token`
        uint64 until; // last second a sale is allowed
    }

    /// Longest path a sale may take (token, up to two coins between, owner's coin).
    uint256 public constant MAX_PATH = 4;

    /// The V2 router every sale goes through.
    ISellRouter public immutable router;

    /// owner => key => grant
    mapping(address owner => mapping(address key => Grant)) public grants;

    event Granted(address indexed owner, address indexed key, address token, address out, uint128 amount, uint128 minOutPerToken, uint64 until);
    event Revoked(address indexed owner, address indexed key);
    event Sold(address indexed owner, address indexed key, address indexed token, uint256 amountIn, uint256 amountOut, uint128 left);

    error BadGrant();
    error NoGrant();
    error Expired();
    error BadAmount();
    error BadPath();
    error TooSmall();
    error BelowFloor();
    error LeftOver();

    /// @param router_ the chain's V2 router
    constructor(ISellRouter router_) {
        if (address(router_) == address(0)) revert BadGrant();
        router = router_;
    }

    /**
     * @notice Gives `key` the right to sell up to `amount` of `token` into `out`, at no less than `minOutPerToken`
     *         units of `out` per 1e18 units of `token`, until `until`. A new grant to the same key replaces the old one.
     * @dev The caller is the owner whose tokens are sold. The caller must also approve this contract for `token`.
     */
    function grant(address key, address token, address out, uint128 amount, uint128 minOutPerToken, uint64 until) external {
        if (key == address(0) || key == msg.sender || token == address(0) || out == address(0) || token == out) revert BadGrant();
        if (amount == 0 || minOutPerToken == 0) revert BadGrant();
        if (until <= block.timestamp) revert Expired();
        grants[msg.sender][key] = Grant(token, out, amount, minOutPerToken, until);
        emit Granted(msg.sender, key, token, out, amount, minOutPerToken, until);
    }

    /// @notice Ends `key`'s right over the caller's token at once.
    function revoke(address key) external {
        delete grants[msg.sender][key];
        emit Revoked(msg.sender, key);
    }

    /// @notice What `key` may still sell for `owner` right now (zero once the date has passed).
    function remaining(address owner, address key) external view returns (uint256) {
        Grant storage g = grants[owner][key];
        if (g.token == address(0) || block.timestamp > g.until) return 0;
        return g.left;
    }

    /// @notice The least `owner` must receive for selling `amountIn` under `key`'s grant.
    function floorFor(address owner, address key, uint256 amountIn) public view returns (uint256) {
        return (amountIn * grants[owner][key].minOutPerToken) / 1e18;
    }

    /**
     * @notice The key sells `amountIn` of the owner's token along `path`; the owner gets every unit of the proceeds.
     * @dev Called by the key. Reverts unless the owner receives at least the grant's floor for `amountIn`.
     * @return got what reached the owner, in the owner's coin
     */
    function sell(address owner, uint256 amountIn, address[] calldata path) external nonReentrant returns (uint256 got) {
        Grant storage g = grants[owner][msg.sender];
        address token = g.token;
        address out = g.out;
        if (token == address(0)) revert NoGrant();
        if (block.timestamp > g.until) revert Expired();
        if (amountIn == 0 || amountIn > g.left) revert BadAmount();
        uint256 n = path.length;
        if (n < 2 || n > MAX_PATH || path[0] != token || path[n - 1] != out) revert BadPath();
        uint256 minOut = (amountIn * g.minOutPerToken) / 1e18;
        if (minOut == 0) revert TooSmall();
        uint128 left = g.left - uint128(amountIn);
        g.left = left;

        // only this call's tokens count: a balance someone sent here earlier is never sold or swept
        uint256 held = token.balanceOf(address(this));
        token.safeTransferFrom(owner, address(this), amountIn);
        uint256 received = token.balanceOf(address(this)) - held;
        uint256 before = out.balanceOf(owner);
        token.safeApprove(address(router), received);
        router.swapExactTokensForTokensSupportingFeeOnTransferTokens(received, minOut, path, owner, block.timestamp);
        token.safeApprove(address(router), 0);
        got = out.balanceOf(owner) - before;
        if (got < minOut) revert BelowFloor();
        if (token.balanceOf(address(this)) != held) revert LeftOver();
        emit Sold(owner, msg.sender, token, amountIn, got, left);
    }
}
