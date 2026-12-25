// What the Android home screen widget shows, sent to the app. All figures are computed in the page; the app only keeps
// them and draws them (HomeWidgetProvider.java). Runs under `node --test`.
import { androidHomeWidget } from "./android-native.ts";
import { formatMoney } from "./format.ts";
import { isSignedOut } from "./reminders.ts";
import { byPriority, LATE_POST_DAYS, RED_DAYS, stillPostable, type SampleTask } from "./samples.ts";

const DAY_MS = 86_400_000;
// shortcut: the phone counts overdue and due-soon samples from this list, so beyond this many open ones the counts stop
// growing; send the other deadlines without names if anyone ever holds that many. Mirrors MAX_SAMPLES in the app.
export const WIDGET_SAMPLES = 100;
/** A widget line shows far less; this only bounds the payload. */
const NAME_CHARS = 80;

export type HomeWidgetFigures = {
  /** The Vietnam day (YYYY-MM-DD) `dayCommission` belongs to; `monthCommission` is that day's month. */
  day: string;
  dayCommission: number;
  monthCommission: number;
  samples: readonly SampleTask[];
};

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

/** Sign-out and an ended session: the widget goes back to asking to open the app. Never blocks the sign-out. */
export function clearHomeWidget() {
  try {
    androidHomeWidget()?.("");
  } catch {
    // The app refused the call: signing out matters more.
  }
}
