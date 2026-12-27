// What the Android home screen widget shows, sent to the app. All figures are computed in the page; the app only keeps
// them and draws them (HomeWidgetProvider.java). Runs under `node --test`.
import { androidHomeWidget, androidOpenRequest } from "./android-native.ts";
import { firstDayOfMonth, formatMoney } from "./format.ts";
import { amountsHidden, onAmountsHiddenChange } from "./hide-amounts.ts";
import { isSignedOut } from "./reminders.ts";
import { byPriority, LATE_POST_DAYS, RED_DAYS, stillPostable, type SampleTask } from "./samples.ts";

const DAY_MS = 86_400_000;
// shortcut: the phone counts overdue and due-soon samples from this list, so beyond this many open ones the counts stop
// growing, and a widget of one account can miss that account's later ones; send the other deadlines without names if
// anyone ever holds that many. Mirrors MAX_SAMPLES in the app.
export const WIDGET_SAMPLES = 100;
/** Mirrors MAX_ACCOUNTS in the app; more than any filter of the pages takes. */
const WIDGET_ACCOUNTS = 100;
/** A widget line shows far less; this only bounds the payload. */
const NAME_CHARS = 80;

type Commission = {
  /** The Vietnam day (YYYY-MM-DD) `dayCommission` belongs to; `monthCommission` is that day's month. */
  day: string;
  dayCommission: number;
  monthCommission: number;
};
type WidgetAccount = { code: string; name: string };
/** The figures of all accounts, and of each for a widget set to one. */
export type WidgetCommission = Commission & { accounts: (WidgetAccount & Commission)[] };
export type HomeWidgetFigures = WidgetCommission & { samples: readonly SampleTask[] };

type Totals = { overview: { account: string; actual_commission: number }[]; dataRange: { last_order_date: string | null } | null };

/** Of the last day with orders, not of today: before today's file is imported, today would read 0 as if nothing sold. */
async function latestCommission(today: string, load: (range: { start: string; end: string }) => Promise<Totals>): Promise<Commission> {
  const all = ({ overview }: Totals) => overview.find((row) => row.account === "ALL")?.actual_commission ?? 0;
  let day = today;
  let figures = await load({ start: day, end: day });
  const last = figures.dataRange?.last_order_date;
  if (last && last < today) figures = await load({ start: day = last, end: last });
  return { day, dayCommission: all(figures), monthCommission: all(await load({ start: firstDayOfMonth(day.slice(0, 7)), end: day })) };
}

/** Each account by the same rule over its own orders: a file imported for one must not show another as having sold nothing. */
export async function widgetCommission(
  today: string,
  load: (range: { start: string; end: string }, accounts?: string[]) => Promise<Totals>,
  accounts: readonly WidgetAccount[] = [],
): Promise<WidgetCommission> {
  return {
    ...await latestCommission(today, load),
    accounts: await Promise.all(accounts.map(async (account) => ({ ...account, ...await latestCommission(today, (range) => load(range, [account.code])) }))),
  };
}

export const shortName = (name: string) => Array.from(name).slice(0, NAME_CHARS).join("");

/** Money goes as the page prints it, so hidden amounts stay hidden on the home screen. Nothing outside the app. */
export function updateHomeWidget({ day, dayCommission, monthCommission, accounts, samples }: HomeWidgetFigures, now = new Date()) {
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
      return { name: shortName(task.product_name), at, until: at + LATE_POST_DAYS * DAY_MS, account: task.account };
    }),
    accounts: accounts.slice(0, WIDGET_ACCOUNTS).map((account) => ({
      code: account.code,
      name: shortName(account.name),
      day: account.day,
      dayAmount: formatMoney(account.dayCommission),
      monthAmount: formatMoney(account.monthCommission),
    })),
  }));
}

/** Hiding the amounts takes them off the home screen at once; the next update, which may wait for the history, brings dots. */
export const clearWhenHidden = () => onAmountsHiddenChange(() => {
  if (amountsHidden()) clearHomeWidget();
});

/**
 * A page asked for outside the app (the widget's samples lines, the LIVE notification, an app shortcut), the tap that
 * started the app included: the app keeps it until a page takes it (the app shell, which only a signed-in user sees, and
 * Cloud data). The event says another tap waits (MainActivity.onNewIntent).
 */
export function onAppOpenRequest(open: (path: "/samples" | "/imports") => void) {
  const take = androidOpenRequest();
  if (!take) return () => undefined;
  const check = () => {
    const page = take();
    if (page === "samples" || page === "imports") open(`/${page}`);
  };
  window.addEventListener("affiliate-report-open-request", check);
  check();
  return () => window.removeEventListener("affiliate-report-open-request", check);
}

/** Sign-out and an ended session: the widget goes back to asking to open the app. Never blocks the sign-out. */
export function clearHomeWidget() {
  try {
    androidHomeWidget()?.("");
  } catch {
    // The app refused the call: signing out matters more.
  }
}
