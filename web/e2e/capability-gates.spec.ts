import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const dashboardLayout = {
  schema: 1,
  order: ["today_pulse", "target_progress", "action_alerts", "trend", "account_contribution", "settlement", "data_freshness", "recent_imports"],
  hidden: [],
};

function contrastRatio(foreground: number[], background: number[]) {
  const luminance = (channels: number[]) => {
    const [red, green, blue] = channels.map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

test("an unavailable updater explains itself without calling the update API", async ({ page }) => {
  let updateCalls = 0;

  await page.route("**/auth/me", (route) => route.fulfill({
    json: { email: "owner@example.test", role: "owner", accounts: [], auth_method: "local", desktop_app: false },
  }));
  await page.route("**/api/v1/meta", (route) => route.fulfill({
    json: {
      accounts: [],
      account_items: [],
      statuses: ["settled", "ineligible", "pending", "unknown"],
      max_upload_mb: 20,
      app_version: "2.0.1",
      capabilities: {
        database_backend: "sqlite",
        data_admin: { available: false, reason: "Công cụ dữ liệu cục bộ bị tắt ở chế độ SQLite dùng chung." },
        update_check: { available: false, reason: "Cập nhật tự động chỉ có trong ứng dụng Windows đã cài." },
        update_install: { available: false, reason: "Cập nhật tự động chỉ có trong ứng dụng Windows đã cài." },
      },
    },
  }));
  await page.route("**/api/v1/ui/preferences", (route) => route.fulfill({
    json: { theme: "system", sidebar_collapsed: false, dashboard_layout: dashboardLayout, updated_at: null },
  }));
  await page.route("**/api/v1/admin/update", (route) => {
    updateCalls += 1;
    return route.fulfill({ status: 500, json: { detail: "must not be called" } });
  });

  await page.goto("/settings/update/");
  await expect(page.getByRole("heading", { name: "Phiên bản được cập nhật tại máy chủ" })).toBeVisible();
  await expect(page.getByText("Không tự cài phần mềm trên máy này")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cài bản cập nhật" })).toHaveCount(0);
  expect(updateCalls).toBe(0);

  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
    const colors = await page.locator(".capability-facts dt").first().evaluate((element) => {
      const parse = (value: string) => value.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
      return {
        foreground: parse(getComputedStyle(element).color),
        background: parse(getComputedStyle(element.parentElement as Element).backgroundColor),
      };
    });
    expect(colors.foreground).toHaveLength(3);
    expect(colors.background).toHaveLength(3);
    expect(contrastRatio(colors.foreground, colors.background), `capability ${theme}`).toBeGreaterThanOrEqual(4.5);
  }

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});
