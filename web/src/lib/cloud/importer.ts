// Write side of imports and undo (docs/FIRESTORE-ARCHITECTURE.md, "Import, retry, undo and cleanup"): pending, chunks
// and commit are separate steps so no transaction spans thousands of documents, and every step can be retried.
import { Timestamp, serverTimestamp } from "firebase/firestore";
import { CHUNK_SCHEMA, encodeInSlices } from "../engine/chunk.ts";
import { ValueError, FILENAME_REJECT_MESSAGE, type ColumnAlias, type ColumnAliases, type ColumnPlan, fileSha256, isValidExportFilename, parseExport } from "../engine/parser.ts";
import { assertNoCollisions, fold, toOrderRow, type OrderRow } from "../engine/fold.ts";
import { matchColumns, matchesFingerprint } from "./column-aliases.ts";
import { readExport } from "./read-export.ts";
import { batchPath, shardRevPath } from "./field-paths.ts";
import { MAX_FILENAME_BYTES, MAX_LABEL_CHARS, MAX_SHARD_BATCHES, SCHEMA, chunkId, chunkIds, neighbourShardIds, orderOf, shardIdFor, truncateUtf8, type Entry, type EntryStats, type ShardDoc } from "./entries.ts";
import { batchIdFor, newAttemptId } from "./ids.ts";
import { CloudError } from "./sample-model.ts";
import type { CloudStore, IndexDoc } from "./store.ts";
import { createBatch, runTx, setWhole, type Tx } from "./write.ts";

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_CHUNKS = 999; // the chunk id has three digits
const PARALLEL_CHUNKS = 4;
const DELETE_GROUP = 400;
// A write answers only once the server has it, so without a network it never does. This long with no answer gives up.
const STALL_MS = 60_000;

export interface Device {
  deviceId: string;
  label: string;
}

export interface ImportInput {
  account: string;
  filename: string;
  bytes: Uint8Array;
  device: Device;
  /** Header -> TikTok field pairs remembered for columns TikTok renamed; a file that already matches reads the same without them. */
  columnAliases?: ColumnAliases;
  /** Asked once, after the duplicate check, when required columns are missing; the matches the user confirmed, or null to cancel. */
  chooseColumns?: (plan: ColumnPlan) => Promise<ColumnAlias[] | null>;
  /** Tests pin these; the app takes a random attempt id, the machine clock and a minute of silence. */
  stallMs?: number;
  attemptId?: string;
  now?: () => number;
}

export interface ImportOutcome {
  duplicate: boolean;
  batchId: string;
  stats: EntryStats;
  rejectedRows: { row_number: number; reason: string }[];
  warnings: string[];
  /** The extra column matches the file was read with (none for a duplicate), and which of them the user confirmed now. */
  columnMatches: (ColumnAlias & { confirmed: boolean })[];
  /** The confirmed matches whose header means the same in any file: the ones worth remembering. */
  rememberable: ColumnAlias[];
}

/** Chunk and shard writes of other attempts or other devices may race; this is the one place that decides who won. */
function bumpIndex(tx: Tx, store: CloudStore, indexSnap: { exists(): boolean; data(): unknown }, shardId: string) {
  const index = indexSnap.data() as IndexDoc | undefined;
  // At least the time: after an erase the count restarts, and must never reach a number another device remembers.
  const rev = Math.max(index?.shards?.[shardId] ?? 0, Date.now()) + 1;
  if (indexSnap.exists()) tx.updateFields(store.refs.index, [[shardRevPath(shardId), rev]]);
  else tx.setWhole(store.refs.index, { schema: SCHEMA, shards: { [shardId]: rev }, settingsRev: 0 });
}

function putEntry(tx: Tx, store: CloudStore, shardSnap: { exists(): boolean }, shardId: string, batchId: string, entry: unknown) {
  if (shardSnap.exists()) tx.updateFields(store.refs.shard(shardId), [[batchPath(batchId), entry]]);
  else tx.setWhole(store.refs.shard(shardId), { schema: SCHEMA, batches: { [batchId]: entry } });
}

