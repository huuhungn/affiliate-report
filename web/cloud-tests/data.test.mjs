import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { adminList, client, device, fixture, mod, resetEmulators, stop } from "./harness.mjs";
import { importReceipt } from "../src/lib/import-receipt.ts";

const { importFile, undoBatch } = mod.importer;
const { createAccount, saveTarget, listTargets, updateAccount } = mod.commands;
const { chunkIds } = mod.entries;

const clients = [];
const open = async (name) => {
  const c = await client(name);
  clients.push(c);
  return c;
};

before(async () => {
  await resetEmulators();
});
after(async () => {
  for (const c of clients) await stop(c);
});

/** What the engine alone makes of a file: the rows a correct import must read back. */
async function engineRows(name, account) {
  const parsed = await mod.parser.readXlsx(fixture(name), account);
  const rows = parsed.rows.filter((row) => !row._rejected).map(mod.fold.toOrderRow);
  return mod.fold.fold({ batches: [{ id: "reference", order: 1, rows }] }).current;
}

const plain = (rows) => JSON.parse(JSON.stringify(rows));
const batchEntry = async (c, batchId) => {
  const shards = await c.store.readShards(await c.store.serverIndex());
  return [...shards.values()].map((doc) => doc.batches?.[batchId]).find(Boolean);
};

