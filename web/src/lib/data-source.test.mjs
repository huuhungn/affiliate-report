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

test("cloud is the default of a browser; legacy only without storage or when chosen", () => {
  assert.equal(dataMode(), "legacy");
  withStorage({}, () => assert.equal(isCloud(), true));
  withStorage({ [DATA_MODE_KEY]: "garbage" }, () => assert.equal(dataMode(), "cloud"));
  withStorage({ [DATA_MODE_KEY]: "legacy" }, () => assert.equal(dataMode(), "legacy"));
});

test("both choices persist in localStorage", () => {
  withStorage({}, (map) => {
    setDataMode("legacy");
    assert.equal(map.get(DATA_MODE_KEY), "legacy");
    assert.equal(isCloud(), false);
    setDataMode("cloud");
    assert.equal(map.get(DATA_MODE_KEY), "cloud");
    assert.equal(isCloud(), true);
  });
});