/** Clean-up only: an unanswered delete stays queued in the SDK and is sent later, so it is not waited for. */
async function deleteDocs(store: CloudStore, ids: string[], stallMs = STALL_MS) {
  for (let start = 0; start < ids.length; start += DELETE_GROUP) {
    const batch = createBatch(store.db);
    ids.slice(start, start + DELETE_GROUP).forEach((id) => batch.delete(store.refs.chunk(id)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([batch.commit(), new Promise<void>((resolve) => (timer = setTimeout(resolve, stallMs)))]).finally(() => clearTimeout(timer));
  }
}

/** Fails once no chunk has been answered for `stallMs`; the retry is a new attempt that cleans up this one's chunks. */
async function writeChunks(store: CloudStore, batchId: string, attemptId: string, chunks: { rowCount: number; payload: string }[], stallMs = STALL_MS) {
  let next = 0;
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let giveUp: (error: CloudError) => void = () => undefined;
  const silence = new Promise<never>((_, reject) => (giveUp = reject));
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      giveUp(new CloudError("Mất kết nối khi đang gửi tệp nên chưa nhập xong. Khi có mạng lại, hãy nhập lại tệp này.", 503));
    }, stallMs);
  };
  const worker = async () => {
    for (let i = next++; !stalled && i < chunks.length; i = next++) {
      const { rowCount, payload } = chunks[i];
      await setWhole(store.refs.chunk(chunkId(batchId, attemptId, i)), { schema: CHUNK_SCHEMA, batchId, attemptId, index: i, rowCount, payload });
      wait();
    }
  };
  wait();
  await Promise.race([Promise.all(Array.from({ length: Math.min(PARALLEL_CHUNKS, chunks.length) }, worker)), silence]).finally(() => clearTimeout(timer));
}

const orderDay = (row: OrderRow) => row.order_date?.slice(0, 10) ?? null;

export interface ClaimParams {
  account: string;
  batchId: string;
  attemptId: string;
  clock: number;
  base: Omit<Entry, "importedAt" | "staleAttempts" | "state">;
  /** The batch is committed but its chunks are gone: import it again to restore them, keeping its place in the history. */
  repair: boolean;
  /** A migrated batch keeps the time of its legacy import (and its replay order) instead of the server's clock. */
  stamp?: { importedAt: Timestamp; order: number };
}

export type Claim = { shardId: string; entry: Entry | null; dropped: { attemptId: string; plannedChunkCount: number }[] };

/** A pending entry that already has a place was imported before; a new one gets it at commit. */
const isPlaced = (entry: Entry) => entry.state !== "pending" || entry.order !== undefined;

/**
 * Step 1, pending: claims the batch id for this attempt (an earlier pending attempt becomes stale). The batch stays in the
 * shard that already holds it, also when the clock crossed New Year since (the neighbouring years are read too). Running it
 * again after its own write landed changes nothing: the SDK re-runs transactions that failed with `unavailable`.
 */
export async function claimStep(tx: Tx, store: CloudStore, p: ClaimParams): Promise<Claim> {
  const candidates = neighbourShardIds(p.account, p.clock);
  const snaps = await Promise.all(candidates.map((id) => tx.get(store.refs.shard(id))));
  const holder = candidates.findIndex((_, i) => (snaps[i].data() as ShardDoc | undefined)?.batches?.[p.batchId]);
  const at = holder >= 0 ? holder : candidates.indexOf(shardIdFor(p.account, p.clock));
  const shardId = candidates[at];
  const current = (snaps[at].data() as ShardDoc | undefined)?.batches?.[p.batchId];
  if (current?.attemptId === p.attemptId && (current.state === "pending" || current.state === "committed")) return { shardId, entry: null, dropped: [] }; // our own earlier run
  if (current?.state === "compacted" || (current?.state === "committed" && !p.repair)) return { shardId, entry: current, dropped: [] };
  // The rules refuse the write; say why before it. Undone entries count, and a batch that has its entry takes no room.
  if (!current && Object.keys((snaps[at].data() as ShardDoc | undefined)?.batches ?? {}).length >= MAX_SHARD_BATCHES) {
    throw new CloudError(`Tài khoản này đã đủ ${MAX_SHARD_BATCHES} lần nhập trong năm (tính cả lần đã hoàn tác), là giới hạn tối đa, nên chưa nhập thêm được.`, 409);
  }
  // An undone attempt's chunks are normally gone already; listing it covers a crash between the undo and its cleanup.
  const previous = current?.state === "pending" || current?.state === "committed" || current?.state === "undone" ? [...(current.staleAttempts ?? []), { attemptId: current.attemptId, plannedChunkCount: Math.max(current.plannedChunkCount, current.chunkCount) }] : [];
  // A batch that has had a place keeps it (repair, import again after undo, retry of either): a new place would make an
  // older export the newest, and its pending lines would replace settled ones.
  // Keeping the place must not cost the upload its undo, so it also records when this happened. A restore
  // records nothing of its own, but must not erase what an upload recorded.
  const keepOrder = current && isPlaced(current) ? { importedAt: current.importedAt, order: orderOf(current), ...(!p.stamp ? { reimportedAt: serverTimestamp() } : current.reimportedAt ? { reimportedAt: current.reimportedAt } : {}) } : p.stamp ?? { importedAt: serverTimestamp() };
  putEntry(tx, store, snaps[at], shardId, p.batchId, { ...p.base, ...keepOrder, staleAttempts: previous.slice(-2), state: "pending" });
  return { shardId, entry: null, dropped: previous.slice(0, -2) };
}

