import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { client, mod, resetEmulators, stop } from "./harness.mjs";

const clients = [];
before(resetEmulators);
after(async () => { for (const c of clients) await stop(c); });

test("saving a new dashboard layout keeps the old wire layout and round-trips across clients", async () => {
  const a = await client("preferences-a");
  clients.push(a);
  const initial = await mod.commands.loadPreferences(a.store);
  const layout = {
    schema: 1,
    order: ["streaks", ...initial.dashboard_layout.order.filter((id) => id !== "streaks").reverse()],
    hidden: ["settlement", "streaks"],
  };
  await mod.commands.savePreferences(a.store, { dashboard_layout: layout });
  const b = await client("preferences-b");
  clients.push(b);
  await b.store.ready;
  assert.deepEqual((await mod.commands.loadPreferences(b.store)).dashboard_layout, layout);
  const stored = (await b.store.settings()).prefs;
  assert.equal(stored.dashboard_layout.order.length, 8);
  assert.equal(stored.dashboard_layout.order.includes("streaks"), false);
  assert.deepEqual(stored.dashboard_layout.hidden, ["settlement"]);
  assert.deepEqual(stored.streak_widget, { index: 0, hidden: true });
  await mod.commands.savePreferences(b.store, { theme: "dark" });
  assert.deepEqual((await mod.commands.loadPreferences(b.store)).dashboard_layout, layout);
});

test("the note of a day reaches another client, outlives a preference write and is removed alone", async () => {
  const { deleteDayNote, loadDayNotes, savePreferences, saveDayNote } = mod.commands;
  const a = await client("notes-a");
  clients.push(a);
  await saveDayNote(a.store, "2026-12-12", " Flash sale ");
  await saveDayNote(a.store, "2026-12-01", "Live");
  const b = await client("notes-b");
  clients.push(b);
  await b.store.ready;
  await savePreferences(b.store, { theme: "light" });
  assert.deepEqual(await loadDayNotes(b.store), [{ day: "2026-12-01", text: "Live" }, { day: "2026-12-12", text: "Flash sale" }]);
  await deleteDayNote(b.store, "2026-12-01");
  assert.deepEqual(Object.keys((await b.store.settings()).prefs.day_notes), ["2026-12-12"]);
  await assert.rejects(deleteDayNote(b.store, "2026-02-30"), { name: "CloudError" });
});

// Copying a month and overwriting a view replace whole values: replayed from an offline queue, or computed from a stale
// cache, they would undo newer edits.
test("copying KPI targets and overwriting a saved view need the network and use what the server holds now", async () => {
  const { copyPreviousTargets, createAccount, createView, deleteView, loadViews, saveTarget, updateView } = mod.commands;
  const a = await client("bulk-a");
  const b = await client("bulk-b");
  clients.push(a, b);
  await createAccount(a.store, { code: "KPI", display_name: "Kpi" });
  await saveTarget(a.store, "KPI", "2026-10", 100);
  const view = await createView(a.store, { route: "dashboard", name: "Mine", filters: {} });
  const gone = await createView(a.store, { route: "dashboard", name: "Gone", filters: {} });
  await a.store.settings();
  // Another device moves on while this one's listeners are stopped, so its cache stays behind.
  a.store.dispose();
  await b.store.ready;
  await saveTarget(b.store, "KPI", "2026-11", 500);
  await deleteView(b.store, gone.id);

  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  try {
    await assert.rejects(copyPreviousTargets(a.store, "2026-11"), (error) => error.status === 503 && /cần có mạng/.test(error.message));
    await assert.rejects(updateView(a.store, view.id, { filters: { start: "2026-01-01" } }), (error) => error.status === 503 && /cần có mạng/.test(error.message));
  } finally {
    delete navigator.onLine;
  }

  const copied = await copyPreviousTargets(a.store, "2026-11");
  assert.deepEqual(copied.copied, []);
  assert.deepEqual(copied.kept, ["KPI"]);
  await assert.rejects(updateView(a.store, gone.id, { filters: {} }), (error) => error.status === 404);
  await updateView(a.store, view.id, { filters: { start: "2026-01-01" } });
  assert.deepEqual((await loadViews(b.store, "dashboard")).items.map((item) => item.name), ["Mine"]);
  assert.equal((await b.store.settings()).targets.KPI["2026-11"].value, 500);
});
