// The weekly recap: one true good thing about the week and one thing to do next, for the Race page and the Sunday
// notification. Runs under `node --test`. It reads no clock: `now` bounds the data, `at` is when the words are read.
import { importCoverage, orderHours, type Span } from "./engine/analytics.ts";
import { race, standing } from "./engine/race.ts";
import { activeAccountCodes, addDays, daysBetween, weekday, type Line, type ReportModel } from "./engine/report-model.ts";
import { formatMoney, formatShortDay, integer, monthsBack, raceMonthName, vietnamToday } from "./format.ts";
import { amountsHidden } from "./hide-amounts.ts";
import { shortName } from "./home-widget.ts";
import { bestOrderHour, hourRange, WEEKDAYS } from "./order-hours.ts";
import { byPriority, stillPostable, type SampleTask } from "./samples.ts";
import { streakModel } from "./streaks.ts";

/** `monday` starts the week it is about. */
export type Recap = { good: string; next: string; monday: string };

const HOURS_DAYS = 28;
/** A product is only "new" for an account whose files cover this many days before the week. */
const PRODUCT_HISTORY_DAYS = 14;

/** Monday of the recapped week: the week of yesterday, so on Monday it is still the one that just ended. */
export const recapWeek = (at: Date) => {
  const yesterday = addDays(vietnamToday(at.getTime()), -1);
  return addDays(yesterday, -weekday(yesterday));
};

const dayName = (day: string) => `${WEEKDAYS[weekday(day)]} ${formatShortDay(day)}`;

/**
 * Each account with an order ever and the days its files cover up to `yesterday`, counted as race() counts them: an
 * import covers its account up to the day before it, orders or not, though never past the data of every account.
 */
function coveredSpans(model: ReportModel, accounts: readonly string[], yesterday: string) {
  const found = [...importCoverage(model, accounts, "2016-01-01", yesterday)].filter(([, spans]) => spans.length);
  const dataUpTo = found.reduce((top, [, spans]) => (spans.at(-1)![1] > top ? spans.at(-1)![1] : top), "");
  return new Map(found.map(([account, spans]) => {
    const end = spans.at(-1)![1];
    const imported = Math.max(...model.batches.filter((batch) => batch.account === account).map((batch) => batch.order));
    const before = addDays(vietnamToday(imported), -1);
    const reach = before > dataUpTo ? dataUpTo : before;
    // The extension follows on from the last span, so it is the same unbroken run.
    return [account, reach > end ? [...spans.slice(0, -1), [spans.at(-1)![0], reach] as Span] : spans];
  }));
}

/**
 * Null = no order was ever imported, so there is nothing to say. `orLastWeek` (the page) shows the week before while the
 * new one has no covered day.
 */
