import assert from "node:assert/strict";
import test from "node:test";

import { CloudError } from "./sample-model.ts";
import { accountItems, checkMonth, checkTarget, cleanDisplayName, nextOrder, normalizeCode, preferences, previousMonth, routeViews, sanitizeViewFilters, storedLayout, targetRows, validateLayout } from "./settings-model.ts";

test("account codes are upper-cased, may hold dots, and ALL is reserved", () => {
  assert.equal(normalizeCode(" sarah.reign "), "SARAH.REIGN");
  assert.throws(() => normalizeCode("all"), /ALL/);
  assert.throws(() => normalizeCode("a b"), CloudError);
  assert.throws(() => normalizeCode(""), CloudError);
});

test("display names default to the code and stop at 128 characters", () => {
  assert.equal(cleanDisplayName(undefined, "A"), "A");
  assert.throws(() => cleanDisplayName("x".repeat(129), "A"), /128/);
});

test("accounts list in display order, ties by code; new ones go 10 past the last", () => {
  const accounts = { B: { displayName: "B", displayOrder: 10, active: true }, A: { displayName: "A", displayOrder: 10, active: true }, C: { displayName: "C", displayOrder: 5, active: false } };
  assert.deepEqual(accountItems(accounts).map((a) => a.code), ["C", "A", "B"]);
  assert.equal(nextOrder(accounts), 20);
  assert.equal(nextOrder({}), 10);
});

test("targets: rows by month then account, month and value checked, previous month wraps the year", () => {
  const settings = { targets: { B: { "2026-12": { value: 5 } }, A: { "2026-12": { value: 7 }, "2026-11": { value: 1 } }, ALL: { "2026-12": { value: 99 } } } };
  assert.deepEqual(targetRows(settings, "2026-12"), [{ account: "A", month: "2026-12", daily_target_commission: 7 }, { account: "ALL", month: "2026-12", daily_target_commission: 99 }, { account: "B", month: "2026-12", daily_target_commission: 5 }]);
  assert.equal(targetRows(settings).length, 4); // ALL, the scope-wide target, is listed like legacy
  assert.deepEqual(targetRows(settings, "2026-12", ["ALL"]).map((row) => row.account), ["ALL"]);
  assert.equal(previousMonth("2027-01"), "2026-12");
  assert.equal(previousMonth("2026-12"), "2026-11");
  assert.throws(() => checkMonth("2026-13"), CloudError);
  assert.throws(() => checkTarget(-1), CloudError);
  assert.throws(() => checkTarget(1.5), CloudError);
});

test("preferences fall back to the defaults when a stored value is bad", () => {
  const empty = preferences({});
  assert.equal(empty.theme, "system");
  assert.equal(empty.sidebar_collapsed, false);
  assert.equal(empty.dashboard_layout.order.length, 9);
  assert.equal(preferences({ prefs: { theme: "neon", dashboard_layout: { schema: 1, order: [], hidden: [] } } }).theme, "system");
  assert.throws(() => validateLayout({ schema: 1, order: ["trend"], hidden: [] }), CloudError);
});

test("a layout stored before the streaks widget keeps its order and hidden list and gains it after the trend", () => {
  const legacy = { schema: 1, order: ["recent_imports", "trend", "today_pulse", "target_progress", "action_alerts", "account_contribution", "settlement", "data_freshness"], hidden: ["settlement"] };
  assert.deepEqual(validateLayout(legacy), { schema: 1, order: ["recent_imports", "trend", "streaks", "today_pulse", "target_progress", "action_alerts", "account_contribution", "settlement", "data_freshness"], hidden: ["settlement"] });
  assert.deepEqual(preferences({ prefs: { dashboard_layout: legacy } }).dashboard_layout.order.slice(0, 3), ["recent_imports", "trend", "streaks"]);
  // An unknown id in the hidden list is still refused.
  assert.throws(() => validateLayout({ ...legacy, hidden: ["nope"] }), CloudError);
});

test("saved view filters: strict refuses, lenient drops, the route decides what is allowed", () => {
  assert.deepEqual(sanitizeViewFilters("orders", { account: ["A"], sort: "gmv", bogus: 1, direction: "up" }, false), { schema: 1, account: ["A"], sort: "gmv" });
  assert.throws(() => sanitizeViewFilters("dashboard", { search: "x" }, true), /không hỗ trợ/);
  assert.throws(() => sanitizeViewFilters("orders", { direction: "up" }, true), /direction/);
  assert.throws(() => sanitizeViewFilters("dashboard", { account: ["ALL"] }, true), /account/);
  assert.deepEqual(sanitizeViewFilters("analytics", { group_by: "week", top: 5, month: "2026-12" }, true), { schema: 1, group_by: "week", top: 5, month: "2026-12" });
});

test("a route's views list the default first, then by name", () => {
  const view = (name, isDefault, route = "orders") => ({ route, name, filters: {}, isDefault, createdAt: 0, updatedAt: 0 });
  const settings = { views: { 1: view("b", false), 2: view("a", false), 3: view("z", true), 4: view("x", false, "dashboard") } };
  assert.deepEqual(routeViews(settings, "orders").map((v) => v.name), ["z", "a", "b"]);
  assert.equal(routeViews(settings, "orders")[0].id, 3);
});

test("new widget preferences round-trip while the stored layout stays readable by old clients", () => {
  const layout = preferences({}).dashboard_layout;
  layout.order = ["streaks", ...layout.order.filter((id) => id !== "streaks")];
  layout.hidden = ["streaks", "settlement"];
  const prefs = storedLayout(layout);
  assert.equal(prefs.dashboard_layout.order.length, 8);
  assert.equal(prefs.dashboard_layout.order.includes("streaks"), false);
  assert.deepEqual(prefs.dashboard_layout.hidden, ["settlement"]);
  assert.deepEqual(preferences({ prefs }).dashboard_layout, { ...layout, hidden: ["settlement", "streaks"] });
  // An old client edits only the legacy field, preserving the separate new-widget setting.
  prefs.dashboard_layout.order.reverse();
  const result = preferences({ prefs }).dashboard_layout;
  assert.equal(result.order[0], "streaks");
  assert.deepEqual(result.order.slice(1), prefs.dashboard_layout.order);
  assert.deepEqual(result.hidden, ["settlement", "streaks"]);
});
