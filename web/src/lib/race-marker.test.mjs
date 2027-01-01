import assert from "node:assert/strict";
import test from "node:test";
import { markerLabel } from "./race-marker.ts";

test("the lower runner is named beside its mark in the first days, where below are the day numbers", () => {
  for (const day of [1, 2, 4]) assert.deepEqual(markerLabel(day, 31, false), { dx: 13, dy: 4, anchor: "start" });
  assert.deepEqual(markerLabel(1, 31, true), { dx: 0, dy: -13, anchor: "start" });
  assert.deepEqual(markerLabel(15, 31, false), { dx: 0, dy: 22, anchor: "middle" });
  assert.deepEqual(markerLabel(30, 31, true), { dx: 0, dy: -13, anchor: "end" });
});
