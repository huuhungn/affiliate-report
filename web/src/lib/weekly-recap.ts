// The weekly recap: one true good thing about the week and one thing to do next, for the Race page and the Sunday
// notification. Runs under `node --test`. It reads no clock: `now` bounds the data, `at` is when the words are read.
import { importCoverage } from "./engine/analytics.ts";
import { race, standing } from "./engine/race.ts";
import { activeAccountCodes, addDays, weekday, type Line, type ReportModel } from "./engine/report-model.ts";
import { formatMoney, formatShortDay, integer, vietnamToday } from "./format.ts";
import { bestOrderHour, hourRange, WEEKDAYS } from "./order-hours.ts";
import { byPriority, stillPostable, type SampleTask } from "./samples.ts";
import { streakModel } from "./streaks.ts";

export type Recap = { good: string; next: string };

/** How far back a "best day in N weeks" or a streak is looked for. */
const LOOKBACK_DAYS = 182;
const HOURS_DAYS = 28;
/** A product is only "new" against at least this much earlier history. */
const PRODUCT_HISTORY_DAYS = 14;

/** Monday of the recapped week: the week of yesterday, so on Monday it is still the one that just ended. */
export const recapWeek = (at: Date) => {
  const yesterday = addDays(vietnamToday(at.getTime()), -1);
  return addDays(yesterday, -weekday(yesterday));
};

const dayName = (day: string) => `${WEEKDAYS[weekday(day)]} ${formatShortDay(day)}`;

