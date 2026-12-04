// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager, PoolKey, SwapParams} from "./interfaces/External.sol";

/**
 * @title CorbelDynamicFeeHook
 * @notice Uniswap v4 hook: a pool fee that rises when arbitrage takes from liquidity providers.
 *
 *  Two parts, added to the base fee and capped:
 *
 *  1. Same-block race. The first swap of a block in a pool marks the pool's price at that moment. Every later swap in
 *     the same block pays a surcharge that grows with how far the price already stands from that mark in the direction
 *     the swap pushes it: a trader racing to take a stale price after an outside move pays the providers more, and a
 *     swap that brings the price back pays no race surcharge.
 *
 *  2. Recent movement. At each new mark the hook measures how far the price travelled since the previous mark and
 *     keeps a running average of it (each new move weighs a quarter; the average halves for every `halfLife` seconds
 *     since the last mark). Arbitrage takes from providers in proportion to how much the price moves, so while the pool's
 *     price is moving a lot every swap pays more, and in a calm pool the fee falls back to the base.
 *
 *  For a pool created with the dynamic-fee flag (fee = 0x800000). No owner and no settings after deploy: every
 *  parameter is a constructor value, so a pool's fee rules never change once it exists. The address must carry
 *  exactly FLAGS (beforeSwap only).
 */
