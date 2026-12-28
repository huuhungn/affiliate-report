// The rules of the card at the top of the dashboard. Runs under `node --test`.
import { formatDay, formatMoney, integer } from "./format.ts";
import type { WidgetCommission } from "./home-widget.ts";

/** An account without an order for this many days has stopped, and no day waits for it. */
const STOPPED_DAYS = 14;

/** The newest day with orders, what it earned, how many accounts have it, and `of` how many that still sell. */
export type LastDay = { day: string; commission: number; accounts: number; of: number; own?: LastDay };

/** What this month needs per remaining day; `own` names the accounts the need is about, when only some have a target. */
export type TodayPace = { perDay: number; own: string[] | null; behind: boolean };

/** "Sáng nay" before noon, "Hôm nay" from noon, by the clock in Vietnam. */
export function todayTitle(now: number) {
  return new Date(now + 7 * 3_600_000).getUTCHours() < 12 ? "Sáng nay" : "Hôm nay";
}

/** Only finished days count against the pace, and a month that is over has no pace left to keep. */
export function monthBehind(
  target: { remaining_days: number; elapsed_days: number; scope_days: number } | null | undefined,
  achievement: number | null | undefined,
) {
  return Boolean(target && target.remaining_days > 0 && achievement != null && achievement < (target.elapsed_days - 1) / Math.max(target.scope_days, 1));
}

/** The pace the card judges the last day against; the caller asks only for the running month. A target of 0 is none. */
export function todayPace(
  perDay: number | null | undefined,
  remainingDays: number | undefined,
  hasTarget: boolean,
  own: string[] | null,
  behind: boolean,
): TodayPace | null {
  return remainingDays && perDay != null && (hasTarget || own) ? { perDay, own, behind } : null;
}

/**
 * The widget's "last day with orders" over some accounts: the newest of their days, what they earned on it and how many
 * of the accounts that still sell have it; null when none has sold.
 */
export function latestSellingDay(accounts: WidgetCommission["accounts"], codes: readonly string[]): LastDay | null {
  // shortcut: an account whose latest month earned nothing reads like one without orders (its `day` is then today);
  // tell them apart in widgetCommission if that ever matters.
  const sold = accounts.filter((account) => codes.includes(account.code) && account.monthCommission > 0);
  if (!sold.length) return null;
  const day = sold.reduce((latest, account) => (account.day > latest ? account.day : latest), "");
  const onDay = sold.filter((account) => account.day === day);
  const since = Date.parse(day) - STOPPED_DAYS * 86_400_000;
  const of = sold.filter((account) => Date.parse(account.day) >= since).length;
  return { day, commission: onDay.reduce((sum, account) => sum + account.dayCommission, 0), accounts: onDay.length, of };
}

const sameMonth = (day: string, today: string) => day.slice(0, 7) === today.slice(0, 7);

/** The month is only called behind on data that reaches into it: a last day of the month before says nothing about it. */
const slow = (last: LastDay | null, pace: TodayPace, today: string) => pace.behind && (!last || sameMonth(last.day, today));

/** The commission line calls the month slow, and says with it what each day needs. */
const saysSlow = (last: LastDay | null, pace: TodayPace, today: string) => slow(last, pace, today) && pace.perDay > 0;

/**
 * The last day with orders the card shows, over every account in the filter. `own` is what the accounts the daily need
 * is about earned on that same day: only that is held against the need.
 */
export function cardLastDay(recent: Pick<WidgetCommission, "accounts"> | undefined, pace: TodayPace | null, selected: readonly string[], accounts: readonly string[]): LastDay | null {
  const shown = recent ? latestSellingDay(recent.accounts, selected.length ? selected : accounts) : null;
  if (!shown || !pace?.own) return shown;
  const own = latestSellingDay(recent!.accounts, pace.own);
  // No orders of theirs on the shown day: nothing to judge.
  return { ...shown, own: own?.day === shown.day ? own : { day: shown.day, commission: 0, accounts: 0, of: pace.own.length } };
}

/**
 * The daily need the slow-month alert says, or null: not while the month is on pace, and not where the card's commission
 * line says the same. While the card still loads (`pending`) the alert waits, or it would show and then vanish.
 */
export function slowPaceAlert(behind: boolean, perDay: number | null | undefined, card: TodayPace | null, last: LastDay | null, today: string, pending: boolean) {
  if (!behind || (card && ((pending && !last) || saysSlow(last, card, today)))) return null;
  return perDay ?? null;
}

export function commissionTone(
  last: LastDay | null,
  pace: TodayPace | null,
  today: string,
): "neutral" | "success" | "warning" {
  if (!pace) return "neutral";
  // Nothing left to earn this month.
  if (pace.perDay <= 0) return "success";
  if (slow(last, pace, today)) return "warning";
  // An unfinished day, one of an earlier month, or one some accounts have no file for yet cannot be held against
  // what all of them need this month.
  const judged = last?.own ?? last;
  if (!judged || judged.day >= today || judged.accounts < judged.of || !sameMonth(judged.day, today)) return "neutral";
  return judged.commission >= pace.perDay ? "success" : "warning";
}

/**
 * The commission line: the last day with orders against the daily need, or the need alone when no day can be read.
 * `day` is the day the line opens.
 */
export function commissionRow(
  last: LastDay | null,
  pace: TodayPace | null,
  today: string,
  pending: boolean,
): { tone: "neutral" | "success" | "warning"; value: string; note: string; day: string | null } | null {
  if (!last && (!pace || pending)) return null;
  const tone = commissionTone(last, pace, today);
  const value = last ? `${formatMoney(last.commission)} ngày ${formatDay(last.day).slice(0, 5)}` : "";
  if (!pace) return { tone, value, note: "Hoa hồng ngày gần nhất có đơn", day: last!.day };
  const done = pace.perDay <= 0;
  const owners = pace.own ? `${integer.format(pace.own.length)} tài khoản có mục tiêu` : "";
  const need = `${formatMoney(pace.perDay)}/ngày`;
  const forOwners = owners && ` cho ${owners}`;
  const behind = saysSlow(last, pace, today) ? "Tháng đang chậm" : "";
  const accounts = last && last.accounts < last.of ? `${owners && "có số của "}${integer.format(last.accounts)}/${integer.format(last.of)} tài khoản` : "";
  const note = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  if (!last) {
    return { tone, value: done ? "Đã đủ mục tiêu tháng" : `Cần ${need}`, note: note(behind || "Mục tiêu tháng này", owners), day: null };
  }
  const reached = sameMonth(last.day, today) && (last.own ?? last).commission >= pace.perDay;
  const against = done ? note("Đã đủ mục tiêu tháng", owners)
    : behind ? `${behind} · cần ${need}${forOwners}`
      // The amount above is of more accounts than the need: say what these ones earned of it.
      : last.own?.accounts && last.own.commission !== last.commission ? `${owners} được ${formatMoney(last.own.commission)}, ${reached ? "đạt mức" : "cần"} ${need}`
        : `${reached ? "Đạt mức" : "Cần"} ${need}${forOwners}`;
  return { tone, value, note: note(against, accounts), day: last.day };
}
