// Zero-dependency: runs under `node --test` (AGENTS.md, trend.ts). Streaks and personal records come from the
// day rows the dashboard already loads (analytics.trend), so they follow the same account, status and range scope.
//
// A day counts toward a streak when it has at least one order (orders > 0). A day with no orders, and a day
// that was never imported (orders null), both end a streak: the second one cannot prove an order happened.
// Ties: a record shared by several days or months is attributed to the earliest one, so a record is "new"
// only when the latest day (or month) is strictly better than everything before it.

export type StreakRow = { period: string; orders: number | null; actual_commission: number | null; coverage?: string };

/** `period` is a day ("2026-03-09") for the day records and a month ("2026-03") for the month record. */
export type StreakRecord = { value: number; period: string; isNew: boolean };

export type StreakRun = { length: number; start: string; end: string };

export type StreakModel =
  | { status: "empty"; activeDays: number }
  | {
      status: "ready";
      /** The latest day that has data (a never-imported day has none); the current streak is counted up to it. */
      latestDay: string;
      /** Consecutive order days ending on latestDay; 0 when latestDay itself had no orders. */
      currentStreak: StreakRun | null;
      longestStreak: StreakRun;
      bestCommissionDay: StreakRecord | null;
      bestCommissionMonth: StreakRecord | null;
      bestOrdersDay: StreakRecord | null;
    };

/** Fewer order days than this is not enough to call anything a streak or a record. */
export const MIN_ACTIVE_DAYS = 2;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const dayNumber = (period: string) => Date.parse(`${period}T00:00:00Z`) / 86_400_000;

/** The earliest row with the highest value above zero; later ties lose (see the header). */
function best<T>(items: readonly T[], value: (item: T) => number): T | null {
  let top: T | null = null;
  for (const item of items) if (value(item) > 0 && (top === null || value(item) > value(top))) top = item;
  return top;
}

export function streakModel(rows: readonly StreakRow[]): StreakModel {
  // Callers pass a day trend. A month period is skipped; a week period looks like a day, so never pass weeks.
  const known = rows
    .filter((row) => DAY_RE.test(row.period) && row.orders != null)
    .sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
  const active = known.filter((row) => row.orders! > 0);
  if (active.length < MIN_ACTIVE_DAYS) return { status: "empty", activeDays: active.length };

  const runs: StreakRun[] = [];
  for (const row of active) {
    const last = runs[runs.length - 1];
    if (last && dayNumber(last.end) + 1 === dayNumber(row.period)) {
      last.length += 1;
      last.end = row.period;
    } else runs.push({ length: 1, start: row.period, end: row.period });
  }
  const latest = known[known.length - 1];
  const lastRun = runs[runs.length - 1];
  const longestStreak = runs.reduce((top, run) => (run.length > top.length ? run : top));

  const dayRecord = (value: (row: StreakRow) => number): StreakRecord | null => {
    const top = best(known, value);
    // Ties go to the earliest day, so the latest day is the top only when it beats every earlier one.
    return top && { value: value(top), period: top.period, isNew: top.period === latest.period };
  };

  const months = new Map<string, number>();
  for (const row of known) if (row.actual_commission != null) months.set(row.period.slice(0, 7), (months.get(row.period.slice(0, 7)) ?? 0) + row.actual_commission);
  const monthTotals = [...months].map(([period, value]) => ({ period, value }));
  const topMonth = best(monthTotals, (month) => month.value);
  const latestMonth = latest.period.slice(0, 7);
  // A cut or incompletely imported comparison month cannot establish a monthly record.
  const earlierMonths = monthTotals.filter((month) => month.period !== latestMonth);
  const fullEarlierMonths = earlierMonths.length > 0 && earlierMonths.every(({ period }) => {
    const days = known.filter((row) => row.period.startsWith(`${period}-`));
    const expected = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate();
    return new Set(days.map((row) => row.period)).size === expected && days.every((row) => row.actual_commission != null && (!row.coverage || row.coverage === "covered"));
  });

  return {
    status: "ready",
    latestDay: latest.period,
    currentStreak: lastRun.end === latest.period ? lastRun : null,
    longestStreak,
    bestCommissionDay: dayRecord((row) => row.actual_commission ?? 0),
    bestCommissionMonth: topMonth && { ...topMonth, isNew: topMonth.period === latestMonth && fullEarlierMonths },
    bestOrdersDay: dayRecord((row) => row.orders ?? 0),
  };
}
