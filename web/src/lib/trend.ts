// Zero-dependency: runs under `node --test` (AGENTS.md, format.ts).

/** The chart plots at most this many periods: the last ones of the range. */
export const TREND_WINDOW = 30;

export type TrendWindowState = "plottable" | "window_empty" | "none";

type TrendPoint = { actual_commission: number | null };

/** The rows the chart renders. */
export function visibleTrend<T>(rows: T[]): T[] {
  return rows.slice(-TREND_WINDOW);
}

/** Whether the chart has anything to draw. */
export function trendWindowState(rows: TrendPoint[]): TrendWindowState {
  return rows.length ? "plottable" : "none";
}
