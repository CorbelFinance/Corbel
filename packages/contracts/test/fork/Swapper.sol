// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager, ModifyLiquidityParams, PoolKey, SwapParams} from "../../src/interfaces/External.sol";
import {MockToken} from "../Base.sol";

/// Test helper: swaps through the v4 pool manager with an unlock callback.
contract Swapper {
    IPoolManager public immutable pm;
    PoolKey internal key;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    receive() external payable {}

    /// Returns what the caller paid and got: (nativePaid, tokenPaid, nativeGot, tokenGot)
    function swap(PoolKey memory k, bool zeroForOne, int256 amountSpecified) external payable returns (uint256, uint256, uint256, uint256) {
        key = k;
        bytes memory r = pm.unlock(abi.encode(zeroForOne, amountSpecified, msg.sender));
        (uint256 np, uint256 tp, uint256 ng, uint256 tg) = abi.decode(r, (uint256, uint256, uint256, uint256));
        if (address(this).balance > 0) payable(msg.sender).transfer(address(this).balance);
        return (np, tp, ng, tg);
    }

    function addLiquidity(PoolKey memory k, int24 lo, int24 hi, int256 liq) external {
        key = k;
        pm.unlock(abi.encode(true, liq, address(0), lo, hi));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        if (data.length > 96) {
            (, int256 liq,, int24 lo, int24 hi) = abi.decode(data, (bool, int256, address, int24, int24));
            pm.modifyLiquidity(key, ModifyLiquidityParams(lo, hi, liq, bytes32(0)), "");
            return "";
        }
        (bool z, int256 amt, address who) = abi.decode(data, (bool, int256, address));
        int256 d = pm.swap(key, SwapParams(z, amt, z ? 4_295_128_740 : 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_341), "");
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        uint256 np = d0 < 0 ? uint256(uint128(-d0)) : 0;
        uint256 tp = d1 < 0 ? uint256(uint128(-d1)) : 0;
        uint256 ng = d0 > 0 ? uint256(uint128(d0)) : 0;
        uint256 tg = d1 > 0 ? uint256(uint128(d1)) : 0;
        if (np > 0) pm.settle{value: np}();
        if (tp > 0) {
            pm.sync(key.currency1);
            MockToken(key.currency1).transferFrom(who, address(pm), tp);
            pm.settle();
        }
        if (ng > 0) pm.take(address(0), who, ng);
        if (tg > 0) pm.take(key.currency1, who, tg);
        return abi.encode(np, tp, ng, tg);
    }
}
