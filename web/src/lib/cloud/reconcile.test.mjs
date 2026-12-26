// What reconcileOutbox does about edits made while it is still waiting for the server. Firestore is a stand-in here, so
// the wait and the answer happen exactly when the test says.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const world = (globalThis.__reconcile = {});
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "firebase/firestore" && context.parentURL?.endsWith("/cloud/commands.ts")) {
      const code = `export class Timestamp {} export const deleteField = () => null; export const serverTimestamp = () => null;
        export const waitForPendingWrites = () => globalThis.__reconcile.settled();
        export const getDocFromServer = async (ref) => ({ exists: () => true, metadata: { fromCache: false }, data: () => globalThis.__reconcile.server[ref] });`;
      return { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

const { reconcileOutbox } = await import("./commands.ts");
const { Outbox, SettingsJournal } = await import("./outbox.ts");
const { clearNotices, getNotices } = await import("./notices.ts");
const { memoryStorage } = await import("./store.ts");

const stamp = (ms) => ({ toMillis: () => ms });
function fixture() {
  const storage = memoryStorage();
  world.server = {};
  clearNotices();
  return { db: {}, journal: new SettingsJournal(storage, "journal"), outbox: new Outbox(storage, "outbox"), refs: { settings: "settings", sample: (id) => id } };
}
/** waitForPendingWrites stays open until `answer` is called. */
function held() {
  let answer;
  const promise = new Promise((resolve) => (answer = resolve));
  world.settled = () => promise;
  return () => answer();
}

const target = (value) => [[["targets", "A", "2026-10"], { value }]];

test("a sample edited again while its older edit is being checked is not reported as refused", async () => {
  const store = fixture();
  const answer = held();
  store.outbox.put("s1", { note: "first" }, 1000);
  store.outbox.put("s2", { note: "gone" }, 1000);
  const run = reconcileOutbox(store);
  await new Promise((resolve) => setTimeout(resolve, 20));
  store.outbox.put("s1", { note: "second" }, 2000); // the newer edit, on the server by the time it is read
  store.outbox.ack("s2", 1000);
  world.server = { s1: { status: "todo", note: "second", clientUpdatedAt: stamp(2000) }, s2: { status: "todo", note: "newer", clientUpdatedAt: stamp(3000) } };
  answer();
  await run;
  assert.deepEqual(getNotices(), []);
  assert.deepEqual(store.outbox.list().map((entry) => [entry.id, entry.status]), [["s1", "pending"]]);
});

test("a setting changed again while its older edit is being checked is not reported as lost", async () => {
  const store = fixture();
  const answer = held();
  store.journal.put({ id: "before", writes: target(100) });
  const run = reconcileOutbox(store);
  await new Promise((resolve) => setTimeout(resolve, 20));
  store.journal.put({ id: "during", writes: target(200) });
  store.journal.ack("during"); // answered before the check reads the server
  world.server = { settings: { targets: { A: { "2026-10": { value: 200 } } } } };
  answer();
  await run;
  assert.deepEqual(getNotices(), []);
  assert.deepEqual(store.journal.list(), []);
});

test("a setting is judged only after the queued writes were answered", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fixture();
  held();
  store.journal.put({ id: "slow", writes: target(100) });
  world.server = { settings: {} };
  const run = reconcileOutbox(store);
  t.mock.timers.tick(60_000);
  await run;
  assert.deepEqual(getNotices(), []);
  assert.deepEqual(store.journal.list().map((entry) => entry.id), ["slow"], "kept for the next check");

  world.settled = async () => {};
  await reconcileOutbox(store);
  assert.equal(getNotices().length, 1);
});
