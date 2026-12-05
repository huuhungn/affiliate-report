import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const ACCOUNT = "CHGA";
const MOCK_ACCOUNT = { code: "MOCK_SHOP", display_name: "Mock Shop", active: true, display_order: 1 };
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];
const MONEY_ZERO = { actual_commission: 0, actual_gmv: 0, gross_gmv: 0, initial_commission: 0, final_received: 0 };
const LONG_CHANGES = {
  account: MOCK_ACCOUNT.code,
  filename: `affiliate_orders_${"7674048855708600085".repeat(3)}.xlsx`,
  created_at: "2026-12-01T03:10:00+00:00",
  inserted: { lines: 123456, actual_commission: 98765432100, actual_gmv: 987654321000, gross_gmv: 987654321000, initial_commission: 98765432100, final_received: 0 },
  updated: { lines: 34567, delta: { actual_commission: -1234567890, actual_gmv: -9876543210, gross_gmv: 0, initial_commission: 0, final_received: 85000000 } },
  status_transitions: [
    { from: "pending", to: "ineligible", lines: 12345 },
    { from: "pending", to: "settled", lines: 9999 },
    { from: "settled", to: "ineligible", lines: 77 },
    { from: "unknown", to: "pending", lines: 5 },
  ],
  unchanged_lines: 3100000,
  still_current_lines: 157000,
  superseded_lines: 1023,
  lines_with_undone_predecessor: 0,
};
const NO_CHANGES = { ...LONG_CHANGES, inserted: { lines: 0, ...MONEY_ZERO }, updated: { lines: 0, delta: MONEY_ZERO }, status_transitions: [], unchanged_lines: 2, still_current_lines: 0, superseded_lines: 0 };
const UNDONE_CHANGES = { ...LONG_CHANGES, lines_with_undone_predecessor: 4321 };

const historyList = (page: Page) => page.getByTestId("import-history-list");
const changeToggles = (scope: Page | Locator) => scope.locator("summary", { hasText: "Xem thay đổi" });

