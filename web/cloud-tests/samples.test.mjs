import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { client, mod, resetEmulators, stop } from "./harness.mjs";

const { createAccount, createSamples, deleteSample, restoreSample, updateSample, reconcileOutbox } = mod.commands;
const NOW = Date.now(); // the rules refuse a clientUpdatedAt more than a day ahead of the server
const DEADLINE = "2027-01-10T10:00:00+07:00";

const clients = [];
before(resetEmulators);
after(async () => {
  for (const c of clients) await stop(c);
});

async function open(name, storage) {
  const c = await client(name, undefined, storage);
  clients.push(c);
  await c.store.ready;
  return c;
}

test("a sample edit the rules refuse is shown as a notice", async () => {
  const a = await open("samples-a");
  await createAccount(a.store, { code: "SMP", display_name: "Samples" });
  const [task] = await createSamples(a.store, a.ids, { account: "SMP", product_names: ["Shirt"], deadline_at: DEADLINE }, NOW);
  // The clock guard: a device more than a day ahead is refused.
  await assert.rejects(updateSample(a.store, a.ids, task.id, { note: "from the future" }, NOW + 3 * 86_400_000), (error) => {
    assert.equal(error.status, 403);
    return true;
  });
  const uuid = a.ids.uuidOf(task.id);
  assert.equal(a.store.outbox.list().find((entry) => entry.id === uuid)?.status, "rejected");
  assert.ok(mod.notices.getNotices().some((notice) => notice.tone === "warning" || notice.tone === "danger"));
});

test("a write that never reached the server is sent again after a restart, and a settled one clears", async () => {
  const storage = mod.store.memoryStorage();
  const first = await open("samples-restart-1", storage);
  const [task] = await createSamples(first.store, first.ids, { account: "SMP", product_names: ["Hat"], deadline_at: DEADLINE }, NOW);
  const uuid = first.ids.uuidOf(task.id);
  // The app was closed between the local write and the server: only the outbox remembers it.
  first.store.outbox.put(uuid, { note: "kept across restart" }, NOW + 9000);
  await stop(first);
  clients.splice(clients.indexOf(first), 1);

  const second = await open("samples-restart-2", storage);
  assert.equal(second.store.outbox.pending().length, 1);
  await reconcileOutbox(second.store);
  assert.equal(second.store.outbox.pending().length, 0);
  const { getDocFromServer } = await import("firebase/firestore");
  const snap = await getDocFromServer(second.store.refs.sample(uuid));
  assert.equal(snap.data().note, "kept across restart");
});

test("samples posted long ago still reach a new device, from the server once and then from the cache", async () => {
  const writer = await open("samples-history-writer");
  const [old, recent] = await createSamples(writer.store, writer.ids, { account: "SMP", product_names: ["Old video", "New video"], deadline_at: DEADLINE }, NOW);
  await updateSample(writer.store, writer.ids, old.id, { status: "posted", posted_at: new Date(NOW - 40 * 86_400_000).toISOString() }, NOW + 1000);
  await updateSample(writer.store, writer.ids, recent.id, { status: "posted", posted_at: new Date(NOW - 86_400_000).toISOString() }, NOW + 1000);
  const oldId = writer.ids.uuidOf(old.id);

  const storage = mod.store.memoryStorage();
  const reader = await open("samples-history-reader", storage);
  const names = async (c) => (await c.store.samples()).filter((s) => s.status === "posted").map((s) => s.productName).sort();
  assert.deepEqual(await names(reader), ["New video", "Old video"]);
  assert.ok(storage.getItem(`ar.cloud.sampleHistory.${reader.uid}`), "the daily history read is remembered");

  // Reopened the same day (a second store over the same cache; Node's test cache lives in memory): the history comes
  // from the cache, not from another server read.
  const key = `ar.cloud.sampleHistory.${reader.uid}`;
  storage.setItem(key, String(Date.now() - 60_000)); // read a minute ago
  const stamp = storage.getItem(key);
  const again = new mod.store.CloudStore(reader.cloud.db, reader.uid, storage);
  try {
    assert.ok((await again.samples()).some((s) => s.id === oldId));
    assert.equal(storage.getItem(key), stamp, "no second history read the same day");
  } finally {
    again.dispose();
  }
});

