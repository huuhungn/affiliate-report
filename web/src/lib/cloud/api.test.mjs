// The cloud api with Firebase and the store stubbed: what a session leaves in memory, and what a request passes on.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const world = (globalThis.__session = { auth: null, samples: null, loadSamples: null });
const stubs = {
  "firebase/auth": "export const onAuthStateChanged = (_auth, listener) => { globalThis.__session.auth = listener; return () => {}; };",
  "./app.ts": "export const openCloud = () => ({ auth: { currentUser: { uid: 'a' } }, db: {} });",
  "./auth.ts": "export const currentUser = async () => (globalThis.__session.starting?.(), globalThis.__session.signedOut) ? { status: 'signed-out' } : { status: 'ready', user: { uid: globalThis.__session.uid ?? 'a' } }; export const retryCacheClear = async () => true; export const signOutCloud = async () => ({});",
  "./store.ts": `export class CloudStore {
    disposed = false;
    constructor() { this.uid = 'a'; globalThis.__session.store = this; }
    onRevision() {}
    onDispose() {}
    onSamples(listener) { globalThis.__session.samples = listener; }
    async settings() { return { accounts: globalThis.__session.accounts ?? {} }; }
    quotaLifted() { return Boolean(globalThis.__session.quotaLifted); }
    async loaded() { return { model: globalThis.__session.model }; }
    dispose() { this.disposed = true; }
  }`,
  "./devices.ts": "export const recordDevice = async () => {};",
  "../reminders.ts": "export const cancelReminders = async () => {}; export const resumeReminders = () => {};",
  "../home-widget.ts": "export const clearHomeWidget = () => {}; export const widgetCommission = async () => ({});",
  "./commands.ts": `export class SampleIds {} export const reconcileOutbox = async () => {}; export const sampleList = (_ids, items) => items;
    export const createView = 0, loadViews = 0;`,
};
const url = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/api") return url("export const loadSamples = () => globalThis.__session.loadSamples();");
    if (specifier === "../sample-store") return next("../sample-store.ts", context);
    const parent = context.parentURL ?? "";
    if (parent.endsWith("/cloud/api.ts") && Object.hasOwn(stubs, specifier) && specifier !== "./commands.ts") return url(stubs[specifier]);
    return next(specifier, context);
  },
});

const { row } = await import("../engine/engine-testkit.mjs");
const { buildReportModel } = await import("../engine/report-model.ts");
const api = await import("./api.ts");
const { cache, onApiRefresh, remember, rememberSince } = await import("../use-api.ts");
const { fetchSamples, reloadSamples } = await import("../sample-store.ts");
const { addNotice, getNotices } = await import("./notices.ts");
const settle = () => new Promise((done) => setTimeout(done, 20));

test("a session ended from outside leaves no figures, samples or notices for the next user", async () => {
  await api.loadCurrentUser();
  world.loadSamples = async () => ({ items: [{ id: 1, product_name: "Of the first user" }] });
  await fetchSamples();
  remember("dashboard", { commission: 1 });
  const late = rememberSince(); // a report still being computed
  addNotice({ id: "sample:1", tone: "danger", text: "Of the first user" });
  world.samples([{ id: 2 }]); // a snapshot just before the end

  world.auth(null);
  late("analytics", { commission: 1 });
  await settle();

  assert.equal(cache.size, 0);
  assert.deepEqual(getNotices(), []);
  world.loadSamples = async () => ({ items: [] });
  assert.deepEqual(await fetchSamples(), []);
});

test("an open page loads again when its session ends from outside, not during a sign-out in this tab", async () => {
  let asked = 0;
  const stop = onApiRefresh(() => { asked += 1; });
  await api.loadCurrentUser();
  world.auth(null);
  await settle();
  assert.equal(asked, 1);

  await api.loadCurrentUser();
  world.store.dispose(); // what signOutCloud does before it signs out
  world.auth(null);
  await settle();
  assert.equal(asked, 1);

  let reloads = 0;
  globalThis.location = { reload() { reloads += 1; } };
  await api.loadCurrentUser();
  world.auth({ uid: "b" }); // another user signed in in another tab: dialogs and drafts must go too
  await settle();
  assert.deepEqual([asked, reloads], [1, 1]);
  delete globalThis.location;
  stop();
});

test("a session revoked while the store restarts after the quota reset takes the open page to sign-in", async () => {
  let asked = 0;
  const stop = onApiRefresh(() => { asked += 1; });
  await api.loadCurrentUser();
  world.quotaLifted = true;
  world.starting = () => {
    world.starting = null;
    world.signedOut = true;
    world.auth(null); // the new store has no listener yet, only the stopped one does
  };
  await assert.rejects(api.loadCurrentUser(), { status: 401 }); // the next call of an open page starts a new store
  await settle();
  assert.equal(asked, 1);

  await assert.rejects(api.loadCurrentUser(), { status: 401 }); // the reload it asked for must not ask again
  assert.equal(asked, 1);
  world.signedOut = false;
  api.resetSession();

  let reloads = 0;
  globalThis.location = { reload() { reloads += 1; } };
  world.quotaLifted = false;
  await api.loadCurrentUser();
  world.quotaLifted = true;
  world.starting = () => {
    world.starting = null;
    world.quotaLifted = false;
    world.uid = "b"; // another user signed in in another tab during the restart
  };
  await api.loadCurrentUser();
  assert.equal(reloads, 1);
  delete globalThis.location;
  delete world.uid;
  api.resetSession();
  stop();
});

test("a sample list still on its way when the session ends is not shown to the next one", async () => {
  await api.loadCurrentUser();
  let answer;
  world.loadSamples = () => new Promise((done) => { answer = done; });
  reloadSamples();
  const first = fetchSamples();
  world.auth({ uid: "b" });
  await settle();
  world.loadSamples = async () => ({ items: [{ id: 3 }] });
  const second = fetchSamples();
  answer({ items: [{ id: 1, product_name: "Of the first user" }] });
  await first;
  assert.deepEqual(await second, [{ id: 3 }]);
});

test("the order search matches a name typed or stored with combining tone marks", async () => {
  const rows = [row("A|1|S-1", 0, { product_name: "Đèn ngủ" }), row("A|2|S-1", 1, { product_name: "Đèn ngủ".normalize("NFD") })];
  const meta = { id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 2, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" };
  world.model = buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [meta], { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: {} });
  assert.equal((await api.loadOrders({ search: "đèn ngủ".normalize("NFD") })).total, 2);
  assert.equal((await api.loadOrders({ search: "ĐÈN NGỦ" })).total, 2);
});

test("an archived account keeps its name for the samples that still list it, and is offered nowhere else", async () => {
  world.accounts = { LIVE_ONE: { displayName: "Live", displayOrder: 1, active: true }, OLD: { displayName: "Old shop", displayOrder: 2, active: false } };
  const meta = await api.loadMeta();
  delete world.accounts;
  assert.deepEqual(meta.accounts, ["LIVE_ONE"]);
  assert.deepEqual(meta.account_items.map((item) => [item.display_name, item.active]), [["Live", true], ["Old shop", false]]);
});
