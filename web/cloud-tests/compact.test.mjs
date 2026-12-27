import assert from "node:assert/strict";
import test from "node:test";
import { getDocFromServer, Timestamp } from "firebase/firestore";
import { adminList, client, device, fixture, mod, resetEmulators, stop } from "./harness.mjs";
const { compactAccount, commitCompaction, maintainAfterImport } = await import("../src/lib/cloud/compact.ts");
const { planCompaction } = await import("../src/lib/cloud/compaction-plan.ts");
const { setWhole, runTx, createBatch } = await import("../src/lib/cloud/write.ts");
const { encodeChunks } = await import("../src/lib/engine/chunk.ts");
const { ORDER_COLUMNS } = await import("../src/lib/engine/fold.ts");

async function seed(c, importedAt = (n) => n) {
  await mod.commands.createAccount(c.store, { code: "A", display_name: "A" });
  const row = { ...Object.fromEntries(ORDER_COLUMNS.map((key) => [key, null])), business_key: "A|1", h: "h", status: "settled", gmv: 100, units_sold: 1, units_refunded: 0, estimated_commission: 10 };
  const batches = {};
  for (let n = 1; n <= 3; n++) {
    const id = `b${n}`;
    batches[id] = { fileSha: id, filename: `${id}.xlsx`, importedAt: Timestamp.fromMillis(importedAt(n)), order: importedAt(n), rowCount: 1, plannedChunkCount: 1, chunkCount: 1, attemptId: "abc12345", staleAttempts: [], spanFirst: null, spanLast: null, stats: { inserted: 1, updated: 0, unchanged: 0, rejected: 0 }, state: "committed", undoneAt: null, uploadedBy: device };
    await setWhole(c.store.refs.chunk(`${id}~abc12345~000`), { ...encodeChunks([row])[0], batchId: id, attemptId: "abc12345", index: 0 });
  }
  // The upload that maintenance follows: compaction reads "now" from the account's newest import. Undone, so it holds no rows.
  batches.latest = { ...batches.b3, fileSha: "latest", filename: "latest.xlsx", importedAt: Timestamp.now(), order: Date.now(), plannedChunkCount: 0, chunkCount: 0, state: "undone", undoneAt: Timestamp.now() };
  await setWhole(c.store.refs.shard("A_2026"), { schema: 1, batches });
  await setWhole(c.store.refs.index, { schema: 1, shards: { A_2026: 1 }, settingsRev: 0 });
  await c.store.serverIndex();
  c.store.invalidate();
  return c.store.loaded();
}

test("a device clock that runs fast does not end the undo of recent files", async () => {
  await resetEmulators();
  const c = await client("compact-clock");
  try {
    const yesterday = Date.now() - 86400000;
    await seed(c, (n) => yesterday + n);
    assert.equal(await compactAccount(c.store, "A", device, Date.now() + 365 * 86400000), false);
    const batches = (await getDocFromServer(c.store.refs.shard("A_2026"))).data().batches;
    assert.deepEqual(["b1", "b2", "b3"].map((id) => batches[id].state), ["committed", "committed", "committed"]);
  } finally {
    await stop(c);
  }
});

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

const DAY = 24 * 60 * 60 * 1000;
const file = (name) => ({ account: "A", filename: name, bytes: fixture(name), device });
const SAMPLE = file("affiliate_orders_e2e-sample.xlsx");
const committedIn = async (c) => {
  const shards = await c.store.readShards(await c.store.serverIndex());
  return Object.fromEntries([...shards.values()].flatMap((doc) => Object.entries(doc.batches)));
};
const folded = async (c) => {
  await c.store.serverIndex();
  const { current, history, changes } = (await c.store.loaded()).fold;
  return { current, history, changes };
};

/**
 * Account A holds `SAMPLE` moved 200 days back, between three older and three newer copies of it that differ in one
 * line, so compaction of the copies has something to gain and undoing the sample has an older version to bring back.
 */
async function seedAroundOldImport(c) {
  await mod.commands.createAccount(c.store, { code: "A", display_name: "A" });
  const { batchId } = await mod.importer.importFile(c.store, SAMPLE);
  const rows = (await c.store.loaded()).input.batches[0].rows;
  const other = rows.map((row, at) => (at ? row : { ...row, h: "other", estimated_commission: row.estimated_commission + 1 }));
  const chunks = encodeChunks(other);
  const index = await c.store.serverIndex();
  const [shardId, shard] = [...(await c.store.readShards(index))][0];
  const then = Date.now() - 200 * DAY;
  const batches = { [batchId]: { ...shard.batches[batchId], importedAt: Timestamp.fromMillis(then), order: then } };
  for (const day of [-3, -2, -1, 1, 2, 3]) {
    const id = `copy${day}`;
    const order = then + day * DAY;
    batches[id] = { ...shard.batches[batchId], fileSha: id, filename: `${id}.xlsx`, importedAt: Timestamp.fromMillis(order), order, rowCount: other.length, plannedChunkCount: chunks.length, chunkCount: chunks.length, attemptId: "abc12345" };
    for (const [at, chunk] of chunks.entries()) await setWhole(c.store.refs.chunk(`${id}~abc12345~00${at}`), { ...chunk, batchId: id, attemptId: "abc12345", index: at });
  }
  await setWhole(c.store.refs.shard(shardId), { schema: 1, batches });
  await setWhole(c.store.refs.index, { ...index, shards: { ...index.shards, [shardId]: index.shards[shardId] + 1 } });
  c.store.invalidate();
  return batchId;
}