test("a sample planned for a LIVE is taken by the rules, and so is its return and the undo of it", async () => {
  const a = await open("samples-live");
  const [task] = await createSamples(a.store, a.ids, { account: "SMP", product_names: ["Lamp"], deadline_at: DEADLINE, live: true }, NOW);
  assert.equal(task.video_url, "https://www.tiktok.com/live");
  assert.equal(task.status, "todo");
  // Stored to the second.
  const posted_at = new Date(Math.floor(NOW / 1000) * 1000).toISOString();
  const returned = await updateSample(a.store, a.ids, task.id, { status: "posted", posted_at, video_url: task.video_url }, NOW + 1000);
  assert.equal(returned.status, "posted");
  assert.equal(Date.parse(returned.posted_at), Date.parse(posted_at));
  const undone = await updateSample(a.store, a.ids, task.id, { status: "todo", video_url: "" }, NOW + 2000);
  assert.equal(undone.status, "todo");
  assert.equal(undone.video_url, null);
});

test("a returned sample that no listener holds can still be corrected and taken back", async () => {
  const a = await open("samples-unlisted");
  const [task] = await createSamples(a.store, a.ids, { account: "SMP", product_names: ["Kettle"], deadline_at: DEADLINE }, NOW);
  const uuid = a.ids.uuidOf(task.id);
  await updateSample(a.store, a.ids, task.id, { status: "posted" }, NOW + 1000);
  // What a refused "posted" listener leaves behind (the live project had no index for it; the emulator never asks for one).
  a.store.sampleRecords.delete(uuid);
  assert.ok(!(await a.store.samples()).some((s) => s.id === uuid), "no longer listed here");

  const undone = await updateSample(a.store, a.ids, task.id, { status: "todo" }, NOW + 2000);
  assert.equal(undone.status, "todo");
  assert.equal(undone.posted_at, null);
  assert.equal(undone.product_name, "Kettle");
});

test("with its listeners stopped, a sample is still edited as last saved, not as last listed", async () => {
  const a = await open("samples-frozen");
  const [task] = await createSamples(a.store, a.ids, { account: "SMP", product_names: ["Iron"], deadline_at: DEADLINE }, NOW);
  const uuid = a.ids.uuidOf(task.id);
  const stale = (await a.store.samples()).find((s) => s.id === uuid);
  a.store.samplesFrozen = true;
  await updateSample(a.store, a.ids, task.id, { status: "posted" }, NOW + 1000);
  a.store.sampleRecords.set(uuid, stale);

  const posted_at = "2026-12-01T03:00:00Z";
  assert.equal((await updateSample(a.store, a.ids, task.id, { posted_at }, NOW + 2000)).posted_at, posted_at);
  assert.equal((await updateSample(a.store, a.ids, task.id, { note: "x" }, NOW + 3000)).status, "posted");
});

test("a deleted sample is put back whole under a new id, and its old id stays deleted", async () => {
  const a = await open("samples-restore");
  const [task] = await createSamples(a.store, a.ids, { account: "SMP", product_names: ["Fan"], deadline_at: DEADLINE, note: "blue" }, NOW);
  const posted = await updateSample(a.store, a.ids, task.id, { status: "posted", posted_at: new Date(NOW - 3_600_000).toISOString(), video_url: "https://www.tiktok.com/@a/video/1", extended: true }, NOW + 1000);
  await deleteSample(a.store, a.ids, task.id, NOW + 2000);
  await assert.rejects(updateSample(a.store, a.ids, task.id, { note: "x" }, NOW + 3000), (error) => error.status === 404);

  const back = await restoreSample(a.store, a.ids, posted, NOW + 4000);
  assert.notEqual(back.id, task.id);
  assert.deepEqual({ ...back, id: 0 }, { ...posted, id: 0 });
  assert.ok((await a.store.samples()).some((s) => s.id === a.ids.uuidOf(back.id) && s.status === "posted"));
});

