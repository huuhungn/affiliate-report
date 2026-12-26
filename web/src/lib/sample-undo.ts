// Taking back a step on the Samples page: what to send, and whether the sample is still as that step left it.
import type { SampleTask } from "./samples.ts";

export type SampleEdit = { before: SampleTask; after: SampleTask };
/** One saved step: an added sample has no `before`, a deleted one no `after`. */
export type SampleChange = SampleEdit | { before: null; after: SampleTask } | { before: SampleTask; after: null };

const FIELDS = ["account", "product_name", "deadline_at", "extended", "note", "status", "video_url", "posted_at"] as const;

const changedFields = ({ before, after }: SampleEdit) => FIELDS.filter((field) => before[field] !== after[field]);

export const hasChanges = (edit: SampleEdit) => changedFields(edit).length > 0;

/** Whether what this step set was changed again since, here or on another device: that edit is newer than the undo. */
export function changedSince(change: SampleChange, current: SampleTask | undefined): boolean {
  const { before, after } = change;
  if (!after || !current) return false;
  return (before ? changedFields({ before, after }) : FIELDS).some((field) => current[field] !== after[field]);
}

/** The fields an edit changed, as they were before it. */
export function undoFields(edit: SampleEdit) {
  const { before } = edit;
  const changed = new Set<string>(changedFields(edit));
  return {
    ...(changed.has("account") ? { account: before.account } : {}),
    ...(changed.has("product_name") ? { product_name: before.product_name } : {}),
    ...(changed.has("deadline_at") ? { deadline_at: before.deadline_at } : {}),
    ...(changed.has("extended") ? { extended: before.extended } : {}),
    ...(changed.has("note") ? { note: before.note ?? "" } : {}),
    ...(changed.has("status") ? { status: before.status } : {}),
    ...(changed.has("video_url") ? { video_url: before.video_url ?? "" } : {}),
    // A sample that goes back to unreturned loses its posting time with the status.
    ...(changed.has("posted_at") && before.posted_at ? { posted_at: before.posted_at } : {}),
  };
}
