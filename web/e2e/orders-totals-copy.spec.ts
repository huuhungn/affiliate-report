import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { findClippedElements } from "./clipping";

const ROOT = resolve(__dirname, "..", "..");
const VENV_PYTHON = join(ROOT, ".venv", "Scripts", "python.exe");
// Same interpreter as the API server in playwright.config.ts.
const PYTHON = process.env.E2E_PYTHON ?? (existsSync(VENV_PYTHON) ? VENV_PYTHON : "python");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const ACCOUNT = `OTOTAL_${RUN}`;
const RANGE = `account=${ACCOUNT}&start=2026-03-01&end=2026-03-31&month=2026-03`;
const EMPTY = `account=${ACCOUNT}&start=2026-12-01&end=2026-12-31&month=2026-12`;
// 502 one-line orders BULK-O0001..BULK-O0502 at the same time, every fifth one ineligible; each
// line is 100.000 GMV, 20.000 commission and one unit (tests/fixtures/make_many_orders_export.py).
const ORDERS = 502;
const ELIGIBLE = ORDERS - Math.floor(ORDERS / 5);
const bulkId = (n: number) => `BULK-O${String(n).padStart(4, "0")}`;
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const CAPPED = "Đã sao chép 500 mã đơn, mỗi mã một dòng. Bộ lọc có 502 mã, danh sách dừng ở 500 mã mới nhất.";
const FAILED = "Không tự sao chép được. Hãy chọn danh sách dưới đây rồi sao chép. Bộ lọc có 502 mã, danh sách dừng ở 500 mã mới nhất.";
const COPY_REASON = "Không có đơn trong bộ lọc để sao chép mã.";
const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }];

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

function totalValue(page: Page, label: string) {
  return page.getByTestId("orders-totals").locator("div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd");
}

function copyButton(page: Page) {
  return page.getByRole("button", { name: "Sao chép mã đơn" });
}

/** The clipboard as written: the Windows clipboard hands newlines back as CRLF. */
async function clipboardText(page: Page) {
  return (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
}

async function expectNoAxeViolations(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((violation) => violation.id)).toEqual([]);
}

/** Counts the id list requests: the list must be fetched on click, never with the page. */
function idRequests(page: Page) {
  const urls: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/v1/orders/ids") urls.push(request.url()); });
  return urls;
}

