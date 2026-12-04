// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager, ModifyLiquidityParams, PoolKey, SwapParams} from "../../../src/v4/interfaces/External.sol";

/// Plain mintable token for tests.
contract MockToken {
    string public name = "Mock";
    string public symbol = "MOCK";
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(uint8 d) {
        decimals = d;
    }

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
        totalSupply += v;
    }

    function approve(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] = v;
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }

    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        uint256 a = allowance[f][msg.sender];
        if (a != type(uint256).max) allowance[f][msg.sender] = a - v;
        balanceOf[f] -= v;
        balanceOf[to] += v;
        return true;
    }
}

/// Adds liquidity and swaps against the pool manager, settling native and token sides like any router.
contract Router {
    IPoolManager public immutable pm;
    PoolKey internal key;
    uint160 internal constant MIN_LIMIT = 4_295_128_740;
    uint160 internal constant MAX_LIMIT = 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_341;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    receive() external payable {}

    function add(PoolKey memory k, int24 lo, int24 hi, int256 liq) external payable {
        key = k;
        pm.unlock(abi.encode(uint8(1), liq, lo, hi, msg.sender, uint160(0)));
        _refund();
    }

    /// Exact input when amt < 0. Returns what the caller received.
    function swap(PoolKey memory k, bool z, int256 amt) external payable returns (uint256 got) {
        key = k;
        got = abi.decode(pm.unlock(abi.encode(uint8(2), amt, z ? int24(1) : int24(0), int24(0), msg.sender, z ? MIN_LIMIT : MAX_LIMIT)), (uint256));
        _refund();
    }

    /// Swap that stops at a price limit (to push the price to a chosen point).
    function swapTo(PoolKey memory k, bool z, int256 amt, uint160 limit) external payable returns (uint256 got) {
        key = k;
        got = abi.decode(pm.unlock(abi.encode(uint8(2), amt, z ? int24(1) : int24(0), int24(0), msg.sender, limit)), (uint256));
        _refund();
    }

    function _refund() internal {
        if (address(this).balance > 0) {
            (bool ok,) = msg.sender.call{value: address(this).balance}("");
            require(ok, "refund");
        }
    }

    function _settle(int128 d, address cur, address who) internal {
        if (d >= 0) return;
        uint256 owe = uint256(uint128(-d));
        if (cur == address(0)) {
            pm.settle{value: owe}();
        } else {
            pm.sync(cur);
            MockToken(cur).transferFrom(who, address(pm), owe);
            pm.settle();
        }
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        (uint8 kind, int256 a, int24 x, int24 y, address who, uint160 limit) = abi.decode(data, (uint8, int256, int24, int24, address, uint160));
        int256 d;
        if (kind == 1) {
            (d,) = pm.modifyLiquidity(key, ModifyLiquidityParams(x, y, a, bytes32(0)), "");
        } else {
            d = pm.swap(key, SwapParams(x == 1, a, limit), "");
        }
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        _settle(d0, key.currency0, who);
        _settle(d1, key.currency1, who);
        uint256 got;
        if (d0 > 0) {
            pm.take(key.currency0, who, uint256(uint128(d0)));
            got = uint256(uint128(d0));
        }
        if (d1 > 0) {
            pm.take(key.currency1, who, uint256(uint128(d1)));
            got = uint256(uint128(d1));
        }
        return abi.encode(got);
    }
}

/// Puts the real v4 PoolManager runtime code (read once from Elysium with eth_getCode into test/v4/data) at its
/// Elysium address, so hooks run against the real pool logic without any network. Its NoDelegateCall check pins the
/// code to that address. Fork tests use the live contract instead.
abstract contract V4Test is Test {
    IPoolManager internal constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    uint160 internal constant PRICE_1_1 = 79_228_162_514_264_337_593_543_950_336;

    function _etchPoolManager() internal {
        if (address(PM).code.length == 0) vm.etch(address(PM), vm.parseBytes(vm.readFile("test/v4/data/PoolManager.ely.hex")));
    }

    function _tickOf(PoolKey memory k) internal view returns (int24) {
        bytes32 id = keccak256(abi.encode(k));
        return int24(int256(uint256(PM.extsload(keccak256(abi.encode(id, uint256(6))))) >> 160));
    }

    function _sqrtOf(PoolKey memory k) internal view returns (uint160) {
        bytes32 id = keccak256(abi.encode(k));
        return uint160(uint256(PM.extsload(keccak256(abi.encode(id, uint256(6))))));
    }

    /// Lowest salt from `start` whose CREATE2 address under `deployer` carries exactly `flags` in the low 14 bits.
    function _mine(address deployer, bytes32 initHash, uint160 flags, uint256 start) internal pure returns (bytes32) {
        for (uint256 s = start;; s++) {
            address a = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, s, initHash)))));
            if (uint160(a) & 0x3FFF == flags) return bytes32(s);
        }
        revert();
    }
}
