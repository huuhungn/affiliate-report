import assert from "node:assert/strict";
import test from "node:test";
import { bestSlot, DAYPARTS } from "./posting-time.ts";

/** One slot per [videos, median]; as videoLife does, fewer than 3 videos have no median. */
const best = (...slots) => bestSlot(slots.map(([videos, actual_commission = null]) => ({ videos, actual_commission })));

test("the best part of the day is named with its videos, median and lead over the second best", () => {
  const found = best([3, 200], [0], [7, 750], [5, 1200]);
  assert.deepEqual(found, { index: 3, videos: 5, actual_commission: 1200, lead: 1.6 });
  assert.equal(DAYPARTS[found.index], "Tối, 18–24 giờ");
});

test("five videos are enough, four are not, however much they earned", () => {
  assert.equal(best([5, 1000], [3, 100])?.index, 0);
  assert.equal(best([4, 1000], [3, 100]), null);
  // The second best has the videos, but it is not the best.
  assert.equal(best([4, 1000], [20, 500], [3, 100]), null);
});

test("the lead starts at 1.25 times the second best, not the worst", () => {
  assert.equal(best([9, 125], [9, 100], [9, 1])?.lead, 1.25);
  assert.equal(best([9, 124], [9, 100], [9, 1]), null);
  assert.equal(best([9, 100], [9, 100]), null);
});

test("nothing to compare with names nothing: no slot, one slot, or others that are too small or earned nothing", () => {
  assert.equal(best(), null);
  assert.equal(best([0], [0], [0], [0]), null);
  assert.equal(best([9, 500], [0], [2], [0]), null);
  assert.equal(best([9, 500], [9, 0]), null);
  assert.equal(best([9, 0], [9, 0]), null);
});
