// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";

interface IPriceFeed {
    function latestRoundData() external view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
    function getRoundData(uint80 roundId) external view returns (uint80, int256 answer, uint256 startedAt, uint256 updatedAt, uint80);
}

/**
 * Weekend cover for a stock token: pay a premium before the weekend, get paid if Monday opens beyond a set gap from
 * Friday's close.
 *
 * An underwriter opens a cover: the stock's price feed, Friday's close time, Monday's open time, the gap that
 * triggers it (down, up or either way), the premium per unit and how many units. The underwriter deposits one
 * USDG per unit up front, so every payout is fully backed. Buyers take units before the close by paying the premium.
 *
 * Settlement reads the feed itself: the close is the last feed update at or before the close time, the open the
 * first update at or after the open time. Anyone may settle by naming the two feed rounds; the contract checks each
 * is the right one (the round after the close round came later than the close, the round before the open round
 * came earlier than the open). Triggered: each unit pays 1 USDG to its buyer. Not triggered: the underwriter keeps
 * the deposit. The underwriter always keeps the premiums. Nobody settled within a week of the open: everyone gets
 * back what they put in, premiums included.
 *
 * No owner, no fee, no admin. Claims are pulled.
 */
contract CorbelWeekendCover is ReentrancyGuard {
    using SafeTransfer for address;

    enum Side {
        Down,
        Up,
        Either
    }

    struct Cover {
        address underwriter;
        address feed;
        uint64 closeAt;
        uint64 openAt;
        Side side;
        uint16 gapBps;
        uint128 premium; // USDG per unit (6 decimals)
        uint64 units;
        uint64 sold;
        // settlement
        bool settled;
        bool triggered;
        bool refunded;
        bool underwriterPaid;
        int256 closePrice;
        int256 openPrice;
    }

    uint256 public constant UNIT = 1e6; // one USDG
    uint256 public constant LATE = 7 days;
    address public immutable usdg;
    Cover[] public covers;
    mapping(uint256 => mapping(address => uint64)) public held;

    event Opened(uint256 indexed id, address indexed underwriter, address feed, uint64 closeAt, uint64 openAt, Side side, uint16 gapBps, uint128 premium, uint64 units);
    event Bought(uint256 indexed id, address indexed buyer, uint64 units, uint256 paid);
    event Settled(uint256 indexed id, int256 closePrice, int256 openPrice, int256 gapBps, bool triggered);
    event Claimed(uint256 indexed id, address indexed who, uint256 amount);

    constructor(address usdg_) {
        usdg = usdg_;
    }

    function count() external view returns (uint256) {
        return covers.length;
    }

    function open(address feed, uint64 closeAt, uint64 openAt, Side side, uint16 gapBps, uint128 premium, uint64 units) external nonReentrant returns (uint256 id) {
        require(closeAt > block.timestamp && openAt > closeAt && openAt - closeAt <= 5 days, "times");
        require(gapBps >= 50 && gapBps <= 5_000, "gap");
        require(premium > 0 && premium < UNIT && units > 0, "terms");
        (, int256 p,,,) = IPriceFeed(feed).latestRoundData();
        require(p > 0, "feed");
        usdg.safeTransferFrom(msg.sender, address(this), uint256(units) * UNIT);
        id = covers.length;
        Cover storage c = covers.push();
        (c.underwriter, c.feed, c.closeAt, c.openAt, c.side, c.gapBps, c.premium, c.units) = (msg.sender, feed, closeAt, openAt, side, gapBps, premium, units);
        emit Opened(id, msg.sender, feed, closeAt, openAt, side, gapBps, premium, units);
    }

    /// Buy units before the close. Pays the premium now; the payout, if any, is claimed after settlement.
    function buy(uint256 id, uint64 units) external nonReentrant {
        Cover storage c = covers[id];
        require(block.timestamp < c.closeAt, "closed");
        require(units > 0 && c.sold + units <= c.units, "units");
        uint256 paid = uint256(units) * c.premium;
        usdg.safeTransferFrom(msg.sender, address(this), paid);
        c.sold += units;
        held[id][msg.sender] += units;
        emit Bought(id, msg.sender, units, paid);
    }

    function _round(address feed, uint80 r) internal view returns (int256 p, uint256 at) {
        (, p,, at,) = IPriceFeed(feed).getRoundData(r);
    }

    /// Settle with the feed round of Friday's close and the feed round of Monday's open. Anyone may call it.
    function settle(uint256 id, uint80 closeRound, uint80 openRound) external {
        Cover storage c = covers[id];
        require(!c.settled && !c.refunded, "done");
        require(block.timestamp >= c.openAt && block.timestamp < c.openAt + LATE, "window");
        (int256 pc, uint256 tc) = _round(c.feed, closeRound);
        (, uint256 tcNext) = _round(c.feed, closeRound + 1);
        require(pc > 0 && tc <= c.closeAt && tcNext > c.closeAt, "not the close round");
        (int256 po, uint256 to) = _round(c.feed, openRound);
        (, uint256 toPrev) = _round(c.feed, openRound - 1);
        require(po > 0 && to >= c.openAt && toPrev < c.openAt, "not the open round");
        int256 gap = ((po - pc) * 10_000) / pc;
        int256 g = int256(uint256(c.gapBps));
        bool hit = c.side == Side.Down ? gap <= -g : c.side == Side.Up ? gap >= g : (gap <= -g || gap >= g);
        (c.settled, c.triggered, c.closePrice, c.openPrice) = (true, hit, pc, po);
        emit Settled(id, pc, po, gap, hit);
    }

    /// Nobody settled within a week of the open: everyone gets back what they put in.
    function refund(uint256 id) external {
        Cover storage c = covers[id];
        require(!c.settled && !c.refunded && block.timestamp >= c.openAt + LATE, "not late");
        c.refunded = true;
    }

    /// A buyer's payout (triggered) or refund (late), and the underwriter's deposit and premiums.
    function claim(uint256 id) external nonReentrant returns (uint256 amount) {
        Cover storage c = covers[id];
        require(c.settled || c.refunded, "not yet");
        uint64 u = held[id][msg.sender];
        if (u > 0 && (c.triggered || c.refunded)) {
            held[id][msg.sender] = 0;
            amount += c.refunded ? uint256(u) * c.premium : uint256(u) * UNIT;
        }
        if (msg.sender == c.underwriter && !c.underwriterPaid) {
            c.underwriterPaid = true;
            if (c.refunded) amount += uint256(c.units) * UNIT;
            else amount += uint256(c.units) * UNIT - (c.triggered ? uint256(c.sold) * UNIT : 0) + uint256(c.sold) * c.premium;
        }
        require(amount > 0, "nothing");
        usdg.safeTransfer(msg.sender, amount);
        emit Claimed(id, msg.sender, amount);
    }
}
