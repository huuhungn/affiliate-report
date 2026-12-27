// The KPI input shows grouped digits while it is typed; everything else works on the plain number.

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
) {
  const own = rows.filter((row) => row.account !== "ALL" && row.monthly_target);
  if (!own.length) return null;
  // Account by account: a surplus on one must not hide what another still lacks.
  const remaining = own.reduce((sum, row) => sum + Math.max((row.monthly_target ?? 0) - (row.actual_commission ?? 0), 0), 0);
  const target = own.reduce((sum, row) => sum + (row.monthly_target ?? 0), 0);
  return { accounts: own.map((row) => row.account), remaining, perDay: remainingDays > 0 ? Math.round(remaining / remainingDays) : null, achievement: own.every((row) => unimported.includes(row.account)) ? null : (target - remaining) / target };
}

export interface TargetPace {
  /** Share of the range that has passed; 1 once it is over, 0 before it starts. Today counts as passed. */
  elapsed: number;
  remainingDays: number;
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export function targetPace(start: string, end: string, today: string): TargetPace {
  const total = dayNumber(end) - dayNumber(start) + 1;
  const passed = Math.min(Math.max(dayNumber(today) - dayNumber(start) + 1, 0), total);
  return { elapsed: total > 0 ? passed / total : 1, remainingDays: total - passed };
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

/**
 * What the month misses of its target if it keeps its pace; 0 without a forecast or a day left. With targets of their
 * own only (`own`), account by account, as ownAccountPace counts what remains.
 */
export function projectedGap(
  target: { monthly_target: number | null; projected_month_end: number | null; remaining_days: number; elapsed_days: number; scope_days: number } | null | undefined,
  rows: ReadonlyArray<{ account: string; monthly_target: number | null; actual_commission: number | null }>,
  own: readonly string[] | null,
): number {
  if (!target || target.projected_month_end === null || !target.remaining_days) return 0;
  if (!own) return target.monthly_target ? Math.max(target.monthly_target - target.projected_month_end, 0) : 0;
  const pace = target.scope_days / target.elapsed_days;
  return rows.filter((row) => own.includes(row.account)).reduce((sum, row) => sum + Math.max((row.monthly_target ?? 0) - (row.actual_commission ?? 0) * pace, 0), 0);
}

/** How many videos of that median worth close the gap; null when there is no gap or no worth to divide by. */
export const videosNeeded = (gap: number, median: number | null | undefined) => (gap > 0 && median && median > 0 ? Math.ceil(gap / median) : null);
