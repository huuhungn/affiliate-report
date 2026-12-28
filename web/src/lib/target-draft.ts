// The KPI input shows grouped digits while it is typed; everything else works on the plain number.

// The pace rule lives here and not in engine/days-left.ts: pages import this file, and that one brings the file parser along.
/**
 * What the pace gives the `gone` finished days: their own commission, or their share of everything with today in it.
 * Today is at least one of the days of a running range, so `forecast` is never below what is already earned.
 */
export const paced = (actual: number, unfinished: number, gone: number) => Math.max(actual - unfinished, (actual * gone) / (gone + 1));

/** The end of a range of `scope` days at that pace. At least one finished day. */
export const forecast = (actual: number, unfinished: number, gone: number, scope: number) => (paced(actual, unfinished, gone) / gone) * scope;

/**
 * Digits only, grouped the Vietnamese way: "9000000" and "9.000.000 đ" both give "9.000.000". Leading zeros stay while
 * typing: replacing the 1 of "1.000.000" goes through "000.000", which must not collapse to "0".
 */
export function groupDigits(text: string): string {
  return text.replace(/\D/g, "").replace(/\B(?=(\d{3})+$)/g, ".");
}

export function parseDraft(text: string): number | null {
  const digits = text.replace(/\D/g, "");
  return digits ? Number(digits) : null;
}

/** Where the caret belongs after regrouping: behind the same number of digits as before. */
export function caretAfterGrouping(before: string, caret: number, grouped: string): number {
  let digits = before.slice(0, caret).replace(/\D/g, "").length;
  let position = 0;
  while (digits > 0 && position < grouped.length) if (/\d/.test(grouped[position++])) digits--;
  return position;
}

/** The accounts that have a KPI of their own over the viewed range, and what those add up to. */
export function ownAccountTargets(rows: ReadonlyArray<{ account: string; monthly_target: number | null }>) {
  const own = rows.filter((row) => row.account !== "ALL" && row.monthly_target);
  return { count: own.length, total: own.reduce((sum, row) => sum + (row.monthly_target ?? 0), 0) };
}

/** Accounts with nothing imported for the viewed range, those that never imported a file included. */
export function unimportedAccounts({ viewed_gap, data_quality }: {
  viewed_gap?: { empty: readonly string[] };
  data_quality: { account_freshness: ReadonlyArray<{ account: string; last_import_at: string | null }> };
}) {
  return [...(viewed_gap?.empty ?? []), ...data_quality.account_freshness.filter((row) => !row.last_import_at).map((row) => row.account)];
}

/**
 * What is left to earn when the scope has no common target: the accounts with a target of their own, their targets
 * against their own sales only. Targets of some accounts against the sales of all would read far too well.
 */
export function ownAccountPace(
  rows: ReadonlyArray<{ account: string; monthly_target: number | null; actual_commission: number | null }>,
  remainingDays: number,
  /** `unimportedAccounts`: while every one of these accounts is in it there is no achievement to call slow. */
  unimported: readonly string[] = [],
  /** What each account earned today and the finished days: `achievement` is a pace figure, `remaining` is not. */
  unfinished: Readonly<Record<string, number>> = {},
  gone = 0,
) {
  const own = rows.filter((row) => row.account !== "ALL" && row.monthly_target);
  if (!own.length) return null;
  // Account by account: a surplus on one must not hide what another still lacks.
  const remaining = own.reduce((sum, row) => sum + Math.max((row.monthly_target ?? 0) - (row.actual_commission ?? 0), 0), 0);
  const target = own.reduce((sum, row) => sum + (row.monthly_target ?? 0), 0);
  // For the pace: as far as each account's pace goes, and no account covers another past its own target.
  const onPace = own.reduce((sum, row) => sum + Math.min(paced(row.actual_commission ?? 0, unfinished[row.account] ?? 0, gone), row.monthly_target ?? 0), 0);
  const achievement = own.every((row) => unimported.includes(row.account)) ? null : onPace / target;
  return { accounts: own.map((row) => row.account), remaining, perDay: remainingDays > 0 ? Math.round(remaining / remainingDays) : null, achievement };
}

/** The month-end forecast of the accounts of `ownAccountPace`, account by account, as `videoGap` judges them. */
export function ownForecast(
  rows: ReadonlyArray<{ account: string; actual_commission: number | null }>,
  own: readonly string[],
  { finished_days, scope_days, unfinished_commission }: { finished_days: number; scope_days: number; unfinished_commission: Readonly<Record<string, number>> },
) {
  return Math.round(rows.filter((row) => own.includes(row.account))
    .reduce((sum, row) => sum + forecast(row.actual_commission ?? 0, unfinished_commission[row.account] ?? 0, finished_days, scope_days), 0));
}

