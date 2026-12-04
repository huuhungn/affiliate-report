import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { findClippedElements } from "./clipping";

const MINH_TECH = { code: "MINH_TECH", display_name: "Minh Tech", active: true, display_order: 1 };
const ORDER_ID = "585341095462143090";
const SCOPE = "?start=2026-03-01&end=2026-03-31";

async function mockShell(page: Page, accounts: Array<typeof MINH_TECH> = [MINH_TECH]) {
  const codes = accounts.map((item) => item.code);
  await page.route("**/auth/me", (route) => route.fulfill({ json: { email: "owner@example.test", role: "owner", accounts: codes, auth_method: "local", desktop_app: false } }));
  await page.route("**/api/v1/meta", (route) => route.fulfill({
    json: {
      accounts: codes,
      account_items: accounts,
      statuses: ["settled", "pending", "ineligible", "unknown"],
      max_upload_mb: 50,
      app_version: "2.2.1",
      capabilities: {
        database_backend: "sqlite",
        auth_mode: "local",
        data_admin: { available: true, reason: null },
        update_check: { available: true, reason: null },
        update_install: { available: true, reason: null },
      },
      identity_policy: { mode: "local", oidc_allowlist_enforced: false, enforcement: "local_owner" },
    },
  }));
  await page.route("**/api/v1/ui/preferences", (route) => route.fulfill({ json: { theme: "light", sidebar_collapsed: false, dashboard_layout: null, updated_at: null } }));
  await page.route("**/api/v1/ui/saved-views**", (route) => route.fulfill({ json: { items: [], count: 0 } }));
}

/** Mocks the orders list and records the `limit` and `offset` of every list request the page makes. */
async function mockOrders(page: Page, total = 1) {
  const limits: number[] = [];
  const offsets: number[] = [];
  await page.route("**/api/v1/orders**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api/v1/orders") return route.fulfill({ json: { items: [], count: 0 } });
    const limit = Number(url.searchParams.get("limit"));
    const offset = Number(url.searchParams.get("offset"));
    limits.push(limit);
    offsets.push(offset);
    return route.fulfill({
      json: {
        items: [{
          business_key: "k1", account: MINH_TECH.code, order_id: ORDER_ID, sku_id: "1729", product_id: null,
          product_name: "Tai nghe bluetooth", shop_id: null, shop_name: null, content_type: null, content_id: null,
          order_type: null, commission_type: null, currency: "VND", status: "settled", order_date: "2026-03-04T10:00:00",
          settlement_date: null, gmv: 250000, actual_gmv: 250000, units_sold: 1, units_refunded: 0,
          estimated_commission: 20000, actual_commission: 20000, final_received: 20000, version: 1, created_at: null,
        }],
        count: 1, total, limit, offset,
        totals: { actual_commission: 20000, actual_gmv: 250000, units_sold: 1, ineligible_lines: 0 },
      },
    });
  });
  return { limits, offsets };
}

test("account identity renders the display name and a muted code as separate lines", async ({ page }) => {
  await mockShell(page);
  await mockOrders(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/orders/${SCOPE}`);

  const identity = page.locator(".orders-table .account-identity").first();
  await expect(identity.locator(".account-identity-name")).toHaveText("Minh Tech");
  await expect(identity.locator(".account-identity-code")).toHaveText("Mã: MINH_TECH");
  const layout = await identity.evaluate((element) => {
    const name = element.querySelector(".account-identity-name")!;
    const code = element.querySelector(".account-identity-code")!;
    return {
      nameBottom: name.getBoundingClientRect().bottom,
      codeTop: code.getBoundingClientRect().top,
      nameColor: getComputedStyle(name).color,
      codeColor: getComputedStyle(code).color,
    };
  });
  expect(layout.codeTop).toBeGreaterThanOrEqual(layout.nameBottom - 1);
  expect(layout.codeColor).not.toBe(layout.nameColor);
});

test("open filter sheet styles account options as 44px pills without clipping", async ({ page }) => {
  await mockShell(page);
  await mockOrders(page);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`/orders/${SCOPE}`);
    await page.locator(".filter-toggle").click();
    const option = page.locator(".account-option", { hasText: "Minh Tech" });
    await expect(option).toBeVisible();
    const box = await option.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(await findClippedElements(page), `${viewport.width}px filter sheet`).toEqual([]);
    const axe = await new AxeBuilder({ page }).include(".command-bar").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.map((violation) => violation.id), `${viewport.width}px filter sheet`).toEqual([]);
  }
});

test("rotating across the page-size breakpoint keeps an open filter sheet and its draft", async ({ page }) => {
  await mockShell(page);
  await mockOrders(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/orders/${SCOPE}`);
  await page.locator(".filter-toggle").click();
  const option = page.locator(".account-option", { hasText: "Minh Tech" }).getByRole("checkbox");
  await option.uncheck();

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator(".page-size select")).toHaveValue("100");
  await expect(page.locator(".filter-body.is-open")).toHaveCount(1);
  await expect(option).not.toBeChecked();
});

