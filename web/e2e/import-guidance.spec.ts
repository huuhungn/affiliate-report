import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const ACCOUNT = "GUIDESHOP";
const UNDO_ACCOUNT = "GUIDEUNDO";
const GUIDE_KEY = "tiktok-affiliate-import-guide";

async function expectNoClipping(page: Page) {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 320, height: 720 }]) {
    await page.setViewportSize(viewport);
    expect(await findClippedElements(page), `${viewport.width}px`).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function createAccount(page: Page, code: string) {
  await page.goto("/accounts/");
  await page.getByLabel("Mã tài khoản").fill(code);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText(`Đã tạo tài khoản ${code}.`)).toBeVisible();
}

// The guide's default depends on the import history, so wait until it has loaded and rendered.
async function openImports(page: Page, account: string) {
  const history = page.waitForResponse((response) => /\/api\/v1\/imports(\?|$)/.test(response.url()) && response.request().method() === "GET");
  await page.goto("/imports/");
  await history;
  await page.getByLabel("Tài khoản TikTok").selectOption(account);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

const storedGuide = (page: Page) => page.evaluate((key) => localStorage.getItem(key), GUIDE_KEY);

async function importSample(page: Page) {
  await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
}

test("export guide, post-import notice and undo through the confirmation dialog", async ({ page }) => {
  await createAccount(page, ACCOUNT);
  const guide = page.locator("details.export-guide");
  const notice = page.locator(".import-notice");
  const resultTitle = page.getByRole("heading", { name: "Kết quả nhập" });

  await test.step("guide opens for an account that was never imported and remembers collapsing", async () => {
    await openImports(page, ACCOUNT);
    await expect(guide).toHaveJSProperty("open", true);
    await expect(guide.getByRole("listitem")).toHaveCount(3);
    await expect(guide).toContainText("Xuất trùng ngày với lần trước cũng không sao.");
    await expect(guide).toContainText("affiliate_orders_");
    await expectNoClipping(page);
    expect((await new AxeBuilder({ page }).include("details.export-guide").analyze()).violations).toEqual([]);

    await guide.locator("summary").click();
    await expect(guide).toHaveJSProperty("open", false);
    // The choice is saved from the async `toggle` event; wait for it before navigating away.
    await expect.poll(() => storedGuide(page)).toBe("closed");
    await openImports(page, ACCOUNT);
    await expect(guide).toHaveJSProperty("open", false);

    await guide.locator("summary").press("Enter");
    await expect(guide).toHaveJSProperty("open", true);
    await expect.poll(() => storedGuide(page)).toBeNull();
    await openImports(page, ACCOUNT);
    await expect(guide).toHaveJSProperty("open", true);
  });

  await test.step("a successful import shows an announced, keyboard-reachable notice", async () => {
    await importSample(page);
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
    await expect(notice).toContainText(`Đã nhập 2 dòng vào ${ACCOUNT}`);
    await expect(page.getByRole("status").filter({ has: notice })).toHaveCount(1);
    // The load-time snapshot keeps the guide open, so the page does not jump after importing.
    await expect(guide).toHaveJSProperty("open", true);
    expect(await notice.evaluate((element) => getComputedStyle(element).animationName)).not.toBe("none");

    await page.getByRole("button", { name: "Nhập dữ liệu" }).focus();
    await page.keyboard.press("Tab");
    await expect(notice.getByRole("link", { name: "Xem tổng quan" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(notice.getByRole("button", { name: "Hoàn tác", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(notice.getByRole("button", { name: "Đóng thông báo" })).toBeFocused();

    await expectNoClipping(page);
    expect((await new AxeBuilder({ page }).include(".import-notice").analyze()).violations).toEqual([]);
  });

  await test.step("undo opens the typed confirmation, and cancelling keeps the data", async () => {
    await notice.getByRole("button", { name: "Hoàn tác", exact: true }).click();
    const dialog = page.locator("dialog.confirm-dialog[open]");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("gỡ 2 dòng vừa nhập");
    await expect(dialog.locator("label strong")).not.toBeEmpty();
    await expect(dialog.getByRole("button", { name: "Hoàn tác lần nhập" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Huỷ" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(notice).toBeVisible();
    await expect(page.locator("article.import-item", { hasText: ACCOUNT })).toHaveCount(1);
  });

  await test.step("view overview opens the dashboard for the imported account", async () => {
    await notice.getByRole("link", { name: "Xem tổng quan" }).click();
    await expect(page).toHaveURL(new RegExp(`:\\d+/\\?(?:.*&)?account=${ACCOUNT}(?:&|$)`));
    await page.goto(`/orders/?start=2026-03-01&end=2026-03-31&account=${ACCOUNT}`);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("2 đơn trong bộ lọc");
  });

  await test.step("re-importing the same file offers no undo and the notice can be dismissed", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openImports(page, ACCOUNT);
    await importSample(page);
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "duplicate");
    await expect(notice).toContainText("Tệp đã được nhập trước đó");
    await expect(notice.getByRole("button", { name: "Hoàn tác", exact: true })).toHaveCount(0);
    expect(await notice.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
    // globals.css clamps every transition to 0.01ms under reduced motion, which reads back as "1e-05s".
    expect(parseFloat(await guide.locator("summary svg").evaluate((element) => getComputedStyle(element).transitionDuration))).toBeLessThanOrEqual(0.001);
    await expectNoClipping(page);
    await notice.getByRole("button", { name: "Đóng thông báo" }).click();
    await expect(notice).toHaveCount(0);
    await expect(resultTitle).toBeFocused();
  });

  await test.step("confirming undo from the notice removes the batch and keeps focus in the results", async () => {
    await createAccount(page, UNDO_ACCOUNT);
    await openImports(page, UNDO_ACCOUNT);
    await importSample(page);
    await expect(notice).toContainText(`Đã nhập 2 dòng vào ${UNDO_ACCOUNT}`);
    await notice.getByRole("button", { name: "Hoàn tác", exact: true }).click();
    const dialog = page.locator("dialog.confirm-dialog[open]");
    await dialog.getByLabel(/Nhập chính xác/).fill(await dialog.locator("label strong").innerText());
    await dialog.getByRole("button", { name: "Hoàn tác lần nhập" }).click();
    await expect(page.locator(".upload-result")).toContainText("Đã hoàn tác");
    await expect(notice).toHaveCount(0);
    await expect(resultTitle).toBeFocused();
    await expect(page.locator("article.import-item", { hasText: UNDO_ACCOUNT })).toHaveCount(0);
  });
});
