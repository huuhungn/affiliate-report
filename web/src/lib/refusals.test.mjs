import assert from "node:assert/strict";
import test from "node:test";

import { mostRefusedProduct } from "./refusals.ts";

const row = (id, decided, lost) => ({ id, label: id, decided, lost });

test("a product far above the overall refused share is named", () => {
  assert.equal(mostRefusedProduct([row("fine", 200, 18), row("bad", 60, 24)], 0.1)?.id, "bad");
});

test("the product that lost the most beyond the usual share wins, not the highest percentage", () => {
  assert.equal(mostRefusedProduct([row("small", 12, 9), row("large", 300, 120)], 0.1)?.id, "large");
});

test("chance, few refusals and a certain but tiny difference stay quiet", () => {
  assert.equal(mostRefusedProduct([row("chance", 20, 5)], 0.12), null);
  assert.equal(mostRefusedProduct([row("few", 5, 4)], 0.05), null);
  assert.equal(mostRefusedProduct([row("tiny", 20_000, 2_400)], 0.1), null);
  assert.equal(mostRefusedProduct([row("none", 0, 0)], 0.1), null);
});

test("half of ten lines at a usual tenth is chance when every product of a shop is tested", () => {
  assert.equal(mostRefusedProduct([row("chance", 10, 5)], 0.1), null);
});

test("without an overall share there is nothing to compare with", () => {
  for (const rate of [null, undefined, 0, 1]) assert.equal(mostRefusedProduct([row("bad", 60, 24)], rate), null);
});
