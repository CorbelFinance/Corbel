"use client";

/**
 * The terminal's chart on TradingView Lightweight Charts (Apache-2.0; the attribution notice and link the licence asks
 * for live in the Terms, section 11, not on the chart). Same bars as before (components/app/Candles.tsx builds them from the token's swaps), drawn the
 * way trading terminals draw them:
 *  - candles, or a thin line of closes coloured per stretch (green up, red down), volume under the price;
 *  - opens on the newest ~150 candles; the wheel and a drag zoom and pan through the rest, 1D / 7D / 30D / All jump;
 *  - price or market cap (price × supply), and the scale auto, log or %;
 *  - marks on the chart: the developer's buys and sells (D), liquidity added (+L) or taken out (−L);
 *  - an OHLC line that follows the cursor; times in the visitor's own time zone; a picture of the chart to save.
 * Intervals with no swap are left out: the time scale joins the candles that traded, as terminals do.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { cx } from "@corbel/ui";
import { pageZoom } from "@/lib/zoom";
import type { Bar, Marker } from "./Candles";

const UP = "#3ddc97", DOWN = "#ff4d6a";
const fmt = (v: number) => {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(2)}K`;
  if (a >= 1) return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (a === 0) return "0";
  // small prices keep four significant digits: 0.00004613
  const d = Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(a))));
  return v.toFixed(d);
};
const tzOf = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

type Range = "1D" | "7D" | "30D" | "All";
type ScaleMode = "auto" | "log" | "%";

/** A horizontal level on the price: an order's trigger, in the chart's own unit (orders on the chart, 2026-12-02). */
export type PriceLevel = { price: number; title: string; color: string };

/**
 * Candles drawn the way terminals draw them: each candle opens where the one before closed (otherwise every first
 * swap of an interval leaves a gap between candles), and a lone wick from one tiny swap far off the price is cut to
 * four times the usual candle height. Closes are never changed; a real dump moves the close and shows in full.
 */
function joinBars<B extends { o: number; h: number; l: number; c: number }>(rows: B[]): B[] {
  const ranges = rows.map((b) => Math.abs(b.c - b.o) || b.h - b.l).filter((v) => v > 0).sort((a, b) => a - b);
  const usual = ranges.length ? ranges[Math.floor(ranges.length / 2)]! : 0;
  const cap = usual * 4;
  return rows.map((b, i) => {
    const o = i ? rows[i - 1]!.c : b.o;
    const top = Math.max(o, b.c), bot = Math.min(o, b.c);
    let h = Math.max(b.h, top), l = Math.min(b.l, bot);
    if (cap > 0) {
      if (h - top > cap) h = top + cap;
      if (bot - l > cap) l = Math.max(bot - cap, bot > 0 ? bot * 0.01 : 0);
    }
    return { ...b, o, h, l };
  });
}

