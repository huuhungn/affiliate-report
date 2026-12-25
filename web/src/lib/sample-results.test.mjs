import assert from "node:assert/strict";
import test from "node:test";

import { sampleResults, videoOf } from "./sample-results.ts";

let next = 0;
const sample = (video, over = {}) => ({
  id: ++next,
  account: "A",
  product_name: `Sample ${next}`,
  status: "posted",
  video_url: video === null ? null : `https://www.tiktok.com/@shop/video/${video}`,
  ...over,
});
const earned = (orders, settled, pending = 0, unknown = 0) => ({ orders, settled_commission: settled, pending_commission: pending, unknown_lines: unknown });

test("a video that returned several samples counts its commission once and is ranked once", () => {
  const samples = [sample(1), sample(1), sample(2), sample(3)];
  const result = sampleResults(samples, { "A|1": earned(2, 100, 50), "A|2": earned(1, 300), "A|3": earned(0, 0) });
  assert.deepEqual([result.withData, result.sold, result.soldNothing], [4, 3, 1]);
  assert.deepEqual([result.settled, result.pending, result.average], [400, 50, 112.5]);
  assert.deepEqual(result.best.map(({ task, others, commission }) => [task.id, others, commission]), [[samples[2].id, 0, 300], [samples[0].id, 1, 150]]);
});

test("LIVE, short links and videos without imported orders stay out of the figures", () => {
  const samples = [
    sample(null),
    sample(null, { video_url: "https://www.tiktok.com/live" }),
    sample(null, { video_url: "https://vt.tiktok.com/ZSabc/" }),
    sample(9),
    sample(1, { account: "B" }),
    sample(1),
  ];
  const result = sampleResults(samples, { "A|1": earned(1, 10, 0, 2) });
  assert.deepEqual([result.withData, result.unlinked, result.unimported, result.unknownLines, result.settled], [1, 3, 2, 2, 10]);
  assert.equal(videoOf(samples[1]), null);
});

test("fewer than three samples with data give counts and totals only", () => {
  const result = sampleResults([sample(1), sample(2)], { "A|1": earned(1, 10), "A|2": earned(1, 20) });
  assert.deepEqual([result.settled, result.average, result.best], [30, null, []]);
});

test("a negative settled commission is summed and ranked like any other", () => {
  const result = sampleResults([sample(1), sample(2), sample(3)], { "A|1": earned(1, -50), "A|2": earned(1, 20), "A|3": earned(1, 5) });
  assert.deepEqual([result.settled, result.average], [-25, -25 / 3]);
  assert.deepEqual(result.best.map(({ commission }) => commission), [20, 5, -50]);
});

test("orders of unknown status only are no zero: the sample is in no average and not ranked", () => {
  const samples = [sample(1), sample(2), sample(3), sample(4)];
  const earnings = { "A|1": earned(1, 0, 0, 1), "A|2": earned(1, 0, 10), "A|3": earned(0, 0), "A|4": earned(1, 5) };
  const result = sampleResults(samples, earnings);
  assert.deepEqual([result.withData, result.sold, result.unknownLines, result.average], [4, 3, 1, 5]);
  assert.deepEqual(result.best.map(({ commission }) => commission), [10, 5]);
  assert.equal(sampleResults(samples.slice(0, 3), earnings).average, null);
});
