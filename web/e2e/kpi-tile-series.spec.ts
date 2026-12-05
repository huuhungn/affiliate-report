import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { findClippedElements } from "./clipping";

// KPI tiles above the commission trend act as tabs that switch its series: actual commission (the
// default, with the daily target), GMV, orders and received. Each tile shows the API's total for
// the viewed range.
const ROOT = resolve(__dirname, "..", "..");
const VENV_PYTHON = join(ROOT, ".venv", "Scripts", "python.exe");
// Same interpreter as the API server in playwright.config.ts.
const PYTHON = process.env.E2E_PYTHON ?? (existsSync(VENV_PYTHON) ? VENV_PYTHON : "python");
// Unique per run: every spec shares one e2e database. Each order of the sample is 20,000 of
// commission. KTSA's file holds the 10th and the 12th, KTSB's the 11th and the 12th, and the
// scope's target is 15,000 + 10,000 a day: 9th and 13th not imported, 10th partial, 11th covered
// and missed by 5,000, 12th met. KTSC stays outside the scope so the scope sums account targets.
const RUN = Date.now().toString(36).toUpperCase();
const KTSA = `KTSA_${RUN}`;
const KTSB = `KTSB_${RUN}`;
const KTSC = `KTSC_${RUN}`;
const RANGE = `account=${KTSA}&account=${KTSB}&start=2026-03-09&end=2026-03-13&month=2026-03`;
const TILES = "Số liệu trên biểu đồ xu hướng";
const SERIES = [
  { tile: "Hoa hồng thực tế", key: "actual_commission", caption: "Xu hướng hoa hồng thực tế và tiền đã nhận", items: ["Hoa hồng", "Mục tiêu ngày", "Đã nhận"], unit: "money" },
  { tile: "GMV thực tế", key: "actual_gmv", caption: "Xu hướng GMV thực tế", items: ["GMV thực tế"], unit: "money" },
  { tile: "Số đơn", key: "orders", caption: "Xu hướng số đơn", items: ["Số đơn"], unit: "count" },
  { tile: "Tiền đã nhận", key: "final_received", caption: "Xu hướng tiền đã nhận", items: ["Đã nhận"], unit: "money" },
] as const;
const ORDERS = SERIES[2];
const ANALYTICS_SUMMARY = "Mở biểu đồ và bảng dữ liệu theo thời gian";
const PAGES = [
  { name: "dashboard", path: `/?${RANGE}`, summaries: ["Xu hướng hoa hồng"] },
  { name: "analytics", path: `/analytics/?${RANGE}`, summaries: [ANALYTICS_SUMMARY] },
] as const;
const ORDERS_OF_THE_11TH = /\/orders\/?\?.*start=2026-03-11&end=2026-03-11/;
// February and March: longer than the 30 periods the chart draws.
const LONG_RANGE = `account=${KTSA}&account=${KTSB}&start=2026-02-01&end=2026-03-31`;
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

// Opens a <details> by its summary text when it is shown collapsed (phones, compact widgets). By
// keyboard: after a click Chrome would not show the focus ring on the control focused next.
async function openSummary(page: Page, text: string) {
  const summary = page.locator("summary", { hasText: text });
  if (!(await summary.count()) || !(await summary.isVisible())) return;
  if (await summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open)) return;
  await summary.focus();
  await page.keyboard.press("Enter");
}

// The tiles, the chart and its tooltip once the page shows them at the current width.
async function openChart(page: Page, entry: (typeof PAGES)[number]) {
  // Analytics switches to its compact layout (760px and less) one render after a resize; wait for
  // the layout of this width before opening anything.
  if (entry.name === "analytics") {
    const summary = page.locator("summary", { hasText: ANALYTICS_SUMMARY });
    if ((page.viewportSize()?.width ?? 1440) <= 760) await expect(summary).toBeVisible();
    else await expect(page.locator(".recharts-surface").first()).toBeVisible();
  } else {
    await expect(page.locator("figure:has(figcaption) .recharts-surface").or(page.locator("summary", { hasText: entry.summaries[0] })).first()).toBeAttached();
  }
  for (const text of entry.summaries) await openSummary(page, text);
  const tiles = page.getByRole("tablist", { name: TILES });
  await expect(tiles).toBeVisible();
  // The trend chart is the only figure whose caption starts with "Xu hướng".
  const chart = page.locator("figure", { has: page.locator("figcaption", { hasText: /^Xu hướng/ }) });
  return { tiles, chart, surface: chart.locator("svg.recharts-surface").first(), tooltip: chart.locator(".recharts-tooltip-wrapper").first() };
}

