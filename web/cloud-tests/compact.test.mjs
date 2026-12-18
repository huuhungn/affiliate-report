import assert from "node:assert/strict";
import test from "node:test";
import { getDocFromServer, Timestamp } from "firebase/firestore";
import { adminList, client, device, mod, resetEmulators, stop } from "./harness.mjs";
const { compactAccount, commitCompaction, maintainAfterImport } = await import("../src/lib/cloud/compact.ts");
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

test("post-import maintenance reports failure without rejecting and clears the notice after retry", async () => {
  await resetEmulators();
  const c = await client("compact-maintenance");
  try {
    await seed(c);
    const serverIndex = c.store.serverIndex.bind(c.store);
    c.store.serverIndex = async () => { throw new Error("simulated offline maintenance"); };
    await assert.doesNotReject(maintainAfterImport(c.store, "A", device));
    assert.ok(mod.notices.getNotices().some((notice) => notice.id === "compaction:A"));
    c.store.serverIndex = serverIndex;
    await maintainAfterImport(c.store, "A", device);
    assert.ok(!mod.notices.getNotices().some((notice) => notice.id === "compaction:A"));
    assert.equal((await getDocFromServer(c.store.refs.shard("A_2026"))).data().batches["snapshot-A-b3"].state, "committed");
  } finally {
    await stop(c);
  }
});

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

test("maintenance fences abandoned pending snapshots whose boundary is no longer selected", async () => {
  await resetEmulators();
  const c = await client("compact-old-boundary");
  try {
    await seed(c);
    const shard = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    shard.batches["snapshot-A-obsolete"] = { ...shard.batches.b1, state: "pending", chunkCount: 0 };
    await setWhole(c.store.refs.shard("A_2026"), shard);
    await setWhole(c.store.refs.chunk("snapshot-A-obsolete~abc12345~000"), { ...encodeChunks([])[0], schema: 1, rowCount: 0, payload: "[]", batchId: "snapshot-A-obsolete", attemptId: "abc12345", index: 0 });
    assert.equal(await compactAccount(c.store, "A", device), true);
    const after = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    assert.equal(after.batches["snapshot-A-obsolete"], undefined);
    assert.equal((await getDocFromServer(c.store.refs.chunk("snapshot-A-obsolete~abc12345~000"))).exists(), false);
  } finally {
    await stop(c);
  }
});

test("maintenance finishes stale-attempt cleanup after the snapshot was committed", async () => {
  await resetEmulators();
  const c = await client("compact-stale-committed");
  try {
    const before = await seed(c);
    const plan = planCompaction(before.input, before.live, "A", Date.now());
    assert.equal(await compactAccount(c.store, "A", device), true);
    const shard = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    shard.batches[plan.id].staleAttempts = [{ attemptId: "old12345", plannedChunkCount: 1 }];
    await setWhole(c.store.refs.shard("A_2026"), shard);
    await setWhole(c.store.refs.chunk(`${plan.id}~old12345~000`), { ...encodeChunks(plan.rows)[0], batchId: plan.id, attemptId: "old12345", index: 0 });
    c.store.invalidate();
    assert.equal(await compactAccount(c.store, "A", device), false);
    assert.equal((await getDocFromServer(c.store.refs.chunk(`${plan.id}~old12345~000`))).exists(), false);
    assert.deepEqual((await getDocFromServer(c.store.refs.shard("A_2026"))).data().batches[plan.id].staleAttempts, []);
  } finally {
    await stop(c);
  }
});

test("historical imports compact again without replacing the only readable snapshot in place", async () => {
  await resetEmulators();
  const c = await client("compact-historical");
  try {
    const before = await seed(c);
    assert.equal(await compactAccount(c.store, "A", device), true);
    const shard = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    const row = before.input.batches[0].rows[0];
    for (let n = 1; n <= 3; n++) {
      const id = `late${n}`;
      shard.batches[id] = { ...before.live[0].entry, fileSha: id, order: 1 + n / 10 };
      await setWhole(c.store.refs.chunk(`${id}~abc12345~000`), { ...encodeChunks([row])[0], batchId: id, attemptId: "abc12345", index: 0 });
    }
    await setWhole(c.store.refs.shard("A_2026"), shard);
    const index = (await getDocFromServer(c.store.refs.index)).data();
    index.shards.A_2026++;
    await setWhole(c.store.refs.index, index);
    c.store.invalidate();
    assert.equal(await compactAccount(c.store, "A", device), true);
    await c.store.serverIndex();
    c.store.invalidate();
    const after = await c.store.loaded();
    assert.deepEqual(after.fold.current, before.fold.current);
    assert.equal(after.input.snapshot[0].seen.length, 6);
    assert.ok((await adminList(`users/${c.uid}/chunks`)).every((id) => id.startsWith("snapshot-A-late3~")));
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
    // Simulate a process stopping after the snapshot commit but before source chunk cleanup.
    const interrupted = (await getDocFromServer(c.store.refs.shard("A_2026"))).data();
    interrupted.batches.b1 = { ...interrupted.batches.b1, chunkCount: 1, plannedChunkCount: 1 };
    await setWhole(c.store.refs.shard("A_2026"), interrupted);
    c.store.invalidate();
    const revBeforeCleanup = (await getDocFromServer(c.store.refs.index)).data().shards.A_2026;
    await setWhole(c.store.refs.chunk("b1~abc12345~000"), { ...encodeChunks([before.input.batches[0].rows[0]])[0], batchId: "b1", attemptId: "abc12345", index: 0 });
    assert.equal(await compactAccount(c.store, "A", device), false);
    assert.equal((await getDocFromServer(c.store.refs.chunk("b1~abc12345~000"))).exists(), false);
    assert.equal((await getDocFromServer(c.store.refs.shard("A_2026"))).data().batches.b1.chunkCount, 0);
    assert.ok((await getDocFromServer(c.store.refs.index)).data().shards.A_2026 > revBeforeCleanup);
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