test("orders default to 50 rows on a phone, 100 on desktop, and an explicit size wins", async ({ page }) => {
  await mockShell(page);
  const { limits } = await mockOrders(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/orders/${SCOPE}`);
  await expect(page.locator(".order-card")).toHaveCount(1);
  await expect(page.locator(".page-size select")).toHaveValue("50");
  // No desktop-sized request may slip out before the viewport is known.
  expect(new Set(limits.splice(0))).toEqual(new Set([50]));

  await page.goto(`/orders/${SCOPE}&size=200`);
  await expect(page.locator(".page-size select")).toHaveValue("200");
  expect(new Set(limits.splice(0))).toEqual(new Set([200]));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/orders/${SCOPE}`);
  await expect(page.locator(".page-size select")).toHaveValue("100");
  expect(new Set(limits.splice(0))).toEqual(new Set([100]));
});

test("paging on a phone pins the page size so rotating keeps the same rows", async ({ page }) => {
  await mockShell(page);
  const { limits, offsets } = await mockOrders(page, 80);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/orders/${SCOPE}`);
  await expect(page.locator(".page-size select")).toHaveValue("50");
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page).toHaveURL(/[?&]page=2(&|$)/);
  await expect(page).toHaveURL(/[?&]size=50(&|$)/);
  await expect.poll(() => offsets.at(-1)).toBe(50);

  limits.splice(0);
  offsets.splice(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator(".page-size select")).toHaveValue("50");
  await expect(page.locator(".orders-table tbody tr")).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  // Any refetch after rotating must keep the same window of rows.
  expect(limits.every((limit) => limit === 50) && offsets.every((offset) => offset === 50)).toBe(true);
});

test("order IDs stay on one line on phone cards and sort glyphs keep a gap", async ({ page }) => {
  await mockShell(page);
  await mockOrders(page);

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/orders/${SCOPE}`);
    const orderId = page.locator(".order-card strong", { hasText: ORDER_ID });
    await expect(orderId).toBeVisible();
    const lines = await orderId.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    });
    expect(lines, `${width}px order ID must not wrap`).toBe(1);
    const summary = page.locator(".order-card summary").first();
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(42);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/orders/${SCOPE}`);
  const gap = await page.locator(".sort-button").first().evaluate((button) => {
    const range = document.createRange();
    range.selectNodeContents(button.firstChild!);
    return button.querySelector("span")!.getBoundingClientRect().left - range.getBoundingClientRect().right;
  });
  expect(gap).toBeGreaterThanOrEqual(3);
});

test("shared controls meet the 42px touch target on desktop", async ({ page }) => {
  await mockShell(page);
  await mockOrders(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/orders/${SCOPE}`);
  for (const control of [
    page.getByRole("button", { name: "Tìm nhanh", exact: true }),
    page.getByRole("button", { name: "7 ngày" }),
    page.locator(".page-size select"),
    page.getByRole("button", { name: "CSV trang này" }),
    page.locator(".sort-button").first(),
  ]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(42);
  }
  for (const width of await page.locator(".sort-button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().width))) {
    expect(width).toBeGreaterThanOrEqual(42);
  }
});

test("first-run step link is styled and its whole row is the hit area", async ({ page }) => {
  await mockShell(page, []);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const link = page.getByRole("link", { name: "Tạo tài khoản TikTok" });
  await expect(link).toBeVisible();
  const style = await link.evaluate((element) => ({ color: getComputedStyle(element).color, decoration: getComputedStyle(element).textDecorationLine }));
  expect(style.color).not.toBe("rgb(0, 0, 238)");
  expect(style.decoration).toBe("none");

  const row = page.locator("li", { has: link });
  const rowBox = (await row.boundingBox())!;
  expect(rowBox.height).toBeGreaterThanOrEqual(42);
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("a")?.textContent ?? null, [rowBox.x + rowBox.width - 4, rowBox.y + rowBox.height / 2]);
  expect(hit).toBe("Tạo tài khoản TikTok");
});

test("confirm dialog uses the destructive button tone and is not clipped", async ({ page }) => {
  await page.route("**/api/v1/admin/update", (route) => route.fulfill({
    json: { current_version: "2.2.1", latest_version: "2.2.1", available: false, installable: false, release_url: null, message: "Bạn đang dùng bản mới nhất." },
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/update/");
  const dialog = page.locator("dialog.confirm-dialog").first();
  await dialog.evaluate((element: HTMLDialogElement) => element.showModal());
  const confirm = dialog.locator('[data-slot="button"][data-tone="danger"]');
  await expect(confirm).toHaveCount(1);
  const colors = await confirm.evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, color: getComputedStyle(element).color }));
  // --status-danger-bg / --status-danger-text in the light theme.
  expect(colors).toEqual({ background: "rgb(255, 241, 240)", color: "rgb(122, 39, 26)" });
  expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(42);
  expect(await findClippedElements(page)).toEqual([]);
});

test("import history success counts pass axe color contrast", async ({ page }) => {
  await mockShell(page);
  await page.route("**/api/v1/imports**", (route) => route.fulfill({
    json: {
      items: [{ id: 7, filename: "affiliate_orders_e2e-sample.xlsx", account: MINH_TECH.code, uploaded_by_label: null, inserted: 2, updated: 1, unchanged: 0, rejected: 1, created_at: "2026-03-05T09:00:00" }],
      count: 1,
      limit: 20,
    },
  }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/imports/");
  await expect(page.locator(".import-item")).toHaveCount(1);
  // One import does not scroll, so the list adds no tab stop of its own (#69; import-changes.spec.ts covers the scrolling case).
  await expect(page.getByTestId("import-history-list")).not.toHaveAttribute("tabindex");
  const axe = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  expect(axe.violations.flatMap((violation) => violation.nodes.map((node) => node.target.join(" ")))).toEqual([]);
});