contract CorbelDynamicFeeHook {
    /// @notice Hook permission bits this contract's address must carry: beforeSwap only.
    uint160 public constant FLAGS = 1 << 7;
    /// @notice The fee value a pool key must carry to use this hook.
    uint24 public constant DYNAMIC = 0x800000;
    uint24 internal constant OVERRIDE = 0x400000; // tells the pool manager the returned fee replaces the LP fee
    uint24 internal constant MAX_VOL = 887_272; // an average move can never exceed the tick scale

    IPoolManager public immutable pm;
    /// @notice Fee for ordinary flow, in millionths (3000 = 0.30%).
    uint24 public immutable baseFee;
    /// @notice Extra fee per tick the price already stands from the block's mark, in millionths.
    uint24 public immutable perTick;
    /// @notice Extra fee per tick of the average move between marks, in millionths.
    uint24 public immutable perVolTick;
    /// @notice Seconds without a swap after which the average move halves.
    uint32 public immutable halfLife;
    /// @notice The highest fee this hook ever charges, in millionths.
    uint24 public immutable maxFee;

    struct Mark {
        uint64 blockNumber;
        uint40 time;
        int24 tick;
        uint24 vol; // running average of the move between marks, in ticks
    }

    /// @notice Per pool id: the block's mark and the running average move.
    mapping(bytes32 => Mark) public marks;

    event Marked(bytes32 indexed pool, int24 tick, uint24 vol);
    event Surcharge(bytes32 indexed pool, uint24 fee, int24 ticksFromMark);

    error BadAddress();
    error BadTerms();
    error NotPool();

    constructor(IPoolManager pm_, uint24 baseFee_, uint24 perTick_, uint24 perVolTick_, uint32 halfLife_, uint24 maxFee_) {
        if (uint160(address(this)) & 0x3FFF != FLAGS) revert BadAddress();
        // never above 10%
        if (baseFee_ > maxFee_ || maxFee_ > 100_000 || halfLife_ == 0) revert BadTerms();
        pm = pm_;
        baseFee = baseFee_;
        perTick = perTick_;
        perVolTick = perVolTick_;
        halfLife = halfLife_;
        maxFee = maxFee_;
    }

    function _tick(bytes32 id) internal view returns (int24) {
        bytes32 v = pm.extsload(keccak256(abi.encode(id, uint256(6))));
        return int24(int256(uint256(v) >> 160));
    }

    /// @notice The average move as it would stand after time decay and a new mark at tick `t` (no state change).
    function _nextVol(Mark memory m, int24 t) internal view returns (uint24) {
        if (m.blockNumber == 0) return 0;
        // the move since the last mark happened in that mark's block: fold it in, then decay by the time since then
        int256 d = int256(t) - int256(m.tick);
        uint256 move = uint256(d < 0 ? -d : d);
        uint256 v = (uint256(m.vol) * 3 + move) / 4;
        uint256 halvings = (block.timestamp - m.time) / halfLife;
        v = halvings >= 24 ? 0 : v >> halvings;
        return v > MAX_VOL ? MAX_VOL : uint24(v);
    }

    function _cap(uint256 f) internal view returns (uint24) {
        return f > maxFee ? maxFee : uint24(f);
    }

    /// @notice The fee a swap in this direction would pay right now, for quotes and the page.
    /// @return fee in millionths
    /// @return away ticks the price already stands from this block's mark in the swap's direction (0 on a new block)
    /// @return vol the running average move, in ticks, that this swap would be charged on
    function feeFor(PoolKey calldata key, bool zeroForOne) public view returns (uint24 fee, int24 away, uint24 vol) {
        bytes32 id = keccak256(abi.encode(key));
        Mark memory m = marks[id];
        int24 t = _tick(id);
        if (m.blockNumber != block.number) {
            vol = _nextVol(m, t);
            return (_cap(uint256(baseFee) + uint256(vol) * perVolTick), 0, vol);
        }
        vol = m.vol;
        uint256 f = uint256(baseFee) + uint256(vol) * perVolTick;
        // zeroForOne pushes the tick down: the price already below the mark makes it worse for providers
        away = zeroForOne ? m.tick - t : t - m.tick;
        if (away > 0) f += uint256(uint24(away)) * perTick;
        fee = _cap(f);
    }

    /// @notice Called by the pool manager before every swap; returns the fee for this swap with the override bit.
    function beforeSwap(address, PoolKey calldata key, SwapParams calldata p, bytes calldata) external returns (bytes4, int256, uint24) {
        if (msg.sender != address(pm)) revert NotPool();
        if (key.fee != DYNAMIC || key.hooks != address(this)) revert NotPool();
        bytes32 id = keccak256(abi.encode(key));
        Mark storage m = marks[id];
        if (m.blockNumber != block.number) {
            int24 t = _tick(id);
            uint24 v = _nextVol(m, t);
            m.blockNumber = uint64(block.number);
            m.time = uint40(block.timestamp);
            m.tick = t;
            m.vol = v;
            emit Marked(id, t, v);
            return (this.beforeSwap.selector, 0, _cap(uint256(baseFee) + uint256(v) * perVolTick) | OVERRIDE);
        }
        (uint24 fee, int24 away,) = feeFor(key, p.zeroForOne);
        if (away > 0 && perTick > 0) emit Surcharge(id, fee, away);
        return (this.beforeSwap.selector, 0, fee | OVERRIDE);
    }
}

/// @title CorbelDynamicFeeHookDeployer
/// @notice Deploys the hook with CREATE2 at a salt mined so its address carries exactly the beforeSwap flag.
contract CorbelDynamicFeeHookDeployer {
    event Deployed(address hook);

    /// @notice Deploys a hook at `salt`; find the salt with `addressOf`.
    function deploy(bytes32 salt, IPoolManager pm, uint24 baseFee, uint24 perTick, uint24 perVolTick, uint32 halfLife, uint24 maxFee) external returns (CorbelDynamicFeeHook h) {
        h = new CorbelDynamicFeeHook{salt: salt}(pm, baseFee, perTick, perVolTick, halfLife, maxFee);
        emit Deployed(address(h));
    }

    /// @notice The address `deploy` would give for these terms and salt.
    function addressOf(bytes32 salt, IPoolManager pm, uint24 baseFee, uint24 perTick, uint24 perVolTick, uint32 halfLife, uint24 maxFee) external view returns (address) {
        bytes32 h = keccak256(abi.encodePacked(type(CorbelDynamicFeeHook).creationCode, abi.encode(pm, baseFee, perTick, perVolTick, halfLife, maxFee)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, h)))));
    }
}
