// Loads what the weekly notification is written from. Kept apart so the report engine is only fetched when it is on.
import { androidNotifications } from "./android-native.ts";
import { loadReportModel } from "./api.ts";
import { isSignedOut, recapOn, syncRecap } from "./reminders.ts";
import type { SampleTask } from "./samples.ts";

export async function refreshRecap(tasks: readonly SampleTask[] | null, now: Date, load = loadReportModel) {
  if (!androidNotifications()) return;
  // First, so that a switched-off recap or a hidden amount goes even when the report cannot be loaded.
  await syncRecap(null, now);
  // With no sample list there is nothing to write from; the clearing above has run.
  if (!tasks || !recapOn() || isSignedOut()) return;
  const [{ weeklyRecap }, model] = await Promise.all([import("./weekly-recap.ts"), load()]);
  // Loading can run past Sunday 20:00: planned with the earlier time, the alarm that just rang would ring again.
  const loaded = new Date();
  return syncRecap((at) => weeklyRecap(model, tasks, loaded, at), loaded);
}
