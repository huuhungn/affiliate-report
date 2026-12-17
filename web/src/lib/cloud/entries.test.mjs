import assert from "node:assert/strict";
import test from "node:test";

import { SchemaTooNew, accountOfShard, assemble, chunkId, chunkIds, isSnapshotId, liveEntries, neededChunkIds, neighbourShardIds, orderOf, publicBatchIds, shardIdFor, truncateUtf8 } from "./entries.ts";

const ts = (ms) => ({ toMillis: () => ms });
const stats = { inserted: 1, updated: 0, unchanged: 0, rejected: 0 };
function entry(state, order, extra = {}) {
  return { fileSha: "f", filename: `${order}.xlsx`, importedAt: ts(order), order, rowCount: 1, plannedChunkCount: 1, chunkCount: 1, attemptId: "ab12cd34", staleAttempts: [], spanFirst: null, spanLast: null, stats, state, undoneAt: null, uploadedBy: { deviceId: "d", label: "L" }, ...extra };
}
const row = (key) => ({ business_key: key, h: "h", order_id: "O", sku_id: null, product_id: null, product_name: null, shop_id: null, shop_name: null, content_type: null, content_id: null, order_type: null, commission_type: null, currency: null, status: "settled", order_date: "2026-12-01 10:00:00", settlement_date: null, gmv: 1, units_sold: 1, units_refunded: 0, estimated_commission: 1, final_received: null });

test("shard ids keep dots and underscores of the account and use the UTC year", () => {
  assert.equal(shardIdFor("SARAH.REIGN", Date.UTC(2026, 11, 31, 23, 0)), "SARAH.REIGN_2026");
  assert.equal(shardIdFor("A_B", Date.UTC(2027, 0, 1)), "A_B_2027");
  assert.equal(accountOfShard("A_B_2027"), "A_B");
  assert.equal(accountOfShard("SARAH.REIGN_2026"), "SARAH.REIGN");
});

test("chunk ids are batch~attempt~three digits, in the form the rules accept", () => {
  assert.equal(chunkId("b", "ab12cd34", 7), "b~ab12cd34~007");
  assert.deepEqual(chunkIds("b", "ab12cd34", 2), ["b~ab12cd34~000", "b~ab12cd34~001"]);
  assert.match(chunkId("558b5da7-8a1c-5c22-bda2-dcc2873ea8c8", "ab12cd34", 0), /^[A-Za-z0-9_.-]+~[a-z0-9]{8}~[0-9]{3}$/);
});

test("truncateUtf8 never cuts a character", () => {
  assert.equal(truncateUtf8("abc", 2), "ab");
  assert.equal(truncateUtf8("đơn", 3), "đ"); // đ and ơ are 2 bytes each: the second does not fit
  assert.equal(new TextEncoder().encode(truncateUtf8("đ".repeat(100), 120)).length, 120);
});

test("only committed and compacted entries are live, oldest first, ties by id", () => {
  const shards = new Map([
    ["A_2026", { schema: 1, batches: { b2: entry("committed", 2), b1: entry("committed", 1), p: entry("pending", 0), u: entry("undone", 0), c: entry("compacted", 1) } }],
  ]);
  assert.deepEqual(liveEntries(shards).map((x) => x.id), ["b1", "c", "b2"]);
  assert.equal(liveEntries(shards)[0].account, "A");
});

test("a shard written by a newer schema asks the user to update", () => {
  assert.throws(() => liveEntries(new Map([["A_2026", { schema: 2, batches: {} }]])), SchemaTooNew);
});

test("order falls back to importedAt and compacted batches need no chunks", () => {
  assert.equal(orderOf({ ...entry("committed", 5), order: undefined }), 5);
  const [committed, compacted] = liveEntries(new Map([["A_2026", { batches: { x: entry("committed", 1, { chunkCount: 2 }), y: entry("compacted", 2) } }]]));
  assert.deepEqual(neededChunkIds(committed), ["x~ab12cd34~000", "x~ab12cd34~001"]);
  assert.deepEqual(neededChunkIds(compacted), []);
});

test("assemble leaves out a batch whose chunk is missing and lists it", () => {
  const live = liveEntries(new Map([["A_2026", { batches: { x: entry("committed", 1), y: entry("committed", 2) } }]]));
  const { input, metas, missing } = assemble(live, (item) => (item.id === "x" ? [row("A|1|1")] : null));
  assert.deepEqual(input.batches.map((b) => b.id), ["x"]);
  assert.deepEqual(metas.map((m) => m.id), ["x"]);
  assert.deepEqual(missing.map((m) => m.id), ["y"]);
});

test("a compacted batch with rows but no snapshot row is reported, never a silent zero", () => {
  const live = liveEntries(new Map([["A_2026", { batches: { x: entry("compacted", 1) } }]]));
  const { input, missing } = assemble(live, () => []);
  assert.deepEqual(input.batches, []);
  assert.deepEqual(missing.map((m) => m.id), ["x"]);
});

test("a snapshot's rows go to the fold input and cover the compacted batch", () => {
  assert.equal(isSnapshotId("snapshot-A-x"), true);
  const live = liveEntries(new Map([["A_2026", { batches: { x: entry("compacted", 1), "snapshot-A-x": entry("committed", 1) } }]]));
  const { input, missing } = assemble(live, (item) => (isSnapshotId(item.id) ? [{ ...row("A|1|1"), seen: ["x"], pos: [0] }] : []));
  assert.equal(missing.length, 0);
  assert.equal(input.snapshot.length, 1);
  assert.deepEqual(input.batches.map((b) => b.id), ["x"]);
  assert.equal(input.batches[0].rows, undefined);
});

test("a batch id live in two shards counts once, as the newest copy, and the duplicate is reported", () => {
  const heard = [];
  const shards = new Map([
    ["A_2026", { schema: 1, batches: { b: entry("committed", 100) } }],
    ["A_2027", { schema: 1, batches: { b: entry("committed", 200), c: entry("committed", 300) } }],
  ]);
  const live = liveEntries(shards, (id, shardIds) => heard.push([id, shardIds]));
  assert.deepEqual(live.map((item) => [item.id, item.shardId]), [["b", "A_2027"], ["c", "A_2027"]]);
  assert.deepEqual(heard, [["b", ["A_2027", "A_2026"]]]);
});

test("the neighbouring shard ids span the years before and after", () => {
  assert.deepEqual(neighbourShardIds("A.B", Date.UTC(2026, 11, 31)), ["A.B_2025", "A.B_2026", "A.B_2027"]);
});

test("a batch keeps its public number when an older batch disappears; same-second batches take the next free number", () => {
  const all = [{ id: "x", order: 1_000_000 }, { id: "y", order: 2_000_000 }, { id: "z", order: 3_000_100 }, { id: "w", order: 3_000_900 }];
  const before = publicBatchIds(all);
  assert.deepEqual([...before], [["x", 1000], ["y", 2000], ["z", 3000], ["w", 3001]]);
  const after = publicBatchIds(all.filter((b) => b.id !== "x"));
  assert.equal(after.get("y"), before.get("y"));
  assert.equal(after.get("w"), before.get("w"));
});
