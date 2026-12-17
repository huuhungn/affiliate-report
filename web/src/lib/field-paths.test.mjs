// Account codes contain dots, so a map path must reach Firestore as separate segments. Build every map path of the
// cloud store for SARAH.REIGN with FieldPath and check the code survives as one segment.
import assert from "node:assert/strict";
import test from "node:test";

import { FieldPath } from "firebase/firestore";

import { accountPath, batchPath, prefPath, shardRevPath, targetPath, viewPath } from "./cloud/field-paths.ts";

const CODE = "SARAH.REIGN";

const cases = [
  ["accounts.<code>", accountPath(CODE), ["accounts", CODE]],
  ["targets.<account>.<month>", targetPath(CODE, "2026-12"), ["targets", CODE, "2026-12"]],
  ["targets.ALL.<month>", targetPath("ALL", "2026-12"), ["targets", "ALL", "2026-12"]],
  ["prefs.<name>", prefPath("theme"), ["prefs", "theme"]],
  ["views.<id>", viewPath(`${CODE}.v1`), ["views", `${CODE}.v1`]],
  ["shards.<shardId>", shardRevPath(`${CODE}_2026`), ["shards", `${CODE}_2026`]],
  ["batches.<batchId>", batchPath(`${CODE}_b1.v2`), ["batches", `${CODE}_b1.v2`]],
];

for (const [name, segments, expected] of cases) {
  test(`${name} keeps a dotted code as one segment`, () => {
    assert.deepStrictEqual(segments, expected);
    const path = new FieldPath(...segments);
    assert.ok(path.isEqual(new FieldPath(...expected)));
    // The same text as one dotted string is a different path: it would split the code in two.
    assert.ok(!path.isEqual(new FieldPath(segments.join("."))));
  });
}
