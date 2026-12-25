// The days of the range analytics() compared with, for the "previous period" line of the trend chart. Not part of the Python oracle.
import { trendRows, type analytics } from "./analytics.ts";
import { addDays, daysBetween, filterLines, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";

export type PreviousDay = { period: string } & Record<"orders" | "actual_gmv" | "actual_commission" | "final_received", number>;

/**
 * The trend with the day at the same position of the previous range on each row (first day beside first day), null past
 * that range's end. The rows stay as they are when there is no such range, or when it was only partly imported: a day
 * without a file would read as a day without sales.
 */
export function withPreviousDays<Row extends { period: string }>(
  model: ReportModel,
  request: Request,
  { filters: { start, group_by }, previous_period: before, trend }: Pick<ReturnType<typeof analytics>, "filters" | "previous_period"> & { trend: readonly Row[] },
): (Row & { previous?: PreviousDay | null })[] {
  if (group_by !== "day" || !start || !before || before.partial) return [...trend];
  const { accounts, statuses } = scope(model, request).query;
  const { range } = before;
  const days = new Map(trendRows(filterLines(model.lines, { accounts, statuses, ...range }), "day").map((row) => [row.period, row]));
  return trend.map((row) => {
    const period = addDays(range.start, daysBetween(start, row.period));
    if (period > range.end) return { ...row, previous: null };
    const day = days.get(period);
    return { ...row, previous: { period, orders: day?.orders ?? 0, actual_gmv: day?.actual_gmv ?? 0, actual_commission: day?.actual_commission ?? 0, final_received: day?.final_received ?? 0 } };
  });
}
