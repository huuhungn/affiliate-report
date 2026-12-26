import assert from "node:assert/strict";
import test from "node:test";

import { allowLiveTimer, bagTime, clockText, metAt, moveItem, parseSession, setOpenSampleKeys, startSession, storeSession, togglePin } from "./sample-live.ts";

const MIN = 60_000;

test("a sample meets the criteria ten minutes after it went into the bag, once it was pinned", () => {
  const item = { added_at: 5 * MIN, pinned_at: 6 * MIN };
  assert.equal(metAt(item, 15 * MIN - 1), null);
  assert.equal(metAt(item, 15 * MIN), 15 * MIN);
  // Not the end of the LIVE: a deadline inside a long LIVE is still met on time.
  assert.equal(metAt(item, 90 * MIN), 15 * MIN);
  assert.equal(metAt({ ...item, pinned_at: null }, 90 * MIN), null);
  // Pinned after the ten minutes: only then were both true.
  assert.equal(metAt({ ...item, pinned_at: 40 * MIN }, 90 * MIN), 40 * MIN);
  // Ticked here after the LIVE was over: it was pinned during it, at the latest at its end.
  assert.equal(metAt({ ...item, pinned_at: 40 * MIN }, 20 * MIN), 20 * MIN);
});

test("the time in the bag stops at the ten minutes and never runs backwards", () => {
  const item = { added_at: 0, pinned_at: null };
  assert.deepEqual(bagTime(item, 4 * MIN), { progress: 0.4, leftMs: 6 * MIN });
  assert.deepEqual(bagTime(item, 60 * MIN), { progress: 1, leftMs: 0 });
  // The device clock was set back.
  assert.deepEqual(bagTime(item, -MIN), { progress: 0, leftMs: 10 * MIN });
});

test("the clock shows hours only when there are any", () => {
  assert.equal(clockText(65_400), "1:05");
  assert.equal(clockText(3_723_000), "1:02:03");
  assert.equal(clockText(-5), "0:00");
});

test("a stored LIVE is read back whole or not at all", () => {
  const session = { account: "A", started_at: 1, items: { k: { added_at: 2, pinned_at: 3 }, l: { added_at: 2, pinned_at: null } } };
  assert.deepEqual(parseSession(JSON.stringify(session)), session);
  for (const raw of [null, "", "{", "null", "[]", '{"account":"A","started_at":1}', '{"account":"A","started_at":"1","items":{}}', '{"account":"A","started_at":1,"items":{"k":{"pinned_at":3}}}', '{"account":"A","started_at":1,"items":{"k":{"added_at":2}}}', '{"account":"A","started_at":1,"items":{"k":null}}']) {
    assert.equal(parseSession(raw), null, String(raw));
  }
});

test("a pin taken off by mistake and put back at once keeps its time, a later one gets its own", () => {
  const off = togglePin({ added_at: 0, pinned_at: 2 * MIN }, undefined, 30 * MIN);
  assert.equal(off.item.pinned_at, null);
  assert.equal(togglePin(off.item, off.unpinned, 30.5 * MIN).item.pinned_at, 2 * MIN);
  assert.equal(togglePin(off.item, off.unpinned, 40 * MIN).item.pinned_at, 40 * MIN);
  assert.equal(togglePin({ added_at: 0, pinned_at: null }, undefined, 5 * MIN).item.pinned_at, 5 * MIN);
});

test("the Android countdown runs to when the last sample added has had its ten minutes, and names none", () => {
  const sent = [];
  const stored = new Map();
  const bridge = { updateLiveTimer(payload) { assert.equal(this, bridge); sent.push(payload); } };
  globalThis.window = { AffiliateReportAndroid: bridge, localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) } };
  try {
    const session = startSession("A", ["mẫu một", "mẫu hai"], 1_000);
    storeSession(session);
    assert.deepEqual(JSON.parse(sent.at(-1)), { at: 1_000 + 10 * MIN, minutes: 10, samples: 2, unpinned: 2 });
    storeSession({ ...session, items: { ...session.items, "mẫu một": { added_at: 1_000, pinned_at: 2_000 }, "mẫu ba": { added_at: 5 * MIN, pinned_at: null } } });
    assert.deepEqual(JSON.parse(sent.at(-1)), { at: 15 * MIN, minutes: 10, samples: 3, unpinned: 2 });
    const before = sent.length;
    setOpenSampleKeys(new Set(["mẫu một", "mẫu hai", "mẫu ba", "another account's"]));
    assert.equal(sent.length, before, "nothing new to say: a countdown swiped away stays away");
    setOpenSampleKeys(new Set(["mẫu một"])); // the others were returned or deleted on their own
    assert.deepEqual(JSON.parse(sent.at(-1)), { at: 1_000 + 10 * MIN, minutes: 10, samples: 1, unpinned: 0 });
    setOpenSampleKeys(new Set());
    assert.equal(sent.at(-1), "");
    setOpenSampleKeys(new Set(["mẫu một", "mẫu hai", "mẫu ba"])); // undone
    assert.equal(JSON.parse(sent.at(-1)).samples, 3);
    storeSession(null); // ended or discarded
    assert.equal(sent.at(-1), "");
    storeSession(startSession("A", [], 1_000)); // nothing in the bag, nothing to wait for
    assert.equal(sent.at(-1), "");
  } finally {
    delete globalThis.window;
  }
});

test("the notification permission is asked for in the app only, and what Android dropped is sent again", async () => {
  const sent = [];
  const stored = new Map();
  let asked = 0;
  let answer = "granted";
  const plugin = { requestPermissions: async () => { asked += 1; return { display: answer }; } };
  const page = (bridge) => ({ AffiliateReportAndroid: bridge, Capacitor: { Plugins: { LocalNotifications: plugin } }, localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) } });
  try {
    globalThis.window = page({}); // an APK without the countdown
    await allowLiveTimer();
    assert.equal(asked, 0);
    globalThis.window = page({ updateLiveTimer: (payload) => sent.push(payload) });
    setOpenSampleKeys(new Set(["k"]));
    storeSession(startSession("A", ["k"], 1_000));
    await allowLiveTimer();
    assert.deepEqual([asked, sent.length], [1, 2]);
    assert.equal(sent[1], sent[0]);
    answer = "denied";
    await allowLiveTimer();
    assert.deepEqual([asked, sent.length], [2, 2]);
    plugin.requestPermissions = async () => { throw new Error("no"); };
    await allowLiveTimer(); // the LIVE is not affected
  } finally {
    delete globalThis.window;
  }
});

test("a sample put back under a new key keeps its place in the bag, and only in a session that had it", () => {
  const session = { account: "A", started_at: 0, items: { old: { added_at: 1, pinned_at: 2 }, other: { added_at: 3, pinned_at: null } } };
  assert.deepEqual(moveItem(session, "old", "new").items, { other: { added_at: 3, pinned_at: null }, new: { added_at: 1, pinned_at: 2 } });
  assert.equal(moveItem(session, "gone", "new"), null);
  assert.equal(moveItem(session, undefined, "new"), null);
});
