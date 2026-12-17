import assert from "node:assert/strict";
import test from "node:test";
import { planCompaction, COMPACTION_AGE_MS } from "./compaction-plan.ts";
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

test("young, incomplete and non-overlapping inputs do not trigger compaction", () => {
  const { input, live } = fixture();
  assert.equal(planCompaction(input, live, "A", 1), null);
  assert.equal(planCompaction({ batches: input.batches.slice(1) }, live, "A", now), null);
  assert.equal(planCompaction(input, live.slice(1), "A", now), null);
  const unique = { batches: input.batches.map((batch) => ({ ...batch, rows: [{ ...row, h: batch.id }] })) };
  assert.equal(planCompaction(unique, live, "A", now), null);
  assert.equal(planCompaction(input, live, "B", now), null);
});
