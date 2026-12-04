import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { findClippedElements } from "./clipping";

// v2.5.0 item J: the data trust widget and the copied summary flag accounts whose imports do not cover
// the viewed range, and a closed range that can no longer change drops the "stale" caveat.
const ROOT = resolve(__dirname, "..", "..");
// The sample's two settled orders are on 2026-03-10.
const SAMPLE = join(ROOT, "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const VENV_PYTHON = join(ROOT, ".venv", "Scripts", "python.exe");
// Same interpreter as the API server in playwright.config.ts.
const PYTHON = process.env.E2E_PYTHON ?? (existsSync(VENV_PYTHON) ? VENV_PYTHON : "python");
// Unique codes: the e2e database is shared by every spec in the run. FRSA imports the sample, FRSB only a
// file dated 2026-04-20 (outside the range below), and the long unbreakable code never imports anything.
const NEVER = "FRSC_NEVER_IMPORTED_WITH_A_LONG_CODE";
const GAPS = `account=FRSA&account=FRSB&account=${NEVER}&start=2026-03-08&end=2026-03-12&month=2026-03`;
// Closed, covered by the sample and every order settled: the API calls it final.
const FINAL = "account=FRSA&start=2026-03-10&end=2026-03-10&month=2026-03";
const ESTIMATE = "ước tính theo ngày đặt đơn trong các tệp đã nhập";
const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

// The widget collapses behind its summary on phones; open it without toggling an open one shut.
async function openTrustWidget(page: Page) {
  const widget = page.locator('details[data-widget-id="data_freshness"]');
  const summary = widget.locator(":scope > summary");
  if ((await summary.isVisible()) && !(await widget.evaluate((element) => (element as HTMLDetailsElement).open))) await summary.click();
  return widget;
}

async function copiedSummary(page: Page) {
  await page.getByRole("button", { name: "Sao chép tóm tắt" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Đã sao chép" })).toBeVisible();
  // The Windows clipboard turns line feeds into CRLF.
  return (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
}

test.describe.serial("range coverage in the data trust widget and the copied summary", () => {
  test("set up accounts: imported in the range, imported elsewhere, never imported", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const account of ["FRSA", "FRSB", NEVER]) {
      await page.goto("/accounts/");
      await page.getByLabel("Mã tài khoản").fill(account);
      await page.getByRole("button", { name: "Tạo tài khoản" }).click();
      await expect(page.getByText(`Đã tạo tài khoản ${account}.`)).toBeVisible();
    }
    const shifted = testInfo.outputPath("affiliate_orders_shifted.xlsx");
    execFileSync(PYTHON, [join(ROOT, "tests", "fixtures", "make_shifted_export.py"), shifted, "20/04/2026"]);
    for (const [account, file] of [["FRSA", SAMPLE], ["FRSB", shifted]]) {
      await page.goto("/imports/");
      await page.getByLabel("Tài khoản TikTok").selectOption(account);
      await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(file);
      await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
      await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
    }
  });

  test("accounts whose imports do not cover the range are named with the days, as an estimate", async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?${GAPS}`);
    const widget = await openTrustWidget(page);
    const rows = widget.getByTestId("account-freshness");
    const imported = rows.filter({ hasText: "FRSA" });
    const elsewhere = rows.filter({ hasText: "FRSB" });
    const never = rows.filter({ hasText: NEVER });

    // Both imports just happened: a recent import does not hide the days it does not hold.
    await expect(imported).toHaveAttribute("data-state", "fresh");
    await expect(imported).toHaveAttribute("data-range", "not_fully_imported");
    await expect(imported).toContainText("Chưa nhập 08/03/2026–09/03/2026, 11/03/2026–12/03/2026");
    await expect(imported.getByText("Chưa nhập đủ kỳ này", { exact: true })).toBeVisible();
    await expect(elsewhere).toHaveAttribute("data-range", "not_fully_imported");
    await expect(elsewhere).toContainText("Chưa nhập 08/03/2026–12/03/2026");
    // A never-imported account keeps its own badge only.
    await expect(never).toHaveAttribute("data-state", "never");
    expect(await never.getAttribute("data-range")).toBeNull();
    await expect(never.getByText("Chưa nhập đủ kỳ này")).toHaveCount(0);
    await expect(widget.getByText(`Khoảng chưa nhập ${ESTIMATE}.`)).toBeVisible();

    const lines = await copiedSummary(page);
    expect(lines.slice(-3)).toEqual([
      expect.stringMatching(/^Dữ liệu cập nhật: \d{2}:\d{2} \d{2}\/\d{2}\/\d{4}$/),
      `Chưa nhập file TikTok: ${NEVER}`,
      "Chưa nhập đủ kỳ này (ước tính): FRSA (chưa nhập 08/03/2026–09/03/2026, 11/03/2026–12/03/2026), FRSB (chưa nhập 08/03/2026–12/03/2026)",
    ]);
    expect(lines.join("\n")).not.toMatch(/Lâu chưa nhập|thiếu đơn/i);

    // On a phone the collapsed widget says why it needs attention.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(widget.locator(":scope > summary")).toContainText("3 tài khoản cần nhập mới");

    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await openTrustWidget(page);
      await expect(imported).toBeVisible();
      await expect.poll(() => findClippedElements(page), { message: `not fully imported @${size.width}` }).toEqual([]);
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflowX, `no horizontal scroll @${size.width}`).toBeLessThanOrEqual(1);
    }
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  });

  test("a stale account with many not-imported ranges stays readable at every width", async ({ page }) => {
    // The longest row: two warning badges and a gap list cut after three ranges. One file per account
    // cannot produce that many ranges, so the real response gets them added.
    const staleAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const gaps = ["01", "03", "05", "07", "09"].map((day) => ({ start: `2026-03-${day}`, end: `2026-03-${day}` }));
    await page.route("**/api/v1/analytics?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const row of body.data_quality.account_freshness) if (row.account === "FRSA") row.last_import_at = staleAt;
      for (const row of body.data_quality.range_coverage ?? []) if (row.account === "FRSA") row.not_imported = gaps;
      await route.fulfill({ response, json: body });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?${GAPS}`);
    const row = (await openTrustWidget(page)).getByTestId("account-freshness").filter({ hasText: "FRSA" });
    await expect(row).toContainText("Chưa nhập 01/03/2026, 03/03/2026, 05/03/2026 và 2 khoảng khác");
    await expect(row.getByText("Chưa nhập đủ kỳ này", { exact: true })).toBeVisible();
    await expect(row.getByText("Lâu chưa nhập", { exact: true })).toBeVisible();

    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await openTrustWidget(page);
      await expect(row).toBeVisible();
      await expect.poll(() => findClippedElements(page), { message: `stale and not fully imported @${size.width}` }).toEqual([]);
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflowX, `no horizontal scroll @${size.width}`).toBeLessThanOrEqual(1);
    }
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  });

  test("a final closed range drops the stale line; a range up to today keeps it", async ({ page }) => {
    // Pretend every import is ten days old; whether the range is final still comes from the real API.
    const staleAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await page.route("**/api/v1/analytics?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const row of body.data_quality.account_freshness) row.last_import_at = staleAt;
      await route.fulfill({ response, json: body });
    });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/?${FINAL}`);
    const row = (await openTrustWidget(page)).getByTestId("account-freshness").filter({ hasText: "FRSA" });
    // The widget still nudges a re-import; only the summary of this range drops the caveat.
    await expect(row).toHaveAttribute("data-state", "stale");
    expect(await row.getAttribute("data-range")).toBeNull();
    const final = await copiedSummary(page);
    expect(final.at(-1)).toMatch(/^Dữ liệu cập nhật: /);
    expect(final.join("\n")).not.toMatch(/Lâu chưa nhập|Chưa nhập đủ/);

    // The same account up to today: today is not over, so its numbers can still change.
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    await page.goto(`/?account=FRSA&start=2026-03-10&end=${today}`);
    await expect(page.getByTestId("commerce-dashboard")).toBeVisible();
    const open = await copiedSummary(page);
    expect(open.slice(-2)).toEqual([
      expect.stringMatching(/^Chưa nhập đủ kỳ này \(ước tính\): FRSA \(chưa nhập 11\/03\/2026–\d{2}\/\d{2}\/\d{4}\)$/),
      expect.stringMatching(/^Lâu chưa nhập: FRSA \(lần cuối \d{2}:\d{2} \d{2}\/\d{2}\/\d{4}\)$/),
    ]);
  });
});
