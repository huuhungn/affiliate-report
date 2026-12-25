import assert from "node:assert/strict";
import test from "node:test";
import { bestSlot } from "./posting-time.ts";

/** `count` videos spread evenly around `middle`. */
const videos = (count, middle) => Array.from({ length: count }, (_, n) => middle * (0.5 + (n + 0.5) / count));

test("the group that earned more is named with its videos, median and lead over all others", () => {
  const found = bestSlot([videos(12, 100), [], videos(20, 100), videos(15, 200)]);
  assert.deepEqual([found.index, found.videos, found.others, Math.round(found.actual_commission), found.lead.toFixed(1)], [3, 15, 32, 200, "2.0"]);
});

test("ten videos are needed on both sides", () => {
  assert.equal(bestSlot([videos(10, 300), videos(10, 100)])?.index, 0);
  assert.equal(bestSlot([videos(9, 300), videos(40, 100)]), null);
  assert.equal(bestSlot([videos(40, 300), videos(9, 100)]), null);
  assert.equal(bestSlot([]), null);
});

test("a lead under 1.25 is not worth naming, however sure it is", () => {
  assert.equal(bestSlot([videos(900, 120), videos(900, 100)]), null);
  assert.equal(bestSlot([videos(900, 126), videos(900, 100)])?.index, 0);
});

test("one lucky video, others that earned nothing and equal groups name nothing", () => {
  assert.equal(bestSlot([[...videos(11, 100), 1e9], videos(30, 100)]), null);
  assert.equal(bestSlot([videos(20, 100), videos(20, 0)]), null);
  assert.equal(bestSlot([videos(20, 100), videos(20, 100), videos(20, 100), videos(20, 100)]), null);
});

test("groups drawn from the same spread are rarely told apart, a doubled one mostly is", () => {
  let state = 20261225;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Commission per video is heavily skewed: a lognormal with sigma 1.2.
  const draw = (count, scale) => Array.from({ length: count }, () => scale * Math.exp(1.2 * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())));
  const named = (evening) => Array.from({ length: 400 }, () => bestSlot([draw(10, 1), draw(30, 1), draw(40, 1), draw(50, evening)]));
  assert.ok(named(1).filter(Boolean).length <= 400 * 0.07, "chance alone must stay quiet");
  assert.ok(named(2).filter((found) => found?.index === 3).length >= 400 * 0.7, "a real lead must be seen");
});
