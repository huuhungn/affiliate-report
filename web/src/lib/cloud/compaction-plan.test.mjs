import assert from "node:assert/strict";
import test from "node:test";
import { compactionNow, planCompaction, COMPACTION_AGE_MS } from "./compaction-plan.ts";
import { ORDER_COLUMNS } from "../engine/fold.ts";

const now = 2 * COMPACTION_AGE_MS;
const row = { ...Object.fromEntries(ORDER_COLUMNS.map((key) => [key, null])), business_key: "A|1", h: "h", status: "settled", gmv: 1, units_sold: 1, units_refunded: 0, estimated_commission: 1 };
function fixture() {
  const batches = [1, 2, 3].map((n) => ({ id: `b${n}`, order: n, rows: [row] }));
  const live = batches.map((batch) => ({ id: batch.id, shardId: "A_2026", account: "A", entry: { state: "committed", order: batch.order, rowCount: 1 } }));
  return { input: { batches }, live };
}

test("three overlapping old batches compact to one row with every source position", () => {
  const { input, live } = fixture();
  const plan = planCompaction(input, live, "A", now);
  assert.equal(plan.id, "snapshot-A-b3");
  assert.equal(plan.shardId, "A_2026");
  assert.deepEqual(plan.rows[0].seen, ["b1", "b2", "b3"]);
  assert.deepEqual(plan.rows[0].pos, [0, 0, 0]);
});

test("successive compaction preserves original batch ids and refuses partial prior snapshots", () => {
  const { input, live } = fixture();
  const first = planCompaction(input, live, "A", now);
  const additional = [4, 5, 6].map((n) => ({ id: `b${n}`, order: n, rows: [row] }));
  const again = { batches: [...input.batches.map((batch) => ({ id: batch.id, order: batch.order })), ...additional], snapshot: first.rows };
  const nextLive = [
    ...live.map((item) => ({ ...item, entry: { ...item.entry, state: "compacted" } })),
    { id: first.id, account: "A", shardId: "A_2026", entry: { state: "committed", order: 3, rowCount: 1 } },
    ...additional.map((batch) => ({ id: batch.id, account: "A", shardId: "A_2026", entry: { state: "committed", order: batch.order, rowCount: 1 } })),
  ];
  const second = planCompaction(again, nextLive, "A", now);
  assert.deepEqual(second.rows[0].seen, ["b1", "b2", "b3", "b4", "b5", "b6"]);
  assert.ok(second.sources.some((source) => source.id === first.id));
  const partial = nextLive.map((item) => item.id === "b1" ? { ...item, entry: { ...item.entry, order: now } } : item);
  assert.equal(planCompaction(again, partial, "A", now), null);
});

test("histories spanning eleven shard years compact in bounded independent segments", () => {
  const batches = Array.from({ length: 33 }, (_, n) => ({ id: `b${String(n).padStart(2, "0")}`, order: n, rows: [row] }));
  const live = batches.map((batch, n) => ({ id: batch.id, account: "A", shardId: `A_${2000 + Math.floor(n / 3)}`, entry: { state: "committed", order: batch.order, rowCount: 1 } }));
  const first = planCompaction({ batches }, live, "A", now);
  assert.ok(first);
  assert.ok(new Set(first.sources.map((item) => item.shardId)).size <= 10);
  const covered = new Set(first.sources.map((item) => item.id));
  const second = planCompaction({ batches: batches.map((batch) => covered.has(batch.id) ? { id: batch.id, order: batch.order } : batch), snapshot: first.rows }, [
    ...live.map((item) => covered.has(item.id) ? { ...item, entry: { ...item.entry, state: "compacted" } } : item),
    { id: first.id, account: "A", shardId: first.shardId, entry: { state: "committed", order: 29, rowCount: 1 } },
  ], "A", now);
  assert.ok(second);
  assert.ok(new Set(second.sources.map((item) => item.shardId)).size <= 10);
  assert.deepEqual(second.rows[0].seen, ["b30", "b31", "b32"]);
});

