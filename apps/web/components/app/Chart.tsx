"use client";

/** The chart, loaded in the browser only (the library draws on a canvas and needs the window). */
import dynamic from "next/dynamic";

export const Chart = dynamic(() => import("./TvChart").then((m) => m.TvChart), {
  ssr: false,
  loading: () => <div className="h-full min-h-40 animate-pulse rounded-md bg-[#141414]" />,
});
