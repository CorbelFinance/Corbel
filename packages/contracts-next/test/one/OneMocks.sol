// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Plain mintable token with an optional transfer tax.
contract OneToken {
    string public name = "Mock";
    string public symbol = "MOCK";
    uint8 public immutable decimals;
    uint256 public totalSupply;
    uint256 public taxBps;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(uint8 d) {
        decimals = d;
    }

    function setTax(uint256 bps) external {
        taxBps = bps;
    }

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
        totalSupply += v;
    }

    function burn(address from, uint256 v) external {
        balanceOf[from] -= v;
        totalSupply -= v;
    }

    function approve(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] = v;
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        _move(msg.sender, to, v);
        return true;
    }

    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        require(allowance[f][msg.sender] >= v, "allowance");
        allowance[f][msg.sender] -= v;
        _move(f, to, v);
        return true;
    }

    function _move(address f, address to, uint256 v) internal {
        require(balanceOf[f] >= v, "balance");
        balanceOf[f] -= v;
        uint256 tax = (v * taxBps) / 10_000;
        balanceOf[to] += v - tax;
        totalSupply -= tax;
    }
}

/// A lending vault stand-in: ERC-4626 shares over the asset; interest arrives as asset minted to it; it can refuse
/// deposits or run out of free cash (part of its assets "lent out").
contract MockLendingVault {
    OneToken public immutable token;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    uint256 public lentOut; // assets counted but not withdrawable
    bool public refuseDeposits;

    constructor(OneToken t) {
        token = t;
    }

    function asset() external view returns (address) {
        return address(token);
    }

    function setRefuse(bool r) external {
        refuseDeposits = r;
    }

    function lend(uint256 a) external {
        lentOut = a;
    }

    function totalAssets() public view returns (uint256) {
        return token.balanceOf(address(this));
    }

    function previewRedeem(uint256 s) public view returns (uint256) {
        return totalSupply == 0 ? s : (s * totalAssets()) / totalSupply;
    }

    function deposit(uint256 a, address r) external returns (uint256 s) {
        require(!refuseDeposits, "refused");
        s = totalSupply == 0 ? a : (a * totalSupply) / totalAssets();
        token.transferFrom(msg.sender, address(this), a);
        totalSupply += s;
        balanceOf[r] += s;
    }

    function withdraw(uint256 a, address r, address o) external returns (uint256 s) {
        require(msg.sender == o, "owner");
        require(totalAssets() - lentOut >= a, "no cash");
        s = (a * totalSupply + totalAssets() - 1) / totalAssets();
        balanceOf[o] -= s;
        totalSupply -= s;
        token.transfer(r, a);
    }

    function transfer(address to, uint256 s) external returns (bool) {
        balanceOf[msg.sender] -= s;
        balanceOf[to] += s;
        return true;
    }
}

/// A router stand-in: swaps `inToken` for `outToken` at `rate` (out per in, 1e18 scale), taking the input either by
/// transferFrom (approve mode) or from what it already holds (pay-first mode).
contract MockRouter {
    OneToken public immutable inToken;
    OneToken public immutable outToken;
    uint256 public rate;

    constructor(OneToken i, OneToken o, uint256 r) {
        inToken = i;
        outToken = o;
        rate = r;
    }

    function swapPull(uint256 amountIn, address to) external {
        inToken.transferFrom(msg.sender, address(this), amountIn);
        outToken.mint(to, (amountIn * rate) / 1e18);
    }

    function swapHeld(address to) external {
        uint256 amountIn = inToken.balanceOf(address(this));
        inToken.burn(address(this), amountIn);
        outToken.mint(to, (amountIn * rate) / 1e18);
    }

    /// Pulls more than it was approved for: must fail.
    function greedy(address from, uint256 amountIn) external {
        inToken.transferFrom(from, address(this), amountIn * 2);
    }

    /// Uses only part of the input.
    function swapHalf(uint256 amountIn, address to) external {
        inToken.transferFrom(msg.sender, address(this), amountIn / 2);
        outToken.mint(to, (amountIn / 2 * rate) / 1e18);
    }
}