test("historical imports before an existing snapshot boundary receive a new snapshot id", () => {
  const { input, live } = fixture();
  const first = planCompaction(input, live, "A", now);
  const extra = [1.1, 1.2, 1.3].map((order, i) => ({ id: `late${i}`, order, rows: [row] }));
  const next = planCompaction({ batches: [...input.batches.map(({ id, order }) => ({ id, order })), ...extra], snapshot: first.rows }, [
    ...live.map((item) => ({ ...item, entry: { ...item.entry, state: "compacted" } })),
    { id: first.id, account: "A", shardId: "A_2026", entry: { state: "committed", order: 3, rowCount: 1 } },
    ...extra.map((batch) => ({ id: batch.id, account: "A", shardId: "A_2026", entry: { state: "committed", order: batch.order, rowCount: 1 } })),
  ], "A", now);
  assert.ok(next);
  assert.notEqual(next.id, first.id);
  assert.equal(next.rows[0].seen.length, 6);
});

test("batches with repeated rows retain their original chunks for exact backup and migration checks", () => {
  const { input, live } = fixture();
  const repeated = { batches: input.batches.map((batch) => ({ ...batch, rows: [row, row] })) };
  assert.equal(planCompaction(repeated, live.map((item) => ({ ...item, entry: { ...item.entry, rowCount: 2 } })), "A", now), null);
});

test("a file imported again is left out until it has aged from that upload, unless it is already compacted", () => {
  const { input, live } = fixture();
  const batches = [...input.batches, { id: "b4", order: 4, rows: [row] }];
  const all = [...live, { id: "b4", shardId: "A_2026", account: "A", entry: { state: "committed", order: 4, rowCount: 1 } }];
  const marked = (at, state) => all.map((item) => (item.id === "b2" ? { ...item, entry: { ...item.entry, state, reimportedAt: { toMillis: () => at } } } : item));
  // Left out while its undo window runs; the batches around it still compact.
  assert.deepEqual(planCompaction({ batches }, marked(now - 1, "committed"), "A", now).rows[0].seen, ["b1", "b3", "b4"]);
  assert.deepEqual(planCompaction({ batches }, marked(1, "committed"), "A", now).rows[0].seen, ["b1", "b2", "b3", "b4"]);
  // An older release compacts it without knowing the mark: its rows are in that snapshot, so it must stay covered.
  const first = planCompaction({ batches }, all, "A", now);
  const later = [5, 6, 7].map((n) => ({ id: `b${n}`, order: n, rows: [row] }));
  const nextLive = [
    ...marked(now - 1, "compacted").map((item) => ({ ...item, entry: { ...item.entry, state: "compacted" } })),
    { id: first.id, shardId: "A_2026", account: "A", entry: { state: "committed", order: 4, rowCount: 1 } },
    ...later.map((batch) => ({ id: batch.id, shardId: "A_2026", account: "A", entry: { state: "committed", order: batch.order, rowCount: 1 } })),
  ];
  const again = { batches: [...batches.map(({ id, order }) => ({ id, order })), ...later], snapshot: first.rows };
  assert.deepEqual(planCompaction(again, nextLive, "A", now).rows[0].seen, ["b1", "b2", "b3", "b4", "b5", "b6", "b7"]);
});

test("young, incomplete and non-overlapping inputs do not trigger compaction", () => {
  const { input, live } = fixture();
  assert.equal(planCompaction(input, live, "A", 1), null);
  assert.equal(planCompaction({ batches: input.batches.slice(1) }, live, "A", now), null);
  assert.equal(planCompaction(input, live.slice(1), "A", now), null);
  const unique = { batches: input.batches.map((batch) => ({ ...batch, rows: [{ ...row, h: batch.id }] })) };
  assert.equal(planCompaction(unique, live, "A", now), null);
  assert.equal(planCompaction(input, live, "B", now), null);
});

test("compaction time is the device clock, never past the newest import of the account as the server stamped it", () => {
  const at = (ms) => ({ toMillis: () => ms });
  const shards = new Map([
    ["A_2026", { batches: {
      b1: { state: "committed", importedAt: at(10) },
      b2: { state: "committed", importedAt: at(5), reimportedAt: at(30) },
      b3: { state: "undone", importedAt: at(20) },
      "snapshot-A-b1": { state: "committed", importedAt: at(999) },
    } }],
    ["B_2026", { batches: { b9: { state: "committed", importedAt: at(500) } } }],
  ]);
  assert.equal(compactionNow(shards, "A", 1000), 30, "a fast clock");
  assert.equal(compactionNow(shards, "A", 7), 7, "a slow clock only keeps more files undoable");
});