export function weeklyRecap(model: ReportModel, tasks: readonly SampleTask[], now: Date, at: Date = now, orLastWeek = false): Recap | null {
  const accounts = activeAccountCodes(model.settings);
  const scope = new Set(accounts);
  const lines = model.lines.filter((line): line is Line & { day: string } => line.day !== null && !line.ineligible && scope.has(line.account));
  if (!lines.length) return null;

  // Today's orders are still coming in, so it is never compared with a whole day.
  const today = vietnamToday(now.getTime());
  const coverage = coveredSpans(model, accounts, addDays(today, -1));
  const covers = (account: string, day: string) => coverage.get(account)!.some(([from, to]) => from <= day && day <= to);
  /**
   * The accounts counted for the week of `monday`, and the days of it all of them have. One whose data only starts
   * again mid-week (a sale now and then) would cut the week to its own days, so it is left out unless all of them are so.
   */
  const weekFrom = (monday: string) => {
    const since = [...coverage.keys()].filter((account) => coverage.get(account)!.some(([, to]) => to >= monday));
    const unbroken = since.filter((account) => coverage.get(account)!.at(-1)![0] <= monday);
    const running = unbroken.length ? unbroken : since;
    const days: string[] = [];
    for (let day = monday; running.length && day < today && day <= addDays(monday, 6); day = addDays(day, 1)) {
      if (running.every((account) => covers(account, day))) days.push(day);
    }
    return { monday, running, days };
  };
  let shown = weekFrom(recapWeek(at));
  let earlier = false;
  if (!shown.days.length && orLastWeek) {
    const before = weekFrom(addDays(shown.monday, -7));
    if (before.days.length) {
      shown = before;
      earlier = true;
    }
  }
  const { monday, running, days } = shown;
  if (!days.length) {
    // Said this way it stays true when a file came in on another device since this was written.
    return { monday, good: "Đến lúc nhìn lại tuần này.", next: "Nhập tệp TikTok mới nhất rồi xem tuần này đi đến đâu." };
  }

  const sunday = addDays(monday, 6);
  const last = days[days.length - 1];
  const whole = days.length === weekday(last) + 1;
  const prefix = !whole ? `Tính ${days.length} ngày có dữ liệu, đến ${dayName(last)}: ` : last < sunday || earlier ? `Tính đến ${dayName(last)}: ` : "";
  const allCover = (day: string) => running.every((account) => covers(account, day));
  /** Ends every sentence whose figures leave accounts out. */
  const share = (counted: number) => (counted < coverage.size ? ` (${integer.format(counted)}/${integer.format(coverage.size)} tài khoản)` : "");

  return { monday, good: prefix + goodThing(), next: nextThing() };

  function goodThing() {
    // The twelve months the dashboard's streaks and records read.
    const first = `${monthsBack(11, today.slice(0, 7))}-01`;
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
      if (up >= 1_000) return `Hoa hồng tăng ${formatMoney(up)} so với cùng kỳ tuần trước${share(comparable.size)}.`;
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
      if (weeks >= 2) return `${dayName(top)} đạt hoa hồng cao nhất trong hơn ${integer.format(weeks)} tuần qua: ${formatMoney(commissionOn(top))}${share(running.length)}.`;
    }

    const rows = [];
    for (let day = first; day <= last; day = addDays(day, 1)) {
      if (allCover(day)) rows.push({ period: day, orders: byDay.get(day)?.orders.size ?? 0, actual_commission: commissionOn(day) });
    }
    const streak = streakModel(rows);
    if (streak.status === "ready" && streak.currentStreak && streak.currentStreak.length >= 3) {
      const { start, length } = streak.currentStreak;
      // Nothing known about the day before it: the streak may be longer.
      const atLeast = rows.some((row) => row.period === addDays(start, -1)) ? "" : "ít nhất ";
      const count = `${atLeast}${integer.format(length)}`;
      // A rest day does not end a streak, but then the days are not "in a row".
      return daysBetween(start, last) + 1 === length
        ? `Bạn đã có đơn ${count} ngày liên tiếp${share(running.length)}.`
        : `Bạn đã giữ được chuỗi ${count} ngày có đơn${share(running.length)}.`;
    }

    const productOf = (line: Line) => line.product_id || line.product_name;
    const history = Array.from({ length: PRODUCT_HISTORY_DAYS }, (_, index) => addDays(monday, -index - 1));
    const settled = new Set(running.filter((account) => history.every((day) => covers(account, day))));
    const known = new Set(lines.filter((line) => line.day < monday).map(productOf));
    const fresh = week.find((line) => settled.has(line.account) && line.product_name && !known.has(productOf(line)));
    if (fresh) return `Bạn có đơn đầu tiên từ sản phẩm mới: ${shortName(fresh.product_name!)}${share(running.length)}.`;

    // A slower week: what did come in, with no praise attached.
    const orders = new Set(week.map((line) => line.order_key)).size;
    return orders ? `Bạn đã có ${integer.format(orders)} đơn, hoa hồng ${formatMoney(total)}${share(running.length)}.` : `Tuần sau đã có số liệu này để so sánh${share(running.length)}.`;
  }

  function nextThing() {
    const soon = at.getTime() + 7 * 86_400_000;
    const due = tasks.filter((task) => task.status !== "posted" && stillPostable(task, at) && Date.parse(task.deadline_at) <= soon).sort(byPriority);
    if (due.length) {
      const deadline = Date.parse(due[0].deadline_at);
      const day = formatShortDay(vietnamToday(deadline));
      // The date comes before the name, so a notification cut short still shows it.
      const late = deadline < at.getTime();
      const when = late ? `quá hạn từ ${day} (còn trả bù được)` : `hạn ${day}`;
      const within = !late ? " trong 7 ngày tới," : due.length > 1 ? " quá hạn hoặc đến hạn trong 7 ngày tới," : "";
      return `Trả ${integer.format(due.length)} hàng mẫu${within} ${due.length > 1 ? "làm trước mẫu " : ""}${when}: ${shortName(due[0].product_name)}.`;
    }

    // Last week is shown only while the new one has no file.
    if (earlier) return "Nhập tệp TikTok mới nhất để xem tuần này bạn đi đến đâu.";

    const run = race(model, running, today);
    const ghost = run.best;
    // Not on the month's last evening: there is no day left to do it in.
    const open = run.month === addDays(vietnamToday(at.getTime()), 1).slice(0, 7);
    const pace = ghost && open && !amountsHidden() ? standing(run, ghost) : null;
    if (pace && pace.diff < 0 && pace.perDay !== null) {
      const need = formatMoney(Math.ceil(pace.perDay / 1_000) * 1_000);
      return `Cố đạt ${need} mỗi ngày từ ${formatShortDay(addDays(run.cutoff!, 1))} đến hết tháng để bằng ${raceMonthName(ghost!.month, run.month)}${share(running.length - ghost!.leftOut.length)}.`;
    }

    const counted = lines.filter((line) => running.includes(line.account) && line.day < today);
    const newest = counted.reduce((top, line) => (line.day > top ? line.day : top), "");
    if (newest) {
      const since = addDays(newest, 1 - HOURS_DAYS);
      const from = counted.reduce((low, line) => (line.day >= since && line.day < low ? line.day : low), newest);
      const best = bestOrderHour(orderHours(model, { account: running, start: from, end: newest }).cells);
      if (best && best.orders >= 3) {
        return `Đăng video hoặc LIVE trước khung ${hourRange(best.hour)}: từ ${formatShortDay(from)} đến ${formatShortDay(newest)}, ${integer.format(best.orders)}/${integer.format(best.total)} đơn được đặt trong khung này${share(running.length)}.`;
      }
    }
    return "Nhập tệp TikTok mới để tuần sau có thêm số liệu so sánh.";
  }
}
