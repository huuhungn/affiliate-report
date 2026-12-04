import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { join, resolve } from "node:path";
import { findClippedElements } from "./clipping";

// PR-F of the v2.5.0 plan: on the focused trend chart the arrow keys move the tooltip one day at a
// time (recharts' accessibility layer) and Enter opens that day's orders.
const ROOT = resolve(__dirname, "..", "..");
// The sample's two orders are on 2026-03-10, so every other day of the range is not imported.
const SAMPLE = join(ROOT, "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
// Own account: the e2e database is shared by every spec in the run.
const RANGE = "account=KBDA&start=2026-03-08&end=2026-03-12&month=2026-03";
const CHART = "Xu hướng hoa hồng thực tế và tiền đã nhận";
const ORDERS_OF_THE_10TH = /\/orders\/?\?.*start=2026-03-10&end=2026-03-10/;
const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];
const PAGES = [
  { name: "dashboard", path: `/?${RANGE}`, summaries: ["Xu hướng hoa hồng"] },
  { name: "analytics", path: `/analytics/?${RANGE}`, summaries: ["Mở biểu đồ và bảng dữ liệu theo thời gian"] },
];

// Opens a <details> by its summary text when it is shown collapsed (phones, compact widgets).
// By keyboard, like the user this spec stands for: after a click Chrome would not show the focus
// ring on the chart focused next.
async function openSummary(page: Page, text: string) {
  const summary = page.locator("summary", { hasText: text });
  if (!(await summary.count()) || !(await summary.isVisible())) return;
  if (await summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open)) return;
  await summary.focus();
  await page.keyboard.press("Enter");
}

async function focusChart(page: Page, summaries: string[]) {
  // Not by role: a collapsed panel on a phone hides the chart from the accessibility tree.
  const chart = page.locator("figure", { has: page.locator("figcaption", { hasText: CHART }) });
  // openSummary skips a summary that is not there yet, so wait for the data to render first. A
  // collapsed analytics panel renders its chart only once opened, so its summary counts too.
  await expect(chart.or(page.locator("summary", { hasText: summaries[0] })).first()).toBeAttached();
  for (const text of summaries) await openSummary(page, text);
  const surface = chart.locator("svg.recharts-surface").first();
  await surface.focus();
  return { chart, surface, tooltip: chart.locator(".recharts-tooltip-wrapper").first() };
}

// Focus starts on the first day; each ArrowRight moves one day on.
async function arrowTo10th(page: Page, tooltip: Locator) {
  for (const day of ["2026-03-09", "2026-03-10"]) {
    await page.keyboard.press("ArrowRight");
    await expect(tooltip).toContainText(day);
  }
}

test.describe.serial("keyboard period navigation on the trend chart", () => {
  test("set up an account with orders on one day of the range", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/accounts/");
    await page.getByLabel("Mã tài khoản").fill("KBDA");
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    await expect(page.getByText("Đã tạo tài khoản KBDA.")).toBeVisible();
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption("KBDA");
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
  });

  for (const entry of PAGES) {
    test(`${entry.name}: Enter opens the orders of the day the arrows chose, never of a not-imported day`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(entry.path);
      const visited: string[] = [];
      page.on("framenavigated", (frame) => visited.push(frame.url()));
      const { tooltip } = await focusChart(page, entry.summaries);
      await expect(tooltip).toContainText("2026-03-08 · Chưa nhập");
      await page.keyboard.press("Enter");
      await arrowTo10th(page, tooltip);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(ORDERS_OF_THE_10TH);
      // Only orders pages: the range's own URL also starts on the 8th and can be reported again.
      expect(visited.filter((url) => /\/orders\/?\?.*start=2026-03-08/.test(url))).toEqual([]);
    });

    test(`${entry.name}: the focused chart with its tooltip fits every width and passes axe`, async ({ page }) => {
      for (const size of WIDTHS) {
        await page.setViewportSize(size);
        // Reloaded per width: the chart keeps its keyboard position while it stays focused.
        await page.goto(entry.path);
        const { chart, surface, tooltip } = await focusChart(page, entry.summaries);
        await expect(chart).toContainText("Dùng phím mũi tên để chọn ngày, Enter để xem đơn");
        // Keyboard users must see where focus is.
        await expect(surface).toHaveCSS("outline-style", "solid");
        await expect(tooltip).toContainText("2026-03-08");
        await arrowTo10th(page, tooltip);
        await expect.poll(() => findClippedElements(page), { message: `focused chart @${size.width}` }).toEqual([]);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`), `focused chart @${size.width}`).toEqual([]);
      }
    });
  }

  test("with reduced motion the tooltip jumps between days instead of sliding", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [reducedMotion, transition] of [["no-preference", /transform/], ["reduce", /^$/]] as const) {
      await page.emulateMedia({ reducedMotion });
      await page.goto(`/?${RANGE}`);
      const { tooltip } = await focusChart(page, PAGES[0].summaries);
      await arrowTo10th(page, tooltip);
      expect(await tooltip.evaluate((element) => element.style.transition), reducedMotion).toMatch(transition);
    }
  });
});