// Offline edit, app restarted offline, connection back: the session's only run at the start found no network.
test("a write refused while the app was away is reported when the connection comes back, once per session", async () => {
  const c = await open("samples-online");
  const [task] = await createSamples(c.store, c.ids, { account: "SMP", product_names: ["Cap"], deadline_at: DEADLINE }, NOW);
  await updateSample(c.store, c.ids, task.id, { note: "newer" }, NOW + 5000);
  const uuid = c.ids.uuidOf(task.id);
  c.store.outbox.put(uuid, { note: "offline edit" }, NOW - 5000);
  mod.notices.clearNotices();
  let connected = false;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => connected });
  try {
    let runs = 0;
    // No KPI or settings edit is queued here, so each run reads the settings journal exactly once.
    const journal = c.store.journal.list.bind(c.store.journal);
    c.store.journal.list = () => (runs++, journal());
    const events = new EventTarget();
    mod.commands.reconcileOnReconnect(c.store, events);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(mod.notices.getNotices().length, 0);

    connected = true;
    runs = 0;
    for (let i = 0; i < 3; i++) events.dispatchEvent(new Event("online"));
    for (let i = 0; i < 100 && !mod.notices.getNotices().length; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(mod.notices.getNotices().length, 1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.ok(runs <= 2, `three events while one run was busy queue one more, not ${runs}`);

    c.store.dispose();
    runs = 0;
    events.dispatchEvent(new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(runs, 0);
  } finally {
    delete navigator.onLine;
  }
});

test("a device with a slower clock can still edit, delete and undo", async () => {
  const c = await open("samples-slow-clock");
  const [task] = await createSamples(c.store, c.ids, { account: "SMP", product_names: ["Sock"], deadline_at: DEADLINE }, NOW + 60_000);
  const uuid = c.ids.uuidOf(task.id);
  // Asked of the server: the listener's copy can reach the store just after the write is answered.
  const { getDocFromServer } = await import("firebase/firestore");
  const stamp = async () => (await getDocFromServer(c.store.refs.sample(uuid))).data().clientUpdatedAt.toMillis();
  await updateSample(c.store, c.ids, task.id, { note: "slow" }, NOW - 60_000);
  const edited = await stamp();
  // Strictly later than what it replaced: the outbox reads an equal stamp with other fields as a refusal.
  assert.ok(edited > NOW + 60_000);
  await updateSample(c.store, c.ids, task.id, { note: "undone" }, NOW - 60_000);
  assert.ok((await stamp()) > edited);
  await deleteSample(c.store, c.ids, task.id, NOW - 60_000);
  assert.equal((await c.store.sample(uuid)).status, "deleted");
});

// The history is read once a day, so a return backdated past the window reached no listener of a device that reopened.
test("a sample another device returned weeks ago shows on a device opened again the same day", async () => {
  const storage = mod.store.memoryStorage();
  const before = await client("samples-backdated-1", undefined, storage);
  await before.store.ready;
  await stop(before);
  const other = await open("samples-backdated-2");
  const [task] = await createSamples(other.store, other.ids, { account: "SMP", product_names: ["Belt"], deadline_at: DEADLINE }, NOW);
  await updateSample(other.store, other.ids, task.id, { status: "posted", posted_at: new Date(NOW - 20 * 86_400_000).toISOString() }, NOW + 1000);

  const again = await open("samples-backdated-3", storage);
  assert.equal((await again.store.samples()).find((s) => s.id === other.ids.uuidOf(task.id))?.status, "posted");
});