export type Commit = { won: true; stale: { attemptId: string; plannedChunkCount: number }[] } | { won: false };

/** Step 3, commit: only the attempt that still owns the pending entry wins; our own earlier commit counts as won. */
export async function commitStep(tx: Tx, store: CloudStore, p: { shardId: string; batchId: string; attemptId: string; chunkCount: number }): Promise<Commit> {
  const shardSnap = await tx.get(store.refs.shard(p.shardId));
  const indexSnap = await tx.get(store.refs.index);
  const current = (shardSnap.data() as ShardDoc | undefined)?.batches?.[p.batchId];
  if (!current || current.attemptId !== p.attemptId) return { won: false };
  if (current.state === "committed") return { won: true, stale: current.staleAttempts ?? [] };
  if (current.state !== "pending") return { won: false };
  const importedAt = current.importedAt as unknown as Timestamp;
  putEntry(tx, store, shardSnap, p.shardId, p.batchId, { ...current, state: "committed", chunkCount: p.chunkCount, order: current.order ?? importedAt.toMillis() });
  bumpIndex(tx, store, indexSnap, p.shardId);
  return { won: true, stale: current.staleAttempts ?? [] };
}

export async function importFile(store: CloudStore, input: ImportInput): Promise<ImportOutcome> {
  const { account, filename, bytes, device } = input;
  const now = input.now ?? Date.now;
  if (!isValidExportFilename(filename)) throw new CloudError(FILENAME_REJECT_MESSAGE);
  if (bytes.length > MAX_UPLOAD_BYTES) throw new CloudError(`Tệp vượt quá ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`, 413);
  const settings = await store.settings();
  if (!settings.accounts?.[account]) throw new CloudError("Không tìm thấy account.", 404);
  if (!settings.accounts[account].active) throw new CloudError("Account này đang ẩn, hãy bật lại trước khi nhập.");

  const fileSha = await fileSha256(bytes);
  const batchId = await batchIdFor(account, fileSha);
  const duplicate = (stats: EntryStats): ImportOutcome => ({ duplicate: true, batchId, stats, rejectedRows: [], warnings: [], columnMatches: [], rememberable: [] });
  const zero: EntryStats = { inserted: 0, updated: 0, unchanged: 0, rejected: 0 };

  // The network is needed from here on: a fresh index shows what other devices already imported.
  const index = await store.serverIndex();
  const shards = await store.readShards(index);
  const existing = [...shards].flatMap(([shardId, doc]) => (doc.batches?.[batchId] ? [{ shardId, entry: doc.batches[batchId] }] : []))[0];
  let repair: Entry | null = null; // a committed batch whose chunks are gone: the same file imports again to restore them
  if (existing?.entry.state === "compacted") return duplicate(existing.entry.stats ?? zero);
  if (existing?.entry.state === "committed") {
    const complete = (await store.loaded()).live.some((item) => item.id === batchId);
    if (complete) return duplicate(existing.entry.stats ?? zero);
    repair = existing.entry;
  }

  const unreadable = (error: unknown) => (error instanceof ValueError ? new CloudError(error.message) : error);
  // The sheet is read once: the plan comes from it, and so do the rows below.
  const table = await readExport(bytes).catch((error) => {
    throw unreadable(error);
  });
  const remembered = input.columnAliases;
  const matched = await matchColumns(table, remembered, input.chooseColumns);
  if (!matched) throw new CloudError("Đã huỷ ghép cột nên tệp này chưa được nhập.");
  const { plan, chosen: chosenMap } = matched;
  // A batch whose chunks are gone is rebuilt from the file, so it must be read the way its first import read it.
  const matchesSha = matchesFingerprint(plan.applied);
  if (repair && (repair.columnsSha ?? "") !== matchesSha) {
    throw new CloudError("Tệp này đã được nhập với cách ghép cột khác nên chưa khôi phục được. Hãy ghép cột giống lần nhập trước, hoặc bỏ cách ghép đã lưu nếu lần trước không dùng.", 409);
  }
  const parsed = await parseExport(table, account, remembered, chosenMap).catch((error) => {
    throw unreadable(error);
  });
  const accepted: OrderRow[] = [];
  const rejectedRows: ImportOutcome["rejectedRows"] = [];
  for (const row of parsed.rows) {
    if (row._rejected) rejectedRows.push(row._rejected as { row_number: number; reason: string });
    else accepted.push(toOrderRow(row));
  }
  if (!accepted.length) throw new CloudError("Tệp không có dòng hợp lệ nào để nhập.");
  try {
    assertNoCollisions(accepted);
  } catch (error) {
    throw error instanceof ValueError ? new CloudError(error.message) : error;
  }
  const chunks = await encodeInSlices(accepted);
  if (chunks.length > MAX_CHUNKS) throw new CloudError("Tệp quá lớn để lưu thành các phần dữ liệu.", 413);

  // What the import changes, measured against the batches the fold already holds; a new batch is the newest.
  const loaded = await store.loaded();
  const order = existing && isPlaced(existing.entry) ? orderOf(existing.entry) : Math.max(now(), ...loaded.input.batches.map((b) => b.order + 1));
  const change = fold({ batches: [...loaded.input.batches, { id: batchId, order, rows: accepted }], snapshot: loaded.input.snapshot }).changes.get(batchId)!;
  const stats: EntryStats = { inserted: change.inserted.lines, updated: change.updated.lines, unchanged: change.unchanged_lines, rejected: rejectedRows.length };
  const days = accepted.map(orderDay).filter((day): day is string => day !== null).sort();

  const attemptId = input.attemptId ?? newAttemptId();
  const clock = now();
  const base = {
    fileSha,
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
    ...(matchesSha ? { columnsSha: matchesSha } : {}),
  };

  const published = await publishBatch(store, { account, batchId, attemptId, clock, base, chunks, repair: repair !== null, stallMs: input.stallMs });
  if (published.duplicate) return duplicate(published.stats ?? zero);
  return {
    duplicate: false,
    batchId,
    stats,
    rejectedRows,
    warnings: parsed.warnings,
    columnMatches: matched.columnMatches,
    rememberable: matched.rememberable,
  };
}