const tile = (tiles: Locator, name: string) => tiles.getByRole("tab", { name: new RegExp(`^${name}`) });

async function setDailyTarget(page: Page, account: string, daily: number) {
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "csrf_token")?.value ?? "";
  const response = await page.request.put(`/api/v1/targets/${account}/2026-03`, {
    data: { daily_target_commission: daily },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(response.status()).toBe(200);
}

// In the light and the dark theme: the tiles and the chart use their own tokens for each.
async function expectNoAxeViolations(page: Page, state: string) {
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
    // Measure colors at rest: the series fade and the colour transitions lower contrast while they run.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished.catch(() => undefined))));
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`), `${state} ${theme}`).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
}

async function expectTarget(chart: Locator, shown: boolean) {
  const legend = chart.getByLabel("Chú giải biểu đồ");
  await expect(chart.locator('.recharts-area-curve[stroke-dasharray="6 4"]')).toHaveCount(shown ? 1 : 0);
  await expect(chart.locator("[data-missed]")).toHaveCount(shown ? 1 : 0);
  if (shown) await expect(legend).toContainText("Mục tiêu ngày");
  else {
    await expect(legend).not.toContainText("Mục tiêu ngày");
    await expect(legend).not.toContainText("Chưa đạt");
  }
}

test.describe.serial("KPI tiles switch the trend chart's series", () => {
  test("set up two accounts with March targets and one outside the scope", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const account of [KTSA, KTSB, KTSC]) {
      await page.goto("/accounts/");
      await page.getByLabel("Mã tài khoản").fill(account);
      await page.getByRole("button", { name: "Tạo tài khoản" }).click();
      await expect(page.getByText(`Đã tạo tài khoản ${account}.`)).toBeVisible();
    }
    for (const [account, days] of [[KTSA, ["10/03/2026", "12/03/2026"]], [KTSB, ["11/03/2026", "12/03/2026"]]] as const) {
      const file = testInfo.outputPath(`affiliate_orders_${account}.xlsx`);
      execFileSync(PYTHON, [join(ROOT, "tests", "fixtures", "make_shifted_export.py"), file, ...days]);
      await page.goto("/imports/");
      await page.getByLabel("Tài khoản TikTok").selectOption(account);
      await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(file);
      await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
      await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
    }
    await setDailyTarget(page, KTSA, 15000);
    await setDailyTarget(page, KTSB, 10000);
  });

  for (const entry of PAGES) {
    test(`${entry.name}: actual commission is the default and each tile shows the API total of the range`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const analytics = page.waitForResponse((response) => /\/api\/v1\/analytics\?/.test(response.url()));
      await page.goto(entry.path);
      const summary = (await (await analytics).json()).summary as Record<string, number>;
      const { tiles, chart } = await openChart(page, entry);
      await expect(tiles.getByRole("tab")).toHaveCount(SERIES.length);
      await expect(tile(tiles, SERIES[0].tile)).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("group", { name: SERIES[0].caption, exact: true })).toBeAttached();
      await expectTarget(chart, true);
      for (const series of SERIES) {
        // The tile's only digits are its total (sign kept): money in dong, orders as a count.
        const text = await tile(tiles, series.tile).innerText();
        expect(Number(text.replace(/[^\d-]/g, "")), series.tile).toBe(summary[series.key]);
        expect(text.includes("₫"), series.tile).toBe(series.unit === "money");
      }
    });

    test(`${entry.name}: orders switch the axis and tooltip to a count and hide the target`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(entry.path);
      const { tiles, chart, surface, tooltip } = await openChart(page, entry);
      const ticks = chart.locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value");
      // Money ticks carry a scale word (N, Tr, Ty); counts are plain integers.
      await expect.poll(async () => (await ticks.allTextContents()).some((tick) => /\d (N|Tr|Tỷ)$/.test(tick))).toBe(true);
      await tile(tiles, ORDERS.tile).click();
      await expect(tile(tiles, ORDERS.tile)).toHaveAttribute("aria-selected", "true");
      await expect(tile(tiles, SERIES[0].tile)).toHaveAttribute("aria-selected", "false");
      await expect(page.getByRole("group", { name: ORDERS.caption, exact: true })).toBeAttached();
      await expectTarget(chart, false);
      await expect.poll(async () => {
        const values = await ticks.allTextContents();
        return values.length > 0 && values.every((tick) => /^\d[\d.]*$/.test(tick));
      }).toBe(true);
      // Off the page content: focusing the chart scrolls it, and a pointer left over it would move the tooltip.
      await page.mouse.move(0, 0);
      await surface.focus();
      // A not-imported day stays a gap with no value, never 0.
      await expect(tooltip).toContainText("09/03/2026 · Chưa nhập");
      await expect(tooltip.locator(".recharts-tooltip-item-value")).toHaveText(["—"]);
      for (const day of ["10/03/2026", "11/03/2026"]) {
        await page.keyboard.press("ArrowRight");
        await expect(tooltip).toContainText(day);
      }
      await expect(tooltip.locator(".recharts-tooltip-item-name")).toHaveText(ORDERS.items);
      await expect(tooltip.locator(".recharts-tooltip-item-value")).toHaveText(["1 đơn"]);
      // The missed-day words belong to actual commission only.
      await expect(tooltip).not.toContainText("Chưa đạt mục tiêu ngày");
    });

    test(`${entry.name}: GMV and received plot the API's own field for the day`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const analytics = page.waitForResponse((response) => /\/api\/v1\/analytics\?/.test(response.url()));
      await page.goto(entry.path);
      const trend = (await (await analytics).json()).trend as Array<Record<string, number | string | null>>;
      const day = trend.find((row) => row.period === "2026-03-11")!;
      for (const series of [SERIES[1], SERIES[3]]) {
        // A fresh page per series: the chart keeps its keyboard position after a switch.
        await page.goto(entry.path);
        const { tiles, surface, tooltip } = await openChart(page, entry);
        await tile(tiles, series.tile).click();
        await expect(page.getByRole("group", { name: series.caption, exact: true })).toBeAttached();
        await page.mouse.move(0, 0);
        await surface.focus();
        await expect(tooltip).toContainText("09/03/2026");
        for (const label of ["10/03/2026", "11/03/2026"]) {
          await page.keyboard.press("ArrowRight");
          await expect(tooltip).toContainText(label);
        }
        await expect(tooltip.locator(".recharts-tooltip-item-name")).toHaveText(series.items);
        await expect(tooltip.locator(".recharts-tooltip-item-value")).toHaveText([money.format(Number(day[series.key]))]);
      }
    });

    test(`${entry.name}: a range longer than the chart says the chart shows only its last periods`, async ({ page }) => {
      const path = entry.name === "analytics" ? `/analytics/?${LONG_RANGE}` : `/?${LONG_RANGE}`;
      for (const size of WIDTHS) {
        await page.setViewportSize(size);
        const analytics = page.waitForResponse((response) => /\/api\/v1\/analytics\?/.test(response.url()));
        await page.goto(path);
        const summary = (await (await analytics).json()).summary as Record<string, number>;
        const { tiles } = await openChart(page, entry);
        // 59 days: the chart draws the last 30, from 02/03/2026, while the tiles total the whole range.
        await expect(page.getByText("Biểu đồ chỉ vẽ 30 kỳ cuối, từ 02/03/2026; số trên ô là tổng cả phạm vi.")).toBeVisible();
        expect(Number((await tile(tiles, SERIES[0].tile).innerText()).replace(/[^\d-]/g, ""))).toBe(summary.actual_commission);
        await expect.poll(() => findClippedElements(page), { message: `long range @${size.width}` }).toEqual([]);
        await expectNoAxeViolations(page, `${entry.name} long range @${size.width}`);
      }
      // The short range draws every day, so it says nothing.
      await page.goto(entry.path);
      await openChart(page, entry);
      await expect(page.getByText(/^Biểu đồ chỉ vẽ/)).toHaveCount(0);
    });

    test(`${entry.name}: the selected series stays when the viewed scope changes`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(entry.path);
      const { tiles } = await openChart(page, entry);
      await tile(tiles, ORDERS.tile).click();
      await expect(tile(tiles, ORDERS.tile)).toHaveAttribute("aria-selected", "true");
      // A range not loaded yet: the page shows its skeleton, then draws a new chart. Ending on the
      // 11th drops the orders of the 12th, so the new totals tell the new chart from the old one.
      const narrower = page.waitForResponse((response) => /\/api\/v1\/analytics\?.*end=2026-03-11/.test(response.url()));
      await page.locator(".filter-toggle").click();
      await page.locator("#end-date").fill("2026-03-11");
      await page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
      const summary = (await (await narrower).json()).summary as Record<string, number>;
      const moved = await openChart(page, entry);
      await expect.poll(async () => Number((await tile(moved.tiles, ORDERS.tile).innerText()).replace(/[^\d-]/g, ""))).toBe(summary.orders);
      await expect(tile(moved.tiles, ORDERS.tile)).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("group", { name: ORDERS.caption, exact: true })).toBeAttached();
      // Back on the cached range the page draws at once, still on orders.
      await page.goBack();
      await expect(page).toHaveURL(/end=2026-03-13/);
      const back = await openChart(page, entry);
      await expect(tile(back.tiles, ORDERS.tile)).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("group", { name: ORDERS.caption, exact: true })).toBeAttached();
    });

    test(`${entry.name}: the arrow keys switch tiles and the chart keeps its keyboard period navigation`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(entry.path);
      const { tiles, chart, surface, tooltip } = await openChart(page, entry);
      await tile(tiles, SERIES[0].tile).focus();
      for (const series of SERIES.slice(1)) {
        await page.keyboard.press("ArrowRight");
        await expect(tile(tiles, series.tile)).toBeFocused();
        await expect(tile(tiles, series.tile)).toHaveAttribute("aria-selected", "true");
        await expect(page.getByRole("group", { name: series.caption, exact: true })).toBeAttached();
        await expectTarget(chart, false);
      }
      await page.keyboard.press("Home");
      await expect(tile(tiles, SERIES[0].tile)).toHaveAttribute("aria-selected", "true");
      await expectTarget(chart, true);
      await page.keyboard.press("End");
      // Radix moves focus on the next task, so wait for it before the next key.
      await expect(tile(tiles, SERIES[3].tile)).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      await expect(tile(tiles, ORDERS.tile)).toBeFocused();
      await expect(tile(tiles, ORDERS.tile)).toHaveAttribute("aria-selected", "true");
      // The chart is the next tab stop after the tiles.
      await page.keyboard.press("Tab");
      await expect(surface).toBeFocused();
      await expect(surface).toHaveCSS("outline-style", "solid");
      await expect(tooltip).toContainText("09/03/2026 · Chưa nhập");
      const visited: string[] = [];
      page.on("framenavigated", (frame) => visited.push(frame.url()));
      // Enter on a not-imported day opens nothing.
      await page.keyboard.press("Enter");
      for (const day of ["10/03/2026", "11/03/2026"]) {
        await page.keyboard.press("ArrowRight");
        await expect(tooltip).toContainText(day);
      }
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(ORDERS_OF_THE_11TH);
      expect(visited.filter((url) => /\/orders\/?\?.*start=2026-03-09/.test(url))).toEqual([]);
    });

    for (const series of SERIES) {
      test(`${entry.name}: ${series.key} fits every width with touch-sized tiles and passes axe`, async ({ page }) => {
        for (const size of WIDTHS) {
          await page.setViewportSize(size);
          await page.goto(entry.path);
          const { tiles } = await openChart(page, entry);
          await tile(tiles, series.tile).click();
          await expect(tile(tiles, series.tile)).toHaveAttribute("aria-selected", "true");
          await expect(page.getByRole("group", { name: series.caption, exact: true })).toBeAttached();
          for (const box of await Promise.all((await tiles.getByRole("tab").all()).map((item) => item.boundingBox()))) {
            expect(box?.height ?? 0, `tile height @${size.width}`).toBeGreaterThanOrEqual(42);
          }
          // Poll: charts re-measure on ResizeObserver, so the first frame after a resize can still be wider than the page.
          await expect.poll(() => findClippedElements(page), { message: `${series.key} @${size.width}` }).toEqual([]);
          await expectNoAxeViolations(page, `${entry.name} ${series.key} @${size.width}`);
        }
      });
    }
  }

  test("a series switch fades the chart in, and not with reduced motion", async ({ page }) => {
    // Counts animations started inside the trend chart, however short.
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      (window as unknown as { trendAnimations: number }).trendAnimations = 0;
      Element.prototype.animate = function (...args: Parameters<Element["animate"]>) {
        if (this.closest("[role=tabpanel]")) (window as unknown as { trendAnimations: number }).trendAnimations += 1;
        return animate.apply(this, args);
      };
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [reducedMotion, animated] of [["no-preference", true], ["reduce", false]] as const) {
      await page.emulateMedia({ reducedMotion });
      await page.goto(PAGES[0].path);
      const { tiles } = await openChart(page, PAGES[0]);
      for (const series of SERIES.slice(1)) await tile(tiles, series.tile).click();
      await expect(tile(tiles, SERIES[3].tile)).toHaveAttribute("aria-selected", "true");
      const count = await page.evaluate(() => (window as unknown as { trendAnimations: number }).trendAnimations);
      expect(count > 0, reducedMotion).toBe(animated);
    }
  });
});
