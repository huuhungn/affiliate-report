// The app's count of a month's days, laid over the analytics answer: that one is the Python endpoint's, where today
// has elapsed. Here today is not over, so it is a day left, and only the days before it make a pace.
import { daysBetween, pyRound } from "./report-model.ts";

export function withTodayLeft<T extends {
  monthly_target: number | null; actual_commission: number; remaining: number | null; scope_days: number;
  remaining_days: number; required_per_remaining_day: number | null; projected_month_end: number | null; projected_achievement: number | null;
}>(target: T | null, start: string | null | undefined, today: string): T | null {
  if (!target || !start) return target;
  const gone = Math.min(Math.max(daysBetween(start, today), 0), target.scope_days);
  const days = start.slice(0, 7) === today.slice(0, 7) ? target.scope_days - gone : 0;
  // No forecast where the answer has none (another month, nothing imported) or before the first day is over.
  const projected = target.projected_month_end === null || !gone ? null : pyRound((target.actual_commission / gone) * target.scope_days);
  return {
    ...target,
    remaining_days: days,
    required_per_remaining_day: target.remaining === null || !days ? null : pyRound(target.remaining / days),
    projected_month_end: projected,
    projected_achievement: projected === null || !target.monthly_target ? null : projected / target.monthly_target,
  };
}
