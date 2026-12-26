// The rules of the card at the top of the dashboard. Runs under `node --test`.
import type { WidgetCommission } from "./home-widget.ts";

/** "Sáng nay" before noon, "Hôm nay" from noon, by the clock in Vietnam. */
export function todayTitle(now: number) {
  return new Date(now + 7 * 3_600_000).getUTCHours() < 12 ? "Sáng nay" : "Hôm nay";
}

/**
 * The widget's "last day with orders" over some accounts: the newest of their days and what they earned on it; null
 * when none has sold.
 */
export function latestSellingDay(accounts: WidgetCommission["accounts"], codes: readonly string[]) {
  // shortcut: an account whose latest month earned nothing reads like one without orders (its `day` is then today);
  // tell them apart in widgetCommission if that ever matters.
  const sold = accounts.filter((account) => codes.includes(account.code) && account.monthCommission > 0);
  if (!sold.length) return null;
  const day = sold.reduce((latest, account) => (account.day > latest ? account.day : latest), "");
  return { day, commission: sold.filter((account) => account.day === day).reduce((sum, account) => sum + account.dayCommission, 0) };
}
