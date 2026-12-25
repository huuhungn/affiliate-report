import assert from "node:assert/strict";
import test from "node:test";
import { perModel } from "./per-model.ts";

test("a report is computed once per model and request", () => {
  const model = {};
  let runs = 0;
  const ask = (target, ...key) => perModel(target, key, () => ++runs);
  assert.deepEqual([ask(model, "analytics", "2026-12-26"), ask(model, "analytics", "2026-12-26")], [1, 1]);
  assert.equal(ask(model, "analytics", "2026-12-27"), 2);
  assert.equal(ask(model, "forecast", "2026-12-27"), 3);
  assert.equal(ask({}, "analytics", "2026-12-26"), 4);
});
