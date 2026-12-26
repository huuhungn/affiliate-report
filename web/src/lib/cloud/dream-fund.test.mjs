import assert from "node:assert/strict";
import test from "node:test";
import { dreamFundWrite, readDreamFund, storedDreamFund } from "./dream-fund.ts";
import { planSettings } from "./migrate-model.ts";

const fund = { name: "Điện thoại mới", price: 30_000_000, since: "2026-12-01" };

test("the fund is written to its own field path and read back without its stamp", () => {
  const [path, value] = dreamFundWrite({ ...fund, name: "  Điện thoại mới " }, 7);
  assert.deepEqual([path, value], [["prefs", "dream_fund", "current"], { ...fund, at: 7 }]);
  assert.deepEqual(storedDreamFund({ prefs: { dream_fund: { current: value } } }), fund);
});

test("a name over 60 characters, a price that is not a positive whole amount and a day that does not exist are refused", () => {
  assert.ok(dreamFundWrite({ ...fund, name: "ở".repeat(60) }, 1));
  for (const bad of [{ name: " " }, { name: "a".repeat(61) }, { price: 0 }, { price: 1.5 }, { price: 1e13 }, { price: "5" }, { since: "2026-02-30" }]) {
    assert.throws(() => dreamFundWrite({ ...fund, ...bad }, 1), { name: "CloudError" }, JSON.stringify(bad));
    assert.equal(storedDreamFund({ prefs: { dream_fund: { current: { ...fund, ...bad } } } }), null, JSON.stringify(bad));
  }
  for (const prefs of [undefined, {}, { dream_fund: null }, { dream_fund: "x" }, { dream_fund: {} }]) assert.equal(storedDreamFund({ prefs }), null);
});

test("restoring a backup adds the fund, keeps the newer one and skips a broken one", () => {
  const plan = (mine, theirs) => planSettings({ prefs: mine }, { accounts: [], targets: [], views: [], pref: { t: "pref", values: theirs } }, [], 100, () => "id");
  const stored = (item) => ({ dream_fund: { current: item } });
  const write = [["prefs", "dream_fund", "current"], { ...fund, at: 5 }];
  assert.deepEqual(plan({}, stored({ ...fund, at: 5 })).writes, [write]);
  assert.deepEqual(plan(stored({ ...fund, name: "Xe máy", at: 1 }), stored({ ...fund, at: 5 })).writes, [write]);
  const kept = plan(stored({ ...fund, name: "Xe máy", at: 9 }), stored({ ...fund, at: 5 }));
  assert.deepEqual([kept.writes, kept.conflicts.length], [[], 1]);
  assert.deepEqual(plan({}, stored({ ...fund, price: -1, at: 5 })).skipped, ["pref dream_fund current"]);
});

test("the cheer of a full jar is kept with the fund", () => {
  const fund = { name: "Xe máy", price: 1000, since: "2026-12-01", cheered: true };
  assert.deepEqual(readDreamFund(fund), fund);
  assert.equal(dreamFundWrite(fund, 1)[1].cheered, true);
  assert.equal("cheered" in readDreamFund({ ...fund, cheered: false }), false);
  // A form opened before the jar cheered saves without the mark: the stored one stays, unless it is a new jar.
  const typed = { name: "Xe", price: 1000, since: "2026-12-01" };
  assert.equal(dreamFundWrite(typed, 2, fund)[1].cheered, true);
  assert.equal("cheered" in dreamFundWrite({ ...typed, price: 2000 }, 2, fund)[1], false);
  assert.equal("cheered" in dreamFundWrite({ ...typed, since: "2026-12-02" }, 2, fund)[1], false);
  assert.equal("cheered" in dreamFundWrite(typed, 2)[1], false);
});