/** Null = no order was ever imported, so there is nothing to say. */
export function weeklyRecap(model: ReportModel, tasks: readonly SampleTask[], now: Date, at: Date = now): Recap | null {
  const accounts = activeAccountCodes(model.settings);
  const scope = new Set(accounts);
  const lines = model.lines.filter((line): line is Line & { day: string } => line.day !== null && !line.ineligible && scope.has(line.account));
  if (!lines.length) return null;

  const monday = recapWeek(at);
  const sunday = addDays(monday, 6);
  const today = vietnamToday(now.getTime());
  // Today's orders are still coming in, so it is never compared with a whole day.
  const end = addDays(today, -1) < sunday ? addDays(today, -1) : sunday;
  const first = addDays(monday, -LOOKBACK_DAYS);
  const coverage = importCoverage(model, accounts, first, end);
  const covers = (account: string, day: string) => coverage.get(account)!.some(([from, to]) => from <= day && day <= to);
  const running = accounts.filter((account) => coverage.get(account)!.some(([, to]) => to >= monday));
  const allCover = (day: string) => running.every((account) => covers(account, day));
  const days: string[] = [];
  for (let day = monday; running.length && day <= end; day = addDays(day, 1)) if (allCover(day)) days.push(day);
  if (!days.length) {
    // Said this way it stays true when a file came in on another device since this was written.
    return { good: "Đến giờ nhìn lại tuần này.", next: "Nhập tệp TikTok mới nhất rồi xem tuần này đi đến đâu." };
  }

  const last = days[days.length - 1];
  const whole = days.length === weekday(last) + 1;
  const prefix = !whole ? `Tính ${days.length} ngày có dữ liệu, đến ${dayName(last)}: ` : last < sunday ? `Tính đến ${dayName(last)}: ` : "";

  return { good: prefix + goodThing(), next: nextThing() };

  function goodThing() {
    const counted = new Set(days);
    const members = new Set(running);
    const week = lines.filter((line) => counted.has(line.day) && members.has(line.account));
    const total = week.reduce((sum, line) => sum + line.actual_commission, 0);

    // Commission against the same weekdays of the week before, over the accounts that have all of them.
    const comparable = new Set(running.filter((account) => days.every((day) => covers(account, addDays(day, -7)))));
    if (comparable.size) {
      const before = new Set(days.map((day) => addDays(day, -7)));
      const sum = (of: Set<string>) => lines.reduce((value, line) => value + (of.has(line.day) && comparable.has(line.account) ? line.actual_commission : 0), 0);
      const up = sum(counted) - sum(before);
      if (up >= 1_000) {
        const some = comparable.size < running.length ? ` (${integer.format(comparable.size)} tài khoản đủ dữ liệu)` : "";
        return `Hoa hồng tăng ${formatMoney(up)} so với cùng các ngày tuần trước${some}.`;
      }
    }

    const byDay = new Map<string, { orders: Set<string>; commission: number }>();
    for (const line of lines) {
      if (!members.has(line.account)) continue;
      const entry = byDay.get(line.day) ?? { orders: new Set<string>(), commission: 0 };
      entry.orders.add(line.order_key);
      entry.commission += line.actual_commission;
      byDay.set(line.day, entry);
    }
    const commissionOn = (day: string) => byDay.get(day)?.commission ?? 0;

    const top = days.reduce((best, day) => (commissionOn(day) > commissionOn(best) ? day : best));
    if (whole && commissionOn(top) > 0) {
      let lower = 0;
      for (let day = addDays(monday, -1); day >= first && allCover(day) && commissionOn(day) < commissionOn(top); day = addDays(day, -1)) lower++;
      const weeks = Math.floor(lower / 7);
      if (weeks >= 2) return `${dayName(top)} là ngày hoa hồng cao nhất trong hơn ${integer.format(weeks)} tuần: ${formatMoney(commissionOn(top))}.`;
    }

    const rows = [];
    for (let day = first; day <= last; day = addDays(day, 1)) {
      if (allCover(day)) rows.push({ period: day, orders: byDay.get(day)?.orders.size ?? 0, actual_commission: commissionOn(day) });
    }
    const streak = streakModel(rows);
    if (streak.status === "ready" && streak.currentStreak && streak.currentStreak.length >= 3) {
      return `Chuỗi ngày có đơn đang là ${integer.format(streak.currentStreak.length)} ngày.`;
    }

    const productOf = (line: Line) => line.product_id || line.product_name;
    const historyFrom = addDays(monday, -PRODUCT_HISTORY_DAYS);
    if (lines.some((line) => line.day <= historyFrom)) {
      const known = new Set(lines.filter((line) => line.day < monday).map(productOf));
      const fresh = week.find((line) => line.product_name && !known.has(productOf(line)));
      if (fresh) return `Có đơn đầu tiên từ một sản phẩm mới: ${fresh.product_name}.`;
    }

    // A slower week: what did come in, with no praise attached.
    const orders = new Set(week.map((line) => line.order_key)).size;
    return orders ? `Đã có ${integer.format(orders)} đơn, hoa hồng ${formatMoney(total)}.` : "Tuần này đã có dữ liệu để tuần sau so sánh.";
  }

  function nextThing() {
    const soon = at.getTime() + 7 * 86_400_000;
    const due = tasks.filter((task) => task.status !== "posted" && stillPostable(task, at) && Date.parse(task.deadline_at) <= soon).sort(byPriority);
    if (due.length) {
      const deadline = Date.parse(due[0].deadline_at);
      const day = formatShortDay(vietnamToday(deadline));
      const when = deadline < at.getTime() ? `quá hạn từ ${day}, còn trả bù được` : `hạn ${day}`;
      return `Trả ${integer.format(due.length)} hàng mẫu, làm trước ${due[0].product_name} (${when}).`;
    }

    const run = race(model, accounts, today);
    const ghost = run.best;
    const pace = ghost && run.month === vietnamToday(at.getTime()).slice(0, 7) ? standing(run, ghost) : null;
    if (pace && pace.diff < 0 && pace.perDay !== null) {
      const need = formatMoney(Math.ceil(pace.perDay / 1_000) * 1_000);
      return `Nhắm ${need} mỗi ngày từ ${formatShortDay(addDays(run.cutoff!, 1))} đến hết tháng để bằng tháng ${Number(ghost!.month.slice(5))}.`;
    }

    const newest = lines.reduce((top, line) => (line.day > top && line.day < today ? line.day : top), "");
    if (newest) {
      const since = addDays(newest, 1 - HOURS_DAYS);
      const placed = new Map(lines.filter((line) => line.day >= since && line.day <= newest && (line.order_date?.length ?? 0) > 10)
        .map((line) => [line.order_key, +line.order_date!.slice(11, 13)]));
      const best = bestOrderHour([...placed.values()].map((hour) => ({ hour, orders: 1 })));
      if (best && best.orders >= 3) {
        return `Đăng video hoặc LIVE trước khung ${hourRange(best.hour)}: ${integer.format(best.orders)}/${integer.format(best.total)} đơn của ${HOURS_DAYS} ngày đến ${formatShortDay(newest)} rơi vào khung này.`;
      }
    }
    return "Nhập tệp TikTok mới để tuần sau có thêm số mà so.";
  }
}
