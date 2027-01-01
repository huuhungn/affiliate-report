// The recap of a whole calendar year: the month recap's panels where they mean the same, its own where they do not. No
// comparison with the year before: files that reach back two full years are the exception. Runs under `node --test`.
import type { AnalyticsResponse } from "@/lib/api";
import * as format from "./format.ts";
import { cashPanel, dayPanels, importWarnings, monthName, recapShell, topProductPanel, type MonthRecap, type RecapInput, type RecapPanel } from "./month-recap.ts";

export type YearRecapInput = Omit<RecapInput, "month" | "kpi" | "movers"> & {
  year: string;
  /** The first month with orders of each account (YYYY-MM), whatever the year; null without any. */
  firstMonths: Readonly<Record<string, string | null>>;
};

export function yearRecap(loaded: YearRecapInput, hideAccountNames = false): MonthRecap {
  const { input, starts } = sinceTheFirstFile(loaded);
  const { analytics, cash, year, hidden } = input;
  const { recap, accountLabel } = recapShell(input, `năm ${year}`, `tong-ket-nam-${year}.png`, hideAccountNames);
  if (!analytics.summary.order_lines) return recap;
  const [bestDay, streak] = dayPanels(input, "Năm");
  const months = monthTotals(analytics.trend);
  const paid = cash.months.filter((row) => row.month.startsWith(`${year}-`));
  const received = { lines: 0, received: 0 };
  for (const row of paid) {
    received.lines += row.lines;
    received.received += row.received;
  }
  return {
    ...recap,
    panels: [
      commissionPanel(input, months.length, starts, accountLabel),
      bestMonthPanel(months, hidden),
      bestDay,
      topProductPanel(input, "Sản phẩm của năm"),
      streak,
      cashPanel(received, "năm", hidden),
    ].filter((panel) => panel !== null),
    warnings: importWarnings(input, `Năm ${year}`, accountLabel),
  };
}

type Start = { account: string; day: string };

/**
 * The days from New Year to the very first file of an account are most often the time before it sold anything, so they
 * are no warning on every newcomer's picture: the first panel says from which day there are figures instead. An account
 * that began after the year is not mentioned. One with orders of an earlier year, or with none at all, is missing files
 * and keeps its warning.
 */
function sinceTheFirstFile(loaded: YearRecapInput): { input: YearRecapInput; starts: Start[] } {
  const { analytics, year, firstMonths } = loaded;
  const starts: Start[] = [];
  const range_coverage = analytics.data_quality.range_coverage?.map((row) => {
    const [first, ...others] = row.not_imported;
    const began = firstMonths[row.account] ?? "";
    if (began > `${year}-12`) return { ...row, not_imported: [] };
    if (first?.start !== `${year}-01-01` || first.end === `${year}-12-31` || began < `${year}-01`) return row;
    starts.push({ account: row.account, day: new Date(Date.parse(`${first.end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) });
    return { ...row, not_imported: others };
  }) ?? null;
  return { input: { ...loaded, analytics: { ...analytics, data_quality: { ...analytics.data_quality, range_coverage } } }, starts };
}

type MonthTotal = { month: string; commission: number };

/** The months with at least one order, oldest first. */
function monthTotals(trend: AnalyticsResponse["trend"]): MonthTotal[] {
  const totals = new Map<string, number>();
  for (const row of trend) {
    if (!row.orders) continue;
    const month = row.period.slice(0, 7);
    totals.set(month, (totals.get(month) ?? 0) + (row.actual_commission ?? 0));
  }
  return [...totals].map(([month, commission]) => ({ month, commission })).sort((a, b) => (a.month < b.month ? -1 : 1));
}

function commissionPanel({ analytics: { summary, data_quality }, hidden }: YearRecapInput, months: number, starts: readonly Start[], accountLabel: (account: string) => string): RecapPanel {
  const since = starts.length ? startText(starts, data_quality.range_coverage?.length ?? 0, accountLabel) : "";
  const orders = format.integer.format(summary.orders);
  return hidden
    ? { id: "commission", label: "Đơn hàng cả năm", value: summary.orders, unit: "count", suffix: " đơn", sentence: `Trong ${months} tháng có đơn${since}.` }
    : { id: "commission", label: "Hoa hồng thực tế cả năm", value: summary.actual_commission, unit: "money", sentence: `Từ ${orders} đơn trong ${months} tháng có đơn${since}.` };
}

/** From which day there are figures: one day when it holds for every account, else how many begin later than the year. */
function startText(starts: readonly Start[], counted: number, accountLabel: (account: string) => string) {
  const days = starts.map((start) => start.day).sort();
  const day = format.formatDay(days[0]);
  if (starts.length === counted && days[0] === days[days.length - 1]) return `, số liệu bắt đầu từ ${day}`;
  return starts.length === 1 ? `; ${accountLabel(starts[0].account)} có số liệu từ ${day}` : `; ${starts.length} tài khoản có số liệu muộn hơn đầu năm, sớm nhất từ ${day}`;
}

/** Nothing to choose from with one month; of equal months the earliest, as for the best day. */
function bestMonthPanel(months: readonly MonthTotal[], hidden: boolean): RecapPanel | null {
  if (months.length < 2) return null;
  const top = months.reduce((best, row) => (row.commission > best.commission ? row : best));
  const total = months.reduce((sum, row) => sum + row.commission, 0);
  if (top.commission <= 0) return null;
  const name = monthName(top.month);
  const panel = { id: "best-month", label: "Tháng tốt nhất" } as const;
  // Months that lost money (refunds) can push the best one past the whole: no share then.
  const share = top.commission <= total ? top.commission / total : null;
  if (hidden && share === null) return null;
  return hidden
    ? { ...panel, value: share!, unit: "percent", sentence: `Phần hoa hồng cả năm đến từ ${name}.` }
    : { ...panel, value: top.commission, unit: "money", sentence: `${name[0].toUpperCase()}${name.slice(1)}${share === null ? "" : `, bằng ${format.percent(share)} hoa hồng cả năm`}.` };
}
