// Idempotency and repair of the import protocol against the emulator: every transaction step is run twice, as the SDK
// does when a commit lands but its acknowledgement is lost.
import assert from "node:assert/strict";
import { getDocFromServer } from "firebase/firestore";
import test, { after, before } from "node:test";
import { adminList, client, device, fixture, mod, resetEmulators, stop } from "./harness.mjs";

const { importFile, undoBatch, claimStep, commitStep, undoStep } = mod.importer;
const { createAccount, saveTarget, copyPreviousTargets, listTargets, reconcileOutbox } = mod.commands;
const { chunkIds, shardIdFor } = mod.entries;
const { runTx, createBatch } = await import("../src/lib/cloud/write.ts");

const FILE = "affiliate_orders_e2e-sample.xlsx";
const input = (account, extra = {}) => ({ account, filename: FILE, bytes: fixture(FILE), device, ...extra });

let c;
before(async () => {
  await resetEmulators();
  c = await client("steps-a");
  await createAccount(c.store, { code: "STEPS", display_name: "Steps" });
});
after(async () => {
  await stop(c);
});

// Straight from the server: the pending step leaves the index alone, so the revision-keyed shard cache cannot see it.
const entryOf = async (batchId) => {
  const years = [new Date().getUTCFullYear() - 1, new Date().getUTCFullYear(), new Date().getUTCFullYear() + 1];
  for (const year of years) {
    const snap = await getDocFromServer(c.store.refs.shard(`STEPS_${year}`));
    if (snap.data()?.batches?.[batchId]) return snap.data().batches[batchId];
  }
  return undefined;
};
const chunksOf = async (batchId) => (await adminList(`users/${c.uid}/chunks`)).filter((id) => id.startsWith(`${batchId}~`));
const baseOf = (entry, attemptId) => ({
  fileSha: entry.fileSha,
  filename: entry.filename,
  rowCount: entry.rowCount,
  plannedChunkCount: entry.plannedChunkCount,
  chunkCount: 0,
  attemptId,
  spanFirst: entry.spanFirst,
  spanLast: entry.spanLast,
  stats: entry.stats,
  undoneAt: null,
  uploadedBy: entry.uploadedBy,
});

test("the pending step run twice leaves one pending entry and no stale list", async () => {
  const done = await importFile(c.store, input("STEPS"));
  const entry = await entryOf(done.batchId);
  const batchId = "pendingtwice";
  const clock = Date.now();
  const params = { account: "STEPS", batchId, attemptId: "att00001", clock, base: baseOf(entry, "att00001"), repair: false };
  const first = await runTx(c.store.db, (tx) => claimStep(tx, c.store, params));
  const again = await runTx(c.store.db, (tx) => claimStep(tx, c.store, params));
  assert.equal(first.entry, null);
  assert.equal(again.entry, null, "the second run must see its own write and do nothing");
  const pending = await entryOf(batchId);
  assert.equal(pending.state, "pending");
  assert.equal(pending.attemptId, "att00001");
  assert.deepEqual(pending.staleAttempts ?? [], [], "an attempt must never become its own stale predecessor");
});

test("the commit step run twice wins both times and keeps its own chunks", async () => {
  const done = await importFile(c.store, input("STEPS"));
  const entry = await entryOf(done.batchId);
  const step = () => runTx(c.store.db, (tx) => commitStep(tx, c.store, { shardId: shardIdFor("STEPS", entry.importedAt.toMillis()), batchId: done.batchId, attemptId: entry.attemptId, chunkCount: entry.chunkCount }));
  assert.equal((await step()).won, true);
  assert.equal((await step()).won, true);
  assert.deepEqual((await chunksOf(done.batchId)).sort(), chunkIds(done.batchId, entry.attemptId, entry.chunkCount).sort());
  const lost = await runTx(c.store.db, (tx) => commitStep(tx, c.store, { shardId: shardIdFor("STEPS", entry.importedAt.toMillis()), batchId: done.batchId, attemptId: "someoneelse", chunkCount: 1 }));
  assert.equal(lost.won, false);
});

test("the undo step run twice is one undo; a different identity is refused", async () => {
  const done = await importFile(c.store, input("STEPS"));
  const entry = await entryOf(done.batchId);
  const shardId = shardIdFor("STEPS", entry.importedAt.toMillis());
  const same = (e) => e.attemptId === entry.attemptId && e.fileSha === entry.fileSha;
  await runTx(c.store.db, (tx) => undoStep(tx, c.store, { shardId, batchId: done.batchId, same }));
  const again = await runTx(c.store.db, (tx) => undoStep(tx, c.store, { shardId, batchId: done.batchId, same }));
  assert.equal(again.attemptId, entry.attemptId);
  assert.equal((await entryOf(done.batchId)).state, "undone");
  await assert.rejects(runTx(c.store.db, (tx) => undoStep(tx, c.store, { shardId, batchId: done.batchId, same: () => false })), (e) => e.status === 409);
});

