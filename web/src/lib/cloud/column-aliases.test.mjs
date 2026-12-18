import assert from "node:assert/strict";
import test from "node:test";

import { MAX_COLUMN_ALIASES, aliasKey, aliasMap, aliasWrites, matchesFingerprint, overflowHeaders, storedAliases, valid } from "./column-aliases.ts";

const pair = (header, field = "GMV") => ({ header, field });
const doc = (...entries) => ({ prefs: { column_aliases: Object.fromEntries(entries.map(([item, at]) => [aliasKey(item.header), { ...item, at }])) } });

test("a match is valid for a fixed header text and a TikTok field only", () => {
  assert.ok(valid(pair("Doanh số")));
  for (const bad of [
    pair("Doanh số", "Not a field"),
    pair(""),
    pair("GMV", "Giá"), // a header that already is a TikTok field is never remapped
    pair("a".repeat(201)),
    pair("Unnamed: 23"), // the name of a blank header cell, by position
    pair("Doanh số.1"), // the name of a repeated header, by position
    { header: 1, field: "GMV" },
    null,
    "text",
  ]) assert.equal(valid(bad), false, JSON.stringify(bad));
});

test("matches are read from prefs.column_aliases, oldest first", () => {
  assert.deepEqual(storedAliases(doc([pair("B"), 2], [pair("A", "Giá"), 1])), [pair("A", "Giá"), pair("B")]);
  assert.deepEqual(storedAliases({ prefs: {} }), []);
  assert.deepEqual(storedAliases({}), []);
  assert.deepEqual(storedAliases({ prefs: { column_aliases: [pair("A")] } }), []); // the array shape is not read
});

test("an entry under another header's key, or an invalid one, is dropped", () => {
  const settings = { prefs: { column_aliases: {
    [aliasKey("A")]: { ...pair("A"), at: 1 },
    [aliasKey("B")]: { ...pair("C"), at: 2 },
    [aliasKey("Unnamed: 4")]: { ...pair("Unnamed: 4"), at: 3 },
    [aliasKey("D")]: { header: "D", field: "Not a field", at: 4 },
  } } };
  assert.deepEqual(storedAliases(settings), [pair("A")]);
});

test("a key is a short stable hash of the exact header", () => {
  assert.match(aliasKey("Doanh số"), /^[0-9a-f]{16}$/);
  assert.equal(aliasKey("Doanh số"), aliasKey("Doanh số"));
  assert.notEqual(aliasKey("Doanh số"), aliasKey("doanh số"));
});

test("an alias map answers by exact header", () => {
  const map = aliasMap([pair("A"), pair("B", "Giá")]);
  assert.equal(map.get("A"), "GMV");
  assert.equal(map.get("a"), undefined);
});

test("a save is one field-path write per match, never the whole list", () => {
  assert.deepEqual(aliasWrites([pair("A"), pair("B", "Giá")], 5), [
    [["prefs", "column_aliases", aliasKey("A")], { ...pair("A"), at: 5 }],
    [["prefs", "column_aliases", aliasKey("B")], { ...pair("B", "Giá"), at: 5 }],
  ]);
  assert.throws(() => aliasWrites([pair("A", "Not a field")], 1), { name: "CloudError" });
  assert.throws(() => aliasWrites([pair("Unnamed: 3")], 1), { name: "CloudError" });
});

test("the oldest matches are forgotten first at the cap, never one being saved", () => {
  const stored = Array.from({ length: MAX_COLUMN_ALIASES }, (_, i) => pair(`H${i}`));
  assert.deepEqual(overflowHeaders(stored, [pair("new")]), ["H0"]);
  assert.deepEqual(overflowHeaders(stored, [pair("H0")]), []); // replaces its own entry
  assert.deepEqual(overflowHeaders(stored.slice(0, 5), [pair("new")]), []);
});

test("the fingerprint names the matches a batch was read with, whatever their order", () => {
  assert.equal(matchesFingerprint([]), "");
  const a = matchesFingerprint([pair("A"), pair("B", "Giá")]);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(a, matchesFingerprint([pair("B", "Giá"), pair("A")]));
  assert.notEqual(a, matchesFingerprint([pair("A"), pair("B", "GMV")]));
  assert.notEqual(a, "");
});
