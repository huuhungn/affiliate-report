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
