// Runs under `node --test` (AGENTS.md, format.ts). The coverage states come
// from the API (reports._dense_day_trend); this file only maps them to text and chart geometry.

import { formatMoney, formatShortDay } from "./format.ts";

/** Why a period has no comparison to show, or null when it has one. `viewed` is analytics' `viewed_gap`. */
export function comparisonNote(previous: { partial: boolean } | null | undefined, viewed: { all: boolean } | undefined) {
  if (viewed?.all) return "Kỳ đang xem chưa nhập dữ liệu";
  if (previous?.partial) return "Kỳ trước chưa nhập đủ";
  if (viewed) return "Kỳ này chưa nhập đủ";
  return previous ? null : "Chưa có kỳ so sánh";
}

/** The days a note can sit on: imports are read from the same first day (engine/video-life.ts). */
export const NOTE_DAYS = { first: "2016-01-01", last: "2099-12-31" } as const;

/** The chart plots at most this many periods: the last ones of the range. */
export const TREND_WINDOW = 30;

export type TrendWindowState = "plottable" | "window_empty" | "none" | "empty";

type TrendPoint = { actual_commission: number | null };
type CoveredRow = { coverage?: string; missing_accounts?: string[] };

/** How the API estimates coverage (reports.import_coverage); shown wherever a coverage state is. */
export const COVERAGE_ESTIMATE = "ước tính theo ngày đặt đơn trong các tệp đã nhập";

/** The window_empty message up to where each page says where the earlier days are. */
export const WINDOW_EMPTY_LEAD = `${TREND_WINDOW} ngày cuối của khoảng này chưa có dữ liệu nhập`;

export const TREND_EMPTY_MESSAGE: Record<Exclude<TrendWindowState, "plottable">, string> = {
  none: "Chưa nhập dữ liệu cho khoảng ngày này",
  empty: "Chưa có dữ liệu xu hướng trong phạm vi này.",
  window_empty: `${WINDOW_EMPTY_LEAD}; xem bảng để thấy các ngày trước`,
};

/** The rows the chart renders. */
export function visibleTrend<T>(rows: T[]): T[] {
  return rows.slice(-TREND_WINDOW);
}

/** The columns of a small day chart: the days of `rows`, equally many per column so no more than `limit` fit; null = none of them was imported, `partial` = a file is missing for some of it. */
export function dayColumns(rows: readonly (CoveredRow & { period: string })[], values: Readonly<Record<string, number>>, limit = 62) {
  const size = Math.max(1, Math.ceil(rows.length / limit));
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, index) => {
    const days = rows.slice(index * size, (index + 1) * size);
    return {
      start: days[0].period,
      end: days[days.length - 1].period,
      value: days.every((row) => row.coverage === "not_imported") ? null : days.reduce((sum, row) => sum + (values[row.period] ?? 0), 0),
      partial: days.some((row) => row.coverage === "partial" || row.coverage === "not_imported"),
    };
  });
}

const hasValue = (row: TrendPoint) => row.actual_commission != null;

/**
 * plottable: the chart has a value to draw; window_empty: only rows before its window do; none: no row does,
 * so every row is a not-imported day; empty: no rows at all, which says nothing about imports (week,
 * month, a range without both dates, or a status filter with no match).
 */
export function trendWindowState(rows: TrendPoint[]): TrendWindowState {
  if (!rows.length) return "empty";
  if (visibleTrend(rows).some(hasValue)) return "plottable";
  return rows.some(hasValue) ? "window_empty" : "none";
}

/** A value with no value on either side: no line reaches it, so the chart draws it as a dot. */
export function isIsolated(values: Array<number | null | undefined>, index: number) {
  return values[index] != null && values[index - 1] == null && values[index + 1] == null;
}

/** The "Dữ liệu" column. A row without a coverage state (week or month) counts as covered. */
export function coverageText(row: CoveredRow, label: (account: string) => string = (account) => account) {
  if (row.coverage === "partial") return `Một phần (thiếu: ${(row.missing_accounts ?? []).map(label).join(", ")})`;
  if (row.coverage === "not_imported") return "Chưa nhập";
  if (row.coverage === "open") return "Ngày chưa kết thúc";
  return "Đủ";
}

/** The "Kết quả" column: the API's target_met as text; a day it does not judge (or a week or month) is "—". */
export function targetResultText(row: { target_met?: boolean | null }) {
  return row.target_met === true ? "Đạt" : row.target_met === false ? "Chưa đạt" : "—";
}

/** Whether any row has a daily target, so the target line, its legend and the target columns are shown. */
export function hasDailyTarget(rows: { daily_target?: number | null }[]) {
  return rows.some((row) => row.daily_target != null);
}

/** Whether any row has a day of the previous period beside it, so its line, legend and table column are shown. */
export function hasPreviousDay(rows: { previous?: object | null }[]) {
  return rows.some((row) => row.previous != null);
}

/**
 * The series the KPI tiles above the trend chart switch between; the first is the default. Each key
 * is a field of both the API's trend rows and its summary, which gives the tile its range total.
 * Only actual commission carries the daily target, its missed days and the received line.
 */
export const TREND_SERIES = [
  { key: "actual_commission", label: "Hoa hồng thực tế", unit: "money", title: "Xu hướng hoa hồng thực tế và tiền đã nhận" },
  { key: "actual_gmv", label: "GMV thực tế", unit: "money", title: "Xu hướng GMV thực tế" },
  { key: "orders", label: "Số đơn", unit: "count", title: "Xu hướng số đơn" },
  { key: "final_received", label: "Tiền đã nhận", unit: "money", title: "Xu hướng tiền đã nhận" },
] as const;

export type TrendSeries = (typeof TREND_SERIES)[number];
export type TrendSeriesKey = TrendSeries["key"];

const count = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });

/** An order count with its unit, as the tooltip says it; a not-imported day has none. */
export function formatCount(value: number | null | undefined) {
  return value == null ? "—" : `${count.format(value)} đơn`;
}

/** The table cell of the "previous period" column: the drawn figure on the matching day, "—" when there is none. */
export function previousText(row: { previous?: ({ period: string } & Record<TrendSeriesKey, number>) | null }, series: TrendSeries) {
  if (!row.previous) return "—";
  const value = row.previous[series.key];
  return `${series.unit === "count" ? formatCount(value) : formatMoney(value)} (${formatShortDay(row.previous.period)})`;
}

/** Whether any row is a gap the chart leaves blank or a day missing an account. */
export function hasCoverageGaps(rows: CoveredRow[]) {
  return rows.some((row) => row.coverage === "not_imported" || row.coverage === "partial");
}
