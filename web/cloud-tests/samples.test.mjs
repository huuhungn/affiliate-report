import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { client, mod, resetEmulators, stop } from "./harness.mjs";

const { createAccount, createSamples, updateSample, reconcileOutbox } = mod.commands;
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

test("a sample edit with an older clock than the server's is rejected and shown as a notice", async () => {
  const a = await open("samples-a");
  await createAccount(a.store, { code: "SMP", display_name: "Samples" });
  const [task] = await createSamples(a.store, a.ids, { account: "SMP", product_names: ["Shirt"], deadline_at: DEADLINE }, NOW);
  await updateSample(a.store, a.ids, task.id, { note: "newer" }, NOW + 5000);

  await assert.rejects(updateSample(a.store, a.ids, task.id, { note: "stale" }, NOW - 5000), (error) => {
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