test.describe.serial("orders filter totals and copyable order ids", () => {
  test("seed one account with more orders than the copy cap", async ({ page }, testInfo) => {
    const file = testInfo.outputPath("affiliate_orders_bulk.xlsx");
    execFileSync(PYTHON, [join(ROOT, "tests", "fixtures", "make_many_orders_export.py"), file, String(ORDERS)]);
    await page.goto("/accounts/");
    await page.getByLabel("Mã tài khoản").fill(ACCOUNT);
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    await expect(page.getByText(`Đã tạo tài khoản ${ACCOUNT}.`)).toBeVisible();
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(file);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
  });

  test("totals cover every page of the filter and equal the KPI summary", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const ids = idRequests(page);
    await page.goto(`/orders/?${RANGE}&size=50`);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(`${ORDERS} đơn trong bộ lọc`);
    await expect(page.getByText("Dòng 1–50 · Trang 1/11")).toBeVisible();

    const expected = { actual_commission: ELIGIBLE * 20000, actual_gmv: ELIGIBLE * 100000, units_sold: ORDERS, ineligible_lines: ORDERS - ELIGIBLE };
    const listed = await (await page.request.get(`/api/v1/orders?${RANGE}&limit=1`)).json();
    expect(listed.totals).toEqual(expected);
    const summary = (await (await page.request.get(`/api/v1/analytics?${RANGE}`)).json()).summary;
    expect([summary.actual_commission, summary.actual_gmv, summary.units_sold]).toEqual([expected.actual_commission, expected.actual_gmv, expected.units_sold]);

    await expect(totalValue(page, "Hoa hồng thực tế")).toHaveText(money.format(expected.actual_commission));
    await expect(totalValue(page, "GMV thực tế")).toHaveText(money.format(expected.actual_gmv));
    await expect(totalValue(page, "SL bán")).toHaveText(String(expected.units_sold));
    await expect(totalValue(page, "Không đủ điều kiện")).toHaveText(`${expected.ineligible_lines} đơn`);
    // Page 2 shows other rows but the same totals.
    await page.getByRole("button", { name: "Trang sau" }).click();
    await expect(page.getByText("Dòng 51–100 · Trang 2/11")).toBeVisible();
    await expect(totalValue(page, "SL bán")).toHaveText(String(expected.units_sold));
    expect(ids).toEqual([]);
  });

  test("copy puts the newest 500 ids on the clipboard and says the list stops at 500", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const ids = idRequests(page);
    await page.goto(`/orders/?${RANGE}`);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(`${ORDERS} đơn trong bộ lọc`);
    expect(ids).toEqual([]);
    await copyButton(page).click();
    await expect(page.getByRole("status").filter({ hasText: "Đã sao chép" })).toHaveText(CAPPED);
    expect(ids).toHaveLength(1);
    expect(await clipboardText(page)).toBe(Array.from({ length: 500 }, (_, index) => bulkId(index + 1)).join("\n"));
  });

  test("a narrower filter copies exactly its ids without the cap note", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/orders/?${RANGE}&search=BULK-O000`);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("9 đơn trong bộ lọc");
    // BULK-O0005 is the ineligible one.
    await expect(totalValue(page, "Không đủ điều kiện")).toHaveText("1 đơn");
    await expect(totalValue(page, "SL bán")).toHaveText("9");
    await copyButton(page).click();
    await expect(page.getByRole("status").filter({ hasText: "Đã sao chép" })).toHaveText("Đã sao chép 9 mã đơn, mỗi mã một dòng.");
    expect(await clipboardText(page)).toBe(Array.from({ length: 9 }, (_, index) => bulkId(index + 1)).join("\n"));
  });

  test("an empty filter keeps the copy button focusable, explains it and copies nothing", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const ids = idRequests(page);
    await page.goto(`/orders/?${EMPTY}`);
    const heading = page.getByRole("heading", { level: 2 });
    await expect(heading).toHaveText("0 đơn trong bộ lọc");
    await expect(page.getByTestId("orders-totals")).toHaveCount(0);
    const button = copyButton(page);
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).toHaveAccessibleDescription(COPY_REASON);
    // The export comes first, then the copy button.
    await heading.click();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Xuất Excel", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await page.evaluate(() => navigator.clipboard.writeText("untouched"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    // force: Playwright treats aria-disabled as disabled and would otherwise wait instead of clicking.
    await button.click({ force: true });
    await page.waitForTimeout(500);
    expect(ids).toEqual([]);
    await expect(button).toBeFocused();
    expect(await clipboardText(page)).toBe("untouched");
  });

  for (const viewport of WIDTHS) {
    test(`totals, copy messages and the empty copy button are not clipped and pass axe @${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/orders/?${RANGE}`);
      await expect(page.getByTestId("orders-totals")).toBeVisible();
      await copyButton(page).click();
      await expect(page.getByRole("status").filter({ hasText: "Đã sao chép" })).toHaveText(CAPPED);
      expect((await copyButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(42);
      await expect.poll(() => findClippedElements(page), { message: `copied @${viewport.width}` }).toEqual([]);
      await expectNoAxeViolations(page);

      // Neither the clipboard API nor execCommand works (an http LAN address on some browsers): the ids are shown to copy by hand.
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("blocked")) } });
        document.execCommand = () => false;
      });
      await page.reload();
      await copyButton(page).click();
      await expect(page.getByRole("status").filter({ hasText: "Không tự sao chép" })).toHaveText(FAILED);
      const fallback = page.getByRole("textbox", { name: "Mã đơn để tự sao chép" });
      await expect(fallback).toHaveValue(Array.from({ length: 500 }, (_, index) => bulkId(index + 1)).join("\n"));
      await expect.poll(() => findClippedElements(page), { message: `copy failed @${viewport.width}` }).toEqual([]);
      await expectNoAxeViolations(page);

      await page.goto(`/orders/?${EMPTY}`);
      await expect(copyButton(page)).toHaveAccessibleDescription(COPY_REASON);
      expect((await copyButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(42);
      await expect.poll(() => findClippedElements(page), { message: `empty @${viewport.width}` }).toEqual([]);
      await expectNoAxeViolations(page);
    });
  }

  test("the warning total and both copy messages keep their contrast in the dark theme", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/orders/?${RANGE}`);
    await copyButton(page).click();
    await expect(page.getByRole("status").filter({ hasText: "Đã sao chép" })).toHaveText(CAPPED);
    await expectNoAxeViolations(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("blocked")) } });
      document.execCommand = () => false;
    });
    await page.reload();
    await copyButton(page).click();
    await expect(page.getByRole("status").filter({ hasText: "Không tự sao chép" })).toHaveText(FAILED);
    await expectNoAxeViolations(page);
    await page.goto(`/orders/?${EMPTY}`);
    await expect(copyButton(page)).toHaveAttribute("aria-disabled", "true");
    await expectNoAxeViolations(page);
  });
});
