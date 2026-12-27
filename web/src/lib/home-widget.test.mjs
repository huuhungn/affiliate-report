import assert from "node:assert/strict";
import { test } from "node:test";
import { clearHomeWidget, clearWhenHidden, onAppOpenRequest, updateHomeWidget, WIDGET_SAMPLES, widgetCommission } from "./home-widget.ts";
import { setAmountsHidden } from "./hide-amounts.ts";
import { cancelReminders, resumeReminders } from "./reminders.ts";

const sample = (id, deadline_at, extra = {}) => ({ id, account: "A", product_name: `Mẫu ${id}`, deadline_at, status: "todo", extended: false, video_url: null, note: "private note", posted_at: null, ...extra });
// 08:00 on 25 December 2026 in Vietnam.
const NOW = new Date("2026-12-25T01:00:00Z");
const figures = (samples = [], accounts = []) => ({ day: "2026-12-25", dayCommission: 1_250_000, monthCommission: 45_000_000, accounts, samples });

/** A page inside the app, recording what reaches the bridge. */
function fakeApp() {
  const sent = [];
  const bridge = { updateWidget(payload) { assert.equal(this, bridge); sent.push(payload); } };
  globalThis.window = { AffiliateReportAndroid: bridge, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  return sent;
}

test("the payload holds the printed amounts and only the open samples, nearest deadline first", () => {
  const sent = fakeApp();
  try {
    updateHomeWidget(figures([
      sample(1, "2026-12-27T05:33:00Z"),
      sample(2, "2026-12-24T02:00:00Z"),
      sample(3, "2026-12-26T02:00:00Z", { status: "posted" }),
      sample(4, "2026-11-01T02:00:00Z"), // past the late window: nothing left to do
    ]), NOW);
    const payload = JSON.parse(sent[0]);
    assert.deepEqual(Object.keys(payload), ["day", "dayAmount", "monthAmount", "redDays", "samples", "accounts"]);
    assert.equal(payload.day, "2026-12-25");
    assert.equal(payload.dayAmount.replace(/\s/g, " "), "1.250.000 ₫");
    assert.equal(payload.monthAmount.replace(/\s/g, " "), "45.000.000 ₫");
    assert.equal(payload.redDays, 3);
    const at = Date.parse("2026-12-24T02:00:00Z");
    assert.deepEqual(payload.samples[0], { name: "Mẫu 2", at, until: at + 28 * 86_400_000, account: "A" });
    assert.deepEqual(payload.samples.map(({ name }) => name), ["Mẫu 2", "Mẫu 1"]);
  } finally {
    delete globalThis.window;
  }
});

test("the list and the names are bounded, without cutting a character in half", () => {
  const sent = fakeApp();
  try {
    const many = Array.from({ length: WIDGET_SAMPLES + 5 }, (_, id) => sample(id, "2026-12-26T02:00:00Z", { product_name: "🎁".repeat(100) }));
    updateHomeWidget(figures(many), NOW);
    const { samples } = JSON.parse(sent[0]);
    assert.equal(samples.length, WIDGET_SAMPLES);
    assert.equal(samples[0].name, "🎁".repeat(80));
  } finally {
    delete globalThis.window;
  }
});

test("hidden amounts stay hidden on the home screen", () => {
  const sent = fakeApp();
  try {
    setAmountsHidden(true);
    updateHomeWidget(figures(), NOW);
    assert.deepEqual([JSON.parse(sent[0]).dayAmount, JSON.parse(sent[0]).monthAmount], ["••• ₫", "••• ₫"]);
  } finally {
    setAmountsHidden(false);
    delete globalThis.window;
  }
});

test("hiding the amounts takes them off the home screen at once; showing them again waits for the figures", () => {
  const sent = fakeApp();
  Object.assign(globalThis.window, { addEventListener() {}, removeEventListener() {} });
  const stop = clearWhenHidden();
  try {
    setAmountsHidden(true);
    assert.deepEqual(sent, [""]);
    setAmountsHidden(false);
    assert.deepEqual(sent, [""]);
  } finally {
    stop();
    delete globalThis.window;
  }
});

test("sign-out clears the widget and a late update from that session does not refill it", async () => {
  const sent = fakeApp();
  try {
    await cancelReminders();
    clearHomeWidget();
    updateHomeWidget(figures(), NOW);
    assert.deepEqual(sent, [""]);
    resumeReminders();
    updateHomeWidget(figures(), NOW);
    assert.equal(sent.length, 2);
  } finally {
    resumeReminders();
    delete globalThis.window;
  }
});

test("outside the app, in an APK without the method, or when the app refuses, nothing happens", () => {
  try {
    for (const window of [undefined, {}, { AffiliateReportAndroid: { shareImage() {} } }]) {
      globalThis.window = window;
      updateHomeWidget(figures(), NOW);
      clearHomeWidget();
    }
    globalThis.window = { AffiliateReportAndroid: { updateWidget() { throw new Error("gone"); } } };
    clearHomeWidget();
  } finally {
    delete globalThis.window;
  }
});

test("a page asked for outside the app opens once: the tap that started the app, and later ones", () => {
  let waiting = "samples";
  const bridge = { takeOpenRequest() { assert.equal(this, bridge); const page = waiting; waiting = ""; return page; } };
  globalThis.window = Object.assign(new EventTarget(), { AffiliateReportAndroid: bridge });
  const tap = () => window.dispatchEvent(new Event("affiliate-report-open-request"));
  try {
    const opened = [];
    const off = onAppOpenRequest((path) => opened.push(path));
    assert.deepEqual(opened, ["/samples"]);
    tap(); // nothing waits, so an event alone opens nothing
    assert.equal(opened.length, 1);
    waiting = "imports";
    tap();
    assert.deepEqual(opened, ["/samples", "/imports"]);
    waiting = "somewhere/else"; // only the two pages the app knows
    tap();
    assert.equal(opened.length, 2);
    off();
    waiting = "samples";
    tap();
    assert.equal(opened.length, 2);
    // An APK without the method, and a browser.
    for (const without of [{ AffiliateReportAndroid: { updateWidget() {} } }, {}]) {
      globalThis.window = without;
      onAppOpenRequest(() => assert.fail("no app to ask"))();
    }
  } finally {
    delete globalThis.window;
  }
});

test("without orders today the figures are those of the last day that has some, and of its month", async () => {
  const days = { "2026-12-31": 40, "2026-12-02": 5, "2026-11-30": 100 };
  const load = async ({ start, end }) => {
    const inRange = Object.keys(days).filter((day) => day >= start && day <= end);
    return inRange.length
      ? { overview: [{ account: "A", actual_commission: 1 }, { account: "ALL", actual_commission: inRange.reduce((sum, day) => sum + days[day], 0) }], dataRange: null }
      : { overview: [], dataRange: { last_order_date: "2026-12-31" } };
  };
  assert.deepEqual(await widgetCommission("2026-12-31", load), { day: "2026-12-31", dayCommission: 40, monthCommission: 45, accounts: [] });
  assert.deepEqual(await widgetCommission("2027-01-01", load), { day: "2026-12-31", dayCommission: 40, monthCommission: 45, accounts: [] });
  const empty = async () => ({ overview: [], dataRange: { last_order_date: null } });
  assert.deepEqual(await widgetCommission("2027-01-01", empty), { day: "2027-01-01", dayCommission: 0, monthCommission: 0, accounts: [] });
});

test("each account gets its own last day with orders and its own amounts", async () => {
  const sold = { A: { "2026-12-31": 40, "2026-12-02": 5 }, B: { "2026-12-30": 7 }, C: {} };
  const load = async ({ start, end }, only) => {
    const rows = (only ?? Object.keys(sold)).map((code) => [code, Object.keys(sold[code]).filter((day) => day >= start && day <= end)]);
    const total = rows.reduce((sum, [code, days]) => sum + days.reduce((part, day) => part + sold[code][day], 0), 0);
    if (rows.some(([, days]) => days.length)) return { overview: [{ account: "ALL", actual_commission: total }], dataRange: null };
    const last = (only ?? Object.keys(sold)).flatMap((code) => Object.keys(sold[code])).sort().at(-1) ?? null;
    return { overview: [], dataRange: { last_order_date: last } };
  };
  const { accounts, ...all } = await widgetCommission("2026-12-31", load, [{ code: "A", name: "Một" }, { code: "B", name: "Hai" }, { code: "C", name: "Ba" }]);
  assert.deepEqual(all, { day: "2026-12-31", dayCommission: 40, monthCommission: 52 });
  assert.deepEqual(accounts, [
    { code: "A", name: "Một", day: "2026-12-31", dayCommission: 40, monthCommission: 45 },
    { code: "B", name: "Hai", day: "2026-12-30", dayCommission: 7, monthCommission: 7 },
    { code: "C", name: "Ba", day: "2026-12-31", dayCommission: 0, monthCommission: 0 },
  ]);
});

test("the accounts go as the page prints them, bounded, and hidden amounts stay hidden", () => {
  const sent = fakeApp();
  try {
    const account = { code: "A", name: "🎁".repeat(100), day: "2026-12-24", dayCommission: 1_000, monthCommission: 2_000 };
    updateHomeWidget(figures([], [account]), NOW);
    const [first] = JSON.parse(sent[0]).accounts;
    assert.deepEqual([first.code, first.name, first.day, first.dayAmount.replace(/\s/g, " "), first.monthAmount.replace(/\s/g, " ")], ["A", "🎁".repeat(80), "2026-12-24", "1.000 ₫", "2.000 ₫"]);
    updateHomeWidget(figures([], Array.from({ length: 101 }, (_, id) => ({ ...account, code: `A${id}` }))), NOW);
    assert.equal(JSON.parse(sent[1]).accounts.length, 100);
    setAmountsHidden(true);
    updateHomeWidget(figures([], [account]), NOW);
    const hidden = JSON.parse(sent.at(-1));
    assert.deepEqual([hidden.accounts[0].dayAmount.replace(/\s/g, " "), hidden.accounts[0].monthAmount.replace(/\s/g, " ")], ["••• ₫", "••• ₫"]);
  } finally {
    setAmountsHidden(false);
    delete globalThis.window;
  }
});

test("the race goes as one printed line per scope, dated by its last day, and hidden amounts stay hidden", async () => {
  const sent = fakeApp();
  try {
    const race = (kind, amount, month = "2026-11") => ({ kind, amount, month, cutoff: "2026-12-24" });
    const totals = async () => ({ overview: [], dataRange: null });
    const scoped = { A: race("behind", 6000), B: null };
    const commission = await widgetCommission("2026-12-25", totals, [{ code: "A", name: "A" }, { code: "B", name: "B" }],
      (only) => (only ? scoped[only[0]] : race("ahead", 1_250_000)));
    const line = (payload) => payload.race?.replace(/\s/g, " ");
    updateHomeWidget({ ...commission, samples: [] }, NOW);
    const payload = JSON.parse(sent[0]);
    assert.equal(line(payload), "24/12: hơn T11 1.250.000 ₫");
    assert.equal(line(payload.accounts[0]), "24/12: còn cách T11 6.000 ₫");
    assert.ok(!("race" in payload.accounts[1]), "no line for an account with no fair comparison");

    const printed = (value) => {
      updateHomeWidget({ ...figures(), race: value }, NOW);
      return line(JSON.parse(sent.at(-1)));
    };
    assert.equal(printed(race("level", 0, "2025-10")), "24/12: ngang sức T10/25");
    assert.equal(printed(race("passed", 5000)), "24/12: vượt cả T11 +5.000 ₫");
    setAmountsHidden(true);
    assert.equal(printed(race("ahead", 1_250_000)), "24/12: hơn T11 ••• ₫");
    assert.ok(!sent.at(-1).includes("1.250.000"));
  } finally {
    setAmountsHidden(false);
    delete globalThis.window;
  }
});
