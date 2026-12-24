import assert from "node:assert/strict";
import test from "node:test";
import { formatMoney } from "./format.ts";
import { setAmountsHidden } from "./hide-amounts.ts";
import { moneyInUnit } from "./order-hours.ts";

test("hidden amounts lose every digit, the sign and the size, while a missing one stays a dash", () => {
  globalThis.window = {}; // no localStorage: a blocked storage must not break the switch
  try {
    setAmountsHidden(true);
    for (const value of [0, 5, -1_234_567, 9_000_000_000]) assert.equal(formatMoney(value), "••• ₫");
    assert.equal(formatMoney(null), "—");
    assert.equal(moneyInUnit(12_345, 1_000), "•••");
    setAmountsHidden(false);
    assert.match(formatMoney(1234), /^1\.234/);
  } finally {
    delete globalThis.window;
  }
});
