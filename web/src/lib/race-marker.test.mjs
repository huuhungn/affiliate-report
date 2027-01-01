import assert from "node:assert/strict";
import test from "node:test";
import { markerLabel } from "./race-marker.ts";

test("the lower runner is named beside its mark while that is down at the day numbers, on any day", () => {
  for (const day of [1, 5, 15]) assert.deepEqual(markerLabel(day, 31, false, true), { dx: 13, dy: 4, anchor: "start" });
  for (const day of [24, 30]) assert.deepEqual(markerLabel(day, 31, false, true), { dx: -13, dy: 4, anchor: "end" });
});

test("otherwise the names stand above and below their marks, inside the plot at both ends", () => {
  assert.deepEqual(markerLabel(1, 31, true, true), { dx: 0, dy: -13, anchor: "start" });
  assert.deepEqual(markerLabel(15, 31, false, false), { dx: 0, dy: 22, anchor: "middle" });
  assert.deepEqual(markerLabel(30, 31, true, false), { dx: 0, dy: -13, anchor: "end" });
});
