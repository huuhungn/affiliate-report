// Loads what the weekly notification is written from. Kept apart so the report engine is only fetched when it is on.
import { androidNotifications } from "./android-native.ts";
import { loadReportModel } from "./api.ts";
import { isSignedOut, recapOn, syncRecap } from "./reminders.ts";
import type { SampleTask } from "./samples.ts";

export async function refreshRecap(tasks: readonly SampleTask[], now: Date) {
  if (!androidNotifications()) return;
  if (!recapOn() || isSignedOut()) return syncRecap(null, now);
  const [{ weeklyRecap }, model] = await Promise.all([import("./weekly-recap.ts"), loadReportModel()]);
  return syncRecap((at) => weeklyRecap(model, tasks, now, at), now);
}
