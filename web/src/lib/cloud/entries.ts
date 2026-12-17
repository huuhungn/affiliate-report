// The manifest side of the cloud store as plain data: which batches are live, which chunk ids they own and the fold
// input they make. No Firestore SDK here, so it runs under `node --test`.
import type { ChunkRow } from "../engine/chunk.ts";
import { ORDER_COLUMNS, type FoldBatch, type FoldInput, type OrderRow, type SnapshotRow } from "../engine/fold.ts";
import type { BatchMeta } from "../engine/report-model.ts";

/** Schema of every document this build writes; a document with a higher one asks the user to update the app. */
export const SCHEMA = 1;

export type EntryState = "pending" | "committed" | "undone" | "compacted";

export interface EntryStats {
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
}

/** What a manifest Entry holds once read back; `importedAt` is a Firestore Timestamp (or any `{toMillis}`). */
export interface Entry {
  fileSha: string;
  filename: string;
  importedAt: { toMillis(): number } | null;
  order?: number;
  rowCount: number;
  plannedChunkCount: number;
  chunkCount: number;
  attemptId: string;
  staleAttempts: { attemptId: string; plannedChunkCount: number }[];
  spanFirst: string | null;
  spanLast: string | null;
  stats: EntryStats;
  state: EntryState;
  undoneAt: { toMillis(): number } | null;
  uploadedBy: { deviceId: string; label: string };
}

export interface ShardDoc {
  schema?: number;
  batches?: Record<string, Entry>;
}

export const MAX_FILENAME_BYTES = 120;
export const MAX_LABEL_CHARS = 40;
const SNAPSHOT_PREFIX = "snapshot-";

export class SchemaTooNew extends Error {
  constructor() {
    super("Dữ liệu trên đám mây được tạo bởi phiên bản mới hơn. Hãy cập nhật ứng dụng.");
  }
}

export function assertKnownSchema(doc: { schema?: number } | undefined) {
  if (doc && typeof doc.schema === "number" && doc.schema > SCHEMA) throw new SchemaTooNew();
}

/** `<account>_<yyyy>` where yyyy is the UTC year of the import. */
export const shardIdFor = (account: string, importedAtMs: number) => `${account}_${new Date(importedAtMs).getUTCFullYear()}`;

/** The account is everything before the last `_` (codes may contain `_` and `.`). */
export const accountOfShard = (shardId: string) => shardId.slice(0, shardId.lastIndexOf("_"));

export const chunkId = (batchId: string, attemptId: string, index: number) => `${batchId}~${attemptId}~${String(index).padStart(3, "0")}`;

export const chunkIds = (batchId: string, attemptId: string, count: number) => Array.from({ length: count }, (_, i) => chunkId(batchId, attemptId, i));

export const isSnapshotId = (batchId: string) => batchId.startsWith(SNAPSHOT_PREFIX);

/** Longest prefix of `text` within `maxBytes` UTF-8 bytes, never cutting a character. */
export function truncateUtf8(text: string, maxBytes: number): string {
  let bytes = 0;
  let out = "";
  for (const char of text) {
    const size = new TextEncoder().encode(char).length;
    if (bytes + size > maxBytes) break;
    bytes += size;
    out += char;
  }
  return out;
}

export const orderOf = (entry: Entry): number => entry.order ?? entry.importedAt?.toMillis() ?? 0;

export interface LiveEntry {
  id: string;
  shardId: string;
  account: string;
  entry: Entry;
}

/** Entries readers count: committed and compacted ones, oldest first. A pending or undone entry never reaches a report. */
export function liveEntries(shards: ReadonlyMap<string, ShardDoc>): LiveEntry[] {
  const live: LiveEntry[] = [];
  for (const [shardId, doc] of shards) {
    assertKnownSchema(doc);
    for (const [id, entry] of Object.entries(doc.batches ?? {})) {
      if (entry.state === "committed" || entry.state === "compacted") live.push({ id, shardId, account: accountOfShard(shardId), entry });
    }
  }
  return live.sort((a, b) => orderOf(a.entry) - orderOf(b.entry) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The chunk ids a live entry needs: none for a compacted batch (its rows are in the snapshot) or a superseded snapshot. */
export const neededChunkIds = ({ id, entry }: LiveEntry): string[] =>
  entry.state === "committed" ? chunkIds(id, entry.attemptId, entry.chunkCount) : [];

export interface Assembled {
  input: FoldInput;
  metas: BatchMeta[];
}

/** A plain chunk row is already an OrderRow; only a snapshot row carries `seen` and `pos`. */
const toOrderRow = (row: ChunkRow): OrderRow => ("seen" in row ? (Object.fromEntries(ORDER_COLUMNS.map((name) => [name, row[name]])) as unknown as OrderRow) : row);

/**
 * Fold input and manifest metas of the live entries. `rowsOf` returns the decoded rows of an entry's chunks; a batch it
 * cannot give (a missing chunk) is left out here and listed by the caller as "needs re-import".
 */
export function assemble(live: readonly LiveEntry[], rowsOf: (entry: LiveEntry) => ChunkRow[] | null): Assembled & { missing: LiveEntry[] } {
  const batches: FoldBatch[] = [];
  const snapshot: SnapshotRow[] = [];
  const metas: BatchMeta[] = [];
  const missing: LiveEntry[] = [];
  for (const item of live) {
    const { id, entry } = item;
    if (isSnapshotId(id)) {
      if (entry.state !== "committed") continue; // a superseded snapshot
      const rows = rowsOf(item);
      if (!rows) missing.push(item);
      else snapshot.push(...(rows as SnapshotRow[]));
      continue;
    }
    const order = orderOf(entry);
    const rows = entry.state === "committed" ? rowsOf(item) : undefined;
    if (rows === null) {
      missing.push(item);
      continue;
    }
    batches.push(rows ? { id, order, rows: rows.map(toOrderRow) } : { id, order });
    metas.push({ id, account: item.account, filename: entry.filename, order, stats: entry.stats, uploadedByLabel: entry.uploadedBy?.label ?? null });
  }
  // A compacted batch that had rows but appears in no snapshot row lost its rows: never a silent zero.
  const covered = new Set(snapshot.flatMap((row) => row.seen));
  const lost = new Set(live.filter(({ id, entry }) => entry.state === "compacted" && !isSnapshotId(id) && entry.rowCount > 0 && !covered.has(id)));
  if (lost.size) {
    missing.push(...lost);
    const ids = new Set([...lost].map((item) => item.id));
    return { input: { batches: batches.filter((b) => !ids.has(b.id)), ...(snapshot.length ? { snapshot } : {}) }, metas: metas.filter((m) => !ids.has(m.id)), missing };
  }
  return { input: snapshot.length ? { batches, snapshot } : { batches }, metas, missing };
}
