import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// The sample's two orders are on 2026-03-10, so its only batch covers that one day.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const FULL = `CMPFULL_${RUN}`;
const GAP = `CMPGAP_WITH_A_LONG_CODE_${RUN}`;
const GAP2 = `CMPGAP_SECOND_LONG_CODE_${RUN}`;
const SCOPE = (accounts: string[]) => `/?${accounts.map((account) => `account=${account}`).join("&")}&start=2026-03-11&end=2026-03-11&month=2026-03`;
const MISSING_TEXT = `Kỳ trước chưa nhập đủ: ${GAP}, ${GAP2}`;

async function createAccount(page: Page, code: string) {
  await page.goto("/accounts/");
  await page.getByLabel("Mã tài khoản").fill(code);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText(`Đã tạo tài khoản ${code}.`)).toBeVisible();
}

// Serial: the touch test reuses the accounts the first test creates.
test.describe.serial("compare the fully imported accounts", () => {
  test("a partly imported comparison links the fully imported accounts and truncates the missing list", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const code of [FULL, GAP, GAP2]) await createAccount(page, code);
    // Only FULL has the previous day (2026-03-10); the two GAP accounts were never imported.
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(FULL);
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");

    const context = page.getByLabel("Phạm vi so sánh");
    await test.step("the link keeps the range and applies only the fully imported account", async () => {
      await page.goto(SCOPE([FULL, GAP, GAP2]));
      const missing = context.getByTestId("previous-missing");
      await expect(missing).toHaveText(MISSING_TEXT);
      const compare = context.getByRole("link", { name: "So sánh 1 tài khoản đã nhập đủ" });
      const href = new URL((await compare.getAttribute("href"))!, "http://localhost");
      expect(href.pathname).toBe("/");
      expect(href.searchParams.getAll("account")).toEqual([FULL]);
      expect(Object.fromEntries(href.searchParams)).toEqual({ account: FULL, start: "2026-03-11", end: "2026-03-11", month: "2026-03" });
      expect((await compare.boundingBox())!.height).toBeGreaterThanOrEqual(42);

      for (const { width, height } of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }]) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => findClippedElements(page), { message: `compare link @${width}` }).toEqual([]);
      }

      // At phone width the list is cut to one line, and the tooltip carries the full text.
      await page.setViewportSize({ width: 320, height: 720 });
      expect(await missing.evaluate((element) => element.scrollWidth > element.clientWidth && getComputedStyle(element).textOverflow === "ellipsis")).toBe(true);
      await missing.scrollIntoViewIfNeeded();
      // Radix closes a tooltip on any scroll, and charts can still settle after the resize, so refocus until it stays open.
      await expect(async () => {
        await missing.blur();
        await missing.focus();
        await expect(page.getByRole("tooltip")).toContainText(MISSING_TEXT, { timeout: 1000 });
      }).toPass();
      await page.setViewportSize({ width: 1440, height: 900 });
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(axe.violations.map((violation) => violation.id)).toEqual([]);

      await compare.click();
      await page.waitForURL((url) => url.searchParams.getAll("account").join() === FULL);
      await expect(context).toContainText("So với kỳ trước cùng độ dài");
      await expect(page.getByTestId("dashboard-metric").filter({ hasText: /^Hoa hồng thực tế/ })).toContainText("so kỳ trước");
    });

    await test.step("no link when every scope account has a gap", async () => {
      // FULL lacks 2026-03-09, the other previous day of a two-day range, so nothing is fully imported.
      await page.goto(`/?account=${FULL}&account=${GAP}&start=2026-03-11&end=2026-03-12&month=2026-03`);
      await expect(context.getByTestId("previous-missing")).toBeVisible();
      await expect(context.getByRole("link", { name: /^So sánh/ })).toHaveCount(0);
    });
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 720 } });

    test("the missing list wraps in full, since a tooltip never opens on touch", async ({ page }) => {
      await page.goto(SCOPE([FULL, GAP, GAP2]));
      expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);
      const missing = page.getByLabel("Phạm vi so sánh").getByTestId("previous-missing");
      await expect(missing).toHaveText(MISSING_TEXT);
      expect(await missing.evaluate((element) => element.scrollWidth <= element.clientWidth && getComputedStyle(element).whiteSpace === "normal")).toBe(true);
      await expect.poll(() => findClippedElements(page), { message: "touch missing list @320" }).toEqual([]);
    });
  });
});
