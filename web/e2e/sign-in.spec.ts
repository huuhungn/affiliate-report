import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const NOTICE = "Máy này còn dữ liệu cũ chưa chuyển lên đám mây";
const RELEASE = "https://github.com/huuhungn/affiliate-report/releases/tag/v3.1.0";

const VIEWPORTS = [
  { name: "phone-compact", width: 320, height: 720 },
  { name: "phone", width: 390, height: 844 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1440, height: 900 },
] as const;

// The e2e server runs on an empty temp folder; this answers as a machine that still holds v2 data would.
async function withOldLocalData(page: Page) {
  await page.route("**/api/v1/meta", async (route) => {
    const response = await route.fetch();
    const meta = await response.json();
    await route.fulfill({ response, json: { ...meta, capabilities: { ...meta.capabilities, legacy_unmigrated: true } } });
  });
}

test("the server serves the pages and its meta, and a fresh install has no old data to move", async ({ page, request }) => {
  for (const path of ["/", "/login/", "/settings/cloud/", "/settings/update/"]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  const meta = await (await request.get("/api/v1/meta")).json();
  expect(meta.app_version).toMatch(/^\d+\.\d+\.\d+/);
  expect(meta.capabilities.legacy_unmigrated).toBe(false);
  expect(meta).not.toHaveProperty("accounts");

  await page.goto("/login/");
  await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
  await expect(page.getByText(NOTICE)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dùng chế độ lưu trên máy" })).toHaveCount(0);
});

for (const path of ["/login/", "/settings/cloud/"]) {
  test(`${path} tells a machine with old local data to install v3.1.0 first`, async ({ page }) => {
    await withOldLocalData(page);
    await page.goto(path);
    await expect(page.getByText(NOTICE)).toBeVisible();
    await expect(page.getByRole("link", { name: "Affiliate Report v3.1.0" })).toHaveAttribute("href", RELEASE);
    await expect(page.getByText("Dữ liệu cũ trên máy vẫn được giữ nguyên")).toBeVisible();
  });
}

test("the notice does not block the sign-in", async ({ page }) => {
  await withOldLocalData(page);
  await page.goto("/login/");
  await expect(page.getByText(NOTICE)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email" })).toBeEditable();
  await expect(page.getByRole("button", { name: "Đăng nhập", exact: true })).toBeEnabled();
});

for (const viewport of VIEWPORTS) {
  test(`the sign-in page with the notice has no axe violation on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await withOldLocalData(page);
    await page.goto("/login/");
    await expect(page.getByText(NOTICE)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
  });
}

test("a machine that skipped the move can hide the notice for good", async ({ page }) => {
  await withOldLocalData(page);
  await page.goto("/login/");
  await page.getByRole("button", { name: "Không cần dữ liệu cũ, ẩn thông báo" }).click();
  await expect(page.getByText(NOTICE)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
  await expect(page.getByText(NOTICE)).toHaveCount(0);
});

test("a phone with old data is told not to uninstall instead of installing v3.1.0", async ({ page }) => {
  await page.route("**/api/v1/meta", async (route) => {
    const response = await route.fetch();
    const meta = await response.json();
    await route.fulfill({ response, json: { ...meta, runtime_platform: "android", capabilities: { ...meta.capabilities, legacy_unmigrated: true } } });
  });
  await page.goto("/login/");
  await expect(page.getByText("Điện thoại này còn dữ liệu cũ chưa chuyển lên đám mây")).toBeVisible();
  await expect(page.getByText("Đừng gỡ ứng dụng")).toBeVisible();
  await expect(page.getByRole("link", { name: "Affiliate Report v3.1.0" })).toHaveCount(0);
});

test("the update page works without a cloud sign-in", async ({ page }) => {
  await withOldLocalData(page);
  await page.goto("/settings/update/");
  await expect(page.getByRole("heading", { name: "Cập nhật ứng dụng" })).toBeVisible();
  await expect(page.getByText(NOTICE)).toBeVisible();
  await expect(page.getByRole("link", { name: "Đăng nhập để dùng dữ liệu đám mây" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/settings/update/");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations).toEqual([]);
});
