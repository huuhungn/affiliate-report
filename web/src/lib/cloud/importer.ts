// Write side of imports and undo (docs/FIRESTORE-ARCHITECTURE.md, "Import, retry, undo and cleanup"): pending, chunks
// and commit are separate steps so no transaction spans thousands of documents, and every step can be retried.
import { Timestamp, serverTimestamp } from "firebase/firestore";
import { CHUNK_SCHEMA, encodeChunks } from "../engine/chunk.ts";
import { ValueError, FILENAME_REJECT_MESSAGE, fileSha256, isValidExportFilename, readXlsx } from "../engine/parser.ts";
import { assertNoCollisions, fold, toOrderRow, type OrderRow } from "../engine/fold.ts";
import { batchPath, shardRevPath } from "./field-paths.ts";
import { MAX_FILENAME_BYTES, MAX_LABEL_CHARS, SCHEMA, chunkId, chunkIds, shardIdFor, truncateUtf8, type Entry, type EntryStats, type ShardDoc } from "./entries.ts";
import { batchIdFor, newAttemptId } from "./ids.ts";
import { CloudError } from "./sample-model.ts";
import type { CloudStore, IndexDoc } from "./store.ts";
import { createBatch, runTx, setWhole, type Tx } from "./write.ts";

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_CHUNKS = 999; // the chunk id has three digits
const PARALLEL_CHUNKS = 4;
const DELETE_GROUP = 400;

export interface Device {
  deviceId: string;
  label: string;
}

export interface ImportInput {
  account: string;
  filename: string;
  bytes: Uint8Array;
  device: Device;
  /** Tests pin these; the app takes a random attempt id and the machine clock. */
  attemptId?: string;
  now?: () => number;
}

export interface ImportOutcome {
  duplicate: boolean;
  batchId: string;
  stats: EntryStats;
  rejectedRows: { row_number: number; reason: string }[];
  warnings: string[];
}

/** Chunk and shard writes of other attempts or other devices may race; this is the one place that decides who won. */
function bumpIndex(tx: Tx, store: CloudStore, indexSnap: { exists(): boolean; data(): unknown }, shardId: string) {
  const index = indexSnap.data() as IndexDoc | undefined;
  const rev = (index?.shards?.[shardId] ?? 0) + 1;
  if (indexSnap.exists()) tx.updateFields(store.refs.index, [[shardRevPath(shardId), rev]]);
  else tx.setWhole(store.refs.index, { schema: SCHEMA, shards: { [shardId]: rev }, settingsRev: 0 });
}

function putEntry(tx: Tx, store: CloudStore, shardSnap: { exists(): boolean }, shardId: string, batchId: string, entry: unknown) {
  if (shardSnap.exists()) tx.updateFields(store.refs.shard(shardId), [[batchPath(batchId), entry]]);
  else tx.setWhole(store.refs.shard(shardId), { schema: SCHEMA, batches: { [batchId]: entry } });
}

async function deleteDocs(store: CloudStore, ids: string[]) {
  for (let start = 0; start < ids.length; start += DELETE_GROUP) {
    const batch = createBatch(store.db);
    ids.slice(start, start + DELETE_GROUP).forEach((id) => batch.delete(store.refs.chunk(id)));
    await batch.commit();
  }
}

async function writeChunks(store: CloudStore, batchId: string, attemptId: string, chunks: { rowCount: number; payload: string }[]) {
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < chunks.length; i = next++) {
      const { rowCount, payload } = chunks[i];
      await setWhole(store.refs.chunk(chunkId(batchId, attemptId, i)), { schema: CHUNK_SCHEMA, batchId, attemptId, index: i, rowCount, payload });
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_CHUNKS, chunks.length) }, worker));
}

const orderDay = (row: OrderRow) => row.order_date?.slice(0, 10) ?? null;

