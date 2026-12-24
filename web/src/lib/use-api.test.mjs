import assert from "node:assert/strict";
import test from "node:test";
import { cache, invalidateApiCache, onApiRefresh, refreshApi, remember } from "./use-api.ts";

test("the cache keeps the 30 most recently loaded scopes", () => {
  invalidateApiCache();
  for (let i = 0; i < 30; i++) remember(`key${i}`, i);
  remember("key0", "again"); // loading a scope again makes it the newest
  remember("key30", 30);
  assert.equal(cache.size, 30);
  assert.equal(cache.get("key0"), "again");
  assert.equal(cache.has("key1"), false);
  invalidateApiCache();
  assert.equal(cache.size, 0);
});

test("a data change empties the cache and reaches every listener that is still subscribed", () => {
  const heard = [];
  const stopFirst = onApiRefresh(() => heard.push("first"));
  const stopSecond = onApiRefresh(() => heard.push("second"));
  remember("key", 1);
  refreshApi();
  assert.equal(cache.size, 0);
  stopFirst();
  refreshApi();
  stopSecond();
  assert.deepEqual(heard, ["first", "second", "second"]);
});
