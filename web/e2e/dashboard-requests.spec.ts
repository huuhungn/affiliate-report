import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const ACCOUNT = "REQSHOP";
const SCOPE = `?start=2026-03-01&end=2026-03-31&account=${ACCOUNT}`;

test("dashboard with data does not request the unused daily rows", async ({ page }) => {
  await page.goto("/accounts/");
  await page.getByLabel("Mã tài khoản").fill(ACCOUNT);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText(`Đã tạo tài khoản ${ACCOUNT}.`)).toBeVisible();

  await page.goto("/imports/");
  await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
  await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
  await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");

  const apiPaths: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) apiPaths.push(path);
  });

  await page.goto(`/${SCOPE}`);
  await expect(page.locator("[data-widget-id='today_pulse']")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // The dashboard really loaded its data, so an empty match below is not vacuous.
  expect(apiPaths).toContain("/api/v1/overview");
  expect(apiPaths.filter((path) => path.startsWith("/api/v1/daily"))).toEqual([]);
});