test("re-importing an undone file imports it again as a new batch attempt (as legacy does)", async () => {
  const batchId = (await importFile(c.store, input("STEPS", { now: () => Date.now() }))).batchId;
  await undoBatch(c.store, batchId);
  assert.equal((await entryOf(batchId)).state, "undone");
  const again = await importFile(c.store, input("STEPS"));
  assert.equal(again.duplicate, false);
  const entry = await entryOf(batchId);
  assert.equal(entry.state, "committed");
  assert.ok((await c.store.loaded()).live.some((item) => item.id === batchId));
  assert.deepEqual((await chunksOf(batchId)).sort(), chunkIds(batchId, entry.attemptId, entry.chunkCount).sort());
});

test("a committed batch whose chunks are gone is repaired by importing the file again, keeping its place", async () => {
  const batchId = (await importFile(c.store, input("STEPS"))).batchId;
  const before = await entryOf(batchId);
  // A second device: this one holds no cached copy of the chunks that are about to disappear.
  const other = await client("steps-b");
  const gone = createBatch(c.store.db);
  (await chunksOf(batchId)).forEach((id) => gone.delete(c.store.refs.chunk(id)));
  await gone.commit();
  const repaired = await importFile(other.store, input("STEPS"));
  assert.equal(repaired.duplicate, false);
  const after = await entryOf(batchId);
  assert.equal(after.state, "committed");
  assert.equal(after.order ?? after.importedAt.toMillis(), before.order ?? before.importedAt.toMillis(), "the repair keeps the batch's place in the history");
  assert.ok((await other.store.loaded()).live.some((item) => item.id === batchId));
  assert.deepEqual((await chunksOf(batchId)).sort(), chunkIds(batchId, after.attemptId, after.chunkCount).sort());
  await stop(other);
});

test("a batch stays in the shard that holds it when the clock crosses New Year", async () => {
  const done = await importFile(c.store, input("STEPS"));
  const entry = await entryOf(done.batchId);
  const held = shardIdFor("STEPS", entry.importedAt.toMillis());
  const nextYear = Date.UTC(new Date().getUTCFullYear() + 1, 0, 1, 0, 5);
  const claimed = await runTx(c.store.db, (tx) => claimStep(tx, c.store, { account: "STEPS", batchId: done.batchId, attemptId: "att00002", clock: nextYear, base: baseOf(entry, "att00002"), repair: false }));
  assert.equal(claimed.shardId, held);
  assert.equal(claimed.entry?.state, "committed");
});

test("an attempt pushed off the two-entry stale list is returned so its chunks get deleted", async () => {
  const done = await importFile(c.store, input("STEPS"));
  const entry = await entryOf(done.batchId);
  const batchId = "droppedlist";
  const claim = (attemptId) => runTx(c.store.db, (tx) => claimStep(tx, c.store, { account: "STEPS", batchId, attemptId, clock: Date.now(), base: baseOf(entry, attemptId), repair: false }));
  assert.deepEqual((await claim("att0000a")).dropped, []);
  assert.deepEqual((await claim("att0000b")).dropped, []);
  assert.deepEqual((await claim("att0000c")).dropped, []);
  const fourth = await claim("att0000d");
  assert.deepEqual(fourth.dropped.map((item) => item.attemptId), ["att0000a"]);
  assert.deepEqual((await entryOf(batchId)).staleAttempts.map((item) => item.attemptId), ["att0000b", "att0000c"]);
});

test("the target account ALL can be saved, listed and copied", async () => {
  await saveTarget(c.store, "ALL", "2026-11", 900);
  await saveTarget(c.store, "STEPS", "2026-11", 100);
  const copied = await copyPreviousTargets(c.store, "2026-12");
  assert.deepEqual(copied.copied.map((item) => item.account).sort(), ["ALL", "STEPS"]);
  const { items } = await listTargets(c.store, "2026-12", ["ALL", "STEPS"]);
  assert.deepEqual(items.map((item) => [item.account, item.daily_target_commission]).sort(), [["ALL", 900], ["STEPS", 100]]);
});

test("a settings write that never reached the server is reported after a restart; a matching one is not", async () => {
  const { getNotices, removeNotice } = mod.notices;
  const settings = await c.store.settings();
  assert.ok(settings.targets.ALL["2026-11"], "fixture: the earlier test wrote this target");
  c.store.journal.put({ id: "lostwrite", writes: [[["targets", "ALL", "2026-10"], { value: 5, at: 1 }]] });
  c.store.journal.put({ id: "okwrite", writes: [[["targets", "ALL", "2026-11"], { value: 900, at: settings.targets.ALL["2026-11"].at }]] });
  await reconcileOutbox(c.store);
  assert.ok(getNotices().some((n) => n.id === "settings:lostwrite"));
  assert.ok(!getNotices().some((n) => n.id === "settings:okwrite"));
  assert.deepEqual(c.store.journal.list(), []);
  removeNotice("settings:lostwrite");
});
