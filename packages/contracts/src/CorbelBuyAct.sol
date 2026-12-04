// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";
import {IERC20Min} from "./interfaces/External.sol";

interface IV2RouterEth {
    function WETH() external view returns (address);
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline) external payable;
    function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)
        external
        payable
        returns (uint256 amountToken, uint256 amountETH, uint256 liquidity);
}

/**
 * @title CorbelBuyAct
 * @notice Buy a token with ETH and do the next thing in the same transaction, signed once, no approval:
 *   - buyAndSend: the bought tokens go straight to another wallet;
 *   - buyAndLock: the bought tokens are locked here for the buyer until a date, then only the buyer takes them out;
 *   - buyAndAdd:  part of the ETH buys the token, the rest goes into the token's V2 pool with it; the pool shares go
 *                 to the buyer, and whatever the pool did not take (token or ETH) goes back to the buyer.
 * Every buy names its own floor (minOut). The contract keeps nothing between calls except the locks, has no owner and no
 * fee, and cannot move a lock for anyone but its buyer.
 */
contract CorbelBuyAct is ReentrancyGuard {
    using SafeTransfer for address;

    struct Lock {
        address owner;
        address token;
        uint128 amount;
        uint64 unlockAt;
        bool taken;
    }

    IV2RouterEth public immutable router;
    address public immutable weth;
    Lock[] public locks;
    /// tokens held for locks, per token: what this contract must always keep
    mapping(address => uint256) public lockedTotal;

    event BoughtAndSent(address indexed buyer, address indexed token, address indexed to, uint256 ethIn, uint256 amount);
    event BoughtAndLocked(uint256 indexed id, address indexed buyer, address indexed token, uint256 ethIn, uint256 amount, uint64 unlockAt);
    event Unlocked(uint256 indexed id, address indexed buyer, uint256 amount);
    event BoughtAndAdded(address indexed buyer, address indexed token, uint256 ethIn, uint256 tokenIn, uint256 ethInPool, uint256 liquidity);

    error BadPath();
    error BadTerms();
    error NotYours();
    error NotYet();

    constructor(IV2RouterEth router_) {
        router = router_;
        weth = router_.WETH();
    }

    function buyAndSend(address[] calldata path, uint256 minOut, address to, uint256 deadline) external payable nonReentrant returns (uint256 got) {
        if (to == address(0) || to == address(this)) revert BadTerms();
        address token = _path(path);
        got = _buy(path, msg.value, minOut, deadline);
        token.safeTransfer(to, got);
        emit BoughtAndSent(msg.sender, token, to, msg.value, got);
    }

    function buyAndLock(address[] calldata path, uint256 minOut, uint64 unlockAt, uint256 deadline) external payable nonReentrant returns (uint256 id) {
        if (unlockAt <= block.timestamp || unlockAt > block.timestamp + 3650 days) revert BadTerms();
        address token = _path(path);
        uint256 got = _buy(path, msg.value, minOut, deadline);
        id = locks.length;
        locks.push(Lock(msg.sender, token, uint128(got), unlockAt, false));
        lockedTotal[token] += got;
        emit BoughtAndLocked(id, msg.sender, token, msg.value, got, unlockAt);
    }

    function unlock(uint256 id) external nonReentrant {
        Lock storage l = locks[id];
        if (l.owner != msg.sender || l.taken) revert NotYours();
        if (block.timestamp < l.unlockAt) revert NotYet();
        l.taken = true;
        lockedTotal[l.token] -= l.amount;
        l.token.safeTransfer(msg.sender, l.amount);
        emit Unlocked(id, msg.sender, l.amount);
    }

    /// `buyBps` of the ETH buys the token (about half for a pool at its price); the rest is paired with it in the pool.
    function buyAndAdd(address token, uint16 buyBps, uint256 minOut, uint256 minTokenIn, uint256 minEthIn, uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 liquidity)
    {
        if (buyBps < 1000 || buyBps > 9000 || token == weth) revert BadTerms();
        address[] memory path = new address[](2);
        path[0] = weth;
        path[1] = token;
        uint256 ethBuy = (msg.value * buyBps) / 10_000;
        uint256 got = _buyMem(path, ethBuy, minOut, deadline);
        token.safeApprove(address(router), got);
        uint256 ethRest = msg.value - ethBuy;
        (uint256 tIn, uint256 eIn, uint256 liq) = router.addLiquidityETH{value: ethRest}(token, got, minTokenIn, minEthIn, msg.sender, deadline);
        token.safeApprove(address(router), 0);
        liquidity = liq;
        // what the pool did not take goes back to the buyer, never stays here
        if (got > tIn) token.safeTransfer(msg.sender, got - tIn);
        if (ethRest > eIn) SafeTransfer.sendEth(msg.sender, ethRest - eIn);
        emit BoughtAndAdded(msg.sender, token, msg.value, tIn, eIn, liq);
    }

    function lockCount() external view returns (uint256) {
        return locks.length;
    }

    function _path(address[] calldata path) private view returns (address token) {
        if (path.length < 2 || path[0] != weth) revert BadPath();
        token = path[path.length - 1];
        if (token == weth) revert BadPath();
    }

    function _buy(address[] calldata path, uint256 ethIn, uint256 minOut, uint256 deadline) private returns (uint256 got) {
        if (ethIn == 0) revert BadTerms();
        address token = path[path.length - 1];
        uint256 had = IERC20Min(token).balanceOf(address(this));
        router.swapExactETHForTokensSupportingFeeOnTransferTokens{value: ethIn}(minOut, path, address(this), deadline);
        got = IERC20Min(token).balanceOf(address(this)) - had;
        if (got < minOut || got == 0) revert BadTerms();
    }

    function _buyMem(address[] memory path, uint256 ethIn, uint256 minOut, uint256 deadline) private returns (uint256 got) {
        if (ethIn == 0) revert BadTerms();
        address token = path[path.length - 1];
        uint256 had = IERC20Min(token).balanceOf(address(this));
        router.swapExactETHForTokensSupportingFeeOnTransferTokens{value: ethIn}(minOut, path, address(this), deadline);
        got = IERC20Min(token).balanceOf(address(this)) - had;
        if (got < minOut || got == 0) revert BadTerms();
    }

    receive() external payable {
        // only the router's ETH refund from addLiquidityETH
        if (msg.sender != address(router)) revert BadTerms();
    }
}
