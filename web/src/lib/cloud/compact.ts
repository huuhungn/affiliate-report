import { getDocFromServer, Timestamp } from "firebase/firestore";
import { encodeInSlices } from "../engine/chunk.ts";
import { compactionNow, planCompaction, type CompactionPlan } from "./compaction-plan.ts";
import { batchPath, shardRevPath } from "./field-paths.ts";
import { chunkIds, liveEntries, orderOf, type Entry, type ShardDoc } from "./entries.ts";
import { newAttemptId } from "./ids.ts";
import { addNotice, removeNotice } from "./notices.ts";
import type { Device } from "./importer.ts";
import { CloudError } from "./sample-model.ts";
import type { CloudStore, IndexDoc } from "./store.ts";
import { createBatch, runTx, setWhole, type Tx } from "./write.ts";

const fingerprint = (entry: Entry) => JSON.stringify(entry);

/** Maintenance is best effort: an already committed import stays successful if compaction fails. */
export async function maintainAfterImport(store: CloudStore, account: string, device: Device): Promise<void> {
  const id = `compaction:${account}`;
  try {
    if (!store.signedIn()) return;
    await compactAccount(store, account, device);
    removeNotice(id);
  } catch {
    addNotice({ id, tone: "warning", text: "Tệp đã được nhập. Chưa tối ưu được dữ liệu cũ; ứng dụng sẽ thử lại sau lần nhập tiếp theo." });
  }
}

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

/** A verified live snapshot lets a later maintenance run finish cleanup interrupted after commit. */
async function finishCleanup(store: CloudStore, entries: ReturnType<typeof liveEntries>) {
  for (const item of entries) {
    const compacted = item.entry.state === "compacted";
    if (!compacted && !item.id.startsWith("snapshot-")) continue;
    const stale = item.entry.staleAttempts.filter((old) => old.attemptId !== item.entry.attemptId);
    const ids = [
      ...(compacted ? chunkIds(item.id, item.entry.attemptId, item.entry.chunkCount) : []),
      ...stale.flatMap((old) => chunkIds(item.id, old.attemptId, old.plannedChunkCount)),
    ];
    if (!ids.length) continue;
    await removeChunks(store, ids);
    await runTx(store.db, async (tx) => {
      const snap = await tx.get(store.refs.shard(item.shardId));
      const index = (await tx.get(store.refs.index)).data() as IndexDoc | undefined;
      const current = (snap.data() as ShardDoc | undefined)?.batches?.[item.id];
      if (current && index && fingerprint(current) === fingerprint(item.entry)) {
        tx.updateFields(store.refs.shard(item.shardId), [[batchPath(item.id), {
          ...current, staleAttempts: [], ...(compacted ? { chunkCount: 0, plannedChunkCount: 0 } : {}),
        }]]);
        tx.updateFields(store.refs.index, [[shardRevPath(item.shardId), (index.shards?.[item.shardId] ?? 0) + 1]]);
      }
    });
  }
  store.invalidate();
}

/** Fence expired snapshot attempts before deleting their chunks, including boundaries no longer selected. */
async function abandonSnapshots(store: CloudStore, shards: Map<string, ShardDoc>, account: string, keep: string | undefined, now: number) {
  for (const [shardId, shard] of shards) {
    if (shardId.slice(0, shardId.lastIndexOf("_")) !== account) continue;
    for (const [id, entry] of Object.entries(shard.batches ?? {})) {
      if (!id.startsWith("snapshot-") || id === keep) continue;
      if (entry.state !== "undone" && (entry.state !== "pending" || !entry.importedAt || now - entry.importedAt.toMillis() < 86400000)) continue;
      const retired = await runTx(store.db, async (tx) => {
        const snap = await tx.get(store.refs.shard(shardId));
        const current = (snap.data() as ShardDoc | undefined)?.batches?.[id];
        if (!current || fingerprint(current) !== fingerprint(entry)) return false;
        if (current.state === "pending") tx.updateFields(store.refs.shard(shardId), [[batchPath(id), { ...current, state: "undone", undoneAt: Timestamp.fromMillis(now) }]]);
        return true;
      });
      if (!retired) continue;
      await removeChunks(store, [
        ...chunkIds(id, entry.attemptId, Math.max(entry.chunkCount, entry.plannedChunkCount)),
        ...entry.staleAttempts.flatMap((old) => chunkIds(id, old.attemptId, old.plannedChunkCount)),
      ]);
      await runTx(store.db, async (tx) => {
        const snap = await tx.get(store.refs.shard(shardId));
        const index = (await tx.get(store.refs.index)).data() as IndexDoc | undefined;
        const fresh = snap.data() as ShardDoc | undefined;
        const current = fresh?.batches?.[id];
        if (!fresh || !index || current?.state !== "undone" || current.attemptId !== entry.attemptId) return;
        const batches = { ...fresh.batches };
        delete batches[id];
        tx.setWhole(store.refs.shard(shardId), { ...fresh, batches });
        tx.updateFields(store.refs.index, [[shardRevPath(shardId), (index.shards?.[shardId] ?? 0) + 1]]);
      });
    }
  }
}

/** Online maintenance only. No source chunk is deleted before an atomic snapshot commit. */
export async function compactAccount(store: CloudStore, account: string, device: Device, now = Date.now()): Promise<boolean> {
  const index = await store.serverIndex();
  const shards = await store.readShards(index);
  const loaded = await store.loaded();
  const live = liveEntries(shards);
  if (live.some((entry) => entry.account === account && !loaded.live.some((item) => item.id === entry.id && fingerprint(item.entry) === fingerprint(entry.entry)))) return false;
  const plan = planCompaction(loaded.input, live, account, compactionNow(shards, account, now));
  await abandonSnapshots(store, shards, account, plan?.id, now);
  if (!plan) {
    await finishCleanup(store, live.filter((item) => item.account === account));
    return false;
  }
  const chunks = await encodeInSlices(plan.rows);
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
  const cleanupIds = new Set([...plan.sources.map((source) => source.id), plan.id]);
  const fresh = new Map<string, ShardDoc>();
  for (const shardId of new Set([...plan.sources.map((source) => source.shardId), plan.shardId])) {
    const snap = await getDocFromServer(store.refs.shard(shardId));
    if (snap.exists()) fresh.set(shardId, snap.data() as ShardDoc);
  }
  await finishCleanup(store, liveEntries(fresh).filter((item) => cleanupIds.has(item.id)));
  return true;
}
