import assert from "node:assert/strict";
import test from "node:test";

import { orderPageSize } from "./filter-query.ts";

test("order page size defaults to 50 on narrow viewports and 100 elsewhere", () => {
  assert.equal(orderPageSize(null, true), 50);
  assert.equal(orderPageSize(null, false), 100);
});

test("an explicit valid size in the URL wins on every viewport", () => {
  assert.equal(orderPageSize("200", true), 200);
  assert.equal(orderPageSize("100", true), 100);
  assert.equal(orderPageSize("50", false), 50);
});

test("invalid sizes fall back to the viewport default", () => {
  assert.equal(orderPageSize("7", true), 50);
  assert.equal(orderPageSize("abc", false), 100);
  assert.equal(orderPageSize("", false), 100);
});
