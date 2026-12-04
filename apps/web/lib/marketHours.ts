/**
 * Is the real US stock market open (roadmap: "Market open or closed")? NYSE regular session 9:30 to 16:00 New York
 * time, pre-market from 4:00 and after-hours to 20:00, weekends and the NYSE holiday calendar closed, early closes at
 * 13:00. Every stock price on Corbel can carry this, so a weekend or holiday price is read as one.
 * The holiday list is NYSE's published calendar for 2026 and 2027; outside those years only weekends are known.
 */
const HOLIDAYS = new Set([
  // 2026
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  // 2027
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
const EARLY = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

export type MarketState = { id: "open" | "extended" | "closed" | "weekend" | "holiday"; label: string; note: string; next: Date | null };

function nyParts(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  const hour = Number(p.hour) % 24;
  return { day: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday!, min: hour * 60 + Number(p.minute) };
}
const tradingDay = (day: string, weekday: string) => weekday !== "Sat" && weekday !== "Sun" && !HOLIDAYS.has(day);

/** The next regular open after `now`, found minute by minute on a coarse then fine walk (at most a few days ahead). */
function nextOpen(now: Date): Date | null {
  let t = new Date(Math.ceil(now.getTime() / 60_000) * 60_000);
  for (let i = 0; i < 12 * 24 * 7; i++) {
    const p = nyParts(t);
    if (tradingDay(p.day, p.weekday) && p.min === 570 && t > now) return t;
    t = new Date(t.getTime() + (p.min < 560 || p.min > 575 ? 5 * 60_000 : 60_000));
  }
  return null;
}

export function marketState(now = new Date()): MarketState {
  const p = nyParts(now);
  const close = EARLY.has(p.day) ? 780 : 960;
  if (p.weekday === "Sat" || p.weekday === "Sun") return { id: "weekend", label: "Market closed", note: "Weekend in New York", next: nextOpen(now) };
  if (HOLIDAYS.has(p.day)) return { id: "holiday", label: "Market closed", note: "US market holiday", next: nextOpen(now) };
  if (p.min >= 570 && p.min < close) return { id: "open", label: "Market open", note: EARLY.has(p.day) ? "Regular session, closes 13:00 New York" : "Regular session, New York", next: null };
  if (p.min >= 240 && p.min < 1200) return { id: "extended", label: "Extended hours", note: p.min < 570 ? "Pre-market, New York" : "After-hours, New York", next: p.min < 570 ? nextOpen(now) : nextOpen(now) };
  return { id: "closed", label: "Market closed", note: "Overnight in New York", next: nextOpen(now) };
}

/** "in 3 h 20 min", "in 2 d 4 h" */
export function untilText(to: Date, now = new Date()) {
  const m = Math.max(0, Math.round((to.getTime() - now.getTime()) / 60_000));
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `in ${h} h ${m % 60} min`;
  return `in ${Math.floor(h / 24)} d ${h % 24} h`;
}
