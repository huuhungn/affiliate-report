import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Download, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { findClippedElements } from "./clipping";

// The sample's two orders are on 2026-03-10.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const SHOP = { code: `IMGSHOP_${RUN}`, name: "Gian hàng Ảnh Đẹp" };
const NEVER = { code: `IMGNEW_${RUN}`, name: "Shop Mới Toanh" };
const MARCH = "start=2026-03-01&end=2026-03-31&month=2026-03";
const ONE = `/?account=${SHOP.code}&${MARCH}`;
const BOTH = `/?account=${SHOP.code}&account=${NEVER.code}&${MARCH}`;
const FILENAME = "tom-tat-affiliate-2026-03-01_2026-03-31.png";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }];
// Set EVIDENCE_DIR to keep the generated images and control screenshots.
const EVIDENCE = process.env.EVIDENCE_DIR;
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });

type Recorded = { drawn: string[]; shared: { name: string; type: string; size: number }[]; android: { base64: string; filename: string }[] };

/** Records every string the card draws (and what it hands to a share sheet), so checks read the image's content. */
async function record(page: Page, options: { webShare?: "ok" | "abort" | "denied"; android?: boolean } = {}) {
  await page.addInitScript((opts) => {
    const recorded: Recorded = { drawn: [], shared: [], android: [] };
    (window as unknown as { __recorded: Recorded }).__recorded = recorded;
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, maxWidth?: number) {
      recorded.drawn.push(String(text));
      return maxWidth === undefined ? fill.call(this, text, x, y) : fill.call(this, text, x, y, maxWidth);
    };
    if (opts.webShare) {
      Object.defineProperty(navigator, "canShare", { configurable: true, value: (data: ShareData) => Boolean(data.files?.length) });
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (data: ShareData) => {
          for (const file of data.files ?? []) recorded.shared.push({ name: file.name, type: file.type, size: file.size });
          if (opts.webShare === "abort") throw new DOMException("Share canceled", "AbortError");
          // What Chrome throws when the tap that started the share is too long ago.
          if (opts.webShare === "denied") throw new DOMException("Must be handling a user gesture to perform a share request.", "NotAllowedError");
        },
      });
    } else {
      // Headless Chromium on Windows has a share sheet; the plain download path must not depend on it.
      Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
    }
    if (opts.android) {
      (window as unknown as { AffiliateReportAndroid: unknown }).AffiliateReportAndroid = {
        download: () => undefined,
        shareImage: (base64: string, filename: string) => { recorded.android.push({ base64, filename }); },
      };
    }
  }, options);
  return {
    drawn: () => page.evaluate(() => (window as unknown as { __recorded: Recorded }).__recorded.drawn.join(" ")),
    reset: () => page.evaluate(() => { (window as unknown as { __recorded: Recorded }).__recorded.drawn.length = 0; }),
    shared: () => page.evaluate(() => (window as unknown as { __recorded: Recorded }).__recorded.shared),
    android: () => page.evaluate(() => (window as unknown as { __recorded: Recorded }).__recorded.android),
  };
}

const saveButton = (page: Page) => page.getByRole("button", { name: "Lưu ảnh tóm tắt" });
const hideNames = (page: Page) => page.getByRole("checkbox", { name: "Ẩn tên tài khoản trong ảnh" });
const status = (page: Page) => page.locator("[role=status]").filter({ hasText: /ảnh|chia sẻ/ });

async function openDashboard(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByTestId("commerce-dashboard")).toBeVisible();
  await expect(saveButton(page)).toBeVisible();
}

async function savePng(page: Page): Promise<{ download: Download; bytes: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent("download"), saveButton(page).click()]);
  const bytes = readFileSync((await download.path())!);
  return { download, bytes };
}

