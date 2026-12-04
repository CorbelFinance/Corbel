// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {MockToken} from "../Base.sol";
import {OpenFeeHookElyForkTest} from "./OpenFeeHookEly.t.sol";

/// Random runs of trades, deposits, withdrawals, refills, harvests and payouts against the same pool.
/// After every step the hook must hold at least what its books say, and at the end every provider must get out
/// and trading must still work both ways.
/// Run: forge test --match-contract OpenFeeHookSeqElyForkTest --fork-url http://127.0.0.1:8547
contract OpenFeeHookSeqElyForkTest is OpenFeeHookElyForkTest {
    int24 constant LO = -887_200;
    int24 constant HI = 887_200;

    function _check(string memory at) internal view {
        gte(address(hook).balance, hook.fees(), string.concat("native books ", at));
        gte(t.balanceOf(address(hook)), hook.tokenFees(), string.concat("token books ", at));
    }

    function testFuzz_random_sequence(uint256 seed) public {
        vm.deal(trader, 10_000 ether);
        vm.deal(address(lp), 10_000 ether);
        t.mint(address(lp), 1_000_000_000e18);
        int256 lpLiq;
        uint256 bn = block.number; // kept in a local: with via-ir a later block.number read can be the cached one
        uint256 ts = block.timestamp;
        for (uint256 i; i < 24; i++) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            uint256 op = seed % 8;
            uint256 size = (seed >> 8) % 1_000;
            if (op == 0 || op == 1) {
                _buy((size + 1) * 0.01 ether);
            } else if (op == 2 || op == 3) {
                uint256 bal = t.balanceOf(trader);
                uint256 amt = (bal * ((size % 50) + 1)) / 100;
                if (amt > 0) _sell(amt);
            } else if (op == 4) {
                int256 l = int256((size + 1) * 1e18);
                lp.modify(key, LO, HI, l);
                lpLiq += l;
            } else if (op == 5) {
                if (lpLiq > 0) {
                    int256 l = lpLiq / 2 + 1;
                    lp.modify(key, LO, HI, -l);
                    lpLiq -= l;
                }
            } else if (op == 6) {
                (, bool calm) = hook.settledHigh();
                if (calm && hook.pot() >= hook.MIN_REFILL()) hook.refill();
                else hook.collect();
            } else {
                ts += (size % 5) * 30 minutes;
                vm.warp(ts);
                hook.harvest(LO, HI);
            }
            _check(i < 10 ? "early" : "late");
            if (seed % 3 == 0) vm.roll(++bn);
        }
        // every provider gets out, the project's liquidity stays, trading still works both ways
        if (lpLiq > 0) lp.modify(key, LO, HI, -lpLiq);
        vm.expectRevert();
        lp.modify(key, LO, HI, -1);
        uint256 got = _buy(0.1 ether);
        gte(got, 1, "buy still works");
        gte(_sell(got), 1, "sell still works");
        _check("end");
    }
}
