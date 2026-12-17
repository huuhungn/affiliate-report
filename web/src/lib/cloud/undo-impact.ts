// What undoing one batch does to the lines, by folding the remaining batches again (the "newest remaining file wins"
// rule of the cloud fold) instead of guessing from version history: a line another batch still carries is not removed.
import { fold, type FoldInput, type FoldResult } from "../engine/fold.ts";

export interface UndoImpact {
  removedVersions: number;
  /** Lines only this batch carried: gone after the undo. */
  removedLines: number;
  /** Lines whose current row came from this batch and that another batch still carries: they show that other row again. */
  restoredLines: number;
}

export function undoImpact(before: FoldResult, input: FoldInput, batchId: string): UndoImpact {
  const introduced = before.introduced.get(batchId) ?? [];
  const mine = new Set(introduced.map((version) => version.row.business_key));
  const after = fold({ ...input, batches: input.batches.filter((batch) => batch.id !== batchId) });
  let removedLines = 0;
  let restoredLines = 0;
  for (const key of mine) {
    if (!after.history.has(key)) removedLines += 1;
    else if (before.history.get(key)?.find((version) => version.isCurrent)?.batchId === batchId) restoredLines += 1;
  }
  return { removedVersions: introduced.length, removedLines, restoredLines };
}