function expectPng(bytes: Buffer) {
  expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  // IHDR width: the card is 540 CSS px drawn at 2x.
  expect(bytes.readUInt32BE(16)).toBe(1080);
  expect(bytes.readUInt32BE(20)).toBeGreaterThan(600);
  expect(bytes.length).toBeGreaterThan(20_000);
}

function keep(name: string, bytes: Buffer) {
  if (!EVIDENCE) return;
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), bytes);
}

async function expectNoAxeViolations(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((violation) => violation.id)).toEqual([]);
}

test.describe.serial("summary image", () => {
  test("seed one imported account with a target and one never imported", async ({ page }) => {
    for (const account of [SHOP, NEVER]) {
      await page.goto("/accounts/");
      await page.getByLabel("Mã tài khoản mới").fill(account.code);
      await page.getByLabel("Tên hiển thị mới (không bắt buộc)").fill(account.name);
      await page.getByRole("button", { name: "Tạo tài khoản" }).click();
      await expect(page.getByText(`Đã tạo tài khoản ${account.code}.`)).toBeVisible();
    }
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(SHOP.code);
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "csrf_token")?.value ?? "";
    const response = await page.request.put(`/api/v1/targets/${SHOP.code}/2026-03`, { data: { daily_target_commission: 10_000 }, headers: { "X-CSRF-Token": csrf } });
    expect(response.status()).toBe(200);
  });

  test("saving downloads a PNG card of the viewed scope with the dashboard's figures and target", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const recorded = await record(page);
    await openDashboard(page, ONE);
    const { download, bytes } = await savePng(page);
    expect(download.suggestedFilename()).toBe(FILENAME);
    expectPng(bytes);
    keep("summary-light-names.png", bytes);
    await expect(status(page)).toHaveText(`Đã tải ảnh ${FILENAME}.`);

    const summary = (await (await page.request.get(`/api/v1/analytics?account=${SHOP.code}&start=2026-03-01&end=2026-03-31`)).json()).summary;
    const drawn = await recorded.drawn();
    expect(drawn).toContain("Báo cáo TikTok Affiliate");
    expect(drawn).toContain(`Tài khoản: ${SHOP.name} — ${SHOP.code}`);
    expect(drawn).toContain("Thời gian: 01/03/2026 đến 31/03/2026");
    for (const [label, value] of [["Hoa hồng thực tế", money.format(summary.actual_commission)], ["GMV thực tế", money.format(summary.actual_gmv)], ["Đơn hàng", String(summary.orders)], ["Đã nhận cuối cùng", money.format(summary.final_received)]]) {
      expect(drawn).toContain(label);
      expect(drawn).toContain(value);
    }
    // 10.000 a day over the 31 days of March.
    expect(drawn).toContain(`Mục tiêu trong kỳ: ${money.format(310_000)}`);
    expect(drawn).toMatch(/đã đạt \d+\.\d%/);
    expect(drawn).toContain("Dữ liệu cập nhật: ");
  });

  test("hiding account names changes only the names in the image", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const recorded = await record(page);
    await openDashboard(page, BOTH);
    const named = await savePng(page);
    keep("summary-light-names-warning.png", named.bytes);
    const withNames = await recorded.drawn();
    expect(withNames).toContain(`Tài khoản: ${SHOP.name} — ${SHOP.code} + ${NEVER.name} — ${NEVER.code}`);
    expect(withNames).toContain(`Chưa nhập file TikTok: ${NEVER.name} — ${NEVER.code}`);

    await expect(hideNames(page)).not.toBeChecked();
    await hideNames(page).check();
    await recorded.reset();
    const masked = await savePng(page);
    expectPng(masked.bytes);
    keep("summary-light-masked-warning.png", masked.bytes);
    const withoutNames = await recorded.drawn();
    expect(withoutNames).toContain("Tài khoản: Tài khoản 1 + Tài khoản 2");
    expect(withoutNames).toContain("Chưa nhập file TikTok: Tài khoản 2");
    for (const leak of [SHOP.name, SHOP.code, NEVER.name, NEVER.code]) expect(withoutNames).not.toContain(leak);
    expect(withoutNames.replace(/Tài khoản (\d)/g, "#")).toBe(withNames.replaceAll(`${SHOP.name} — ${SHOP.code}`, "#").replaceAll(`${NEVER.name} — ${NEVER.code}`, "#"));
    expect(createHash("sha256").update(masked.bytes).digest("hex")).not.toBe(createHash("sha256").update(named.bytes).digest("hex"));

    // No account chosen: the API lists every account, but the card keeps the all-accounts label.
    await openDashboard(page, `/?${MARCH}`);
    await hideNames(page).check();
    await recorded.reset();
    expectPng((await savePng(page)).bytes);
    const whole = await recorded.drawn();
    expect(whole).toContain("Tài khoản: Tất cả tài khoản");
    for (const leak of [SHOP.name, SHOP.code, NEVER.name, NEVER.code]) expect(whole).not.toContain(leak);
  });

  test("the card keeps its light colors on a dark page", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await record(page);
    await openDashboard(page, ONE);
    const light = await savePng(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("rgb(243, 244, 240)");
    const dark = await savePng(page);
    keep("summary-dark-page-names.png", dark.bytes);
    expect(dark.bytes.equals(light.bytes)).toBe(true);
    await hideNames(page).check();
    keep("summary-dark-page-masked.png", (await savePng(page)).bytes);
  });

  test("the busy button keeps the keyboard focus while the image is made", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await record(page);
    // A slow PNG encoder keeps the button busy long enough to look at it.
    await page.addInitScript(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (...args: Parameters<HTMLCanvasElement["toBlob"]>) {
        window.setTimeout(() => toBlob.apply(this, args), 2_000);
      };
    });
    await openDashboard(page, ONE);
    const button = saveButton(page);
    await button.focus();
    const downloads: string[] = [];
    page.on("download", (download) => downloads.push(download.suggestedFilename()));
    await page.keyboard.press("Enter");
    // Checked while it is busy, then again when it is done.
    await expect(button).toHaveAttribute("aria-busy", "true");
    await expect(button).toBeFocused();
    // Still focused, so a second press reaches it, and it makes no second image.
    await page.keyboard.press("Enter");
    // Not faded like a disabled button, but no hover fill or press either: it does nothing yet. (The
    // global button:hover border applies to every button, disabled ones too.)
    const look = () => button.evaluate((element) => { const style = getComputedStyle(element); return { background: style.backgroundColor, transform: style.transform }; });
    const idle = await look();
    await button.hover();
    await page.mouse.down();
    await page.waitForTimeout(300);
    expect(await look()).toEqual(idle);
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect(button).toHaveAttribute("aria-busy", "true");
    await expect(status(page)).toHaveText(`Đã tải ảnh ${FILENAME}.`);
    await expect(button).not.toHaveAttribute("aria-busy");
    await expect(button).toBeFocused();
    await page.waitForTimeout(1_500);
    expect(downloads).toEqual([FILENAME]);
  });

  test("a browser with a share sheet offers to share the PNG, and closing the sheet is no error", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const recorded = await record(page, { webShare: "ok" });
    await openDashboard(page, ONE);
    await page.getByRole("button", { name: "Chia sẻ ảnh", exact: true }).click();
    await expect(status(page)).toHaveText("Đã chia sẻ ảnh tóm tắt.");
    const shared = await recorded.shared();
    expect(shared).toHaveLength(1);
    expect(shared[0]).toMatchObject({ name: FILENAME, type: "image/png" });
    expect(shared[0].size).toBeGreaterThan(20_000);

    const cancelled = await record(page, { webShare: "abort" });
    await openDashboard(page, ONE);
    await page.getByRole("button", { name: "Chia sẻ ảnh", exact: true }).click();
    await expect.poll(() => cancelled.shared().then((files) => files.length)).toBe(1);
    await expect(status(page)).toHaveCount(0);
  });

  test("a share the browser refuses says to tap again or save, not that the image failed", async ({ page }) => {
    const recorded = await record(page, { webShare: "denied" });
    for (const viewport of WIDTHS) {
      await page.setViewportSize(viewport);
      await openDashboard(page, ONE);
      await page.getByRole("button", { name: "Chia sẻ ảnh", exact: true }).click();
      await expect.poll(() => recorded.shared().then((files) => files.length)).toBe(1);
      await expect(status(page)).toHaveText("Trình duyệt chưa cho mở bảng chia sẻ. Hãy bấm Chia sẻ ảnh lần nữa hoặc dùng Lưu ảnh tóm tắt.");
      await expect(status(page)).toHaveAttribute("data-tone", "danger");
      await expect.poll(() => findClippedElements(page), { message: `refused share @${viewport.width}` }).toEqual([]);
    }
    await expectNoAxeViolations(page);
  });

  test("the Android app shares through its bridge instead of a download, and says so once its sheet is open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const recorded = await record(page, { android: true });
    await page.goto(ONE);
    const share = page.getByRole("button", { name: "Chia sẻ ảnh tóm tắt" });
    await expect(share).toBeVisible();
    await expect(saveButton(page)).toHaveCount(0);
    await share.click();
    await expect.poll(() => recorded.android().then((sent) => sent.length)).toBe(1);
    const [sent] = await recorded.android();
    expect(sent.filename).toBe(FILENAME);
    expectPng(Buffer.from(sent.base64, "base64"));
    // Handed over is not opened: the app still writes the file and starts its sheet. Give a wrong
    // early message time to show before checking that none did.
    await page.waitForTimeout(500);
    expect(await status(page).count()).toBe(0);
    expect(await share.getAttribute("aria-busy")).toBe("true");
    // A file download finishing meanwhile (its source is the loopback URL) is not this share's sheet.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("affiliate-report-download-ready", { detail: { source: `${location.origin}/api/exports/orders.xlsx`, size: 1234 } })));
    await page.waitForTimeout(200);
    expect(await status(page).count()).toBe(0);
    expect(await share.getAttribute("aria-busy")).toBe("true");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("affiliate-report-download-ready", { detail: { source: "summary-image" } })));
    await expect(status(page)).toHaveText("Đã mở bảng chia sẻ của Android.");
    await expect(share).not.toHaveAttribute("aria-busy");
    // The app reports a share it could not start.
    await share.click();
    await expect.poll(() => recorded.android().then((sent) => sent.length)).toBe(2);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("affiliate-report-download-error", { detail: { source: "summary-image", message: "Không thể chuẩn bị ảnh để chia sẻ. Hãy thử lại." } })));
    await expect(status(page)).toHaveText("Không thể chuẩn bị ảnh để chia sẻ. Hãy thử lại.");
    await expect(share).not.toHaveAttribute("aria-busy");
  });

  for (const viewport of WIDTHS) {
    test(`the image controls and their message are not clipped, reachable and pass axe @${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await record(page, { webShare: "ok" });
      await openDashboard(page, BOTH);
      await hideNames(page).check();
      await savePng(page);
      await expect(status(page)).toHaveText(`Đã tải ảnh ${FILENAME}.`);
      const controls = [saveButton(page), page.getByRole("button", { name: "Chia sẻ ảnh", exact: true }), page.locator("label").filter({ has: hideNames(page) })];
      for (const control of controls) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(42);
      await expect.poll(() => findClippedElements(page), { message: `summary image @${viewport.width}` }).toEqual([]);
      await expectNoAxeViolations(page);
      if (EVIDENCE && (viewport.width === 1440 || viewport.width === 390)) {
        await page.locator("#today-pulse-title").scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(EVIDENCE, `controls-${viewport.width}.png`) });
      }
    });
  }
});
