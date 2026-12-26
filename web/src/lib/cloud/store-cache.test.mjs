import assert from "node:assert/strict";
import test from "node:test";
import { buildReportModel } from "../engine/report-model.ts";
import { assemble, liveEntries } from "./entries.ts";
import { LIVE_SESSION_KEY } from "../sample-live.ts";
import { claimDevice, CloudStore, memoryStorage } from "./store.ts";

const row = (key, status = "settled") => ({ business_key: key, h: `${key}-${status}`, order_id: key, sku_id: null, product_id: null, product_name: null, shop_id: null, shop_name: null, content_type: null, content_id: null, order_type: null, commission_type: null, currency: null, status, order_date: "2026-12-01 08:00:00", settlement_date: null, gmv: 1000, units_sold: 1, units_refunded: 0, estimated_commission: 100, final_received: null });
const ts = (ms) => ({ toMillis: () => ms });
const entry = (order) => ({ fileSha: "f", filename: `${order}.xlsx`, importedAt: ts(order), order, rowCount: 2, plannedChunkCount: 1, chunkCount: 1, attemptId: "ab12cd34", staleAttempts: [], spanFirst: null, spanLast: null, stats: { inserted: 2, updated: 0, unchanged: 0, rejected: 0 }, state: "committed", undoneAt: null, uploadedBy: { label: "Máy A" } });
const rows = { b1: [row("A|1|x", "pending"), row("A|2|x")], b2: [row("A|1|x"), row("A|3|x")] };
const shards = new Map([["A_2026", { schema: 1, batches: { b1: entry(1_000), b2: entry(2_000) } }]]);
const settings = (name, target) => ({ accounts: { A: { displayName: name, displayOrder: 0, active: true } }, targets: { A: { "2026-12": { value: target, at: 1 } } } });

test("new accounts or targets reuse the folded history and give the same model as a fresh fold", async () => {
  let reads = 0;
  const store = Object.assign(Object.create(CloudStore.prototype), {
    ready: Promise.resolve(), failure: null, cache: null, index: { shards: { A_2026: 1 } }, settingsDoc: settings("Một", 5),
    readShards: async () => (reads++, shards),
    entryRows: async (item) => rows[item.id],
  });
  const first = await store.loaded();
  store.settingsDoc = settings("Hai", 9);
  const second = await store.loaded();
  assert.equal(reads, 1);
  assert.equal(second.fold, first.fold);
  assert.equal(second.model.lines, first.model.lines);

  const { input, metas } = assemble(liveEntries(shards), (item) => rows[item.id]);
  const fresh = buildReportModel(input, metas, settings("Hai", 9));
  for (const part of ["lines", "batches", "settings"]) assert.deepEqual(second.model[part], fresh[part], part);
  assert.deepEqual(second.model.spans(), fresh.spans());

  // A new shard revision still folds again, and so does invalidate() after an import or undo.
  store.index = { shards: { A_2026: 2 } };
  assert.notEqual((await store.loaded()).fold, first.fold);
  store.invalidate();
  await store.loaded();
  assert.equal(reads, 3);
});

test("the LIVE being run is found again by its user and by no other", () => {
  const storage = memoryStorage();
  claimDevice(storage, "a");
  storage.setItem(LIVE_SESSION_KEY, "running");
  claimDevice(storage, "a");
  assert.equal(storage.getItem(LIVE_SESSION_KEY), "running");
  claimDevice(storage, "b");
  assert.equal(storage.getItem(LIVE_SESSION_KEY), null);
});

// The index can announce a new revision while the shard can only be read from the cache (the connection just dropped).
test("a model built from a stale cached shard is rebuilt once the network is back", async () => {
  let stale = true;
  let reads = 0;
  const store = Object.assign(Object.create(CloudStore.prototype), {
    ready: Promise.resolve(), failure: null, cache: null, storage: memoryStorage(), uid: "u", index: { shards: { A_2026: 2 } }, settingsDoc: settings("Một", 5),
    refs: { shard: (id) => id }, quotaSpent: () => false, seenKey: () => "seen",
    fetch: async () => (reads++, { exists: () => true, metadata: { fromCache: stale }, data: () => shards.get("A_2026") }),
    entryRows: async (item) => rows[item.id],
  });
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  try {
    await store.loaded();
    await store.loaded();
    assert.equal(reads, 1, "offline, the stale fold is reused");
  } finally {
    delete navigator.onLine;
  }
  stale = false;
  await store.loaded();
  assert.equal(reads, 2);
  await store.loaded();
  assert.equal(reads, 2, "a fresh fold stays cached");
});

test("the connection coming back announces a revision only when a stale shard was folded", () => {
  const events = new EventTarget();
  const stops = [];
  let announced = 0;
  const store = Object.assign(Object.create(CloudStore.prototype), { cache: null, announceRevision: () => announced++, onDispose: (stop) => stops.push(stop) });
  store.watchConnection(events);
  const online = () => events.dispatchEvent(new Event("online"));
  online();
  store.cache = { stale: { shard: false } };
  online();
  assert.equal(announced, 0);
  store.cache.stale.shard = true;
  online();
  assert.equal(announced, 1);
  stops.forEach((stop) => stop());
  online();
  assert.equal(announced, 1, "an ended session stops listening");
});
