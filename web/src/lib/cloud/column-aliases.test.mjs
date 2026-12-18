import assert from "node:assert/strict";
import test from "node:test";

import { MAX_COLUMN_ALIASES, aliasMap, mergeAliases, parseAliases, storedAliases, withoutAlias } from "./column-aliases.ts";

const pair = (header, field = "GMV") => ({ header, field });

test("a stored list keeps valid entries only, the last one per header", () => {
  const stored = [
    pair("Doanh số"),
    pair("Doanh số", "Giá"),
    pair("X", "Not a field"),
    pair("", "GMV"),
    pair("GMV", "Giá"), // a header that already is a TikTok field is never remapped
    pair("a".repeat(201)),
    { header: 1, field: "GMV" },
    null,
    "text",
  ];
  assert.deepEqual(parseAliases(stored), [pair("Doanh số", "Giá")]);
  assert.deepEqual(parseAliases(undefined), []);
  assert.deepEqual(parseAliases({ 0: pair("A") }), []);
});

test("the list is read from prefs.column_aliases", () => {
  assert.deepEqual(storedAliases({ prefs: { column_aliases: [pair("A")] } }), [pair("A")]);
  assert.deepEqual(storedAliases({ prefs: {} }), []);
  assert.deepEqual(storedAliases({}), []);
});

test("an alias map answers by exact header", () => {
  const map = aliasMap([pair("A"), pair("B", "Giá")]);
  assert.equal(map.get("A"), "GMV");
  assert.equal(map.get("a"), undefined);
});

test("a confirmed match replaces the old entry of its header and goes last", () => {
  assert.deepEqual(mergeAliases([pair("A"), pair("B")], [pair("A", "Giá")]), [pair("B"), pair("A", "Giá")]);
});

test("the oldest entries go first at the cap", () => {
  const stored = Array.from({ length: MAX_COLUMN_ALIASES }, (_, i) => pair(`H${i}`));
  const merged = mergeAliases(stored, [pair("new")]);
  assert.equal(merged.length, MAX_COLUMN_ALIASES);
  assert.equal(merged[0].header, "H1");
  assert.equal(merged.at(-1).header, "new");
});

test("an invalid match is refused instead of stored", () => {
  assert.throws(() => mergeAliases([], [pair("A", "Not a field")]), { name: "CloudError" });
  assert.throws(() => mergeAliases([], [pair("A"), pair("A")]), { name: "CloudError" });
});

test("forgetting removes one header only", () => {
  assert.deepEqual(withoutAlias([pair("A"), pair("B")], "A"), [pair("B")]);
  assert.deepEqual(withoutAlias([pair("A")], "Z"), [pair("A")]);
});
