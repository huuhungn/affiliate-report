import { compact } from "../engine/compact.ts";
import { expandBatches, type FoldInput, type SnapshotRow } from "../engine/fold.ts";
import { accountOfShard, isSnapshotId, orderOf, type LiveEntry, type ShardDoc } from "./entries.ts";

export const COMPACTION_AGE_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_COMPACTION_SHARDS = 10;

export interface CompactionPlan {
  id: string;
  shardId: string;
  sources: LiveEntry[];
  rows: SnapshotRow[];
}

// Compacting ends a batch's undo. A file uploaded again keeps its old place, so its age counts from that upload.
const ageFrom = ({ entry }: LiveEntry) => Math.max(orderOf(entry), (entry.state === "committed" && entry.reimportedAt?.toMillis()) || 0);

/**
 * "Now" for compaction: the device clock, but never past the account's newest import as the server stamped it, so a fast
 * clock cannot end the undo of recent files. Snapshots carry a device's time and do not count. Batches migrated from the
 * local app carry the old device's time too and do count: the bound is only as good as that clock was.
 */
export function compactionNow(shards: ReadonlyMap<string, ShardDoc>, account: string, deviceNow: number): number {
  let newest = 0;
  for (const [shardId, shard] of shards) {
    if (accountOfShard(shardId) !== account) continue;
    for (const [id, entry] of Object.entries(shard.batches ?? {})) {
      const again = entry.state === "committed" ? entry.reimportedAt?.toMillis() : 0;
      if (!isSnapshotId(id)) newest = Math.max(newest, entry.importedAt?.toMillis() ?? 0, again || 0);
    }
  }
  return Math.min(deviceNow, newest);
}

/** Select the old batches of one account; never silently compact missing rows or partial snapshots. */
export function planCompaction(input: FoldInput, live: readonly LiveEntry[], account: string, now: number): CompactionPlan | null {
  const entries = live.filter((item) => item.account === account);
  const originals = entries.filter((item) => !isSnapshotId(item.id)).sort((a, b) => orderOf(a.entry) - orderOf(b.entry) || a.id.localeCompare(b.id));
  const old = originals.filter((item) => ageFrom(item) < now - COMPACTION_AGE_MS);
  if (old.filter((item) => item.entry.state === "committed").length < 3) return null;
  const covered = new Set(old.map((item) => item.id));
  const snapshots = entries.filter((item) => isSnapshotId(item.id) && item.entry.state === "committed");
  // Existing snapshots must be fully included, or a later compaction would discard their uncovered history.
  const accountIds = new Set(originals.map((item) => item.id));
  const snapshot = (input.snapshot ?? []).filter((row) => row.seen.some((id) => accountIds.has(id)));
  if (snapshot.some((row) => row.seen.some((id) => !covered.has(id)))) return null;
  const selected: FoldInput = { batches: input.batches.filter((batch) => covered.has(batch.id)), snapshot };
  const expanded = expandBatches(selected);
  if (old.some((item) => !expanded.some((batch) => batch.id === item.id && batch.rows.length === item.entry.rowCount && batch.rows.length > 0))) return null;
  // Snapshots deduplicate identical rows within a file; keep those files intact for exact migration and backup replay.
  if (expanded.some((batch) => new Set(batch.rows.map((row) => `${row.business_key}\0${row.h}`)).size !== batch.rows.length)) return null;
  const sources = [...old, ...snapshots];
  if (new Set(sources.map((item) => item.shardId)).size > MAX_COMPACTION_SHARDS) {
    // Leave existing snapshots intact and compact a bounded group of new batches independently.
    const shardIds = new Set<string>();
    const segment = old.filter((item) => {
      if (item.entry.state !== "committed") return false;
      if (!shardIds.has(item.shardId) && shardIds.size === MAX_COMPACTION_SHARDS) return false;
      shardIds.add(item.shardId);
      return true;
    });
    const ids = new Set(segment.map((item) => item.id));
    return planCompaction({ batches: input.batches.filter((batch) => ids.has(batch.id)) }, segment, account, now);
  }
  const rows = compact(selected, covered);
  const occurrences = expanded.reduce((total, batch) => total + batch.rows.length, 0);
  if (occurrences <= 2 * rows.length) return null;
  const last = old[old.length - 1];
  const added = old.filter((item) => item.entry.state === "committed").at(-1)!;
  return { id: `snapshot-${account}-${added.id}`, shardId: last.shardId, sources, rows };
}
