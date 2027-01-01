// Account codes contain dots, so a map path must reach Firestore as separate segments. Build every map path of the
// cloud store for SARAH.REIGN, hand it to the SDK's FieldPath through write.ts and check that the code stays one
// segment, where the SDK's parse of the same text as a dotted string splits it.
import assert from "node:assert/strict";
import test from "node:test";

import { fieldPath } from "./cloud/write.ts";
import { accountPath, batchPath, dayNotePath, liveReminderPath, prefPath, shardRevPath, targetPath, viewPath } from "./cloud/field-paths.ts";

const CODE = "SARAH.REIGN";

// The SDK parses a dotted string path by splitting on "." (fieldPathFromDotSeparatedString); its canonical form quotes
// a segment that holds a dot, so the two spellings of one path differ exactly when a code is dotted.
const segmentsOf = (path) => path._internalPath.toArray();
const canonical = (path) => path._internalPath.canonicalString();
const parsedFromDots = (text) => text.split(".");

const cases = [
  ["accounts.<code>", accountPath(CODE), ["accounts", CODE]],
  ["targets.<account>.<month>", targetPath(CODE, "2026-12"), ["targets", CODE, "2026-12"]],
  ["targets.ALL.<month>", targetPath("ALL", "2026-12"), ["targets", "ALL", "2026-12"]],
  ["prefs.<name>", prefPath("theme"), ["prefs", "theme"]],
  ["prefs.live_reminders.<account>", liveReminderPath("SARAH.REIGN"), ["prefs", "live_reminders", "SARAH.REIGN"]],
  ["prefs.day_notes.<day>", dayNotePath("2026-12-12"), ["prefs", "day_notes", "2026-12-12"]],
  ["views.<id>", viewPath(`${CODE}.v1`), ["views", `${CODE}.v1`]],
  ["shards.<shardId>", shardRevPath(`${CODE}_2026`), ["shards", `${CODE}_2026`]],
  ["batches.<batchId>", batchPath(`${CODE}_b1.v2`), ["batches", `${CODE}_b1.v2`]],
];

for (const [name, segments, expected] of cases) {
  test(`${name} keeps a dotted code as one segment`, () => {
    assert.deepStrictEqual(segments, expected);
    const path = fieldPath(...segments);
    // The path the SDK holds has exactly the segments we gave, dots inside a segment included.
    assert.deepStrictEqual(segmentsOf(path), expected);
    const dotted = expected.join(".");
    if (expected.some((segment) => segment.includes("."))) {
      // The same text as a dotted string would have been split into more segments, which is the bug this prevents.
      assert.ok(parsedFromDots(dotted).length > expected.length);
      assert.notStrictEqual(canonical(path), dotted);
    }
  });
}

test("a path needs at least one segment and no empty one", () => {
  assert.throws(() => fieldPath(), /./);
  assert.throws(() => fieldPath("targets", ""), /./);
});
