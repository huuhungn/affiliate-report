import { compact } from "../engine/compact.ts";
import { expandBatches, type FoldInput, type SnapshotRow } from "../engine/fold.ts";
import { isSnapshotId, orderOf, type LiveEntry } from "./entries.ts";

export const COMPACTION_AGE_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_COMPACTION_SHARDS = 10;

export interface CompactionPlan {
  id: string;
  shardId: string;
  sources: LiveEntry[];
  rows: SnapshotRow[];
}

/** Select a complete old prefix of one account; never silently compact missing rows or partial snapshots. */
export function planCompaction(input: FoldInput, live: readonly LiveEntry[], account: string, now: number): CompactionPlan | null {
  const entries = live.filter((item) => item.account === account);
  const originals = entries.filter((item) => !isSnapshotId(item.id)).sort((a, b) => orderOf(a.entry) - orderOf(b.entry) || a.id.localeCompare(b.id));
  const old = originals.filter((item) => orderOf(item.entry) < now - COMPACTION_AGE_MS);
  if (old.filter((item) => item.entry.state === "committed").length < 3) return null;
  const covered = new Set(old.map((item) => item.id));
  const snapshots = entries.filter((item) => isSnapshotId(item.id) && item.entry.state === "committed");
  // Existing snapshots must be fully included, or a later compaction would discard their uncovered history.
  const accountIds = new Set(originals.map((item) => item.id));
  const snapshot = (input.snapshot ?? []).filter((row) => row.seen.some((id) => accountIds.has(id)));
  if (snapshot.some((row) => row.seen.some((id) => !covered.has(id)))) return null;
  const selected: FoldInput = { batches: input.batches.filter((batch) => covered.has(batch.id)), snapshot };
  const expanded = expandBatches(selected);
  if (old.some((item) => !expanded.some((batch) => batch.id === item.id && batch.rows.length > 0))) return null;
  const sources = [...old, ...snapshots];
  if (new Set(sources.map((item) => item.shardId)).size > MAX_COMPACTION_SHARDS) return null;
  const rows = compact(selected, covered);
  const occurrences = expanded.reduce((total, batch) => total + batch.rows.length, 0);
  if (occurrences <= 2 * rows.length) return null;
  const last = old[old.length - 1];
  return { id: `snapshot-${account}-${last.id}`, shardId: last.shardId, sources, rows };
}