test("an import reads back as the engine computed it, on the importing and on a second client", async () => {
  const a = await open("data-a");
  await createAccount(a.store, { code: "SARAH.REIGN", display_name: "Sarah Reign" });
  const outcome = await importFile(a.store, { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-sample.xlsx", bytes: fixture("affiliate_orders_e2e-sample.xlsx"), device });
  assert.equal(outcome.duplicate, false);
  const expected = plain(await engineRows("affiliate_orders_e2e-sample.xlsx", "SARAH.REIGN"));
  assert.ok(expected.length > 0);
  assert.deepEqual(plain((await a.store.loaded()).fold.current), expected);

  const b = await open("data-b");
  await b.store.ready;
  assert.deepEqual(plain((await b.store.loaded()).fold.current), expected);
});

test("the same file twice is one batch and one set of chunks", async () => {
  const a = clients[0];
  const again = await importFile(a.store, { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-sample.xlsx", bytes: fixture("affiliate_orders_e2e-sample.xlsx"), device });
  assert.equal(again.duplicate, true);
  const entry = await batchEntry(a, again.batchId);
  assert.equal(entry.state, "committed");
  assert.deepEqual((await adminList(`users/${a.uid}/chunks`)).sort(), chunkIds(again.batchId, entry.attemptId, entry.chunkCount).sort());
});

test("the upload receipt of a real import counts its orders and commission from the loaded fold", async () => {
  const a = clients[0];
  const { fold } = await a.store.loaded();
  const [batchId] = fold.introduced.keys();
  const rows = await engineRows("affiliate_orders_e2e-sample.xlsx", "SARAH.REIGN");
  const receipt = importReceipt(fold.history, new Set([batchId]), "0000-01-01", "9999-12-31");
  assert.equal(receipt.changedLines, rows.length);
  assert.equal(receipt.newOrders, new Set(rows.map((row) => row.order_id)).size);
  assert.equal(receipt.commissionChange, fold.changes.get(batchId).inserted.actual_commission);
  assert.equal(receipt.recordDay, null);
});

test("two clients importing the same file at once leave exactly the committed attempt's chunks", async () => {
  const a = clients[0];
  await createAccount(a.store, { code: "RACE", display_name: "Race" });
  const b = await open("data-race");
  await b.store.ready;
  await b.store.settings();
  const input = (attemptId) => ({ account: "RACE", filename: "affiliate_orders_e2e-hours.xlsx", bytes: fixture("affiliate_orders_e2e-hours.xlsx"), device, attemptId });
  const settled = await Promise.allSettled([importFile(a.store, input("aaaaaaaa")), importFile(b.store, input("bbbbbbbb"))]);
  const fulfilled = settled.filter((r) => r.status === "fulfilled").map((r) => r.value);
  assert.ok(fulfilled.some((r) => !r.duplicate), "one attempt must win");
  for (const r of settled) if (r.status === "rejected") assert.equal(r.reason.status, 409, "the only acceptable failure is the retry-me conflict");

  const batchId = fulfilled[0].batchId;
  const entry = await batchEntry(a, batchId);
  assert.equal(entry.state, "committed");
  const racing = (await adminList(`users/${a.uid}/chunks`)).filter((id) => id.startsWith(`${batchId}~`));
  assert.deepEqual(racing.sort(), chunkIds(batchId, entry.attemptId, entry.chunkCount).sort());
});

test("undo propagates to a second client and removes the chunks", async () => {
  const a = clients[0];
  const b = clients.at(-1);
  const batchId = (await importFile(a.store, { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-sample.xlsx", bytes: fixture("affiliate_orders_e2e-sample.xlsx"), device })).batchId;
  const before = (await b.store.loaded()).fold.current.length;
  assert.ok(before > 0);
  await undoBatch(a.store, batchId);
  await b.store.serverIndex();
  b.store.invalidate();
  const after = (await b.store.loaded()).fold.current.filter((row) => row.account === "SARAH.REIGN").length;
  assert.equal(after, 0);
  assert.deepEqual((await adminList(`users/${a.uid}/chunks`)).filter((id) => id.startsWith(`${batchId}~`)), []);
});

// The place in the history decides which file wins: an older export imported again must not become the newest.
test("an undone file imported again keeps its place in the history", async () => {
  const a = clients[0];
  const input = { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-sample.xlsx", bytes: fixture("affiliate_orders_e2e-sample.xlsx"), device };
  const first = await importFile(a.store, input);
  const placed = await batchEntry(a, first.batchId);
  await undoBatch(a.store, first.batchId);
  await importFile(a.store, input);
  const again = await batchEntry(a, first.batchId);
  assert.equal(again.state, "committed");
  assert.equal(again.order, placed.order);
  assert.equal(again.importedAt.toMillis(), placed.importedAt.toMillis());
  // A retry after a failed attempt finds a pending entry that still carries the place.
  await undoBatch(a.store, first.batchId);
  const shards = await a.store.readShards(await a.store.serverIndex());
  const [, doc] = [...shards].find(([, item]) => item.batches?.[first.batchId]);
  const base = { ...doc.batches[first.batchId] };
  for (const key of ["state", "staleAttempts", "importedAt", "order"]) delete base[key];
  const { runTx } = await import("../src/lib/cloud/write.ts");
  for (const attempt of ["lost-attempt", "second-attempt"]) {
    await runTx(a.store.db, (tx) => mod.importer.claimStep(tx, a.store, { account: "SARAH.REIGN", batchId: first.batchId, attemptId: attempt, clock: Date.now(), base: { ...base, attemptId: attempt }, repair: false }));
  }
  a.store.invalidate();
  assert.equal((await batchEntry(a, first.batchId)).order, placed.order);
  await importFile(a.store, input);
  assert.equal((await batchEntry(a, first.batchId)).order, placed.order);
});

test("the account id SARAH.REIGN survives targets and renames (dots are never a field path)", async () => {
  const a = clients[0];
  await saveTarget(a.store, "SARAH.REIGN", "2026-12", 1234);
  await updateAccount(a.store, "SARAH.REIGN", { display_name: "Sarah R." });
  const settings = await a.store.settings();
  assert.equal(settings.accounts["SARAH.REIGN"].displayName, "Sarah R.");
  const { items } = await listTargets(a.store, "2026-12", ["SARAH.REIGN"]);
  assert.deepEqual(items, [{ account: "SARAH.REIGN", month: "2026-12", daily_target_commission: 1234 }]);
});

test("an unchanged re-read costs no chunk reads", async () => {
  const a = clients[0];
  await a.store.loaded();
  const { meter } = await import("../src/lib/cloud/meter.ts");
  meter.reset();
  a.store.invalidate();
  await a.store.loaded();
  assert.equal(meter.reads.chunk, 0, JSON.stringify(meter.reads));
  assert.ok(meter.total <= 40, JSON.stringify(meter.reads));
});

test("a spent daily quota keeps the cached report and a banner, then lifts at the reset", async () => {
  const a = clients[0];
  const expected = plain((await a.store.loaded()).fold.current);
  a.store["fail"]({ code: "resource-exhausted" }); // what a listener or read reports when Spark's daily quota is gone
  assert.equal(a.store.quotaSpent(), true);
  assert.match(mod.notices.getNotices().find((n) => n.id === "quota")?.text ?? "", /hạn mức làm mới lúc (14|15):00 giờ Việt Nam/);
  a.store.invalidate();
  assert.deepEqual(plain((await a.store.loaded()).fold.current), expected, "cached shards and chunks still render");
  const reset = mod.store.quotaResetAt(Date.now());
  assert.equal(a.store.quotaLifted(reset - 1), false);
  assert.equal(a.store.quotaLifted(reset), true);
  mod.notices.removeNotice("quota");
});

test("a removed KPI is gone for every client, and removing it again changes nothing", async () => {
  const a = clients[0];
  await saveTarget(a.store, "ALL", "2026-10", 1_000_000);
  assert.equal((await listTargets(a.store, "2026-10")).count, 1);
  assert.deepEqual(await mod.commands.deleteTarget(a.store, "all", "2026-10"), { deleted: true });
  assert.equal((await listTargets(a.store, "2026-10")).count, 0);
  assert.deepEqual(await mod.commands.deleteTarget(a.store, "ALL", "2026-10"), { deleted: false });
});

// A write waits for the server's answer for ever, so an import whose connection drops never ended.
test("an import whose connection drops while sending ends with an error, and the retry completes it", async () => {
  const { disableNetwork, enableNetwork } = await import("firebase/firestore");
  const c = await open("data-drop");
  await c.store.ready;
  let calls = 0;
  // The clock is read a second time right before the upload starts.
  const now = () => {
    if (++calls === 2) void disableNetwork(c.cloud.db);
    return Date.now();
  };
  const input = { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-hours.xlsx", bytes: fixture("affiliate_orders_e2e-hours.xlsx"), device };
  const outcome = importFile(c.store, { ...input, now, stallMs: 1000 }).then(() => "done", (error) => error.message);
  const result = await Promise.race([outcome, new Promise((resolve) => setTimeout(() => resolve("still waiting"), 10_000))]);
  await enableNetwork(c.cloud.db);
  await outcome;
  assert.match(result, /Mất kết nối/);
  assert.equal((await importFile(c.store, input)).duplicate, false);
});

const oneOrderExport = async (orderId, commission) => {
  const { default: writeXlsxFile } = await import("write-excel-file/universal-single-thread");
  const { EXPECTED_HEADERS } = await import("../src/lib/engine/parser.ts");
  const cells = { "ID đơn hàng": orderId, "ID SKU": "900002", "Trạng thái quyết toán đơn hàng": "Đang chờ", "Hoa hồng tiêu chuẩn ước tính": commission, "Ngày đặt hàng": "01/03/2026 08:00:00" };
  const sheet = [EXPECTED_HEADERS, EXPECTED_HEADERS.map((header) => cells[header] ?? "")].map((line) => line.map((value) => ({ value, type: String })));
  return new Uint8Array(await (await writeXlsxFile(sheet).toBlob()).arrayBuffer());
};

// The retry of a failed re-import keeps the old place, so its stats must not be measured as if it were the newest batch.
test("a retried re-import of an undone file does not count lines a newer import still wins", async () => {
  const a = await open("data-retry");
  await a.store.ready;
  const older = { account: "SARAH.REIGN", filename: "affiliate_orders_1.xlsx", bytes: await oneOrderExport("900001", "100"), device };
  const first = await importFile(a.store, older);
  assert.deepEqual((await importFile(a.store, { ...older, filename: "affiliate_orders_2.xlsx", bytes: await oneOrderExport("900001", "200") })).stats, { inserted: 0, updated: 1, unchanged: 0, rejected: 0 });
  await undoBatch(a.store, first.batchId);
  const shards = await a.store.readShards(await a.store.serverIndex());
  const [, doc] = [...shards].find(([, item]) => item.batches?.[first.batchId]);
  const base = { ...doc.batches[first.batchId], attemptId: "lost-attempt" };
  for (const key of ["state", "staleAttempts", "importedAt", "order"]) delete base[key];
  const { runTx } = await import("../src/lib/cloud/write.ts");
  await runTx(a.store.db, (tx) => mod.importer.claimStep(tx, a.store, { account: "SARAH.REIGN", batchId: first.batchId, attemptId: "lost-attempt", clock: Date.now(), base, repair: false }));
  // A client with no cached shard reads the pending entry: a claim does not move the index revision.
  const retry = await open("data-retry-2");
  await retry.store.ready;
  assert.equal((await batchEntry(retry, first.batchId)).state, "pending");
  assert.equal((await importFile(retry.store, older)).stats.updated, 0);
});

test("a connection lost right after the commit does not turn a saved import into a failed one", async () => {
  const c = await open("data-cleanup");
  await c.store.ready;
  const real = c.store.serverIndex.bind(c.store);
  let calls = 0;
  // The second read of the index is the one after the commit.
  c.store.serverIndex = async () => {
    if (++calls === 2) throw Object.assign(new Error("offline"), { code: "unavailable" });
    return real();
  };
  const input = { account: "SARAH.REIGN", filename: "affiliate_orders_3.xlsx", bytes: await oneOrderExport("900003", "100"), device };
  assert.equal((await importFile(c.store, input)).duplicate, false);
  assert.equal(calls, 2);
});
