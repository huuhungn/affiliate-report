import { expect, test, type Locator } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// Fixture có ngày cố định trong 03/2026, nên mọi trang báo cáo đều mở kèm start/end tường minh
// thay vì phụ thuộc tháng hiện tại.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const ACCOUNT = "E2ESHOP";
const SCOPE = `?start=2026-03-01&end=2026-03-31&account=${ACCOUNT}`;

// The widget collapses to a summary on phones and when it has nothing to flag.
async function openDisclosure(widget: Locator) {
  const summary = widget.locator(":scope > summary");
  if (await summary.isVisible()) await summary.click();
}

test("nhập file, đọc số liệu rồi hoàn tác lần nhập đó", async ({ page }) => {
  await test.step("tạo tài khoản", async () => {
    await page.goto("/accounts/");
    await page.getByLabel("Mã tài khoản").fill(ACCOUNT);
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    await expect(page.getByText(`Đã tạo tài khoản ${ACCOUNT}.`)).toBeVisible();
  });

  await test.step("nhập file TikTok mẫu", async () => {
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
    const freshness = page.getByTestId("import-account-freshness");
    await expect(freshness).toHaveAttribute("data-state", "never");
    await expect(freshness).toHaveText("Tài khoản này chưa nhập lần nào");
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    const result = page.locator(".import-result");
    await expect(result).toHaveCount(1);
    await expect(result).toHaveAttribute("data-outcome", "imported");
    await expect(result).toContainText("2 dòng mới");
    await expect(freshness).toHaveAttribute("data-state", "imported");
    await expect(freshness).toContainText("Lần nhập cuối");
    await expect(freshness).toContainText(/đơn mới nhất \d{2}\/03\/2026/);
  });

  await test.step("dashboard hiện đúng tổng hoa hồng", async () => {
    await page.goto(`/${SCOPE}`);
    const commission = page.locator('[data-testid="dashboard-metric"]', { hasText: "Hoa hồng thực tế" });
    await expect(commission.locator("strong")).toContainText("40.000");
  });

  await test.step("dashboard hiện độ mới dữ liệu của từng tài khoản", async () => {
    const widget = page.locator('details[data-widget-id="data_freshness"]');
    await openDisclosure(widget);
    const row = widget.getByTestId("account-freshness").filter({ hasText: ACCOUNT });
    await expect(row).toHaveAttribute("data-state", "fresh");
    await expect(row.locator("time")).toBeVisible();
    await expect(row).toContainText(/Đơn mới nhất \d{2}\/03\/2026/);
  });

  await test.step("tài khoản lâu chưa nhập và chưa từng nhập hiện rõ, không bị cắt", async () => {
    // Real API response, plus two synthetic rows for the states a fresh import cannot reach.
    const staleAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await page.route("**/api/v1/analytics?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.data_quality.account_freshness.push(
        { account: "E2ESTALE", last_import_at: staleAt, latest_order_date: "2026-03-02" },
        { account: "E2ENEVER", last_import_at: null, latest_order_date: null },
      );
      await route.fulfill({ response, json: body });
    });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport);
      await page.goto(`/${SCOPE}`);
      const widget = page.locator('details[data-widget-id="data_freshness"]');
      const summary = widget.locator(":scope > summary");
      await expect(summary).toContainText("2 tài khoản cần nhập mới");
      // Phones always collapse the widget behind its hint; on desktop an account needing an import
      // must keep it open instead of folding it away as "quiet".
      if (viewport.width <= 760) await expect(summary).toBeVisible();
      else await expect(summary).toBeHidden();
      await openDisclosure(widget);
      const rows = widget.getByTestId("account-freshness");
      await expect(rows.filter({ hasText: "E2ESTALE" })).toHaveAttribute("data-state", "stale");
      await expect(rows.filter({ hasText: "E2ESTALE" }).getByText("Lâu chưa nhập", { exact: true })).toBeVisible();
      await expect(rows.filter({ hasText: "E2ENEVER" })).toHaveAttribute("data-state", "never");
      await expect(rows.filter({ hasText: "E2ENEVER" }).getByText("Chưa nhập", { exact: true })).toBeVisible();
      await expect(rows.filter({ hasText: "E2ENEVER" }).locator("time")).toHaveCount(0);
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflowX, `${viewport.width}px không được tràn ngang`).toBeLessThanOrEqual(1);
      expect(await findClippedElements(page), `${viewport.width}px có phần tử bị cắt`).toEqual([]);
    }
    await page.unroute("**/api/v1/analytics?**");
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step("bảng đơn hàng có đúng 2 đơn", async () => {
    await page.goto(`/orders/${SCOPE}`);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("2 đơn trong bộ lọc");
  });

  await test.step("hoàn tác lần nhập qua hộp xác nhận", async () => {
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
    const freshness = page.getByTestId("import-account-freshness");
    await expect(freshness).toHaveAttribute("data-state", "imported");
    const importedBatch = page.locator("article.import-item", { hasText: ACCOUNT });
    await expect(importedBatch).toHaveCount(1);
    await importedBatch.getByRole("button", { name: "Hoàn tác lần nhập này" }).click();
    const dialog = page.locator("dialog.confirm-dialog[open]");
    await expect(dialog).toBeVisible();
    const phrase = await dialog.locator("label strong").innerText();
    await dialog.getByLabel(/Nhập chính xác/).fill(phrase);
    await dialog.getByRole("button", { name: "Hoàn tác lần nhập" }).click();
    await expect(page.getByRole("status")).toContainText("Đã hoàn tác");
    // The account's only import is gone, so the line must refetch without a page reload.
    await expect(freshness).toHaveAttribute("data-state", "never");
  });

  await test.step("dữ liệu trở về rỗng", async () => {
    await page.goto(`/orders/${SCOPE}`);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("0 đơn trong bộ lọc");
    await expect(page.getByText("Không có đơn phù hợp", { exact: true })).toBeVisible();
  });
});
