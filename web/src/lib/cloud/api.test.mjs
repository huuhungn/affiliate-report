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
    async settings() { return { accounts: globalThis.__session.accounts ?? {}, prefs: globalThis.__session.prefs }; }
    quotaLifted() { return Boolean(globalThis.__session.quotaLifted); }
    async loaded() { return { model: globalThis.__session.model, rankOf: new Map(), input: { batches: globalThis.__session.batches ?? [] } }; }
    dispose() { this.disposed = true; }
  }`,
  "./importer.ts": "export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; export const importFile = async () => globalThis.__session.outcome; export const undoBatch = 0;",
  "./compact.ts": "export const maintainAfterImport = async () => { globalThis.__session.compactions++; };",
  "./devices.ts": "export const recordDevice = async () => {};",
  "../reminders.ts": "export const cancelReminders = async () => {}; export const resumeReminders = () => {};",
  "../home-widget.ts": "export const clearHomeWidget = () => {}; export const widgetCommission = async (today, load, accounts, raced) => ({ today, race: raced() });",
  "./commands.ts": `export class SampleIds {} export const reconcileOutbox = async () => {}; export const sampleList = (_ids, items) => items;
    export const createView = 0, loadViews = 0;`,
};
const url = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/api") return url("export const loadSamples = () => globalThis.__session.loadSamples();");
    if (specifier === "../sample-store") return next("../sample-store.ts", context);
    if (specifier === "../engine/race.ts" && globalThis.__session.raceChunkGone) throw new Error("chunk gone");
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
const { aliasKey } = await import("./column-aliases.ts");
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
  assert.equal((await api.loadOrders({ search: "den ngu" })).total, 2);
  assert.equal((await api.loadOrders({ search: "đèn ngu" })).total, 0);
});

test("an archived account keeps its name for the samples that still list it, and is offered nowhere else", async () => {
  world.accounts = { LIVE_ONE: { displayName: "Live", displayOrder: 1, active: true }, OLD: { displayName: "Old shop", displayOrder: 2, active: false } };
  const meta = await api.loadMeta();
  delete world.accounts;
  assert.deepEqual(meta.accounts, ["LIVE_ONE"]);
  assert.deepEqual(meta.account_items.map((item) => [item.display_name, item.active]), [["Live", true], ["Old shop", false]]);
});

// Picked files go oldest export first. A date column TikTok renamed must not make the newest file look the oldest.
test("picked files are ordered by their dates, reading renamed date columns, and left alone when one has none", async () => {
  const { default: writeXlsxFile } = await import("write-excel-file/universal-single-thread");
  const exportFile = async (name, header, settled) => {
    const sheet = [["Ngày đặt hàng", header], ["01/03/2026 08:00:00", settled]].map((cells) => cells.map((value) => ({ value, type: String })));
    return new File([await (await writeXlsxFile(sheet).toBlob()).arrayBuffer()], name);
  };
  const older = await exportFile("older.xlsx", "Ngày quyết toán hoa hồng", "15/03/2026 08:00:00");
  const newer = await exportFile("newer.xlsx", "Ngày TT", "02/04/2026 08:00:00");
  const names = async (files) => (await api.oldestExportFirst(files)).map((file) => file.name);

  assert.deepEqual(await names([older, newer]), ["older.xlsx", "newer.xlsx"], "an unknown column gives no date: the picked order stays");
  world.prefs = { column_aliases: { [aliasKey("Ngày TT")]: { header: "Ngày TT", field: "Ngày quyết toán hoa hồng", at: 1 } } };
  try {
    assert.deepEqual(await names([newer, older]), ["older.xlsx", "newer.xlsx"]);
    // An unreadable file fails at import, wherever it stands, and does not stop the others being ordered.
    assert.deepEqual(await names([newer, new File(["nothing"], "broken.xlsx"), older]), ["broken.xlsx", "older.xlsx", "newer.xlsx"]);
  } finally {
    delete world.prefs;
  }
});

test("picked files with the same date and no shared proof go by their file time, then by name", async () => {
  const { default: writeXlsxFile } = await import("write-excel-file/universal-single-thread");
  const sheet = [["Ngày đặt hàng", "Ngày quyết toán hoa hồng"], ["01/03/2026 08:00:00", ""]].map((cells) => cells.map((value) => ({ value, type: String })));
  const bytes = await (await writeXlsxFile(sheet).toBlob()).arrayBuffer();
  const file = (name, lastModified) => new File([bytes], name, { lastModified });
  const names = async (files) => (await api.oldestExportFirst(files)).map((item) => item.name);
  const picked = [file("b.xlsx", 2000), file("c.xlsx", 1000), file("a.xlsx", 2000)];
  assert.deepEqual(await names(picked), ["c.xlsx", "a.xlsx", "b.xlsx"]);
  assert.deepEqual(await names([...picked].reverse()), ["c.xlsx", "a.xlsx", "b.xlsx"]);
});

// Compacting right away would fold the batch into a snapshot, which cannot be undone.
test("a re-import that kept a place older than the compaction age is not compacted right away", async () => {
  const day = 24 * 60 * 60 * 1000;
  world.outcome = { batchId: "b", duplicate: false, stats: { inserted: 1, updated: 0, unchanged: 0, rejected: 0 }, rejectedRows: [], warnings: [], columnMatches: [], rememberable: [] };
  world.compactions = 0;
  const upload = async (order) => {
    world.batches = [{ id: "b", order }];
    await api.uploadExport("A", new File(["x"], "a.xlsx"));
    return world.compactions;
  };
  assert.equal(await upload(Date.now() - 91 * day), 0);
  assert.equal(await upload(Date.now() - 89 * day), 1);
});

test("a race chunk that no longer loads leaves the widget figures without the line", async () => {
  // A tab left open across a deploy asks for a file that is gone; the streak and coming cash are asked for beside this.
  world.accounts = { A: { displayName: "A", displayOrder: 0, active: true } };
  world.model = buildReportModel({ batches: [] }, [], { accounts: world.accounts, targets: {} });
  world.raceChunkGone = true;
  try {
    assert.deepEqual(await api.loadWidgetCommission("2026-12-25"), { today: "2026-12-25", race: null });
  } finally {
    world.raceChunkGone = false;
  }
});
