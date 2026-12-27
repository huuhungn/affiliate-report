// The app's count of a month's days, laid over the analytics answer: that one is the Python endpoint's, where today
// has elapsed. Here today is not over: it is a day left, and whatever measures a pace takes the finished days on both
// sides, their commission over their number.
import { daysBetween, filterLines, pyRound, type Line } from "./report-model.ts";

/** What each account earned on the unfinished days of a range that ends on `end`: today, and anything dated later. */
export function unfinishedCommission(lines: readonly Line[], accounts: readonly string[], today: string, end: string) {
  const sums: Record<string, number> = {};
  for (const line of filterLines(lines, { accounts, start: today, end })) sums[line.account] = (sums[line.account] ?? 0) + line.actual_commission;
  return sums;
}

/**
 * The share of a target that a pace rule may hold against the share of finished days: what those days earned, unless
 * everything earned already reaches the target.
 */
export const paceAchievement = (actual: number, unfinished: number, target: number | null) =>
  (target ? (actual >= target ? actual : actual - unfinished) / target : null);

/** `paceAchievement` on every row of the targets page; only the running month has an unfinished day. */
export function withPaceAchievement<T extends { account: string; month: string; monthly_target: number | null; actual_commission: number | null; target_achievement: number | null }>(
  rows: readonly T[], unfinished: Readonly<Record<string, number>>, today: string,
) {
  const all = Object.values(unfinished).reduce((sum, amount) => sum + amount, 0);
  return rows.map((row) => {
    const ahead = row.month.slice(0, 7) !== today.slice(0, 7) ? 0 : row.account === "ALL" ? all : unfinished[row.account] ?? 0;
    return { ...row, pace_achievement: row.target_achievement === null ? null : paceAchievement(row.actual_commission ?? 0, ahead, row.monthly_target) };
  });
}

export function withTodayLeft<T extends {
  monthly_target: number | null; actual_commission: number; remaining: number | null; scope_days: number;
  remaining_days: number; required_per_remaining_day: number | null; projected_month_end: number | null; projected_achievement: number | null;
}>(target: T | null, start: string | null | undefined, today: string, unfinished: Readonly<Record<string, number>>) {
  if (!target || !start) return null;
  const gone = Math.min(Math.max(daysBetween(start, today), 0), target.scope_days);
  const days = start.slice(0, 7) === today.slice(0, 7) ? target.scope_days - gone : 0;
  const ahead = Object.values(unfinished).reduce((sum, amount) => sum + amount, 0);
  // No forecast where the answer has none (another month, nothing imported) or before the first day is over. Never
  // below what is already earned, today included.
  const projected = target.projected_month_end === null || !gone ? null
    : Math.max(pyRound(((target.actual_commission - ahead) / gone) * target.scope_days), target.actual_commission);
  return {
    ...target,
    remaining_days: days,
    required_per_remaining_day: target.remaining === null || !days ? null : pyRound(target.remaining / days),
    projected_month_end: projected,
    projected_achievement: projected === null || !target.monthly_target ? null : projected / target.monthly_target,
    pace_achievement: paceAchievement(target.actual_commission, ahead, target.monthly_target),
    unfinished_commission: unfinished,
  };
}
