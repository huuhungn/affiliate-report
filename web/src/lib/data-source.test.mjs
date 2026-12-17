import assert from "node:assert/strict";
import test from "node:test";

import { DATA_MODE_KEY, dataMode, isCloud, setDataMode } from "./data-source.ts";

function withStorage(initial, run) {
  const map = new Map(Object.entries(initial));
  globalThis.localStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
  try {
    run(map);
  } finally {
    delete globalThis.localStorage;
  }
}

test("legacy is the default, also where there is no storage", () => {
  assert.equal(dataMode(), "legacy");
  withStorage({}, () => assert.equal(isCloud(), false));
  withStorage({ [DATA_MODE_KEY]: "garbage" }, () => assert.equal(dataMode(), "legacy"));
});

test("cloud persists in localStorage and legacy removes the key", () => {
  withStorage({}, (map) => {
    setDataMode("cloud");
    assert.equal(map.get(DATA_MODE_KEY), "cloud");
    assert.equal(isCloud(), true);
    setDataMode("legacy");
    assert.equal(map.has(DATA_MODE_KEY), false);
  });
});