for (const reimportedFirst of [true, false]) {
  test(`an old file imported again survives a newer upload and can be undone ${reimportedFirst ? "before" : "after"} it`, async () => {
    await resetEmulators();
    const c = await client(`compact-reimport-${reimportedFirst}`);
    try {
      const old = await seedAroundOldImport(c);
      await mod.importer.undoBatch(c.store, old);
      const without = await folded(c);
      await mod.importer.importFile(c.store, SAMPLE);
      const withOld = await folded(c);
      const newer = (await mod.importer.importFile(c.store, file("affiliate_orders_e2e-ids.xlsx"))).batchId;
      assert.equal(await compactAccount(c.store, "A", device), true); // what the upload does next
      assert.equal((await committedIn(c))[old].state, "committed");
      const [first, second] = reimportedFirst ? [old, newer] : [newer, old];
      await mod.importer.undoBatch(c.store, first);
      if (!reimportedFirst) assert.deepEqual(await folded(c), withOld);
      await mod.importer.undoBatch(c.store, second);
      assert.deepEqual(await folded(c), without);
    } finally {
      await stop(c);
    }
  });
}

test("the undo window of an old file imported again holds across devices, accounts and interrupted uploads", async () => {
  await resetEmulators();
  const a = await client("compact-reimport-a");
  const b = await client("compact-reimport-b");
  try {
    const old = await seedAroundOldImport(a);
    await mod.commands.createAccount(a.store, { code: "B", display_name: "B" });
    await mod.importer.undoBatch(a.store, old);
    const without = await folded(a);
    // The re-import is interrupted after its claim; the retry runs on the other device.
    await b.store.ready;
    const entry = (await committedIn(b))[old];
    const base = { ...entry, attemptId: "lost-attempt", undoneAt: null };
    for (const key of ["state", "staleAttempts", "importedAt", "order"]) delete base[key];
    await runTx(a.store.db, (tx) => mod.importer.claimStep(tx, a.store, { account: "A", batchId: old, attemptId: "lost-attempt", clock: Date.now(), base, repair: false }));
    await mod.importer.importFile(b.store, SAMPLE);
    // Another upload stops after its claim, then a second account and the same one are uploaded to and compacted.
    await runTx(b.store.db, (tx) => mod.importer.claimStep(tx, b.store, { account: "A", batchId: "interrupted", attemptId: "lost-attempt", clock: Date.now(), base, repair: false }));
    await mod.importer.importFile(b.store, { ...SAMPLE, account: "B" });
    await compactAccount(b.store, "B", device);
    assert.equal(await compactAccount(b.store, "A", device), true);
    assert.equal((await committedIn(a))[old].state, "committed");
    const before = (await folded(a)).history;
    await mod.importer.undoBatch(a.store, old);
    const after = await folded(a);
    assert.notDeepEqual(after.history, before);
    assert.deepEqual([after.current.filter((row) => row.business_key.startsWith("A|")), after.changes.get("copy-1")], [without.current.filter((row) => row.business_key.startsWith("A|")), without.changes.get("copy-1")]);

  } finally {
    await stop(a);
    await stop(b);
  }
});

test("a restore that takes over an upload keeps the mark that protects its undo, and writes none of its own", async () => {
  await resetEmulators();
  const c = await client("compact-restore-mark");
  try {
    await mod.commands.createAccount(c.store, { code: "A", display_name: "A" });
    const { batchId } = await mod.importer.importFile(c.store, SAMPLE);
    const chunks = encodeChunks((await c.store.loaded()).input.batches[0].rows);
    const [shardId] = [...(await c.store.readShards(await c.store.serverIndex()))][0];
    const entry = async () => (await getDocFromServer(c.store.refs.shard(shardId))).data().batches[batchId];
    const bare = (current, attemptId) => {
      const base = { ...current, attemptId };
      for (const key of ["state", "staleAttempts", "importedAt", "order", "reimportedAt"]) delete base[key];
      return base;
    };
    // What a restore from a backup runs: the batch's own place as the stamp, and a base that knows no mark.
    const restore = async (attemptId, repair) => {
      const current = await entry();
      const stamp = { importedAt: current.importedAt, order: current.order ?? current.importedAt.toMillis() };
      await mod.importer.publishBatch(c.store, { account: "A", batchId, attemptId, clock: Date.now(), base: bare(current, attemptId), chunks, repair, stamp });
      return entry();
    };
    const loseChunk = async () => {
      const current = await entry();
      const batch = createBatch(c.store.db);
      batch.delete(c.store.refs.chunk(mod.entries.chunkIds(batchId, current.attemptId, current.chunkCount)[0]));
      await batch.commit();
    };

    await loseChunk();
    assert.equal((await restore("repair01", true)).reimportedAt, undefined);

    await mod.importer.undoBatch(c.store, batchId);
    await mod.importer.importFile(c.store, SAMPLE);
    const marked = (await entry()).reimportedAt;
    assert.ok(marked);
    await loseChunk();
    const repaired = await restore("repair02", true);
    assert.equal(repaired.state, "committed");
    assert.deepEqual(repaired.reimportedAt, marked);

    await mod.importer.undoBatch(c.store, batchId);
    const base = bare(await entry(), "lost-attempt");
    await runTx(c.store.db, (tx) => mod.importer.claimStep(tx, c.store, { account: "A", batchId, attemptId: "lost-attempt", clock: Date.now(), base: { ...base, undoneAt: null }, repair: false }));
    const pending = await entry();
    assert.equal(pending.state, "pending");
    assert.ok(pending.reimportedAt);
    const restored = await restore("restore3", false);
    assert.equal(restored.state, "committed");
    assert.deepEqual(restored.reimportedAt, pending.reimportedAt);
  } finally {
    await stop(c);
  }
});
