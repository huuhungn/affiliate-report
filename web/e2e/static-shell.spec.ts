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

// Links only some roles get. The shell rendered before the session is known must not flash them to anyone.
const ROLE_LIMITED_LINKS = ["/imports", "/accounts", "/settings/data", "/settings/sync", "/settings/update", "/settings/users"]
  .map((href) => `a[href^="${href}"]`).join(", ");

async function expectShellNavigation(page: Page, path: string) {
  // The sidebar holds the navigation above 860 px, the bottom bar below it; either way it must be usable.
  const nav = page.locator("nav:visible");
  await expect(nav.getByRole("link", { name: "Tổng quan" }).first(), path).toBeVisible();
  await expect(nav.getByRole("link", { name: "Đơn hàng" }).first(), path).toBeVisible();
  await expect(page.locator(ROLE_LIMITED_LINKS), path).toHaveCount(0);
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
      const loading = page.getByRole("status", { name: "Đang tải trung tâm vận hành…" });
      await expect(loading, path).toBeVisible();
      // Still, flat placeholder bars: an animated gradient here delayed the first paint (see app-shell.module.css).
      const bars = await loading.locator("span:not(.sr-only)").evaluateAll((spans) => spans.map((span) => {
        const style = getComputedStyle(span);
        return `${style.animationName} ${style.backgroundImage}`;
      }));
      expect(bars.length, path).toBeGreaterThan(0);
      expect(bars, path).toEqual(bars.map(() => "none none"));
      await expect(page.getByRole("button", { name: "Tìm nhanh", exact: true }), path).toBeDisabled();
      await expectShellNavigation(page, path);
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflowX, `${width} ${path} must not scroll sideways`).toBeLessThanOrEqual(1);
      expect(await findClippedElements(page), `${width} ${path}`).toEqual([]);
    }
  });
}

for (const collapsed of [true, false]) {
  test(`a ${collapsed ? "collapsed" : "expanded"} sidebar keeps its width from the static shell to the signed-in one`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/v1/ui/preferences", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), sidebar_collapsed: collapsed } });
    });
    const frameLeft = () => page.locator(".workspace-frame").evaluate((element) => element.getBoundingClientRect().left);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Tìm nhanh", exact: true })).toBeEnabled();
    const signedInLeft = await frameLeft();
    // The next visit paints the static shell first: hold the session there and compare.
    await page.route("**/auth/me", () => undefined);
    await page.reload();
    await expect(page.getByRole("status", { name: "Đang tải trung tâm vận hành…" })).toBeVisible();
    expect(await frameLeft()).toBe(signedInLeft);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
}

test("a sidebar toggled on one page keeps its width while the next page loads", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Preferences stay in this test, so the shared e2e database keeps an expanded sidebar.
  let saved: Record<string, unknown> | null = null;
  await page.route("**/api/v1/ui/preferences", async (route) => {
    if (route.request().method() === "PATCH") saved = { ...saved, ...route.request().postDataJSON() };
    else saved ??= { ...(await (await route.fetch()).json()), sidebar_collapsed: false };
    await route.fulfill({ json: saved });
  });
  const frameLeft = () => page.locator(".workspace-frame").evaluate((element) => element.getBoundingClientRect().left);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Tìm nhanh", exact: true })).toBeEnabled();
  const expandedLeft = await frameLeft();
  await page.getByRole("button", { name: /thanh điều hướng/ }).click();
  await expect.poll(frameLeft).toBeLessThan(expandedLeft);
  const collapsedLeft = await frameLeft();
  // Hold the next page's session so its pending shell stays on screen.
  await page.route("**/auth/me", () => undefined);
  await page.locator(".sidebar").getByRole("link", { name: "Đơn hàng" }).click();
  await expect(page.getByRole("status", { name: "Đang tải trung tâm vận hành…" })).toBeVisible();
  expect(await frameLeft()).toBe(collapsedLeft);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("every page renders on the client from the static shell without errors", async ({ page }) => {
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
