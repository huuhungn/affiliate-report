import { getDocFromServer, Timestamp } from "firebase/firestore";
import { encodeChunks } from "../engine/chunk.ts";
import { planCompaction, type CompactionPlan } from "./compaction-plan.ts";
import { batchPath, shardRevPath } from "./field-paths.ts";
import { chunkIds, liveEntries, orderOf, type Entry, type ShardDoc } from "./entries.ts";
import { newAttemptId } from "./ids.ts";
import type { Device } from "./importer.ts";
import { CloudError } from "./sample-model.ts";
import type { CloudStore, IndexDoc } from "./store.ts";
import { createBatch, runTx, setWhole, type Tx } from "./write.ts";

const fingerprint = (entry: Entry) => JSON.stringify(entry);

async function removeChunks(store: CloudStore, ids: string[]) {
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = createBatch(store.db);
    ids.slice(offset, offset + 100).forEach((id) => batch.delete(store.refs.chunk(id)));
    await batch.commit();
  }
}

/** Rechecks every source under the same transaction that publishes the snapshot. Retry after a lost acknowledgement is safe. */
export async function commitCompaction(tx: Tx, store: CloudStore, plan: CompactionPlan, attemptId: string, count: number): Promise<boolean> {
  const shardIds = [...new Set([...plan.sources.map((source) => source.shardId), plan.shardId])];
  const snaps = await Promise.all(shardIds.map((id) => tx.get(store.refs.shard(id))));
  const indexSnap = await tx.get(store.refs.index);
  const docs = new Map(shardIds.map((id, i) => [id, snaps[i].data() as ShardDoc | undefined]));
  const own = docs.get(plan.shardId)?.batches?.[plan.id];
  if (own?.attemptId === attemptId && own.state === "committed") return true;
  if (!own || own.attemptId !== attemptId || own.state !== "pending") return false;
  if (plan.sources.some((source) => fingerprint(docs.get(source.shardId)?.batches?.[source.id] as Entry) !== fingerprint(source.entry))) return false;
  const index = indexSnap.data() as IndexDoc | undefined;
  if (!indexSnap.exists()) throw new CloudError("Thiếu chỉ mục dữ liệu để nén.", 409);
  for (const source of plan.sources) {
    tx.updateFields(store.refs.shard(source.shardId), [[batchPath(source.id), { ...source.entry, state: "compacted" }]]);
  }
  tx.updateFields(store.refs.shard(plan.shardId), [[batchPath(plan.id), { ...own, state: "committed", chunkCount: count }]]);
  tx.updateFields(store.refs.index, shardIds.map((id) => [shardRevPath(id), (index?.shards?.[id] ?? 0) + 1] as const));
  return true;
}

/** Online maintenance only. No source chunk is deleted before an atomic snapshot commit. */
export async function compactAccount(store: CloudStore, account: string, device: Device, now = Date.now()): Promise<boolean> {
  const index = await store.serverIndex();
  const shards = await store.readShards(index);
  const loaded = await store.loaded();
  const live = liveEntries(shards);
  if (live.some((entry) => entry.account === account && !loaded.live.some((item) => item.id === entry.id && fingerprint(item.entry) === fingerprint(entry.entry)))) return false;
  const plan = planCompaction(loaded.input, live, account, now);
  if (!plan) return false;
  const chunks = encodeChunks(plan.rows);
  if (chunks.length > 999) return false;
  const attemptId = newAttemptId();
  const last = plan.sources.filter((source) => !source.id.startsWith("snapshot-")).at(-1)!;
  const claimed = await runTx(store.db, async (tx) => {
    const snap = await tx.get(store.refs.shard(plan.shardId));
    const doc = snap.data() as ShardDoc | undefined;
    const previous = doc?.batches?.[plan.id];
    if (previous?.attemptId === attemptId && previous.state === "pending") return true;
    if (previous?.state === "committed" || previous?.state === "compacted") return false;
    // Do not steal an in-flight compaction; an interrupted attempt can be retried after a day.
    if (previous?.state === "pending" && previous.importedAt && now - previous.importedAt.toMillis() < 86400000) return false;
    if (!snap.exists() || (!previous && Object.keys(doc?.batches ?? {}).length >= 900)) return false;
    const entry: Entry = {
      fileSha: "snapshot", filename: "Compacted history", importedAt: Timestamp.fromMillis(now), order: orderOf(last.entry),
      rowCount: plan.rows.length, plannedChunkCount: chunks.length, chunkCount: 0, attemptId,
      staleAttempts: previous ? [...previous.staleAttempts, { attemptId: previous.attemptId, plannedChunkCount: previous.plannedChunkCount }] : [],
      spanFirst: null, spanLast: null, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 },
      state: "pending", undoneAt: null, uploadedBy: device,
    };
    tx.updateFields(store.refs.shard(plan.shardId), [[batchPath(plan.id), entry]]);
    return true;
  });
  if (!claimed) return false;
  const ids = chunkIds(plan.id, attemptId, chunks.length);
  // Leave pending chunks on an uncertain transport failure: a later retry must not delete a possibly committed snapshot.
  for (let i = 0; i < chunks.length; i++) {
    await setWhole(store.refs.chunk(ids[i]), { ...chunks[i], batchId: plan.id, attemptId, index: i });
  }
  const won = await runTx(store.db, (tx) => commitCompaction(tx, store, plan, attemptId, chunks.length));
  if (!won) {
    await removeChunks(store, ids);
    return false;
  }
  store.invalidate();
  await removeChunks(store, plan.sources.flatMap((source) => chunkIds(source.id, source.entry.attemptId, source.entry.chunkCount)));
  const snap = await getDocFromServer(store.refs.shard(plan.shardId));
  const committed = (snap.data() as ShardDoc | undefined)?.batches?.[plan.id];
  if (committed?.attemptId === attemptId && committed.state === "committed") {
    await removeChunks(store, committed.staleAttempts.filter((old) => old.attemptId !== attemptId)
      .flatMap((old) => chunkIds(plan.id, old.attemptId, old.plannedChunkCount)));
    await runTx(store.db, async (tx) => {
      const fresh = await tx.get(store.refs.shard(plan.shardId));
      const current = (fresh.data() as ShardDoc | undefined)?.batches?.[plan.id];
      if (current?.attemptId === attemptId && current.state === "committed") {
        tx.updateFields(store.refs.shard(plan.shardId), [[batchPath(plan.id), { ...current, staleAttempts: [] }]]);
      }
    });
  }
  return true;
}
