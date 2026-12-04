// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Plain mintable ERC-20 with an optional transfer tax.
contract MockToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    uint256 public taxBps;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n) {
        name = n;
        symbol = n;
    }

    function setTax(uint256 bps) external {
        taxBps = bps;
    }

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
        totalSupply += v;
    }

    function approve(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] = v;
        return true;
    }

    function increaseAllowance(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] += v;
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        _move(msg.sender, to, v);
        return true;
    }

    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        if (f != msg.sender) {
            require(allowance[f][msg.sender] >= v, "allowance");
            allowance[f][msg.sender] -= v;
        }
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

/// Minimal ERC-721 with ERC-165, to check that a revoke never becomes an NFT approval.
contract MockNFT {
    mapping(uint256 => address) public ownerOf;
    mapping(uint256 => address) public getApproved;
    mapping(address => mapping(address => bool)) public isApprovedForAll;

    function mint(address to, uint256 id) external {
        ownerOf[id] = to;
    }

    function approve(address to, uint256 id) external {
        require(ownerOf[id] == msg.sender || isApprovedForAll[ownerOf[id]][msg.sender], "not owner");
        getApproved[id] = to;
    }

    function setApprovalForAll(address op, bool on) external {
        isApprovedForAll[msg.sender][op] = on;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x80ac58cd || id == 0x01ffc9a7;
    }
}

/// An ERC-721 that does not declare ERC-165 (ownerOf still answers).
contract MockNFTNo165 {
    mapping(uint256 => address) public ownerOf;
    mapping(uint256 => address) public getApproved;

    function mint(address to, uint256 id) external {
        ownerOf[id] = to;
    }

    function approve(address to, uint256 id) external {
        require(ownerOf[id] == msg.sender, "not owner");
        getApproved[id] = to;
    }
}

/**
 * A V2-style router for unit tests: every output is minted at a fixed rate (out = in * rate / 1e18, set per output
 * token). `shortBps` makes it pay less than it promised and ignore the caller's floor, to test the contracts' own
 * checks. Pools are simulated at the same rate; pool shares are a MockToken per pair.
 */
contract MockRouter {
    address public immutable WETH;
    mapping(address => uint256) public rate;
    mapping(address => mapping(address => MockToken)) public lp;
    uint256 public shortBps;
    /// share of the offered token a pool add takes (10_000 = all)
    uint256 public poolTakeBps = 10_000;

    constructor(address weth) {
        WETH = weth;
    }

    function setRate(address token, uint256 r) external {
        rate[token] = r;
    }

    function setShort(uint256 bps) external {
        shortBps = bps;
    }

    function setPoolTake(uint256 bps) external {
        poolTakeBps = bps;
    }

    function factory() external view returns (address) {
        return address(this);
    }

    function _out(address token, uint256 amountIn) internal view returns (uint256) {
        uint256 o = (amountIn * rate[token]) / 1e18;
        return o - (o * shortBps) / 10_000;
    }

    function _pay(address[] calldata path, uint256 amountIn, uint256 minOut, address to, uint256 deadline) internal {
        require(block.timestamp <= deadline, "deadline");
        address tok = path[path.length - 1];
        uint256 o = _out(tok, amountIn);
        if (shortBps == 0) require(o >= minOut, "INSUFFICIENT_OUTPUT_AMOUNT");
        MockToken(tok).mint(to, o);
    }

    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 minOut, address[] calldata path, address to, uint256 deadline)
        external
        payable
    {
        require(path[0] == WETH, "path");
        _pay(path, msg.value, minOut, to, deadline);
    }

    function swapExactTokensForTokensSupportingFeeOnTransferTokens(
        uint256 amountIn,
        uint256 minOut,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external {
        MockToken(path[0]).transferFrom(msg.sender, address(this), amountIn);
        _pay(path, amountIn, minOut, to, deadline);
    }

    function _lp(address a, address b) internal returns (MockToken t) {
        t = lp[a][b];
        if (address(t) == address(0)) {
            t = new MockToken("LP");
            lp[a][b] = t;
            lp[b][a] = t;
        }
    }

    function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)
        external
        payable
        returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)
    {
        require(block.timestamp <= deadline, "deadline");
        amountToken = (amountTokenDesired * poolTakeBps) / 10_000;
        amountETH = msg.value;
        require(amountToken >= amountTokenMin && amountETH >= amountETHMin, "mins");
        MockToken(token).transferFrom(msg.sender, address(this), amountToken);
        liquidity = amountETH;
        _lp(WETH, token).mint(to, liquidity);
    }

    function addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) external returns (uint256 amountA, uint256 amountB, uint256 liquidity) {
        require(block.timestamp <= deadline, "deadline");
        amountA = amountADesired;
        amountB = (amountBDesired * poolTakeBps) / 10_000;
        require(amountA >= amountAMin && amountB >= amountBMin, "mins");
        MockToken(tokenA).transferFrom(msg.sender, address(this), amountA);
        MockToken(tokenB).transferFrom(msg.sender, address(this), amountB);
        liquidity = amountA;
        _lp(tokenA, tokenB).mint(to, liquidity);
    }

    receive() external payable {}
}

/// A mandate stand-in: the agent and the strike count, set by the test.
contract MockMandate {
    address public agent;
    uint8 public strikes;

    constructor(address a) {
        agent = a;
    }

    function setAgent(address a) external {
        agent = a;
        strikes = 0;
    }

    function strike() external {
        strikes += 1;
    }
}

/// Makes mandates with CREATE, like the real factory.
contract MockMandateFactory {
    event Created(address indexed mandate, address indexed owner, address indexed agent);

    function create(address agent) external returns (MockMandate m) {
        m = new MockMandate(agent);
        emit Created(address(m), msg.sender, agent);
    }
}
