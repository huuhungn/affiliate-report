import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

// Fixture có ngày cố định trong 03/2026, nên mọi trang báo cáo đều mở kèm start/end tường minh
// thay vì phụ thuộc tháng hiện tại.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const ACCOUNT = "E2ESHOP";
const SCOPE = `?start=2026-03-01&end=2026-03-31&account=${ACCOUNT}`;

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
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    const result = page.locator(".import-result");
    await expect(result).toHaveCount(1);
    await expect(result).toHaveAttribute("data-outcome", "imported");
    await expect(result).toContainText("2 dòng mới");
  });

  await test.step("dashboard hiện đúng tổng hoa hồng", async () => {
    await page.goto(`/${SCOPE}`);
    const commission = page.locator('[data-testid="dashboard-metric"]', { hasText: "Hoa hồng thực tế" });
    await expect(commission.locator("strong")).toContainText("40.000");
  });

  await test.step("bảng đơn hàng có đúng 2 đơn", async () => {
    await page.goto(`/orders/${SCOPE}`);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("2 đơn trong bộ lọc");
  });

  await test.step("bấm một ngày trong xu hướng mở đúng đơn của ngày đó", async () => {
    await page.goto(`/analytics/${SCOPE}`);
    await page.getByText("Xem bảng dữ liệu biểu đồ").click();
    await page.getByRole("link", { name: "Xem đơn của kỳ 2026-03-10" }).click();
    await expect(page).toHaveURL(/\/orders\/?\?.*start=2026-03-10&end=2026-03-10&account=E2ESHOP/);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("2 đơn trong bộ lọc");
  });

  await test.step("bấm thẳng lên biểu đồ xu hướng cũng mở đơn của ngày đó", async () => {
    await page.goto(`/analytics/${SCOPE}`);
    const chart = page.locator(".recharts-surface").first();
    await chart.hover();
    await expect(page.getByText("Bấm để xem đơn").first()).toBeVisible();
    await chart.click();
    await expect(page).toHaveURL(/\/orders\/?\?.*start=2026-03-10&end=2026-03-10/);
  });

  await test.step("bấm một trạng thái trong phân bổ mở đơn của trạng thái đó", async () => {
    await page.goto(`/analytics/${SCOPE}`);
    await page.getByRole("link", { name: "Xem đơn đã quyết toán" }).click();
    await expect(page).toHaveURL(/\/orders\/?\?month=2026-03&start=2026-03-01&end=2026-03-31&account=E2ESHOP&status=settled$/);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("2 đơn trong bộ lọc");
  });

  await test.step("bấm một cửa hàng trong bảng xếp hạng mở đúng đơn của cửa hàng đó", async () => {
    await page.goto(`/analytics/${SCOPE}`);
    await page.getByRole("tab", { name: "Sản phẩm & nội dung" }).click();
    await page.getByRole("link", { name: "Xem đơn của Shop E2E" }).first().click();
    await expect(page).toHaveURL(/\/orders\/?\?month=2026-03&start=2026-03-01&end=2026-03-31&account=E2ESHOP&search=Shop\+E2E$/);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("2 đơn trong bộ lọc");
  });

  await test.step("bấm một tài khoản ở dashboard mở đơn của tài khoản đó", async () => {
    await page.goto(`/${SCOPE}`);
    await page.getByRole("link", { name: `Xem đơn của ${ACCOUNT}` }).first().click();
    await expect(page).toHaveURL(/\/orders\/?\?month=2026-03&start=2026-03-01&end=2026-03-31&account=E2ESHOP$/);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("2 đơn trong bộ lọc");
  });

  await test.step("hoàn tác lần nhập qua hộp xác nhận", async () => {
    await page.goto("/imports/");
    const importedBatch = page.locator("article.import-item", { hasText: ACCOUNT });
    await expect(importedBatch).toHaveCount(1);
    await importedBatch.getByRole("button", { name: "Hoàn tác lần nhập này" }).click();
    const dialog = page.locator("dialog.confirm-dialog[open]");
    await expect(dialog).toBeVisible();
    const phrase = await dialog.locator("label strong").innerText();
    await dialog.getByLabel(/Nhập chính xác/).fill(phrase);
    await dialog.getByRole("button", { name: "Hoàn tác lần nhập" }).click();
    await expect(page.getByRole("status")).toContainText("Đã hoàn tác");
  });

  await test.step("dữ liệu trở về rỗng", async () => {
    await page.goto(`/orders/${SCOPE}`);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("0 đơn trong bộ lọc");
    await expect(page.getByText("Không có đơn phù hợp", { exact: true })).toBeVisible();
  });
});
