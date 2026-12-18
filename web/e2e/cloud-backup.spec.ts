import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const capability = { available: true, reason: null };

test("the cloud page offers a backup download and a restore from file when the machine has nothing to migrate", async ({ page }) => {
  await page.route("**/auth/me", (route) => route.fulfill({ json: { email: "local-owner@localhost", role: "owner", accounts: [], auth_method: "local" } }));
  await page.route("**/api/v1/meta", (route) =>
    route.fulfill({
      json: {
        accounts: [], account_items: [], statuses: [], max_upload_mb: 50, app_version: "3.0.0", runtime_platform: "windows",
        capabilities: { database_backend: "sqlite", auth_mode: "local", data_admin: capability, sync: capability, update_check: capability, update_install: capability, android_update: capability, legacy_export: false, legacy_frozen: false },
        identity_policy: { mode: "local", oidc_allowlist_enforced: false, enforcement: "local_owner" },
      },
    }),
  );
  await page.goto("/settings/cloud/");
  await expect(page.getByText("Máy này không có dữ liệu cũ cần chuyển.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sao lưu và khôi phục" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tải bản sao lưu" })).toBeVisible();
  await expect(page.getByLabel("Chọn tệp sao lưu")).toBeAttached();
  await expect(page.getByRole("heading", { name: "Xoá dữ liệu đám mây" })).toBeVisible();
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);

  // Deleting asks for the typed phrase first; cancelling deletes nothing.
  await page.getByRole("button", { name: "Xoá dữ liệu và tài khoản" }).click();
  const dialog = page.getByRole("dialog", { name: "Xoá vĩnh viễn dữ liệu đám mây và tài khoản?" });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Xoá vĩnh viễn" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("XOA DU LIEU");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("XOA DU LIEU DAM MAY");
  await expect(confirm).toBeEnabled();
  expect((await new AxeBuilder({ page }).include("dialog[open]").analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test.describe("cloud mode by default", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a fresh install with nobody signed in opens the sign-in page", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login\/$/);
    await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Dùng chế độ lưu trên máy" })).toBeVisible();
  });
});