export interface TargetPace {
  /** Share of the range in finished days; 1 once it is over, 0 before it starts and on its first day. */
  elapsed: number;
  /** Days of the range left, today included: it is not over. */
  remainingDays: number;
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export function targetPace(start: string, end: string, today: string): TargetPace {
  const total = dayNumber(end) - dayNumber(start) + 1;
  const finished = Math.min(Math.max(dayNumber(today) - dayNumber(start), 0), total);
  return { elapsed: total > 0 ? finished / total : 1, remainingDays: total - finished };
}

/** Fewer orders than this say little about what an order earns. */
const MIN_ORDERS_FOR_AVERAGE = 20;

/** How many orders bring `amount` at what an order of the period earned on average, refused orders included; null = cannot say. */
export function ordersForCommission(amount: number | null | undefined, commission: number, orders: number): number | null {
  if (!amount || amount <= 0 || commission <= 0 || orders < MIN_ORDERS_FOR_AVERAGE) return null;
  return Math.ceil((amount * orders) / commission);
}

/** `ordersForCommission` at the commission per order of the accounts the amount is about. */
export function ordersPerDayNeeded(
  amount: number | null | undefined,
  summary: { actual_commission: number; orders: number },
  breakdown: ReadonlyArray<{ account?: string; actual_commission: number; orders: number }>,
  own: readonly string[] | null,
): number | null {
  const rows = own ? breakdown.filter((row) => row.account && own.includes(row.account)) : [summary];
  return ordersForCommission(amount, rows.reduce((sum, row) => sum + row.actual_commission, 0), rows.reduce((sum, row) => sum + row.orders, 0));
}

/** Asking for more videos a week than this is not advice anyone can follow; the race's stepper stops here too. */
export const MAX_VIDEOS_PER_WEEK = 50;
/** With fewer days left than this a new video has no time to earn its figure. */
const MIN_DAYS = 3;

export interface VideoGap {
  /** Commission the month misses at its pace so far. */
  gap: number;
  /** The accounts that miss it, when only targets of their own count; null = the whole scope. */
  accounts: string[] | null;
  /** Days left, the window a new video has to earn in. */
  days: number;
}

/**
 * Whether the dashboard says the month's miss as a number of videos, and about what: only the view of the whole running
 * month, with days enough left and a forecast (engine/days-left.ts) that misses. A day without an import is not a day
 * without sales: nothing is said of a common target while an account is `notFullyImported`. With targets of their own,
 * account by account on the same rule: a surplus on one does not cover another, and an account that misses a day or has
 * no file at all is left out.
 */
export function videoGap({ start, end, today, target, rows, own, unimported, notFullyImported }: {
  start: string;
  end: string;
  today: string;
  target: { monthly_target: number | null; projected_month_end: number | null; remaining_days: number; scope_days: number; finished_days: number; unfinished_commission: Readonly<Record<string, number>> } | null | undefined;
  rows: ReadonlyArray<{ account: string; monthly_target: number | null; actual_commission: number | null }>;
  own: readonly string[] | null;
  unimported: readonly string[];
  notFullyImported: readonly string[];
}): VideoGap | null {
  const month = today.slice(0, 7);
  const lastDay = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
  if (start !== `${month}-01` || end !== `${month}-${lastDay}`) return null;
  if (!target || target.projected_month_end === null || target.remaining_days < MIN_DAYS) return null;
  const days = target.remaining_days;
  if (!own) {
    const gap = (target.monthly_target ?? 0) - target.projected_month_end;
    return gap > 0 && !notFullyImported.length ? { gap, accounts: null, days } : null;
  }
  const behind = rows
    .filter((row) => own.includes(row.account) && !unimported.includes(row.account) && !notFullyImported.includes(row.account))
    .map((row) => ({ account: row.account, gap: (row.monthly_target ?? 0) - forecast(row.actual_commission ?? 0, target.unfinished_commission[row.account] ?? 0, target.finished_days, target.scope_days) }))
    .filter((row) => row.gap > 0);
  return behind.length ? { gap: behind.reduce((sum, row) => sum + row.gap, 0), accounts: behind.map((row) => row.account), days } : null;
}

/**
 * How many videos of that median worth close the gap; null without a worth to divide by, or beyond what the days left
 * allow. The median counts a pending order below its commission and the gap does not, so the number leans high.
 */
export function videosNeeded(gap: number, median: number | null | undefined, days: number) {
  if (!median || median <= 0 || gap <= 0) return null;
  const videos = Math.ceil(gap / median);
  return videos <= (MAX_VIDEOS_PER_WEEK * days) / 7 ? videos : null;
}
