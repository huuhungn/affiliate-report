import assert from "node:assert/strict";
import test from "node:test";
import { nest } from "./commands.ts";

test("nested settings writes reject prototype traversal at every depth", () => {
  for (const key of ["__proto__", "constructor", "prototype"]) {
    for (const path of [[key, "polluted"], ["targets", key, "polluted"], ["prefs", key]]) {
      assert.throws(() => nest([[path, true]]), /không hợp lệ/);
    }
  }
  assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);
  const data = nest([[["targets", "SARAH.REIGN", "2026-12"], { value: 5 }]]);
  assert.equal(Object.getPrototypeOf(data), null);
  assert.equal(Object.getPrototypeOf(data.targets), null);
  assert.equal(data.targets["SARAH.REIGN"]["2026-12"].value, 5);
});
