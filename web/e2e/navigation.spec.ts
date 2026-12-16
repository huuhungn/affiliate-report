import { expect, test } from "@playwright/test";

const ROUTES = [
  ["/", "/"],
  ["/analytics/", "/analytics/"],
  ["/orders/", "/orders/"],
  ["/imports/", "/imports/"],
  ["/targets/", "/targets/"],
  ["/samples/", "/samples/"],
  ["/accounts/", "/accounts/"],
  ["/settings/preferences/", "/settings/preferences/"],
  ["/settings/data/", "/settings/data/"],
  ["/settings/sync/", "/settings/sync/"],
  ["/settings/update/", "/settings/update/"],
  // /settings/users/ cố ý vắng mặt: bản cài trên máy chỉ có một danh tính nên mục này bị
  // ẩn khỏi sidebar. Trang vẫn tồn tại và vẫn hiện đủ ở bản triển khai dùng chung —
  // local-identity.spec.ts kiểm cả hai chiều.
] as const;

test("sidebar giữ đúng route, highlight mọi page và mở rộng không điều hướng về Tổng quan", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.request.patch("/api/v1/ui/preferences", { data: { sidebar_collapsed: false } });

  for (const [route, href] of ROUTES) {
    await page.goto(route);
    const current = page.locator('.sidebar nav a[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAttribute("href", href);
  }

  await page.goto("/analytics/");
  await page.getByRole("button", { name: "Thu gọn thanh điều hướng" }).click();
  await expect(page.locator(".cockpit-shell")).toHaveClass(/sidebar-collapsed/);
  await expect(page.getByRole("link", { name: "Phân tích" })).toBeVisible();
  await page.getByRole("button", { name: "Mở rộng thanh điều hướng" }).click();
  await expect(page).toHaveURL(/\/analytics\/$/);
  await expect(page.locator(".cockpit-shell")).not.toHaveClass(/sidebar-collapsed/);
  await expect(page.locator('.sidebar nav a[aria-current="page"]')).toHaveAttribute("href", "/analytics/");
  await expect(page.getByText("Momentum Canvas", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Momentum", { exact: true })).toHaveCount(0);
  await expect(page.getByText("API hoạt động", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Nội bộ ứng dụng", { exact: true })).toHaveCount(0);

  await page.goto("/settings/update/");
  await expect(page.locator(".settings-tabs")).toHaveCount(0);
});

test("mobile đánh dấu mục Thêm khi route hiện tại nằm trong action sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/analytics/");

  await expect(page.getByRole("button", { name: "Thêm" })).toHaveAttribute("aria-current", "page");

  await page.goto("/settings/update/");
  await expect(page.locator(".settings-tabs")).toHaveCount(0);
  await page.getByRole("button", { name: "Thêm" }).click();
  await expect(page.getByRole("dialog", { name: "Thêm mục" }).getByRole("link", { name: /Cập nhật/ })).toHaveAttribute("aria-current", "page");
});

test("client navigation phục vụ đầy đủ RSC payload và static assets", async ({ page }) => {
  const assetErrors: string[] = [];
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    const isClientPayload = pathname.includes("/__next.") || pathname.startsWith("/_next/static/");
    if (isClientPayload && response.status() >= 400) {
      assetErrors.push(`${response.status()} ${pathname}`);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  for (const [route] of ROUTES.slice(1)) {
    await page.locator(`.sidebar nav a[href="${route}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${route.replaceAll("/", "\\/")}$`));
    await page.waitForLoadState("networkidle");
  }

  expect(assetErrors).toEqual([]);
});