async function expectNoClipping(page: Page) {
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expect.poll(() => findClippedElements(page), { message: `${viewport.width}px` }).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function expectAxeClean(page: Page, selector: string) {
  const axe = await new AxeBuilder({ page }).include(selector).analyze();
  expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function expectTouchTargets(toggles: Locator) {
  const count = await toggles.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    expect((await toggles.nth(index).boundingBox())!.height).toBeGreaterThanOrEqual(42);
  }
}

function historyRow(id: number) {
  return {
    id,
    filename: `affiliate_orders_${id}_${"1234567890".repeat(4)}.xlsx`,
    account: MOCK_ACCOUNT.code,
    uploaded_by_label: null,
    inserted: 120,
    updated: 17,
    unchanged: 3100,
    rejected: 0,
    created_at: "2026-12-01T03:10:00+00:00",
  };
}

/**
 * Mocks the signed-in shell, the history list, the per-batch changes and undo; the rest stays on the real API.
 * A mocked upload adds batch 9001 to the list and an undo removes its batch. Returns the number of changes requests per batch.
 */
async function mockImports(page: Page, ids: number[], changesFor: (id: number) => object | null | Promise<object | null>) {
  const calls: Record<number, number> = {};
  let listed = ids;
  await page.route("**/auth/me", (route) => route.fulfill({ json: { email: "owner@example.test", role: "owner", accounts: [MOCK_ACCOUNT.code], auth_method: "local", desktop_app: false } }));
  await page.route("**/api/v1/meta", (route) => route.fulfill({
    json: {
      accounts: [MOCK_ACCOUNT.code],
      account_items: [MOCK_ACCOUNT],
      statuses: ["settled", "pending", "ineligible", "unknown"],
      max_upload_mb: 50,
      app_version: "2.3.0",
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
  await page.route(/\/api\/v1\/imports(\?.*)?$/, (route) => {
    if (route.request().method() === "POST") {
      listed = [9001, ...ids];
      return route.fulfill({ json: { batch_id: 9001, duplicate: false, inserted: 123456, updated: 34567, unchanged: 3100000, rejected: 0, rejected_rows: [], warnings: [] } });
    }
    return route.fulfill({ json: { items: listed.map(historyRow), count: listed.length, limit: 20 } });
  });
  await page.route(/\/api\/v1\/imports\/\d+\/changes$/, async (route) => {
    const id = Number(new URL(route.request().url()).pathname.split("/")[4]);
    calls[id] = (calls[id] ?? 0) + 1;
    const body = await changesFor(id);
    return body ? route.fulfill({ json: { batch_id: id, ...body } }) : route.fulfill({ status: 500, json: { detail: "Lỗi máy chủ" } });
  });
  await page.route(/\/api\/v1\/imports\/\d+(\/undo-preview)?$/, (route) => {
    const id = Number(new URL(route.request().url()).pathname.split("/")[4]);
    const { filename } = historyRow(id);
    const counts = { removed_versions: 1, removed_raw_rows: 1, removed_lines: 1, restored_lines: 0 };
    if (route.request().method() !== "DELETE") {
      return route.fulfill({ json: { batch_id: id, account: MOCK_ACCOUNT.code, filename, created_at: null, uploaded_by_label: null, is_latest: false, newer_batches: 0, ...counts, confirmation: `HOAN TAC ${id}`, identity: `mock-${id}@2026-12-01T03:10:00+00:00`, warning: null } });
    }
    listed = listed.filter((item) => item !== id);
    return route.fulfill({ json: { batch_id: id, account: MOCK_ACCOUNT.code, filename, ...counts, backup_path: null } });
  });
  return calls;
}

test("a real import shows what changed in the result, the history and on the dashboard", async ({ page }) => {
  await page.goto("/accounts/");
  await page.getByLabel("Mã tài khoản").fill(ACCOUNT);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText(`Đã tạo tài khoản ${ACCOUNT}.`)).toBeVisible();

  await page.goto("/imports/");
  await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
  await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
  const result = page.locator(".import-result");
  await expect(result).toHaveAttribute("data-outcome", "imported");
  const resultSummary = result.getByTestId("import-change-summary");
  await expect(resultSummary).toContainText("2 dòng mới");
  const sentence = await resultSummary.innerText();

  const row = page.locator(".import-item").filter({ hasText: ACCOUNT }).first();
  await changeToggles(row).click();
  await expect(row.getByTestId("import-change-summary")).toHaveText(sentence);
  await expectTouchTargets(changeToggles(page));
  await expectNoClipping(page);
  await expectAxeClean(page, "#recent-imports");
  await expectAxeClean(page, '[aria-labelledby="import-result-title"]');

  await page.goto(`/?account=${ACCOUNT}`);
  const list = historyList(page);
  await expect(list.locator(".import-item")).toHaveCount(1);
  // One import fits without scrolling, so the list adds no extra tab stop (#69).
  await expect(list).not.toHaveAttribute("tabindex");
  await expect(list).not.toHaveAttribute("role");
  await changeToggles(list).click();
  await expect(list.getByTestId("import-change-summary")).toHaveText(sentence);
  await expectTouchTargets(changeToggles(list));
  await expectNoClipping(page);
  await expectAxeClean(page, "#recent-imports");

  // The dashboard puts the history in its own column, so the longest answer (with the after-undo note) is scanned there too.
  await page.route(/\/api\/v1\/imports\/\d+\/changes$/, (route) => route.fulfill({ json: { batch_id: 1, ...UNDONE_CHANGES } }));
  await page.reload();
  await changeToggles(historyList(page)).click();
  await expect(historyList(page)).toContainText("12.345 dòng chuyển từ Đang chờ quyết toán sang Không đủ điều kiện");
  await expect(historyList(page)).toContainText("so với dữ liệu còn lại sau lần hoàn tác");
  await expectNoClipping(page);
  await expectAxeClean(page, "#recent-imports");
});

test("the history list takes a tab stop only while it scrolls", async ({ page }) => {
  await mockImports(page, Array.from({ length: 20 }, (_, index) => 500 + index), () => NO_CHANGES);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/imports/");
  const list = historyList(page);
  await expect(list.locator(".import-item")).toHaveCount(20);
  await expect(list).toHaveAttribute("tabindex", "0");
  await expect(list).toHaveAttribute("role", "region");
  await expect(list).toHaveAttribute("aria-label", "Danh sách các lần nhập, có thể cuộn");
  await expectTouchTargets(changeToggles(list));

  // Below 1280 px the list grows with the page instead of scrolling, so the stop goes away.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list).not.toHaveAttribute("tabindex");
  await expect(list).not.toHaveAttribute("role");
  await expectTouchTargets(changeToggles(list));
});

test("focus moves to the history heading when the focused list stops scrolling", async ({ page }) => {
  await mockImports(page, Array.from({ length: 20 }, (_, index) => 500 + index), () => NO_CHANGES);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/imports/");
  const list = historyList(page);
  await expect(list).toHaveAttribute("tabindex", "0");
  await list.focus();
  // A key press, as a keyboard user scrolling the list would make, so the moved focus shows its ring.
  await page.keyboard.press("ArrowDown");
  await expect(list).toBeFocused();

  // The list loses its tab stop, so focus must land somewhere sensible instead of falling back to the page.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list).not.toHaveAttribute("tabindex");
  const heading = page.getByRole("heading", { name: "Các lần nhập gần đây" });
  await expect(heading).toBeFocused();
  await expect.poll(() => findClippedElements(page)).toEqual([]);
  // The history panel clips its overflow, so the heading's focus ring has to fit inside it.
  expect(await heading.evaluate((element) => {
    const style = getComputedStyle(element);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const box = element.getBoundingClientRect();
    const panel = element.closest("section")!.getBoundingClientRect();
    return { ring: ring > 0, inside: box.left - ring >= panel.left && box.top - ring >= panel.top && box.right + ring <= panel.right };
  })).toEqual({ ring: true, inside: true });
  await page.keyboard.press("Tab");
  await expect(changeToggles(list).first()).toBeFocused();
});

test("change summaries keep long, empty, failed and after-undo states readable", async ({ page }) => {
  // 9001 is the batch the mocked upload returns.
  const states: Record<number, object | null> = { 101: LONG_CHANGES, 102: NO_CHANGES, 103: null, 104: UNDONE_CHANGES, 9001: LONG_CHANGES };
  const calls = await mockImports(page, [101, 102, 103, 104], (id) => states[id] ?? null);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/imports/");
  const list = historyList(page);
  await expect(list.locator(".import-item")).toHaveCount(4);
  for (let index = 0; index < 4; index += 1) await changeToggles(list).nth(index).click();

  const items = list.locator(".import-item");
  await expect(items.nth(0)).toContainText("123.456 dòng mới");
  await expect(items.nth(0)).toContainText("12.345 dòng chuyển từ Đang chờ quyết toán sang Không đủ điều kiện");
  await expect(items.nth(0)).toContainText("Lần nhập sau đã thay 1.023 dòng; 157.000 dòng vẫn là số liệu hiện tại.");
  // Each toggle names its file for screen readers, since every row shows the same visible label.
  await expect(changeToggles(items.nth(0))).toHaveAccessibleName(/^Xem thay đổi của affiliate_orders_101_/);
  await expect(items.nth(1)).toContainText("Không có dòng nào thay đổi");
  // errorMessage() shows the API's own detail for HTTP errors, as everywhere else in the app.
  await expect(items.nth(2).getByRole("alert")).toHaveText("Lỗi máy chủ");
  await expect(items.nth(3)).toContainText("so với dữ liệu còn lại sau lần hoàn tác");
  await expectNoClipping(page);
  await expectAxeClean(page, "#recent-imports");

  await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
  const resultSummary = page.locator(".import-result").getByTestId("import-change-summary");
  await expect(resultSummary).toContainText("123.456 dòng mới");
  await expect(resultSummary).toContainText("34.567 dòng cập nhật");
  // The new batch can change older answers: open rows refetch in place and stay open.
  await expect.poll(() => calls[101]).toBe(2);
  await expect(list.locator("details").filter({ hasText: "123.456 dòng mới" }).first()).toHaveJSProperty("open", true);
  await expectNoClipping(page);
  await expectAxeClean(page, '[aria-labelledby="import-result-title"]');
});

test("open change summaries refresh after an import and an undo and stay open", async ({ page }) => {
  // 101's "replaced by a later import" line depends on the imports after it.
  let superseded = 1023;
  // A held refresh shows the in-between state.
  let hold: Promise<void> | undefined;
  let release = () => {};
  const calls = await mockImports(page, [101, 102], async (id) => {
    if (id !== 101) return NO_CHANGES;
    await hold;
    return { ...LONG_CHANGES, superseded_lines: superseded };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/imports/");
  const list = historyList(page);
  const row = list.locator(".import-item").filter({ hasText: "affiliate_orders_101_" });
  await changeToggles(row).click();
  await expect(row).toContainText("Lần nhập sau đã thay 1.023 dòng");

  async function expectQuietRefresh(call: number, before: string, after: string) {
    await expect.poll(() => calls[101]).toBe(call);
    // Until the new answer arrives the old one stays on screen, and no loading status is announced again.
    await expect(row).toContainText(before);
    await expect(list.getByRole("status")).toHaveCount(0);
    // The undo notice names the file, so a long name must wrap on a phone.
    await expectNoClipping(page);
    release();
    await expect(row).toContainText(after);
    await expect(list.getByRole("status")).toHaveCount(0);
    await expect(row.locator("details")).toHaveJSProperty("open", true);
  }

  superseded = 2046;
  hold = new Promise((resolve) => { release = resolve; });
  await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
  await expect(list.locator(".import-item")).toHaveCount(3);
  await expectQuietRefresh(2, "Lần nhập sau đã thay 1.023 dòng", "Lần nhập sau đã thay 2.046 dòng");

  superseded = 3069;
  hold = new Promise((resolve) => { release = resolve; });
  await list.locator(".import-item").filter({ hasText: "affiliate_orders_102_" }).getByRole("button", { name: "Hoàn tác lần nhập này" }).click();
  const dialog = page.locator("dialog.confirm-dialog[open]");
  await dialog.getByLabel(/Nhập chính xác/).fill(await dialog.locator("label strong").innerText());
  await dialog.getByRole("button", { name: "Hoàn tác lần nhập" }).click();
  await expect(list.locator(".import-item")).toHaveCount(2);
  // The undo removed the row whose button had focus, so focus lands on the history heading, not the page.
  await expect(page.getByRole("heading", { name: "Các lần nhập gần đây" })).toBeFocused();
  await expectQuietRefresh(3, "Lần nhập sau đã thay 2.046 dòng", "Lần nhập sau đã thay 3.069 dòng");
});

test("open change summaries refresh when an import takes the id of an undone batch", async ({ page }) => {
  let superseded = 1023;
  const calls = await mockImports(page, [102, 101], (id) => (id === 101 ? { ...LONG_CHANGES, superseded_lines: superseded } : NO_CHANGES));
  // SQLite gives an undone newest batch's id to the next import, so the list can come back with the same ids.
  let reused = false;
  await page.route(/\/api\/v1\/imports(\?.*)?$/, (route) => {
    if (route.request().method() === "POST") {
      reused = true;
      return route.fulfill({ json: { batch_id: 102, duplicate: false, inserted: 1, updated: 0, unchanged: 0, rejected: 0, rejected_rows: [], warnings: [] } });
    }
    const items = [102, 101].map(historyRow);
    if (reused) items[0] = { ...items[0], created_at: "2026-12-02T03:10:00+00:00" };
    return route.fulfill({ json: { items, count: items.length, limit: 20 } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/imports/");
  const list = historyList(page);
  const row = list.locator(".import-item").filter({ hasText: "affiliate_orders_101_" });
  await changeToggles(row).click();
  await expect(row).toContainText("Lần nhập sau đã thay 1.023 dòng");

  superseded = 2046;
  await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
  await expect(list.locator("time").first()).toHaveAttribute("datetime", "2026-12-02T03:10:00+00:00");
  await expect(row).toContainText("Lần nhập sau đã thay 2.046 dòng");
  expect(calls[101]).toBe(2);
});