export interface PublishInput {
  account: string;
  batchId: string;
  attemptId: string;
  clock: number;
  base: ClaimParams["base"];
  chunks: { rowCount: number; payload: string }[];
  repair: boolean;
  stamp?: ClaimParams["stamp"];
  stallMs?: number;
}

/** Steps 1 to 4 of an import (pending, chunks, commit, cleanup) for a batch whose rows are already encoded. */
export async function publishBatch(store: CloudStore, p: PublishInput): Promise<{ duplicate: true; stats: EntryStats | undefined } | { duplicate: false }> {
  const { account, batchId, attemptId, clock, base, chunks } = p;
  // Every step below may run twice: the SDK re-runs a transaction after `unavailable` even when the first commit landed,
  // and the re-run then sees its own write. So each step compares attempt ids instead of assuming a clean slate.

  // 1. Pending: claim the batch id for this attempt (an earlier pending attempt becomes stale). The batch stays in the
  // shard that already holds it, also when the clock crossed New Year since (the neighbouring years are read too).
  const claimed = await runTx(store.db, (tx) => claimStep(tx, store, { account, batchId, attemptId, clock, base, repair: p.repair, stamp: p.stamp }));
  if (claimed.entry) return { duplicate: true, stats: claimed.entry.stats };
  const { shardId } = claimed;
  const shardRef = store.refs.shard(shardId);
  // The oldest attempt fell off the two-entry list: nothing else knows its chunks any more.
  if (claimed.dropped.length) await deleteDocs(store, claimed.dropped.flatMap((item) => chunkIds(batchId, item.attemptId, item.plannedChunkCount)), p.stallMs);

  // 2. Chunks, outside any transaction; their ids belong to this attempt alone.
  await writeChunks(store, batchId, attemptId, chunks, p.stallMs);

  // 3. Commit, unless another attempt took the batch meanwhile.
  const committed = await runTx(store.db, (tx) => commitStep(tx, store, { shardId, batchId, attemptId, chunkCount: chunks.length }));

  if (!committed.won) {
    // 4a. The loser removes its own chunks and reports what the winner stored.
    await deleteDocs(store, chunkIds(batchId, attemptId, chunks.length));
    const winner = (await store.readShards(await store.serverIndex())).get(shardId)?.batches?.[batchId];
    if (winner && (winner.state === "committed" || winner.state === "compacted")) {
      store.invalidate();
      return { duplicate: true, stats: winner.stats };
    }
    throw new CloudError("Lần nhập bị gián đoạn bởi một thiết bị khác, hãy thử lại.", 409);
  }

  // 4b. The winner removes what its stale predecessors may have written (never its own attempt), then clears the list.
  // The import is committed: a connection lost from here on must not report it as failed. An undo removes what is left.
  const stale = committed.stale.filter((item) => item.attemptId !== attemptId);
  if (committed.stale.length) {
    await deleteDocs(store, stale.flatMap((item) => chunkIds(batchId, item.attemptId, item.plannedChunkCount)))
      .then(() => runTx(store.db, async (tx) => {
        const shardSnap = await tx.get(shardRef);
        const current = (shardSnap.data() as ShardDoc | undefined)?.batches?.[batchId];
        if (current?.attemptId === attemptId) tx.updateFields(shardRef, [[["batches", batchId, "staleAttempts"], []]]);
      }))
      .catch(() => undefined);
  }
  store.invalidate();
  await store.serverIndex().catch(() => undefined);
  return { duplicate: false };
}

