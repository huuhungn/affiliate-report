import { expect, test, type Page } from "@playwright/test";
import { findClippedElements } from "./clipping";
import { routeMeta, type RouteKind } from "../src/lib/route-meta";

const routes: Array<[string, RouteKind]> = [
  ["/", "dashboard"],
  ["/analytics/", "analytics"],
  ["/orders/", "orders"],
  ["/imports/", "imports"],
  ["/targets/", "targets"],
  ["/accounts/", "accounts"],
  ["/settings/preferences/", "preferences"],
  ["/settings/data/", "data"],
  ["/settings/sync/", "sync"],
  ["/settings/update/", "update"],
  ["/settings/users/", "users"],
];

const widths = [1440, 1024, 768, 390, 320] as const;

async function expectShellNavigation(page: Page, path: string) {
  // The sidebar holds the navigation above 860 px, the bottom bar below it; either way it must be usable.
  const nav = page.locator("nav:visible");
  await expect(nav.getByRole("link", { name: "Tổng quan" }).first(), path).toBeVisible();
  await expect(nav.getByRole("link", { name: "Đơn hàng" }).first(), path).toBeVisible();
}

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("every exported page shows its route title and nav without JavaScript", async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [path, route] of routes) {
        await page.goto(path);
        await expect(page.locator("h1"), `${width} ${path}`).toHaveText(routeMeta[route].title);
        await expectShellNavigation(page, `${width} ${path}`);
      }
    }
  });
});

// The shell stays on screen while the session and app config load, so it is a state of its own.
for (const width of widths) {
  test(`${width}px: the pending shell is clean while the session and config load`, async ({ page }) => {
    await page.route(/\/(auth\/me|api\/v1\/)/, () => undefined);
    await page.setViewportSize({ width, height: 900 });
    for (const [path, route] of routes) {
      await page.goto(path);
      await expect(page.locator("h1"), path).toHaveText(routeMeta[route].title);
      await expect(page.getByRole("status", { name: "Đang tải trung tâm vận hành…" }), path).toBeVisible();
      await expect(page.getByRole("button", { name: "Tìm nhanh", exact: true }), path).toBeDisabled();
      await expectShellNavigation(page, path);
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflowX, `${width} ${path} must not scroll sideways`).toBeLessThanOrEqual(1);
      expect(await findClippedElements(page), `${width} ${path}`).toEqual([]);
    }
  });
}

test("every page hydrates from the static shell without errors", async ({ page }) => {
  await page.route("**/api/v1/admin/update", (route) => route.fulfill({
    json: { current_version: "2.2.0", latest_version: "2.2.0", available: false, installable: false, release_url: null, message: "Bạn đang dùng bản mới nhất." },
  }));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") errors.push(`console: ${message.text()}`); });
  for (const [path, route] of routes) {
    await page.goto(path);
    // An owner-only link appears once the signed-in shell replaced the pending one.
    await expect(page.getByRole("link", { name: /^Tài khoản/ }).first(), path).toBeAttached();
    await expect(page.locator("h1"), path).toHaveText(routeMeta[route].title);
    await page.waitForLoadState("networkidle");
  }
  expect(errors).toEqual([]);
});
