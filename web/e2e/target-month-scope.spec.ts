import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// The sample's two orders are on 2026-03-10.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
// Unique per run: every spec shares one e2e database, so fixed codes would collide on retries.
const ACCOUNT = `MULTIMONTH_${Date.now().toString(36).toUpperCase()}`;
const CROSS_MONTH = `/?account=${ACCOUNT}&start=2026-02-01&end=2026-03-31`;

// These states only render for a cross-month range, so the route-wide layout audit never sees them.
async function expectNoClipping(page: Page, label: string) {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => findClippedElements(page), { message: `${label} @${viewport.width}` }).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function setDailyTarget(page: Page, month: string, daily: number) {
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "csrf_token")?.value ?? "";
  const response = await page.request.put(`/api/v1/targets/${ACCOUNT}/${month}`, {
    data: { daily_target_commission: daily },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(response.status()).toBe(200);
}

test("a cross-month range shows the whole range's target and links each month, without month-end pace", async ({ page }) => {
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

  const target = page.locator("[data-widget-id='target_progress']");

  await test.step("a month without a target links every month of the range", async () => {
    // Only February has a target, so the range total is unknown (collapse_kpi_to_scope).
    await setDailyTarget(page, "2026-02", 100_000);
    await page.goto(CROSS_MONTH);
    await expect(page.getByTestId("commerce-dashboard")).toBeVisible();
    await expect(target.getByRole("heading", { level: 2 })).toHaveText("Tiến độ mục tiêu cả phạm vi");
    await expect(target.getByTestId("target-empty")).toBeVisible();
    await expect(target.getByRole("progressbar")).toHaveCount(0);
    await expect(target.getByRole("link", { name: "Đặt mục tiêu 02/2026" })).toHaveAttribute("href", "/targets/?month=2026-02");
    await expect(target.getByRole("link", { name: "Đặt mục tiêu 03/2026" })).toHaveAttribute("href", "/targets/?month=2026-03");
    await expect(target.getByText("Dự báo cuối tháng", { exact: true })).toHaveCount(0);
    await expect(target.getByTestId("target-month-pace")).toHaveText("Dự báo cuối tháng và nhịp cần đạt chỉ tính khi xem trong một tháng.");
    await expect(target.getByText("Nhịp cần duy trì", { exact: true })).toHaveCount(0);
    for (const link of await target.getByRole("link").all()) {
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(42);
    }
    await expectNoClipping(page, "dashboard cross-month target missing");
  });

  await test.step("a range longer than three months links its first month by name", async () => {
    await page.goto(`/?account=${ACCOUNT}&start=2025-12-01&end=2026-03-31`);
    await expect(target.getByRole("link", { name: "Đặt mục tiêu từ 12/2025" })).toHaveAttribute("href", "/targets/?month=2025-12");
    await expect(target.getByRole("link", { name: /^Đặt mục tiêu \d{2}\/\d{4}$/ })).toHaveCount(0);
  });

  await test.step("with every month set, the ring tracks the whole range's target", async () => {
    await setDailyTarget(page, "2026-03", 50_000);
    await page.goto(CROSS_MONTH);
    await expect(target.getByRole("heading", { level: 2 })).toHaveText("Tiến độ mục tiêu cả phạm vi");
    await expect(target.getByRole("progressbar")).toHaveCount(1);
    // 100.000 x 28 days of February + 50.000 x 31 days of March.
    await expect(target).toContainText("trên 4.350.000 ₫ mục tiêu của 2 tháng");
    await expect(target.getByTestId("target-month-pace")).toBeVisible();
    await expectNoClipping(page, "dashboard cross-month target");
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(result.violations.map((violation) => violation.id)).toEqual([]);

    // The copied summary states the same target as the ring.
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Sao chép tóm tắt" }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/\nMục tiêu cả phạm vi: 4\.350\.000\s₫, đã đạt /);
  });

  await test.step("one named account follows the scope row's target, as the pace rows do", async () => {
    // As the only active account, a named account without its own target keeps the ALL target on the scope
    // row while its own row has none (reports._daily_target_resolver). The e2e database has other active
    // accounts, so blank the account's own row to reach that state; the ring must still read the scope row.
    await page.route("**/api/v1/monthly-kpi**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const item of body.items) {
        if (item.account === ACCOUNT) Object.assign(item, { daily_target: null, monthly_target: null, target_achievement: null });
      }
      await route.fulfill({ response, json: body });
    });
    await page.goto(CROSS_MONTH);
    await expect(target.getByRole("progressbar")).toHaveCount(1);
    await expect(target).toContainText("trên 4.350.000 ₫ mục tiêu của 2 tháng");
    // The copied summary reads the same row as the ring.
    await page.getByRole("button", { name: "Sao chép tóm tắt" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\nMục tiêu cả phạm vi: 4\.350\.000\s₫, đã đạt /);
    await page.unroute("**/api/v1/monthly-kpi**");
  });

  await test.step("a single month keeps the month title, pace rows and its own target", async () => {
    await page.goto(`/?account=${ACCOUNT}&start=2026-03-01&end=2026-03-31&month=2026-03`);
    await expect(target.getByRole("heading", { level: 2 })).toHaveText("Khả năng cán đích tháng này");
    await expect(target.getByRole("progressbar")).toHaveCount(1);
    // 50.000 d/day x 31 days.
    await expect(target).toContainText("trên 1.550.000 ₫ mục tiêu");
    await expect(target.getByText("Dự báo cuối tháng", { exact: true })).toBeVisible();
    await expect(target.getByText("Nhịp cần duy trì", { exact: true })).toBeVisible();
    await expect(target.getByTestId("target-month-pace")).toHaveCount(0);
  });
});