const CHANGED_SINCE_PREVIEW = "Lần nhập này đã thay đổi kể từ lúc xem trước nên chưa hoàn tác gì. Hãy xem lại lịch sử nhập rồi thử lại.";

/** The undo transaction: a committed entry of the validated identity becomes undone; one this identity already undid stays so. */
export async function undoStep(tx: Tx, store: CloudStore, p: { shardId: string; batchId: string; same: (entry: Entry) => boolean }): Promise<Entry> {
  const shardRef = store.refs.shard(p.shardId);
  const shardSnap = await tx.get(shardRef);
  const indexSnap = await tx.get(store.refs.index);
  const current = (shardSnap.data() as ShardDoc | undefined)?.batches?.[p.batchId];
  if (current?.state === "undone" && p.same(current)) return current; // our own earlier run landed
  if (current?.state !== "committed" || !p.same(current)) throw new CloudError(CHANGED_SINCE_PREVIEW, 409);
  tx.updateFields(shardRef, [[batchPath(p.batchId), { ...current, state: "undone", undoneAt: serverTimestamp() }]]);
  bumpIndex(tx, store, indexSnap, p.shardId);
  return current;
}

/**
 * Marks a committed batch undone and deletes its chunks. Compacted batches cannot be undone. `expected` is the identity the
 * caller validated (the preview's file and attempt): a different entry under the same id is refused, never undone by mistake.
 * Safe to repeat: an entry this identity already undid counts as done, and its chunks are deleted again.
 */
export async function undoBatch(store: CloudStore, batchId: string, expected?: { fileSha: string; attemptId: string }): Promise<void> {
  const index = await store.serverIndex();
  const shards = await store.readShards(index);
  const found = [...shards].find(([, doc]) => doc.batches?.[batchId]);
  if (!found) throw new CloudError("Không tìm thấy lần nhập.", 404);
  const [shardId, doc] = found;
  const before = doc.batches![batchId];
  if (before.state === "compacted") throw new CloudError("Lần nhập này đã được gộp vào bản nén nên không hoàn tác được. Các lần nhập mới hơn vẫn hoàn tác bình thường.", 409);
  const same = (entry: Entry) => entry.attemptId === (expected?.attemptId ?? before.attemptId) && entry.fileSha === (expected?.fileSha ?? before.fileSha);
  if (before.state !== "committed" || !same(before)) throw new CloudError(CHANGED_SINCE_PREVIEW, 409);

  const entry = await runTx(store.db, (tx) => undoStep(tx, store, { shardId, batchId, same }));
  await deleteDocs(store, [
    ...chunkIds(batchId, entry.attemptId, entry.chunkCount),
    ...(entry.staleAttempts ?? []).flatMap((item) => chunkIds(batchId, item.attemptId, item.plannedChunkCount)),
  ]);
  store.invalidate();
  await store.serverIndex();
}
