// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TestIsm} from "@hyperlane/test/TestIsm.sol";

import {Base} from "./Corbel.t.sol";
import {TypeCasts} from "@hyperlane/libs/TypeCasts.sol";
import {TokenMessage} from "@hyperlane/token/libs/TokenMessage.sol";

/// How much gas delivery of one transfer takes on each side, to set destinationGas with headroom.
contract GasMeasure is Base {
    using TypeCasts for address;

    function setUp() public {
        _deploy(address(new TestIsm()), address(new TestIsm()));
        _toEl(10e18); // warm the lockbox balance so the unlock below is a normal one
    }

    function test_handleGas() public {
        bytes memory body = TokenMessage.format(address(0xB0B).addressToBytes32(), 1e18);
        vm.prank(address(mbEl));
        uint256 g = gasleft();
        rem.handle(RH, address(box).addressToBytes32(), body);
        emit log_named_uint("mint on Elysium, cold recipient", g - gasleft());
        vm.prank(address(mbRh));
        g = gasleft();
        box.handle(EL, address(rem).addressToBytes32(), body);
        emit log_named_uint("unlock on Robinhood Chain, cold recipient", g - gasleft());
    }
}
