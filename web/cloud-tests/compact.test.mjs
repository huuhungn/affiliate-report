import assert from "node:assert/strict";
import test from "node:test";
import { getDocFromServer, Timestamp } from "firebase/firestore";
import { adminList, client, device, mod, resetEmulators, stop } from "./harness.mjs";
const { compactAccount, commitCompaction } = await import("../src/lib/cloud/compact.ts");
const { planCompaction } = await import("../src/lib/cloud/compaction-plan.ts");
const { setWhole, runTx } = await import("../src/lib/cloud/write.ts");
const { encodeChunks } = await import("../src/lib/engine/chunk.ts");
const { ORDER_COLUMNS } = await import("../src/lib/engine/fold.ts");

async function seed(c) {
  await mod.commands.createAccount(c.store, { code: "A", display_name: "A" });
  const row = { ...Object.fromEntries(ORDER_COLUMNS.map((key) => [key, null])), business_key: "A|1", h: "h", status: "settled", gmv: 100, units_sold: 1, units_refunded: 0, estimated_commission: 10 };
  const batches = {};
  for (let n = 1; n <= 3; n++) {
    const id = `b${n}`;
    batches[id] = { fileSha: id, filename: `${id}.xlsx`, importedAt: Timestamp.fromMillis(n), order: n, rowCount: 1, plannedChunkCount: 1, chunkCount: 1, attemptId: "abc12345", staleAttempts: [], spanFirst: null, spanLast: null, stats: { inserted: 1, updated: 0, unchanged: 0, rejected: 0 }, state: "committed", undoneAt: null, uploadedBy: device };
    await setWhole(c.store.refs.chunk(`${id}~abc12345~000`), { ...encodeChunks([row])[0], batchId: id, attemptId: "abc12345", index: 0 });
  }
  await setWhole(c.store.refs.shard("A_2026"), { schema: 1, batches });
  await setWhole(c.store.refs.index, { schema: 1, shards: { A_2026: 1 }, settingsRev: 0 });
  await c.store.serverIndex();
  c.store.invalidate();
  return c.store.loaded();
}

test("an interrupted pending snapshot is replaced and its stale chunks are removed", async () => {
  await resetEmulators();
  const c = await client("compact-resume");
  try {
    const before = await seed(c);
    const plan = planCompaction(before.input, before.live, "A", Date.now());
    const shard = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    shard.batches[plan.id] = { ...shard.batches.b3, state: "pending", attemptId: "old12345", chunkCount: 0 };
    await setWhole(c.store.refs.shard("A_2026"), shard);
    await setWhole(c.store.refs.chunk(`${plan.id}~old12345~000`), { ...encodeChunks(plan.rows)[0], batchId: plan.id, attemptId: "old12345", index: 0 });
    assert.equal(await compactAccount(c.store, "A", device), true);
    const final = (await getDocFromServer(c.store.refs.shard("A_2026"))).data().batches[plan.id];
    assert.deepEqual(final.staleAttempts, []);
    assert.deepEqual(await adminList(`users/${c.uid}/chunks`), [`${plan.id}~${final.attemptId}~000`]);
  } finally {
    await stop(c);
  }
});

test("compaction refuses a source changed after planning without changing any other source", async () => {
  await resetEmulators();
  const c = await client("compact-abort");
  try {
    const before = await seed(c);
    const plan = planCompaction(before.input, before.live, "A", Date.now());
    const shard = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    shard.batches[plan.id] = { ...shard.batches.b3, state: "pending", attemptId: "new12345", chunkCount: 0 };
    shard.batches.b1 = { ...shard.batches.b1, state: "undone" };
    await setWhole(c.store.refs.shard("A_2026"), shard);
    assert.equal(await runTx(c.store.db, (tx) => commitCompaction(tx, c.store, plan, "new12345", 1)), false);
    const after = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    assert.equal(after.batches.b2.state, "committed");
    assert.equal(after.batches[plan.id].state, "pending");
    assert.equal((await adminList(`users/${c.uid}/chunks`)).length, 3);
  } finally {
    await stop(c);
  }
});

test("compaction commits once under concurrency and preserves rows before deleting old chunks", async () => {
  await resetEmulators();
  const c = await client("compact-a");
  const other = await client("compact-b");
  try {
    const before = await seed(c);
    const plan = planCompaction(before.input, before.live, "A", Date.now());
    assert.ok(plan);
    await other.store.serverIndex();
    other.store.invalidate();
    const results = await Promise.all([compactAccount(c.store, "A", device), compactAccount(other.store, "A", device)]);
    assert.equal(results.filter(Boolean).length, 1);
    const shard = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    const snapshot = shard.batches[plan.id];
    assert.equal(snapshot.state, "committed");
    assert.ok(["b1", "b2", "b3"].every((id) => shard.batches[id].state === "compacted"));
    assert.equal(await runTx(c.store.db, (tx) => commitCompaction(tx, c.store, plan, snapshot.attemptId, snapshot.chunkCount)), true, "lost acknowledgement retry");
    const ids = await adminList(`users/${c.uid}/chunks`);
    assert.equal(ids.length, snapshot.chunkCount);
    assert.ok(ids.every((id) => id.startsWith(`${plan.id}~${snapshot.attemptId}~`)));
    await c.store.serverIndex();
    c.store.invalidate();
    const after = await c.store.loaded();
    assert.deepEqual(after.fold.current, before.fold.current);
    assert.equal(await compactAccount(c.store, "A", device), false);
    // A later snapshot consumes the first snapshot, never using its id as an original source.
    const nextShard = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    const row = before.input.batches[0].rows[0];
    for (let n = 4; n <= 6; n++) {
      const id = `b${n}`;
      nextShard.batches[id] = { ...before.live[0].entry, filename: `${id}.xlsx`, fileSha: id, order: n, importedAt: Timestamp.fromMillis(n) };
      await setWhole(c.store.refs.chunk(`${id}~abc12345~000`), { ...encodeChunks([row])[0], batchId: id, attemptId: "abc12345", index: 0 });
    }
    await setWhole(c.store.refs.shard("A_2026"), nextShard);
    await setWhole(c.store.refs.index, { schema: 1, shards: { A_2026: 3 }, settingsRev: 0 });
    await c.store.serverIndex();
    c.store.invalidate();
    const beforeSecond = await c.store.loaded();
    assert.equal(await compactAccount(c.store, "A", device), true);
    await c.store.serverIndex();
    c.store.invalidate();
    const afterSecond = await c.store.loaded();
    assert.deepEqual(afterSecond.fold.current, beforeSecond.fold.current);
    assert.deepEqual(afterSecond.input.snapshot[0].seen, ["b1", "b2", "b3", "b4", "b5", "b6"]);
    assert.ok((await adminList(`users/${c.uid}/chunks`)).every((id) => id.startsWith("snapshot-A-b6~")));
  } finally {
    await stop(other);
    await stop(c);
  }
});
