import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// The sample's two orders are on 2026-03-10, so its only batch covers that one day.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
// Unique code: the e2e database is shared by every spec in the run.
const ACCOUNT = "PREVCOVA";
// Previous range 2026-03-09..10: the 10th was imported, the 9th never was.
const PARTIAL = `?account=${ACCOUNT}&start=2026-03-11&end=2026-03-12&month=2026-03`;
const PARTIAL_TEXT = "Kỳ trước chưa nhập đủ";

test.describe.serial("previous period coverage", () => {
  test("a partly imported previous range is named and never colored as a drop", async ({ page }) => {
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

    // Fully imported previous day: the delta and its color stay as before.
    await page.goto(`/?account=${ACCOUNT}&start=2026-03-11&end=2026-03-11&month=2026-03`);
    const metrics = page.getByTestId("dashboard-metric");
    const commission = metrics.filter({ hasText: /^Hoa hồng thực tế/ });
    await expect(commission).toContainText("so kỳ trước");
    await expect(commission).toHaveAttribute("data-tone", "danger");

    await page.goto(`/${PARTIAL}`);
    await expect(commission).toContainText(PARTIAL_TEXT);
    await expect(commission).toHaveAttribute("data-tone", "neutral");
    await expect(page.getByText(/so kỳ trước/)).toHaveCount(0);
    await expect(metrics.filter({ hasText: /^Đơn hàng/ })).toHaveAttribute("data-tone", "neutral");
    await expect(page.getByLabel("Phạm vi so sánh")).toContainText(`${PARTIAL_TEXT}: ${ACCOUNT}`);

    for (const { width, height } of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
      { width: 320, height: 720 },
    ]) {
      await page.setViewportSize({ width, height });
      // Poll: charts re-measure on ResizeObserver, so the first frame after a resize can still be wider than the page.
      await expect.poll(() => findClippedElements(page), { message: `partial previous period @${width}` }).toEqual([]);
    }
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((violation) => violation.id)).toEqual([]);
  });

  test("analytics shows the same partial state in a neutral tone", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/analytics/${PARTIAL}`);
    const commission = page.locator("article").filter({ hasText: /^Hoa hồng thực tế/ });
    await expect(commission).toContainText(PARTIAL_TEXT);
    await expect(commission).toHaveAttribute("data-tone", "neutral");
    await expect(page.getByText(/so kỳ trước/)).toHaveCount(0);
  });
});
