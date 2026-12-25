// What the Android home screen widget shows, sent to the app. All figures are computed in the page; the app only keeps
// them and draws them (HomeWidgetProvider.java). Runs under `node --test`.
import { androidHomeWidget, androidSamplesRequest } from "./android-native.ts";
import { firstDayOfMonth, formatMoney } from "./format.ts";
import { amountsHidden, onAmountsHiddenChange } from "./hide-amounts.ts";
import { isSignedOut } from "./reminders.ts";
import { byPriority, LATE_POST_DAYS, RED_DAYS, stillPostable, type SampleTask } from "./samples.ts";

const DAY_MS = 86_400_000;
// shortcut: the phone counts overdue and due-soon samples from this list, so beyond this many open ones the counts stop
// growing; send the other deadlines without names if anyone ever holds that many. Mirrors MAX_SAMPLES in the app.
export const WIDGET_SAMPLES = 100;
/** A widget line shows far less; this only bounds the payload. */
const NAME_CHARS = 80;

export type WidgetCommission = {
  /** The Vietnam day (YYYY-MM-DD) `dayCommission` belongs to; `monthCommission` is that day's month. */
  day: string;
  dayCommission: number;
  monthCommission: number;
};
export type HomeWidgetFigures = WidgetCommission & { samples: readonly SampleTask[] };

type Totals = { overview: { account: string; actual_commission: number }[]; dataRange: { last_order_date: string | null } | null };

/** Of the last day with orders, not of today: before today's file is imported, today would read 0 as if nothing sold. */
export async function widgetCommission(today: string, load: (range: { start: string; end: string }) => Promise<Totals>): Promise<WidgetCommission> {
  const all = ({ overview }: Totals) => overview.find((row) => row.account === "ALL")?.actual_commission ?? 0;
  let day = today;
  let figures = await load({ start: day, end: day });
  const last = figures.dataRange?.last_order_date;
  if (last && last < today) figures = await load({ start: day = last, end: last });
  return { day, dayCommission: all(figures), monthCommission: all(await load({ start: firstDayOfMonth(day.slice(0, 7)), end: day })) };
}

/** Money goes as the page prints it, so hidden amounts stay hidden on the home screen. Nothing outside the app. */
export function updateHomeWidget({ day, dayCommission, monthCommission, samples }: HomeWidgetFigures, now = new Date()) {
  const send = androidHomeWidget();
  if (!send || isSignedOut()) return;
  const open = samples.filter((task) => stillPostable(task, now)).sort(byPriority).slice(0, WIDGET_SAMPLES);
  send(JSON.stringify({
    day,
    dayAmount: formatMoney(dayCommission),
    monthAmount: formatMoney(monthCommission),
    redDays: RED_DAYS,
    // The app counts at the time it draws: `at` is the deadline, `until` when the sample can no longer be posted.
    samples: open.map((task) => {
      const at = Date.parse(task.deadline_at);
      return { name: Array.from(task.product_name).slice(0, NAME_CHARS).join(""), at, until: at + LATE_POST_DAYS * DAY_MS };
    }),
  }));
}

/** Hiding the amounts takes them off the home screen at once; the next update, which may wait for the history, brings dots. */
export const clearWhenHidden = () => onAmountsHiddenChange(() => {
  if (amountsHidden()) clearHomeWidget();
});

/**
 * A tap on the widget's samples lines, the one that started the app included: the app keeps it until a page takes it (the
 * app shell, which only a signed-in user sees, and Cloud data). The event says another tap waits (MainActivity.onNewIntent).
 */
export function onWidgetSamplesTap(open: () => void) {
  const take = androidSamplesRequest();
  if (!take) return () => undefined;
  const check = () => {
    if (take()) open();
  };
  window.addEventListener("affiliate-report-open-samples", check);
  check();
  return () => window.removeEventListener("affiliate-report-open-samples", check);
}

/** Sign-out and an ended session: the widget goes back to asking to open the app. Never blocks the sign-out. */
export function clearHomeWidget() {
  try {
    androidHomeWidget()?.("");
  } catch {
    // The app refused the call: signing out matters more.
  }
}
