import assert from "node:assert/strict";
import test from "node:test";
import { bestSlot } from "./posting-time.ts";

let state = 20261225;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** Commission per video is heavily skewed: a lognormal with sigma 1.2. */
const luck = () => Math.exp(1.2 * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
const dayText = (n) => String(1_000_000 + n);

/** `count` amounts spread evenly around `middle`. */
const amounts = (count, middle) => Array.from({ length: count }, (_, n) => middle * (0.5 + (n + 0.5) / count));
/** One group per slot, all posted over the same weeks in no order. */
const videos = (...groups) => groups.flatMap((group, slot) => group.map((earned) => ({ slot, posted_at: dayText(Math.floor(random() * 1e6)), earned })));

test("the slot that earned more is named with its videos, median and lead over all others", () => {
  const found = bestSlot(videos(amounts(12, 100), [], amounts(20, 100), amounts(15, 200)));
  assert.deepEqual([found.index, found.videos, found.others, Math.round(found.actual_commission), found.lead.toFixed(1)], [3, 15, 32, 200, "2.0"]);
  assert.equal(bestSlot(videos(amounts(40, 100), amounts(40, 100), amounts(40, 400), amounts(40, 200)))?.index, 2, "the surest one, not the last one");
});

test("ten videos are needed on both sides", () => {
  assert.equal(bestSlot(videos(amounts(10, 400), amounts(10, 100)))?.index, 0);
  assert.equal(bestSlot(videos(amounts(9, 400), amounts(40, 100))), null);
  assert.equal(bestSlot(videos(amounts(40, 400), amounts(9, 100))), null);
  assert.equal(bestSlot([]), null);
});

test("a lead under 1.25 is not worth naming, however sure it is", () => {
  assert.equal(bestSlot(videos(amounts(900, 120), amounts(900, 100))), null);
  assert.equal(bestSlot(videos(amounts(900, 126), amounts(900, 100)))?.index, 0);
});

test("one lucky video, others that earned nothing and equal slots name nothing", () => {
  assert.equal(bestSlot(videos([...amounts(11, 100), 1e9], amounts(30, 100))), null);
  assert.equal(bestSlot(videos(amounts(20, 100), amounts(20, 0))), null);
  assert.equal(bestSlot(videos(amounts(20, 100), amounts(20, 100), amounts(20, 100), amounts(20, 100))), null);
  const half = [...Array(12).fill(0), ...Array(13).fill(100)]; // Equal amounts count half for each side, or every slot would win or lose.
  assert.equal(bestSlot(videos(half, half, half, half)), null);
});

test("chance alone stays quiet, a slot that sells double mostly shows", () => {
  const draw = (count, scale) => Array.from({ length: count }, () => scale * luck());
  const named = (evening) => Array.from({ length: 300 }, () => bestSlot(videos(draw(10, 1), draw(30, 1), draw(40, 1), draw(50, evening))));
  assert.ok(named(1).filter(Boolean).length <= 300 * 0.07);
  assert.ok(named(2).filter((found) => found?.index === 3).length >= 300 * 0.6);
});

test("an account that grew while it moved to the evening does not credit the evening", () => {
  // Four times as much per video at the end as at the start, whatever the hour.
  const grown = () => Array.from({ length: 120 }, (_, n) => ({ slot: random() < (n < 60 ? 0.2 : 0.8) ? 3 : 1, posted_at: dayText(n), earned: 4 ** (n / 120) * luck() }));
  assert.ok(Array.from({ length: 300 }, () => bestSlot(grown())).filter(Boolean).length <= 300 * 0.03);
});
