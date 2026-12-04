// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IV2Factory, IV2Router} from "./interfaces/External.sol";

/**
 * Elysium has no V2 venue worth trading (its liquidity sits in Uniswap v4 and V3 forks). A mandate deployed there gets
 * this in place of a V2 router: it names WHYPE as the wrapped coin, reports that no V2 pair exists, and refuses any V2
 * swap. The mandate's V2 path therefore can never be approved or used, and its v4 path is unchanged. Holds nothing,
 * has no owner.
 */
contract ElysiumNoV2 is IV2Router, IV2Factory {
    address public immutable override WETH;

    constructor(address whype) {
        WETH = whype;
    }

    function factory() external view override returns (address) {
        return address(this);
    }

    function getPair(address, address) external pure override returns (address) {
        return address(0);
    }

    function getAmountsOut(uint256, address[] calldata) external pure override returns (uint256[] memory) {
        revert("no V2 on Elysium");
    }

    function swapExactTokensForTokens(uint256, uint256, address[] calldata, address, uint256) external pure override returns (uint256[] memory) {
        revert("no V2 on Elysium");
    }
}
