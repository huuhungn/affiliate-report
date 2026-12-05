import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// The sample's two orders are on 2026-03-10, so the default "this month" scope is empty.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const ACCOUNT = "TRUSTSHOP";
const RANGE_HINT = "Khoảng ngày này chưa có đơn";
const RANGE_ACTION = "Xem khoảng có dữ liệu";
const EXPORT_REASON = "Không có đơn trong bộ lọc để xuất.";
const CSV_REASON = "Trang này không có đơn để tải CSV.";
const FIVE_WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

// These states only render under specific data, so the route-wide layout audit never sees them.
async function expectNoClipping(page: Page, label: string) {
  for (const { width, height } of [{ width: 320, height: 720 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize({ width, height });
    // Poll: charts re-measure on ResizeObserver, so the first frame after a resize can still be wider than the page.
    await expect.poll(() => findClippedElements(page), { message: `${label} @${width}` }).toEqual([]);
  }
}

async function expectNoAxeViolations(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(result.violations.map((violation) => violation.id)).toEqual([]);
}

test.describe.serial("data trust states", () => {
  test("empty default scope points at the imported range and the dashboard has no fake target", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/accounts/");
    await page.getByLabel("Mã tài khoản").fill(ACCOUNT);
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    await expect(page.getByText(`Đã tạo tài khoản ${ACCOUNT}.`)).toBeVisible();

    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");

    await page.goto(`/?account=${ACCOUNT}`);
    const hint = page.getByRole("status").filter({ hasText: RANGE_HINT });
    await expect(hint).toContainText("Đơn đã nhập chỉ có ngày 10/03/2026.");

    const target = page.locator("[data-widget-id='target_progress']");
    await expect(target.getByTestId("target-empty")).toContainText("Chưa có mục tiêu cho phạm vi này");
    await expect(target.getByRole("link", { name: "Đặt mục tiêu" })).toHaveAttribute("href", /\/targets\/\?month=\d{4}-\d{2}$/);
    await expect(target.getByRole("progressbar")).toHaveCount(0);
    await expect(target.getByText("0%")).toHaveCount(0);

    await expectNoClipping(page, "dashboard empty scope");
    await expectNoAxeViolations(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await hint.getByRole("link", { name: RANGE_ACTION }).click();
    await expect(page).toHaveURL(/start=2026-03-10&end=2026-03-10&month=2026-03/);
    await expect(hint).toHaveCount(0);
    const metrics = page.getByTestId("dashboard-metric");
    await expect(metrics.filter({ hasText: /^Đơn hàng/ }).locator("strong")).toHaveText("2");
    // 2026-03-09 was never imported: no "+x so kỳ trước" against a fake zero.
    await expect(metrics.filter({ hasText: /^Hoa hồng thực tế/ })).toContainText("Chưa có kỳ so sánh");
  });

  test("orders empty scope explains the unavailable export and applies the imported range", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const startUrl = `/orders/?account=${ACCOUNT}`;
    await page.goto(startUrl);
    const heading = page.getByRole("heading", { name: "0 đơn trong bộ lọc" });
    await expect(heading).toBeVisible();
    // aria-disabled, not `disabled`: keyboard and screen reader users must reach the button and hear why it does nothing.
    const exportButton = page.getByRole("button", { name: "Xuất Excel", exact: true });
    await expect(exportButton).toHaveAttribute("aria-disabled", "true");
    await expect(exportButton).toHaveAccessibleDescription(EXPORT_REASON);
    const exportReason = page.locator(`[id="${await exportButton.getAttribute("aria-describedby")}"]`);
    await expect(exportReason).toHaveText(EXPORT_REASON);
    await expect(page.getByRole("link", { name: "Xuất Excel", exact: true })).toHaveCount(0);
    const hint = page.getByRole("status").filter({ hasText: RANGE_HINT });
    await expect(hint).toContainText("10/03/2026");

    // Tab from the heading lands on the export button instead of skipping it.
    await heading.click();
    await page.keyboard.press("Tab");
    await expect(exportButton).toBeFocused();
    const exportRequests: string[] = [];
    page.on("request", (request) => { if (request.url().includes("/export")) exportRequests.push(request.url()); });
    // Give a late (awaited or timer-driven) download a second to show up instead of asserting right after the clicks.
    const downloaded = page.waitForEvent("download", { timeout: 1000 }).then(() => true, () => false);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    // force: Playwright treats aria-disabled as disabled and would otherwise wait instead of clicking.
    await exportButton.click({ force: true });
    expect(await downloaded).toBe(false);
    await expect(exportButton).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`${startUrl.replace("?", "\\?")}$`));
    expect(exportRequests).toEqual([]);

    // The page CSV button follows the same rule: reachable by keyboard, explained, and it downloads nothing.
    const csvButton = page.getByRole("button", { name: "CSV trang này" });
    await expect(csvButton).toHaveAttribute("aria-disabled", "true");
    await expect(csvButton).not.toHaveAttribute("disabled");
    await expect(csvButton).toHaveAccessibleDescription(CSV_REASON);
    await csvButton.focus();
    await expect(csvButton).toBeFocused();
    const csvDownloaded = page.waitForEvent("download", { timeout: 1000 }).then(() => true, () => false);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await csvButton.click({ force: true });
    expect(await csvDownloaded).toBe(false);
    await expect(csvButton).toBeFocused();

    for (const { width, height } of FIVE_WIDTHS) {
      await page.setViewportSize({ width, height });
      await expect(exportReason).toBeVisible();
      await expect(page.getByText(CSV_REASON, { exact: true })).toBeVisible();
      expect((await csvButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(42);
      expect((await exportButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(42);
      await expect.poll(() => findClippedElements(page), { message: `orders empty scope @${width}` }).toEqual([]);
      await expectNoAxeViolations(page);
    }
    // The reason line is new text, so check its contrast in the dark theme too.
    await page.emulateMedia({ colorScheme: "dark" });
    // Buttons fade their colours for 180 ms; measure the dark theme, not a colour halfway there.
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    await expectNoAxeViolations(page);
    await page.emulateMedia({ colorScheme: null });

    await page.setViewportSize({ width: 1440, height: 900 });
    await hint.getByRole("link", { name: RANGE_ACTION }).click();
    await expect(page.getByRole("heading", { name: "2 đơn trong bộ lọc" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Xuất Excel", exact: true })).toHaveAttribute("href", /start=2026-03-10&end=2026-03-10/);
    await expect(hint).toHaveCount(0);

    // Control for the empty-page check above: with rows, the same button does download, so a missed download is the guard.
    await expect(csvButton).not.toHaveAttribute("aria-disabled");
    const [download] = await Promise.all([page.waitForEvent("download"), csvButton.click()]);
    expect(download.suggestedFilename()).toBe("orders-2026-03-10-2026-03-10.csv");

    // A link past the last page (stale bookmark, rows undone since) lands on the last page with its rows, not an empty page.
    const beforeOutOfRange = page.url();
    await page.goto(`${beforeOutOfRange}&page=999`);
    await expect(page).toHaveURL(/[?&]page=1(&|$)/);
    await expect(page).toHaveURL(/[?&]size=\d+(&|$)/);
    await expect(page.getByText(/Dòng 1–2 · Trang 1\/1/)).toBeVisible();
    await expect(csvButton).not.toHaveAttribute("aria-disabled");
    await page.goBack();
    // replace, not push: Back goes to the page before the link (a push would land on page=999 and bounce forward again).
    await expect(page).toHaveURL(beforeOutOfRange);
  });

  test("a page that was past the end opens without bouncing once another client adds orders", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Another client adds orders before page 1 loads: from then on the API reports a second page (only `total`
    // grows; the two real rows stay on page 1).
    let grown = false;
    let failPageTwo = false;
    const refreshError = "Page two failed to load in this test.";
    await page.route((url) => url.pathname === "/api/v1/orders", async (route) => {
      if (new URL(route.request().url()).searchParams.get("offset") === "0") grown = true;
      else if (failPageTwo) return route.fulfill({ status: 500, json: { detail: refreshError } });
      const response = await route.fetch();
      const body = await response.json();
      if (grown) body.total += 50;
      await route.fulfill({ response, json: body });
    });
    await page.goto(`/orders/?account=${ACCOUNT}&start=2026-03-10&end=2026-03-10&month=2026-03&size=50&page=2`);
    await expect(page).toHaveURL(/[?&]page=1(&|$)/);
    await expect(page.getByText(/Dòng 1–2 · Trang 1\/2/)).toBeVisible();
    const next = page.getByRole("button", { name: "Trang sau" });

    // Page 2's cached response still says one page. When its refresh fails, the error shows and the page stays:
    // a move based on the cache would hide the error. A second gives a late move time to happen.
    failPageTwo = true;
    await next.click();
    const alert = page.getByRole("alert").filter({ hasText: refreshError });
    await expect(alert).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(alert).toBeVisible();
    await expect(page).toHaveURL(/[?&]page=2(&|$)/);

    // When the refresh succeeds, the fresh response decides, so Next stays on page 2.
    failPageTwo = false;
    await page.goBack();
    await expect(page.getByText(/Dòng 1–2 · Trang 1\/2/)).toBeVisible();
    await next.click();
    await expect(page.getByText(/Trang 2\/2/)).toBeVisible();
    await expect(page).toHaveURL(/[?&]page=2(&|$)/);
  });

  test("analytics shows no comparison when the previous range was never imported", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/analytics/?account=${ACCOUNT}&start=2026-03-10&end=2026-03-10&month=2026-03`);
    await expect(page.getByText("Chưa có kỳ so sánh").first()).toBeVisible();
    await expect(page.getByText(/so kỳ trước/)).toHaveCount(0);
  });

  test("a cross-month range like the imported-range jump keeps the filter form submittable", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Same shape the hint builds for multi-month data: month = the last order's month.
    await page.goto(`/orders/?account=${ACCOUNT}&start=2026-02-15&end=2026-03-10&month=2026-03`);
    await expect(page.getByRole("heading", { name: "2 đơn trong bộ lọc" })).toBeVisible();
    await page.locator(".filter-toggle").click();
    expect(await page.locator("#start-date").evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(true);
    expect(await page.locator("#end-date").evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(true);
    await page.getByLabel("Tìm đơn/SKU").fill("khong-co-don-nay");
    await page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
    await expect(page).toHaveURL(/start=2026-02-15&end=2026-03-10.*search=khong-co-don-nay/);
    await expect(page.getByRole("heading", { name: "0 đơn trong bộ lọc" })).toBeVisible();
  });

  test("viewers get plain no-target text without an edit link", async ({ page }) => {
    await page.route("**/auth/me", (route) => route.fulfill({
      json: { email: "viewer@example.test", role: "viewer", accounts: [ACCOUNT], auth_method: "local", desktop_app: false },
    }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?account=${ACCOUNT}&start=2026-03-10&end=2026-03-10&month=2026-03`);

    const empty = page.locator("[data-widget-id='target_progress']").getByTestId("target-empty");
    await expect(empty).toContainText("Chủ sở hữu hoặc người vận hành sẽ đặt mục tiêu tháng.");
    await expect(empty.getByRole("link")).toHaveCount(0);
    await expectNoClipping(page, "dashboard no target, viewer");
  });
});
