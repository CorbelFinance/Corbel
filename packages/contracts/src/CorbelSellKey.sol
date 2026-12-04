// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";

interface IV2Router {
    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline) external returns (uint256[] memory);
}

interface IERC20Bal {
    function balanceOf(address) external view returns (uint256);
}

/**
 * A sell-only key. The owner of a token lets a second key (a bot, a phone, an agent) sell that one token for them:
 * no more than a set amount, no cheaper than a set price, until a set date, and only into the coin the owner chose.
 * The proceeds always go to the owner, never to the key. The key cannot move the token anywhere else, buy anything,
 * or touch any other token. The owner revokes it at any time, in one call.
 *
 * Setup: the owner approves this contract for the token (as much as the key may sell), then grants the key.
 * Each sale pulls exactly the amount sold, routes it through the chain's V2 router on a path the key picks (it must
 * start with the token and end with the owner's coin), and checks what reached the owner against the floor price.
 * No owner of this contract, no fee.
 */
contract CorbelSellKey is ReentrancyGuard {
    using SafeTransfer for address;

    struct Grant {
        address token;
        address out;
        uint128 left; // how much the key may still sell
        uint128 minOutPerToken; // floor: units of `out` per 1e18 units of token
        uint64 until;
    }

    IV2Router public immutable router;
    mapping(address => mapping(address => Grant)) public grants; // owner => key => grant

    event Granted(address indexed owner, address indexed key, address token, address out, uint128 amount, uint128 minOutPerToken, uint64 until);
    event Revoked(address indexed owner, address indexed key);
    event Sold(address indexed owner, address indexed key, address token, uint256 amountIn, uint256 amountOut);

    constructor(IV2Router router_) {
        router = router_;
    }

    /// Gives `key` the right to sell up to `amount` of `token` into `out`, at no less than `minOutPerToken`, until `until`.
    /// A new grant to the same key replaces the old one.
    function grant(address key, address token, address out, uint128 amount, uint128 minOutPerToken, uint64 until) external {
        require(key != address(0) && key != msg.sender && token != out && amount > 0 && minOutPerToken > 0, "grant");
        require(until > block.timestamp, "until");
        grants[msg.sender][key] = Grant(token, out, amount, minOutPerToken, until);
        emit Granted(msg.sender, key, token, out, amount, minOutPerToken, until);
    }

    function revoke(address key) external {
        delete grants[msg.sender][key];
        emit Revoked(msg.sender, key);
    }

    /// The key sells `amountIn` of the owner's token along `path`; the owner gets the proceeds.
    function sell(address owner, uint256 amountIn, address[] calldata path) external nonReentrant returns (uint256 got) {
        Grant storage g = grants[owner][msg.sender];
        require(g.token != address(0), "no grant");
        require(block.timestamp <= g.until, "expired");
        require(amountIn > 0 && amountIn <= g.left, "amount");
        require(path.length >= 2 && path[0] == g.token && path[path.length - 1] == g.out, "path");
        uint256 minOut = (amountIn * g.minOutPerToken) / 1e18;
        require(minOut > 0, "too small");
        g.left -= uint128(amountIn);
        uint256 before = IERC20Bal(g.out).balanceOf(owner);
        g.token.safeTransferFrom(owner, address(this), amountIn);
        g.token.safeApprove(address(router), amountIn);
        router.swapExactTokensForTokens(amountIn, minOut, path, owner, block.timestamp);
        g.token.safeApprove(address(router), 0);
        got = IERC20Bal(g.out).balanceOf(owner) - before;
        require(got >= minOut, "below the floor");
        require(IERC20Bal(g.token).balanceOf(address(this)) == 0, "left over");
        emit Sold(owner, msg.sender, g.token, amountIn, got);
    }
}
