// Loads what the weekly notification is written from. Kept apart so the report engine is only fetched when it is on.
import { androidNotifications } from "./android-native.ts";
import { loadReportModel } from "./api.ts";
import { isSignedOut, recapOn, syncRecap } from "./reminders.ts";
import type { SampleTask } from "./samples.ts";

export async function refreshRecap(tasks: readonly SampleTask[], now: Date) {
  if (!androidNotifications()) return;
  // First, so that a switched-off recap or a hidden amount goes even when the report cannot be loaded.
  await syncRecap(null, now);
  if (!recapOn() || isSignedOut()) return;
  const [{ weeklyRecap }, model] = await Promise.all([import("./weekly-recap.ts"), loadReportModel()]);
  return syncRecap((at) => weeklyRecap(model, tasks, now, at), now);
}
