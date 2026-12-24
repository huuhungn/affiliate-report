import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const STABLE_VERSION: string = JSON.parse(readFileSync(resolve(__dirname, "..", "..", "stable.json"), "utf8")).version;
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

// The Android app has no server: the page asks the app (runtimeInfo) and reads the signed feed itself.
async function asAndroidApp(page: Page, { version, legacyUnmigrated, feed }: { version: string; legacyUnmigrated: boolean; feed: (name: string, body: Buffer) => Buffer }) {
  const serverRequests: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (/^\/(api|auth)\//.test(pathname)) serverRequests.push(pathname);
  });
  await page.addInitScript((info) => {
    Object.defineProperty(window, "AffiliateReportAndroid", { value: { runtimeInfo: () => info } });
  }, JSON.stringify({ version, legacyUnmigrated }));
  // Every feed: after a bad one the page tries the next, as the desktop updater does.
  await page.route("https://raw.githubusercontent.com/**", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    await route.fulfill({ status: 200, body: feed(name, readFileSync(resolve(__dirname, "..", "..", name))) });
  });
  return serverRequests;
}

test("the Android app offers a newer signed release and warns about its old data without a server", async ({ page }) => {
  const serverRequests = await asAndroidApp(page, { version: "3.0.0", legacyUnmigrated: true, feed: (_name, body) => body });
  await page.goto("/settings/update/");
  await expect(page.getByRole("heading", { name: `Có bản cập nhật ${STABLE_VERSION} sẵn sàng` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tải và cài đặt" })).toBeEnabled();
  await expect(page.getByText("Đừng gỡ ứng dụng")).toBeVisible();
  expect(serverRequests).toEqual([]);
});

test("the Android app refuses a feed whose signature does not match", async ({ page }) => {
  await asAndroidApp(page, {
    version: "3.0.0",
    legacyUnmigrated: false,
    // Same meaning, one more byte: only the signature can tell.
    feed: (name, body) => (name === "stable.json" ? Buffer.from(body.toString("utf8").replace('"channel":"stable"', '"channel": "stable"')) : body),
  });
  await page.goto("/settings/update/");
  await expect(page.getByRole("heading", { name: "Chưa kiểm tra được bản cập nhật" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tải và cài đặt" })).toHaveCount(0);
  await expect(page.getByText("Đừng gỡ ứng dụng")).toHaveCount(0);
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

test.describe("when the sign-in code cannot be downloaded", () => {
  test.use({ serviceWorkers: "block" });

  test("the login page says so and a retry loads it", async ({ page }) => {
    let blocked = true;
    // The Firebase chunk is the one that names the identity endpoint; its file name is a hash.
    await page.route("**/_next/static/chunks/*.js", async (route) => {
      const response = await route.fetch();
      if (blocked && (await response.text()).includes("identitytoolkit")) return route.abort();
      return route.fulfill({ response });
    });
    await page.goto("/login/");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Không tải được phần đăng nhập");
    blocked = false;
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByLabel("Email")).toBeVisible();
  });
});