export function TvChart({ bars, mode, unit, markers = [], height = 420, supply, shareTitle, levels = [] }: { bars: Bar[]; mode: "candles" | "line"; unit: string; markers?: Marker[]; height?: number; supply?: number | null; shareTitle?: string; levels?: PriceLevel[] }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const price = useRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const marks = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const drawn = useRef<{ series: unknown; lines: ReturnType<ISeriesApi<"Line">["createPriceLine"]>[] }>({ series: null, lines: [] });
  const shown = useRef<{ first: number; n: number; mode: string; mc: boolean } | null>(null);
  const [mc, setMc] = useState(false);
  const [scaleMode, setScaleMode] = useState<ScaleMode>("auto");
  const [legend, setLegend] = useState<{ o: number; h: number; l: number; c: number; v: number } | null>(null);
  const tz = useMemo(() => tzOf(), []);
  const k = mc && supply ? supply : 1;

  // only the intervals that traded, in seconds, ascending, one per time
  const data = useMemo(() => {
    const seen = new Set<number>();
    const rows = bars
      .filter((b) => b.v > 0 || b.h !== b.l)
      .filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true)))
      .map((b) => ({ ...b, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k }));
    return joinBars(rows);
  }, [bars, k]);

  // the chart, once per mount
  useEffect(() => {
    const outer = box.current;
    if (!outer) return;
    // the app is drawn at CSS zoom 0.75 on computers (globals.css --vz); the chart library reads the mouse in screen
    // pixels, so under that zoom the crosshair stood at 3/4 of the way to the pointer.
    // The chart gets its own layer at zoom 1 (zoom × 1/zoom) and a font scaled by the same factor, so it looks the same.
    const z = pageZoom();
    const el = document.createElement("div");
    el.style.cssText = `position:absolute;inset:0;zoom:${1 / z}`;
    outer.appendChild(el);
    const fmtTime = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const fmtTick = (t: number, type: number) => {
      const d = new Date(t * 1000);
      const o: Intl.DateTimeFormatOptions = type <= 1 ? { timeZone: tz, month: "short", year: type === 0 ? "numeric" : undefined } : type === 2 ? { timeZone: tz, day: "numeric", month: "short" } : { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false };
      return new Intl.DateTimeFormat("en-GB", o).format(d);
    };
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8c938f", fontFamily: "JB, ui-monospace, monospace", fontSize: Math.max(9, Math.round(11 * z)), attributionLogo: false },
      grid: { vertLines: { color: "rgba(255,255,255,0.035)" }, horzLines: { color: "rgba(255,255,255,0.035)" } },
      rightPriceScale: { borderColor: "#262626", scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderColor: "#262626", timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 8, minBarSpacing: 1.5, maxBarSpacing: 28, fixLeftEdge: true, rightBarStaysOnScroll: true, tickMarkFormatter: (t: Time, type: number) => fmtTick(t as number, type) },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#4a4a4a", labelBackgroundColor: "#262626", style: LineStyle.Dashed }, horzLine: { color: "#4a4a4a", labelBackgroundColor: "#262626", style: LineStyle.Dashed } },
      localization: { priceFormatter: fmt, timeFormatter: (t: Time) => fmtTime.format(new Date((t as number) * 1000)) },
    });
    chart.current = c;
    vol.current = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    c.subscribeCrosshairMove((p) => {
      const s = price.current;
      if (!s || !p.time) return setLegend(null);
      const d = p.seriesData.get(s) as { open?: number; high?: number; low?: number; close?: number; value?: number } | undefined;
      const v = vol.current ? (p.seriesData.get(vol.current) as { value?: number } | undefined)?.value ?? 0 : 0;
      if (!d) return setLegend(null);
      const cl = d.close ?? d.value ?? 0;
      setLegend({ o: d.open ?? cl, h: d.high ?? cl, l: d.low ?? cl, c: cl, v });
    });
    return () => {
      c.remove();
      el.remove();
      chart.current = null;
      price.current = null;
      vol.current = null;
      marks.current = null;
      shown.current = null;
    };
  }, [tz]);

  // the price series for the mode (candles, or a line of closes with an area in the colour of the visible move)
  useEffect(() => {
    const c = chart.current;
    if (!c || !data.length) return;
    const first = data[0]!;
    const fresh = !shown.current || shown.current.mode !== mode || shown.current.mc !== mc || shown.current.first !== first.t || data.length < shown.current.n;
    if (fresh) {
      if (price.current) {
        marks.current = null;
        c.removeSeries(price.current);
      }
      price.current =
        mode === "candles"
          ? c.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false, priceLineStyle: LineStyle.Dotted })
          : c.addSeries(LineSeries, { color: UP, lineWidth: 1, priceLineStyle: LineStyle.Dotted, crosshairMarkerRadius: 3 });
      const t = (b: Bar) => b.t as UTCTimestamp;
      if (mode === "candles") (price.current as ISeriesApi<"Candlestick">).setData(data.map((b) => ({ time: t(b), open: b.o, high: b.h, low: b.l, close: b.c })));
      // each stretch of the line in its own colour: green where the price rose from the last close, red where it fell
      else (price.current as ISeriesApi<"Line">).setData(data.map((b, i) => ({ time: t(b), value: b.c, color: b.c >= (i ? data[i - 1]!.c : b.o) ? UP : DOWN })));
      vol.current?.setData(data.map((b) => ({ time: t(b), value: b.v, color: b.c >= b.o ? "rgba(61,220,151,0.35)" : "rgba(255,77,106,0.35)" })));
      // the newest ~150 candles, a little room on the right
      c.timeScale().setVisibleLogicalRange({ from: Math.max(0, data.length - 150), to: data.length + 6 });
    } else {
      // live: the last candles change or one more arrives; the view the hand set stays
      for (const b of data.slice(Math.max(0, shown.current!.n - 1))) {
        const time = b.t as UTCTimestamp;
        if (mode === "candles") (price.current as ISeriesApi<"Candlestick">).update({ time, open: b.o, high: b.h, low: b.l, close: b.c });
        else (price.current as ISeriesApi<"Line">).update({ time, value: b.c, color: b.c >= (data[data.indexOf(b) - 1]?.c ?? b.o) ? UP : DOWN });
        vol.current?.update({ time, value: b.v, color: b.c >= b.o ? "rgba(61,220,151,0.35)" : "rgba(255,77,106,0.35)" });
      }
    }
    shown.current = { first: first.t, n: data.length, mode, mc };
    // marks: each on the candle it falls in (a mark needs a candle of its own time)
    const times = data.map((b) => b.t);
    const at = (s: number) => {
      let lo = 0, hi = times.length - 1;
      if (s < times[0]! || s > times[hi]! + 86_400) return null;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (times[mid]! <= s) lo = mid;
        else hi = mid - 1;
      }
      return times[lo]!;
    };
    const ms: SeriesMarker<Time>[] = [];
    for (const m of markers) {
      const tt = at(m.t);
      if (tt === null) continue;
      const time = tt as UTCTimestamp;
      if (m.kind === "devbuy") ms.push({ time, position: "belowBar", color: UP, shape: "circle", text: "D" });
      else if (m.kind === "devsell") ms.push({ time, position: "aboveBar", color: DOWN, shape: "circle", text: "D" });
      else if (m.kind === "add") ms.push({ time, position: "belowBar", color: UP, shape: "arrowUp", text: "+L" });
      else ms.push({ time, position: "aboveBar", color: DOWN, shape: "arrowDown", text: "−L" });
    }
    ms.sort((a, b) => (a.time as number) - (b.time as number));
    if (price.current) {
      if (!marks.current) marks.current = createSeriesMarkers(price.current, ms);
      else marks.current.setMarkers(ms);
    }
  }, [data, mode, mc, markers]);

  // the orders kept in this browser for this token, as dashed levels with their state; redrawn when they change
  useEffect(() => {
    const s = price.current;
    if (!s) return;
    if (drawn.current.series === s) for (const l of drawn.current.lines) s.removePriceLine(l);
    drawn.current = { series: s, lines: levels.filter((l) => l.price > 0).map((l) => s.createPriceLine({ price: l.price * k, color: l.color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: l.title })) };
  }, [levels, k, data, mode]);

  // the price scale: auto, log or percent from the first visible candle
  useEffect(() => {
    chart.current?.priceScale("right").applyOptions({ mode: scaleMode === "log" ? PriceScaleMode.Logarithmic : scaleMode === "%" ? PriceScaleMode.Percentage : PriceScaleMode.Normal, autoScale: true });
  }, [scaleMode]);

  const jump = (r: Range) => {
    const c = chart.current;
    if (!c || !data.length) return;
    if (r === "All") return c.timeScale().fitContent();
    const last = data[data.length - 1]!.t, span = r === "1D" ? 86_400 : r === "7D" ? 7 * 86_400 : 30 * 86_400;
    const from = Math.max(data[0]!.t, last - span);
    c.timeScale().setVisibleRange({ from: from as UTCTimestamp, to: last as UTCTimestamp });
  };
  const picture = () => {
    const c = chart.current;
    if (!c) return;
    const a = document.createElement("a");
    a.href = c.takeScreenshot().toDataURL("image/png");
    a.download = `${(shareTitle ?? "chart").replace(/[^\w.-]+/g, "_")}.png`;
    a.click();
  };

  const lastBar = data[data.length - 1];
  const show = legend ?? (lastBar ? { o: lastBar.o, h: lastBar.h, l: lastBar.l, c: lastBar.c, v: lastBar.v } : null);
  const chg = show && show.o ? show.c / show.o - 1 : null;
  const btn = (on: boolean) => cx("rounded-md px-2 py-0.5 font-mono text-[11.5px] transition-colors", on ? "bg-[#232323] text-text" : "text-muted hover:text-text");
  return (
    <div className="relative" style={{ height }}>
      <div className="pointer-events-none absolute left-2 top-1 z-10 flex flex-wrap items-center gap-x-3 font-mono text-[11.5px]">
        {show && (
          <>
            {(["O", "H", "L", "C"] as const).map((x) => (
              <span key={x} className="text-muted">
                {x} <span className={chg !== null && chg < 0 ? "text-flesh" : "text-leaf"}>{fmt(show[x.toLowerCase() as "o" | "h" | "l" | "c"])}</span>
              </span>
            ))}
            {chg !== null && <span className={chg < 0 ? "text-flesh" : "text-leaf"}>{`${chg >= 0 ? "+" : ""}${(chg * 100).toFixed(2)}%`}</span>}
            <span className="text-muted">{`Vol ${fmt(show.v)} ${unit}`}</span>
            {mc && <span className="text-muted">market cap</span>}
          </>
        )}
      </div>
      <div ref={box} className="absolute inset-x-0 bottom-7 top-6" />
      <div className="absolute inset-x-0 bottom-0 no-scrollbar flex h-7 items-center gap-0.5 overflow-x-auto whitespace-nowrap border-t border-line px-1">
        {(["1D", "7D", "30D", "All"] as const).map((r) => (
          <button key={r} type="button" onClick={() => jump(r)} className={btn(false)}>
            {r}
          </button>
        ))}
        <span className="mx-1 h-3 w-px bg-line" />
        {supply ? (
          <>
            <button type="button" onClick={() => setMc(false)} className={btn(!mc)} title="Price per token">
              Price
            </button>
            <button type="button" onClick={() => setMc(true)} className={btn(mc)} title="Market cap: price × supply">
              MC
            </button>
            <span className="mx-1 h-3 w-px bg-line" />
          </>
        ) : null}
        <span className="ml-auto flex items-center gap-1">
          {(["auto", "log", "%"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setScaleMode(m)} className={btn(scaleMode === m)}>
              {m}
            </button>
          ))}
          <button type="button" onClick={picture} className={cx(btn(false), "hidden sm:inline")} title="Save the chart as a picture">
            image
          </button>
        </span>
      </div>
    </div>
  );
}