export async function importFile(store: CloudStore, input: ImportInput): Promise<ImportOutcome> {
  const { account, filename, bytes, device } = input;
  const now = input.now ?? Date.now;
  if (!isValidExportFilename(filename)) throw new CloudError(FILENAME_REJECT_MESSAGE);
  if (bytes.length > MAX_UPLOAD_BYTES) throw new CloudError(`File vượt quá ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`, 413);
  const settings = await store.settings();
  if (!settings.accounts?.[account]) throw new CloudError("Không tìm thấy account.", 404);
  if (!settings.accounts[account].active) throw new CloudError("Account này đang ẩn, hãy bật lại trước khi nhập.");

  const batchId = await batchIdFor(account, fileSha256(bytes));
  const duplicate = (stats: EntryStats): ImportOutcome => ({ duplicate: true, batchId, stats, rejectedRows: [], warnings: [] });
  const zero: EntryStats = { inserted: 0, updated: 0, unchanged: 0, rejected: 0 };

  // The network is needed from here on: a fresh index shows what other devices already imported.
  const index = await store.serverIndex();
  const shards = await store.readShards(index);
  const existing = [...shards].flatMap(([shardId, doc]) => (doc.batches?.[batchId] ? [{ shardId, entry: doc.batches[batchId] }] : []))[0];
  if (existing && (existing.entry.state === "committed" || existing.entry.state === "compacted")) return duplicate(existing.entry.stats ?? zero);

  const parsed = await readXlsx(bytes, account).catch((error) => {
    throw error instanceof ValueError ? new CloudError(error.message) : error;
  });
  const accepted: OrderRow[] = [];
  const rejectedRows: ImportOutcome["rejectedRows"] = [];
  for (const row of parsed.rows) {
    if (row._rejected) rejectedRows.push(row._rejected as { row_number: number; reason: string });
    else accepted.push(toOrderRow(row));
  }
  if (!accepted.length) throw new CloudError("File không có dòng hợp lệ nào để nhập.");
  try {
    assertNoCollisions(accepted);
  } catch (error) {
    throw error instanceof ValueError ? new CloudError(error.message) : error;
  }
  const chunks = encodeChunks(accepted);
  if (chunks.length > MAX_CHUNKS) throw new CloudError("File quá lớn để lưu thành các phần dữ liệu.", 413);

  // What the import changes, measured against the batches the fold already holds; the new batch is the newest.
  const loaded = await store.loaded();
  const newest = Math.max(now(), ...loaded.input.batches.map((b) => b.order + 1));
  const change = fold({ batches: [...loaded.input.batches, { id: batchId, order: newest, rows: accepted }], snapshot: loaded.input.snapshot }).changes.get(batchId)!;
  const stats: EntryStats = { inserted: change.inserted.lines, updated: change.updated.lines, unchanged: change.unchanged_lines, rejected: rejectedRows.length };
  const days = accepted.map(orderDay).filter((day): day is string => day !== null).sort();

  const attemptId = input.attemptId ?? newAttemptId();
  const shardId = existing?.shardId ?? shardIdFor(account, now());
  const shardRef = store.refs.shard(shardId);
  const base = {
    fileSha: fileSha256(bytes),
    filename: truncateUtf8(filename, MAX_FILENAME_BYTES),
    rowCount: accepted.length,
    plannedChunkCount: chunks.length,
    chunkCount: 0,
    attemptId,
    spanFirst: days[0] ?? null,
    spanLast: days.at(-1) ?? null,
    stats,
    undoneAt: null,
    uploadedBy: { deviceId: device.deviceId, label: truncateUtf8(device.label, MAX_LABEL_CHARS) },
  };

  // 1. Pending: claim the batch id for this attempt (an earlier pending attempt becomes stale).
  const claimed = await runTx(store.db, async (tx) => {
    const shardSnap = await tx.get(shardRef);
    const indexSnap = await tx.get(store.refs.index);
    const current = (shardSnap.data() as ShardDoc | undefined)?.batches?.[batchId];
    if (current && (current.state === "committed" || current.state === "compacted")) return current;
    const stale = current?.state === "pending" ? [...(current.staleAttempts ?? []), { attemptId: current.attemptId, plannedChunkCount: current.plannedChunkCount }].slice(-2) : [];
    putEntry(tx, store, shardSnap, shardId, batchId, { ...base, importedAt: serverTimestamp(), staleAttempts: stale, state: "pending" });
    bumpIndex(tx, store, indexSnap, shardId);
    return null;
  });
  if (claimed) return duplicate(claimed.stats ?? zero);

  // 2. Chunks, outside any transaction; their ids belong to this attempt alone.
  await writeChunks(store, batchId, attemptId, chunks);

  // 3. Commit, unless another attempt took the batch meanwhile.
  const committed = await runTx(store.db, async (tx) => {
    const shardSnap = await tx.get(shardRef);
    const indexSnap = await tx.get(store.refs.index);
    const current = (shardSnap.data() as ShardDoc | undefined)?.batches?.[batchId];
    if (!current || current.attemptId !== attemptId || current.state !== "pending") return { won: false as const, current };
    const importedAt = current.importedAt as unknown as Timestamp;
    putEntry(tx, store, shardSnap, shardId, batchId, { ...current, state: "committed", chunkCount: chunks.length, order: importedAt.toMillis() });
    bumpIndex(tx, store, indexSnap, shardId);
    return { won: true as const, stale: current.staleAttempts ?? [] };
  });

  if (!committed.won) {
    // 4a. The loser removes its own chunks and reports what the winner stored.
    await deleteDocs(store, chunkIds(batchId, attemptId, chunks.length));
    const winner = (await store.readShards(await store.serverIndex())).get(shardId)?.batches?.[batchId];
    if (winner && (winner.state === "committed" || winner.state === "compacted")) {
      store.invalidate();
      return duplicate(winner.stats ?? zero);
    }
    throw new CloudError("Lần nhập bị gián đoạn bởi một thiết bị khác, hãy thử lại.", 409);
  }

  // 4b. The winner removes what its stale predecessors may have written, then clears the list.
  if (committed.stale.length) {
    await deleteDocs(store, committed.stale.flatMap((item) => chunkIds(batchId, item.attemptId, item.plannedChunkCount)));
    await runTx(store.db, async (tx) => {
      const shardSnap = await tx.get(shardRef);
      const current = (shardSnap.data() as ShardDoc | undefined)?.batches?.[batchId];
      if (current?.attemptId === attemptId) tx.updateFields(shardRef, [[["batches", batchId, "staleAttempts"], []]]);
    });
  }
  store.invalidate();
  await store.serverIndex();
  return { duplicate: false, batchId, stats, rejectedRows, warnings: parsed.warnings };
}

