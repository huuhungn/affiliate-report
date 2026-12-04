import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// Four orders on 2026-03-10: IDP1/IDSHOP1 twice, IDP2/IDSHOP2 whose names contain IDP1's and IDSHOP1's,
// and one without product or shop id (analytics shows it under the id "unknown").
const FIXTURE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-ids.xlsx");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const ACCOUNT = `IDLINK_${RUN}`;
const SCOPE = `account=${ACCOUNT}&start=2026-03-01&end=2026-03-31&month=2026-03`;
// A 19-digit id like TikTok's real product ids, so the chips wrap at 320 px.
const LONG_ID = "1729384756102938475";
const CHIPS = `/orders/?${SCOPE}&product_id=IDP1&product_id=${LONG_ID}&shop_id=IDSHOP1`;
const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }];

async function apiTotal(page: Page, query: string) {
  const response = await page.request.get(`/api/v1/orders?${query}`);
  expect(response.ok()).toBe(true);
  return (await response.json()).total as number;
}

async function openCommerceTab(page: Page) {
  await page.goto(`/analytics/?${SCOPE}`);
  await page.getByRole("tab", { name: "Sản phẩm & nội dung" }).click();
}

test.describe.serial("exact product and shop links from analytics to orders", () => {
  test("seed one imported account", async ({ page }) => {
    await page.goto("/accounts/");
    await page.getByLabel("Mã tài khoản").fill(ACCOUNT);
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    await expect(page.getByText(`Đã tạo tài khoản ${ACCOUNT}.`)).toBeVisible();
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(FIXTURE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
  });

  test("a product row opens its orders by product_id and the count matches the API", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCommerceTab(page);
    await page.getByRole("link", { name: "Xem đơn của Áo thun ID", exact: true }).first().click();
    await expect(page).toHaveURL(/\/orders\/?\?.*product_id=IDP1(&|$)/);
    expect(new URL(page.url()).searchParams.has("search")).toBe(false);

    const total = await apiTotal(page, `${SCOPE}&product_id=IDP1`);
    // IDS-O3 ("Áo thun ID dài tay") is another product: a name search would have counted 3.
    expect(total).toBe(2);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(`${total} đơn trong bộ lọc`);
    await expect(page.getByRole("link", { name: "Xuất Excel", exact: true })).toHaveAttribute("href", /[?&]product_id=IDP1(&|$)/);

    const chip = page.getByRole("button", { name: "Bỏ lọc sản phẩm IDP1" });
    await expect(chip).toContainText("Sản phẩm IDP1");
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(42);
  });

  test("a shop row opens its orders by shop_id", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCommerceTab(page);
    await page.getByRole("link", { name: "Xem đơn của Shop ID", exact: true }).first().click();
    await expect(page).toHaveURL(/\/orders\/?\?.*shop_id=IDSHOP1(&|$)/);
    expect(await apiTotal(page, `${SCOPE}&shop_id=IDSHOP1`)).toBe(2);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("2 đơn trong bộ lọc");
    await expect(page.getByRole("link", { name: "Xuất Excel", exact: true })).toHaveAttribute("href", /[?&]shop_id=IDSHOP1(&|$)/);
    const chip = page.getByRole("button", { name: "Bỏ lọc cửa hàng IDSHOP1" });
    await expect(chip).toContainText("Cửa hàng IDSHOP1");
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(42);
  });

  test("rows without a product or shop id have no link", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCommerceTab(page);
    await expect(page.getByText("Hàng không mã").first()).toBeVisible();
    await expect(page.getByText("Shop không mã").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Xem đơn của Hàng không mã" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Xem đơn của Shop không mã" })).toHaveCount(0);
  });

  test("each chip removes only its own id", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${CHIPS}&page=2`);
    const heading = page.getByRole("heading", { level: 2 });
    await expect(heading).toHaveText("2 đơn trong bộ lọc");

    await page.getByRole("button", { name: "Bỏ lọc cửa hàng IDSHOP1" }).click();
    await expect(page).not.toHaveURL(/shop_id=/);
    // A narrower or wider scope starts again from the first page.
    expect(new URL(page.url()).searchParams.get("page")).toBe("1");
    await expect(page.getByRole("button", { name: `Bỏ lọc sản phẩm ${LONG_ID}` })).toBeVisible();
    await expect(heading).toHaveText("2 đơn trong bộ lọc");

    // Keyboard users remove a chip with Enter.
    await page.getByRole("button", { name: "Bỏ lọc sản phẩm IDP1" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(/product_id=IDP1/);
    expect(new URL(page.url()).searchParams.getAll("product_id")).toEqual([LONG_ID]);
    await expect(heading).toHaveText("0 đơn trong bộ lọc");

    await page.getByRole("button", { name: `Bỏ lọc sản phẩm ${LONG_ID}` }).click();
    await expect(page).not.toHaveURL(/product_id=/);
    await expect(heading).toHaveText("4 đơn trong bộ lọc");
  });

  for (const viewport of WIDTHS) {
    test(`product and shop chips are not clipped and pass axe @${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(CHIPS);
      await expect(page.getByRole("heading", { level: 2 })).toHaveText("2 đơn trong bộ lọc");
      for (const name of ["Bỏ lọc sản phẩm IDP1", `Bỏ lọc sản phẩm ${LONG_ID}`, "Bỏ lọc cửa hàng IDSHOP1"]) {
        const chip = page.getByRole("button", { name });
        await expect(chip).toBeVisible();
        expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(42);
      }
      await expect.poll(() => findClippedElements(page), { message: `id chips @${viewport.width}` }).toEqual([]);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(axe.violations.map((violation) => violation.id)).toEqual([]);
    });
  }
});
