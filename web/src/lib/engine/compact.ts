// Compaction (docs/FIRESTORE-ARCHITECTURE.md, "Compaction"): collapses the rows of many batches into snapshot rows,
// one per distinct (business_key, h), each listing every original batch that carried it. Feeding the snapshot and
// the batches it did not cover to `fold` gives the same result as folding everything, because fold spreads each
// `seen` list back over its batches in `order`.
//
// History survives: a version's introducing batch is still named, per-batch import changes are recomputed from
// the expanded occurrences, and each row keeps its index inside every file it came from (`pos`), so the batch's rows
// come back in file order and report line ids do not change. Lost on purpose: a repeated identical row inside one
// file (it counts once per batch). A key repeated with different content in one file would
// make compaction change the current line, which is why such a file is rejected at import and by `fold`.
import { expandBatches, type FoldInput, type SnapshotRow } from "./fold.ts";

/**
 * Snapshot rows over the batches in `covered`. `input` may already hold an earlier snapshot: its `seen` lists are
 * expanded back to original batches, so a new snapshot names only original batches and never a snapshot. Every
 * earlier snapshot row must lie wholly inside `covered`, otherwise its rows would be lost.
 */
export function compact(input: FoldInput, covered: Iterable<string>): SnapshotRow[] {
  const cover = new Set(covered);
  const batches = expandBatches(input);
  const known = new Set(batches.map((batch) => batch.id));
  for (const id of cover) if (!known.has(id)) throw new Error(`cannot compact unknown batch ${id}`);
  for (const row of input.snapshot ?? []) {
    for (const id of row.seen) if (!cover.has(id)) throw new Error(`batch ${id} is in an earlier snapshot but not in the new one`);
  }
  const rows = new Map<string, SnapshotRow>();
  for (const batch of batches) {
    if (!cover.has(batch.id)) continue;
    for (const [index, row] of batch.rows.entries()) {
      const at = batch.pos[index];
      const id = `${row.business_key}\0${row.h}`;
      const entry = rows.get(id);
      if (!entry) rows.set(id, { ...row, seen: [batch.id], pos: [at] });
      else if (entry.seen[entry.seen.length - 1] !== batch.id) {
        entry.seen.push(batch.id);
        entry.pos.push(at);
      }
    }
  }
  return [...rows.values()];
}