/** Marks a committed batch undone and deletes its chunks. Compacted batches cannot be undone. */
export async function undoBatch(store: CloudStore, batchId: string): Promise<void> {
  const index = await store.serverIndex();
  const shards = await store.readShards(index);
  const found = [...shards].find(([, doc]) => doc.batches?.[batchId]);
  if (!found) throw new CloudError("Không tìm thấy lần nhập.", 404);
  const [shardId, doc] = found;
  const shardRef = store.refs.shard(shardId);
  const before = doc.batches![batchId];
  if (before.state === "compacted") throw new CloudError("Lần nhập này đã được gộp vào bản nén nên không hoàn tác được. Các lần nhập mới hơn vẫn hoàn tác bình thường.", 409);
  if (before.state !== "committed") throw new CloudError("Lần nhập này đã thay đổi kể từ lúc xem trước nên chưa hoàn tác gì. Hãy xem lại lịch sử nhập rồi thử lại.", 409);

  const entry = await runTx(store.db, async (tx) => {
    const shardSnap = await tx.get(shardRef);
    const indexSnap = await tx.get(store.refs.index);
    const current = (shardSnap.data() as ShardDoc | undefined)?.batches?.[batchId];
    if (current?.state !== "committed") throw new CloudError("Lần nhập này đã thay đổi kể từ lúc xem trước nên chưa hoàn tác gì. Hãy xem lại lịch sử nhập rồi thử lại.", 409);
    tx.updateFields(shardRef, [[batchPath(batchId), { ...current, state: "undone", undoneAt: serverTimestamp() }]]);
    bumpIndex(tx, store, indexSnap, shardId);
    return current as Entry;
  });
  await deleteDocs(store, [
    ...chunkIds(batchId, entry.attemptId, entry.chunkCount),
    ...(entry.staleAttempts ?? []).flatMap((item) => chunkIds(batchId, item.attemptId, item.plannedChunkCount)),
  ]);
  store.invalidate();
  await store.serverIndex();
}
