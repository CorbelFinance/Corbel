// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager, PoolKey, SwapParams} from "./interfaces/External.sol";

/**
 * Uniswap v4 hook: a pool fee that rises when arbitrage takes from liquidity providers.
 *
 * The first swap of a block in a pool marks the pool's price at that moment. Every swap in the same block pays the
 * base fee plus a surcharge that grows with how far the pool's price already stands from that mark in the direction
 * the swap pushes it: a trader racing to take a stale price after an outside move pays the providers more, and a
 * swap that brings the price back pays the base fee. Ordinary flow, one swap per block or swaps that cross back,
 * pays the base fee only.
 *
 * For a pool created with the dynamic-fee flag (fee = 0x800000). No owner and no settings after deploy: the base
 * fee, the step and the cap are constructor values, so a pool's fee rules never change once it exists.
 * The address must carry exactly FLAGS (beforeSwap only).
 */
contract CorbelDynamicFeeHook {
    uint160 public constant FLAGS = 1 << 7; // beforeSwap
    uint24 public constant DYNAMIC = 0x800000;
    uint24 internal constant OVERRIDE = 0x400000; // tells the pool manager the returned fee replaces the LP fee

    IPoolManager public immutable pm;
    /// fee for ordinary flow, in millionths (3000 = 0.30%)
    uint24 public immutable baseFee;
    /// extra fee per tick the price already stands from the block's mark, in millionths
    uint24 public immutable perTick;
    /// the highest fee this hook ever charges, in millionths
    uint24 public immutable maxFee;

    struct Mark {
        uint64 blockNumber;
        int24 tick;
    }
    mapping(bytes32 => Mark) public marks;

    event Surcharge(bytes32 indexed pool, uint24 fee, int24 ticksFromMark);

    constructor(IPoolManager pm_, uint24 baseFee_, uint24 perTick_, uint24 maxFee_) {
        require(uint160(address(this)) & 0x3FFF == FLAGS, "hook address");
        require(baseFee_ <= maxFee_ && maxFee_ <= 100_000, "fees"); // never above 10%
        pm = pm_;
        baseFee = baseFee_;
        perTick = perTick_;
        maxFee = maxFee_;
    }

    function _tick(bytes32 id) internal view returns (int24) {
        bytes32 v = pm.extsload(keccak256(abi.encode(id, uint256(6))));
        return int24(int256(uint256(v) >> 160));
    }

    /// The fee a swap in this direction would pay right now (for quotes and the page).
    function feeFor(PoolKey calldata key, bool zeroForOne) public view returns (uint24 fee, int24 away) {
        bytes32 id = keccak256(abi.encode(key));
        Mark memory m = marks[id];
        if (m.blockNumber != block.number) return (baseFee, 0);
        int24 t = _tick(id);
        // zeroForOne pushes the tick down: the price already below the mark makes it worse for providers
        away = zeroForOne ? m.tick - t : t - m.tick;
        if (away <= 0) return (baseFee, away);
        uint256 f = uint256(baseFee) + uint256(uint24(away)) * perTick;
        fee = f > maxFee ? maxFee : uint24(f);
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata p, bytes calldata) external returns (bytes4, int256, uint24) {
        require(msg.sender == address(pm), "pm");
        require(key.fee == DYNAMIC && key.hooks == address(this), "pool");
        bytes32 id = keccak256(abi.encode(key));
        Mark storage m = marks[id];
        if (m.blockNumber != block.number) {
            m.blockNumber = uint64(block.number);
            m.tick = _tick(id);
            return (this.beforeSwap.selector, 0, baseFee | OVERRIDE);
        }
        (uint24 fee, int24 away) = feeFor(key, p.zeroForOne);
        if (fee > baseFee) emit Surcharge(id, fee, away);
        return (this.beforeSwap.selector, 0, fee | OVERRIDE);
    }
}

/// Deploys the hook with CREATE2 at a salt mined so its address carries exactly the beforeSwap flag.
contract CorbelDynamicFeeHookDeployer {
    function deploy(bytes32 salt, IPoolManager pm, uint24 baseFee, uint24 perTick, uint24 maxFee) external returns (CorbelDynamicFeeHook h) {
        h = new CorbelDynamicFeeHook{salt: salt}(pm, baseFee, perTick, maxFee);
    }
}
