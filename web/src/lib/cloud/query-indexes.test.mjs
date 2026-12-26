import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The emulator answers without an index, the live project refuses the query (and with it every returned sample).
test("each equality plus range query has the ascending index the live project needs", async () => {
  const source = await readFile(new URL("./store.ts", import.meta.url), "utf8");
  const { indexes } = JSON.parse(await readFile(new URL("../../../../firestore.indexes.json", import.meta.url), "utf8"));
  const queries = [...source.matchAll(/query\(this\.refs\.(\w+), where\("(\w+)", "=="[^)]*\), where\("(\w+)", "[<>]=?"[^)]*\)\)/g)];
  assert.equal(queries.length, 2, "the queries moved: update the pattern");
  for (const [, collection, equal, range] of queries) {
    assert.ok(
      indexes.some((index) => index.collectionGroup === collection && index.queryScope === "COLLECTION"
        && JSON.stringify(index.fields) === JSON.stringify([{ fieldPath: equal, order: "ASCENDING" }, { fieldPath: range, order: "ASCENDING" }])),
      `${collection}: ${equal} ==, ${range} range`,
    );
  }
});
