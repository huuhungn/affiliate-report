import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// The sample's two orders are on 2026-03-10, so the default "this month" scope is empty.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const ACCOUNT = "TRUSTSHOP";
const RANGE_HINT = "Khoảng ngày này chưa có đơn";
const RANGE_ACTION = "Xem khoảng có dữ liệu";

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

  test("orders empty scope disables export and applies the imported range", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/orders/?account=${ACCOUNT}`);
    await expect(page.getByRole("heading", { name: "0 đơn trong bộ lọc" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Xuất Excel", exact: true })).toBeDisabled();
    await expect(page.getByRole("link", { name: "Xuất Excel", exact: true })).toHaveCount(0);
    const hint = page.getByRole("status").filter({ hasText: RANGE_HINT });
    await expect(hint).toContainText("10/03/2026");

    await expectNoClipping(page, "orders empty scope");
    await expectNoAxeViolations(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await hint.getByRole("link", { name: RANGE_ACTION }).click();
    await expect(page.getByRole("heading", { name: "2 đơn trong bộ lọc" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Xuất Excel", exact: true })).toHaveAttribute("href", /start=2026-03-10&end=2026-03-10/);
    await expect(hint).toHaveCount(0);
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
