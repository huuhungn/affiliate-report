import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { findClippedElements } from "./clipping";

// Command palette actions (import, export, period, copy summary) and the order id jump.
const ROOT = resolve(__dirname, "..", "..");
const VENV_PYTHON = join(ROOT, ".venv", "Scripts", "python.exe");
// Same interpreter as the API server in playwright.config.ts.
const PYTHON = process.env.E2E_PYTHON ?? (existsSync(VENV_PYTHON) ? VENV_PYTHON : "python");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const ACCOUNT = `PALETTE_${RUN}`;
// 18 digits like a real TikTok order id; the sample's second order gets a sibling id that the search must not match.
const ORDER_ID = `58${String(Date.now()).padStart(16, "0")}`;
const OTHER_ID = `${ORDER_ID.slice(0, -1)}${ORDER_ID.endsWith("9") ? "8" : "9"}`;
// Two orders of 2026-03-10 (the committed sample's date), long before the orders page's default month.
const MARCH_ID = `57${ORDER_ID.slice(2)}`;
const MARCH_OTHER_ID = `57${OTHER_ID.slice(2)}`;
const SAMPLE = join(ROOT, "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }];

const pad = (value: number) => String(value).padStart(2, "0");
const now = new Date();
// Orders are dated today so the order page's default range (this month) holds them.
const TODAY = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
const PREVIOUS = new Date(now.getFullYear(), now.getMonth() - 1, 1);
const PREVIOUS_MONTH = `${PREVIOUS.getFullYear()}-${pad(PREVIOUS.getMonth() + 1)}`;
const PREVIOUS_END = `${PREVIOUS_MONTH}-${pad(new Date(PREVIOUS.getFullYear(), PREVIOUS.getMonth() + 1, 0).getDate())}`;
const THIS_MONTH = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;

const palette = (page: Page) => page.getByRole("dialog", { name: "Đi đến nhanh" });
const trigger = (page: Page) => page.getByRole("button", { name: "Tìm nhanh", exact: true });
const searchBox = (page: Page) => palette(page).getByRole("textbox", { name: "Tìm trang, hành động hoặc mã đơn" });
const items = (page: Page) => palette(page).locator("[data-command-item]");

async function openPalette(page: Page) {
  // The shortcut listener exists once the signed-in shell has rendered; the static pending shell shows the
  // same button disabled.
  await expect(trigger(page)).toBeEnabled();
  await page.keyboard.press("Control+KeyK");
  await expect(searchBox(page)).toBeFocused();
}

async function openDashboard(page: Page) {
  await page.goto(`/?account=${ACCOUNT}`);
  // The copy action is listed only once the dashboard has its numbers.
  await expect(page.getByRole("button", { name: "Sao chép tóm tắt" })).toBeVisible();
}

test.describe.serial("command palette actions and order id jump", () => {
  test("seed one account with numeric order ids dated today and in March 2026", async ({ page }, testInfo) => {
    await page.goto("/accounts/");
    await page.getByLabel("Mã tài khoản").fill(ACCOUNT);
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    await expect(page.getByText(`Đã tạo tài khoản ${ACCOUNT}.`)).toBeVisible();

    const today = testInfo.outputPath("affiliate_orders_palette_today.xlsx");
    const march = testInfo.outputPath("affiliate_orders_palette_march.xlsx");
    execFileSync(PYTHON, [join(ROOT, "tests", "fixtures", "make_shifted_export.py"), today, TODAY]);
    // The committed sample has text ids (E2E-O1); a real export has long digit ids.
    const setOrderIds = [
      "import sys, openpyxl",
      "book = openpyxl.load_workbook(sys.argv[1]); sheet = book.active",
      "column = [cell.value for cell in sheet[1]].index('ID \\u0111\\u01a1n h\\u00e0ng') + 1",
      "for (cell,), order_id in zip(sheet.iter_rows(min_row=2, min_col=column, max_col=column), sys.argv[3:]): cell.value = order_id",
      "book.save(sys.argv[2])",
    ].join("\n");
    execFileSync(PYTHON, ["-c", setOrderIds, today, today, ORDER_ID, OTHER_ID]);
    execFileSync(PYTHON, ["-c", setOrderIds, SAMPLE, march, MARCH_ID, MARCH_OTHER_ID]);

    for (const file of [today, march]) {
      await page.goto("/imports/");
      await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
      await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(file);
      await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
      await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
    }
  });

  test("the order jump keeps the viewed period, and an order outside it is one click away", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/analytics/?account=${ACCOUNT}&status=settled&month=2026-03&start=2026-03-01&end=2026-03-31`);
    await openPalette(page);
    await page.keyboard.insertText(MARCH_ID);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/orders/?\\?month=2026-03&start=2026-03-01&end=2026-03-31&search=${MARCH_ID}$`));
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("1 đơn trong bộ lọc");
    await expect(page.getByText(MARCH_OTHER_ID)).toHaveCount(0);

    // From this month's dashboard the March order is not in range: the orders page says where it is.
    await openDashboard(page);
    await openPalette(page);
    await page.keyboard.insertText(MARCH_ID);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/orders/?\\?search=${MARCH_ID}$`));
    await expect(page.getByText("Đơn đã nhập chỉ có ngày 10/03/2026.")).toBeVisible();
    await page.getByRole("link", { name: "Xem khoảng có dữ liệu" }).click();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("1 đơn trong bộ lọc");
    await expect(page.getByLabel("Tìm đơn/SKU")).toHaveValue(MARCH_ID);
  });

  test("a pasted order id is the first option and opens the orders page searching it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDashboard(page);
    await openPalette(page);
    await page.keyboard.insertText(` ${ORDER_ID} `);
    const jump = palette(page).getByRole("link", { name: new RegExp(`Tìm đơn ${ORDER_ID}`) });
    await expect(items(page).first()).toHaveText(new RegExp(`Tìm đơn ${ORDER_ID}`));
    await expect(jump).toHaveAttribute("data-default", "true");
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(new RegExp(`/orders/?\\?search=${ORDER_ID}$`));
    await expect(palette(page)).toHaveCount(0);
    await expect(page.getByLabel("Tìm đơn/SKU")).toHaveValue(ORDER_ID);
    // The real search parameter reaches the API: one order, not its sibling id.
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("1 đơn trong bộ lọc");
    await expect(page.getByText(ORDER_ID).first()).toBeVisible();
    await expect(page.getByText(OTHER_ID)).toHaveCount(0);
  });

  test("short numbers and words do not offer an order jump", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDashboard(page);
    await openPalette(page);
    await page.keyboard.insertText("1234567");
    await expect(palette(page).getByRole("link", { name: /Tìm đơn/ })).toHaveCount(0);
    await expect(palette(page).getByText("Không có trang hay hành động nào khớp.", { exact: false })).toBeVisible();
  });

  test("arrow keys walk the results, Escape closes and focus returns to the trigger", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDashboard(page);
    await trigger(page).click();
    await expect(searchBox(page)).toBeFocused();
    const first = items(page).nth(0);
    const second = items(page).nth(1);
    await expect(first).toHaveText(/Nhập file TikTok/);
    await expect(second).toHaveText(/Xuất Excel đơn hàng/);

    await page.keyboard.press("ArrowDown");
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(second).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(searchBox(page)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(items(page).last()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(searchBox(page)).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
  });

  test("Enter on the empty search runs nothing and Escape returns to the field Ctrl+K was pressed in", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/orders/?account=${ACCOUNT}`);
    const field = page.getByLabel("Tìm đơn/SKU");
    // The search field sits in the folded filter form.
    await page.locator(".filter-toggle").click();
    await field.click();
    await expect(field).toBeFocused();
    await page.keyboard.press("Control+KeyK");
    await expect(searchBox(page)).toBeFocused();
    await expect(items(page).first()).not.toHaveAttribute("data-default");
    const url = page.url();
    await page.keyboard.press("Enter");
    await expect(palette(page)).toBeVisible();
    expect(page.url()).toBe(url);

    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(field).toBeFocused();
  });

  test("copy summary is not offered while the summary block is hidden", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDashboard(page);
    // The same inline display:none the dashboard layout preference sets, without changing the shared user's layout.
    await page.locator("[data-widget-id='today_pulse']").evaluate((block: HTMLElement) => { block.style.display = "none"; });
    await openPalette(page);
    await expect(palette(page).getByRole("button", { name: /Sao chép tóm tắt/ })).toHaveCount(0);
  });

  test("the period actions keep the other filters and reset the page", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/orders/?account=${ACCOUNT}&search=${ORDER_ID}&month=2026-03&start=2026-03-01&end=2026-03-31&page=2`);
    await expect(page.getByLabel("Tìm đơn/SKU")).toHaveValue(ORDER_ID);
    await openPalette(page);
    await page.keyboard.insertText("tháng trước");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`start=${PREVIOUS_MONTH}-01`));
    let params = new URL(page.url()).searchParams;
    expect(new URL(page.url()).pathname).toMatch(/^\/orders\/?$/);
    expect([params.get("account"), params.get("search"), params.get("month"), params.get("end"), params.has("page")]).toEqual([ACCOUNT, ORDER_ID, PREVIOUS_MONTH, PREVIOUS_END, false]);

    await openPalette(page);
    await page.keyboard.insertText("tháng này");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`start=${THIS_MONTH}-01`));
    params = new URL(page.url()).searchParams;
    expect([params.get("account"), params.get("search"), params.get("month")]).toEqual([ACCOUNT, ORDER_ID, THIS_MONTH]);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("1 đơn trong bộ lọc");
  });

  test("export downloads the orders of the filters in the URL, like the orders page button", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/orders/?account=${ACCOUNT}&search=${ORDER_ID}`);
    const pageExport = page.getByRole("link", { name: "Xuất Excel", exact: true });
    await expect(pageExport).toBeVisible();
    // Read before opening: the modal palette hides the page from the accessibility tree.
    const pageHref = await pageExport.getAttribute("href");
    await openPalette(page);
    const paletteExport = palette(page).getByRole("link", { name: /Xuất Excel đơn hàng/ });
    expect(await paletteExport.getAttribute("href")).toBe(pageHref);
    expect(await paletteExport.getAttribute("href")).toContain(`search=${ORDER_ID}`);

    const download = page.waitForEvent("download");
    await paletteExport.click();
    expect((await download).suggestedFilename()).toBe("affiliate-orders.xlsx");
    await expect(palette(page)).toHaveCount(0);
  });

  test("pages without report filters offer neither export nor period, and only the dashboard copies a summary", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const route of ["/targets/", "/settings/preferences/"]) {
      await page.goto(route);
      await openPalette(page);
      await expect(palette(page).getByRole("link", { name: /Nhập file TikTok/ })).toBeVisible();
      await expect(palette(page).getByRole("link", { name: /Xuất Excel đơn hàng|Xem tháng/ })).toHaveCount(0);
      await expect(palette(page).getByRole("button", { name: /Sao chép tóm tắt/ })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    await page.goto(`/orders/?account=${ACCOUNT}`);
    await openPalette(page);
    await expect(palette(page).getByRole("link", { name: /Xuất Excel đơn hàng/ })).toBeVisible();
    await expect(palette(page).getByRole("button", { name: /Sao chép tóm tắt/ })).toHaveCount(0);
  });

  test("copy summary runs the dashboard's own copy and reports it", async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDashboard(page);
    await page.evaluate(() => navigator.clipboard.writeText("before"));
    await trigger(page).click();
    await page.keyboard.insertText("sao chép");
    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Đã sao chép" })).toBeVisible();
    // The Windows clipboard turns line feeds into CRLF.
    const lines = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
    expect(lines.slice(0, 2)).toEqual(["Báo cáo TikTok Affiliate", `Tài khoản: ${ACCOUNT}`]);
    await expect(trigger(page)).toBeFocused();
  });

  test("copy summary over plain http (no Clipboard API) still copies through the dashboard fallback", async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    const lan = await page.context().newPage();
    await lan.addInitScript(() => Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => undefined }));
    await lan.setViewportSize({ width: 1440, height: 900 });
    await openDashboard(lan);
    await openPalette(lan);
    await lan.keyboard.insertText("sao chép");
    await lan.keyboard.press("Enter");
    await expect(lan.getByRole("status").filter({ hasText: "Đã sao chép" })).toBeVisible();
    await page.goto("/settings/preferences/");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`^Báo cáo TikTok Affiliate\\r?\\nTài khoản: ${ACCOUNT}\\r?\\n`));
    await lan.close();
  });

  test("the import action opens the imports page with the file picker focused, from anywhere", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const picker = page.getByLabel("File Excel đã xuất từ TikTok");
    for (const start of [`/?account=${ACCOUNT}`, "/imports/"]) {
      await page.goto(start);
      await expect(trigger(page)).toBeVisible();
      await openPalette(page);
      await page.keyboard.insertText("nhập file");
      await page.keyboard.press("Enter");
      await expect(picker).toBeFocused();
      // The flag is dropped once used, so running the action again on this page works too.
      await expect(page).toHaveURL(/\/imports\/?$/);
      await expect(page.locator(".file-picker")).toHaveCSS("outline-style", "solid");
    }
  });

  test("read-only users are not offered the import action", async ({ page }) => {
    await page.route("**/auth/me", (route) => route.fulfill({ json: { email: "viewer@example.test", role: "viewer", accounts: [ACCOUNT], auth_method: "local", desktop_app: false } }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/orders/?account=${ACCOUNT}`);
    await openPalette(page);
    await expect(palette(page).getByRole("link", { name: /Xuất Excel đơn hàng/ })).toBeVisible();
    await expect(palette(page).getByRole("link", { name: /Nhập file TikTok/ })).toHaveCount(0);
    await expect(palette(page).getByRole("link", { name: /Nhập dữ liệu/ })).toHaveCount(0);
  });

  for (const viewport of WIDTHS.slice(3)) {
    test(`phones without Ctrl+K open the palette from a visible button at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openDashboard(page);
      await expect(trigger(page)).toBeVisible();
      expect((await trigger(page).boundingBox())!.height).toBeGreaterThanOrEqual(42);
      await trigger(page).click();
      await expect(palette(page)).toBeVisible();
      await expect(items(page).first()).toBeInViewport();
    });
  }

  for (const viewport of WIDTHS) {
    test(`open palette with the new options is not clipped and meets the touch target at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openDashboard(page);
      await trigger(page).click();
      await expect(palette(page).getByRole("button", { name: /Sao chép tóm tắt/ })).toBeVisible();
      for (const query of ["", ORDER_ID]) {
        await searchBox(page).fill(query);
        await expect(items(page).first()).toBeVisible();
        expect(await findClippedElements(page), `query "${query}"`).toEqual([]);
        for (const height of await items(page).evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height))) {
          expect(height).toBeGreaterThanOrEqual(42);
        }
        const overflow = await palette(page).evaluate((element) => element.scrollWidth - element.clientWidth);
        expect(overflow, "no horizontal scroll inside the palette").toBeLessThanOrEqual(1);
      }
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`axe finds nothing on the open palette with actions and the order option (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await openDashboard(page);
      await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
      await trigger(page).click();
      await expect(palette(page).getByRole("button", { name: /Sao chép tóm tắt/ })).toBeVisible();
      for (const query of ["", ORDER_ID]) {
        await searchBox(page).fill(query);
        await expect(items(page).first()).toBeVisible();
        // The theme switch fades colours for 180 ms; axe must not measure mid-transition.
        await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
        const results = await new AxeBuilder({ page }).include(".command-palette").analyze();
        expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`), `query "${query}"`).toEqual([]);
      }
    });
  }
});
