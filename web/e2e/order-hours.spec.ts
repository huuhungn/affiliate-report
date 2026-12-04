import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// Five March 2026 orders of 20.000 commission each, except HRS-O4 (110.000): HRS-O1..O3 on Monday
// 2 March at 20:05, 20:15 and 20:45 (O3 ineligible, so it earns 0), HRS-O4 on Wednesday 4 March at
// 09:30 and the pending HRS-O5 on Saturday 7 March at 21:10. Orders peak on Monday 20h, actual
// commission on Wednesday 9h. Built with tests.test_api.raw_export_row and xlsx_bytes.
const FIXTURE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-hours.xlsx");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const ACCOUNT = `HOURS_${RUN}`;
const SCOPE = `account=${ACCOUNT}&start=2026-03-01&end=2026-03-31&month=2026-03`;
const EMPTY = `account=${ACCOUNT}&start=2026-04-01&end=2026-04-30&month=2026-04`;
const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }];
const ORDERS_GRID = "Số đơn theo thứ và giờ đặt hàng";
const COMMISSION_GRID = "Hoa hồng thực tế theo thứ và giờ đặt hàng";

async function openHoursTab(page: Page, scope = SCOPE) {
  await page.goto(`/analytics/?${scope}`);
  await page.getByRole("tab", { name: "Giờ đặt", exact: true }).click();
}

async function expectNoPageOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `page scrolls sideways: ${label}`).toBeLessThanOrEqual(0);
}

// A grid wider than its wrapper scrolls inside it and says so; one that fits shows no hint.
async function expectHintMatchesOverflow(page: Page, label: string) {
  const wrap = page.getByRole("region", { name: /theo thứ và giờ đặt hàng$/ });
  const scrolls = await wrap.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
  await expect(page.getByText(/^Kéo ngang trong bảng để xem đủ/), label).toHaveCount(scrolls ? 1 : 0);
}

async function expectCleanState(page: Page, label: string) {
  await expectNoPageOverflow(page, label);
  await expect.poll(() => findClippedElements(page), { message: label }).toEqual([]);
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
    // Buttons fade their colours for 180 ms; measure the theme, not a colour halfway there.
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`), `${label} ${theme}`).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
}

test.describe.serial("order hours heatmap on the analytics page", () => {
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

  test("the grid is fetched only once its tab opens", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1/analytics/order-hours")) requests.push(request.url());
    });
    await page.goto(`/analytics/?${SCOPE}`);
    await expect(page.getByRole("tab", { name: "Tài chính" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "Hoa hồng và dòng tiền theo thời gian" })).toBeVisible();
    expect(requests).toEqual([]);
    await page.getByRole("tab", { name: "Giờ đặt", exact: true }).click();
    await expect(page.getByRole("table", { name: ORDERS_GRID })).toBeVisible();
    expect(requests).toHaveLength(1);
  });

  test("the peak cell shows its order count and the toggle switches to actual commission", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openHoursTab(page);
    const grid = page.getByRole("table", { name: ORDERS_GRID });
    const monday = grid.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Thứ Hai" }) });
    // Columns are the row header, then hours 0-23: hour 20 is the 21st cell.
    const mondayAt20 = monday.getByRole("cell").nth(20);
    await expect(mondayAt20).toHaveAttribute("data-peak", "true");
    await expect(mondayAt20).toHaveText("3 (cao nhất)");
    await expect(grid.locator('td[data-peak="true"]')).toHaveCount(1);
    await expect(page.getByText("Đông đơn nhất: Thứ Hai, 20:00–20:59 với 3 đơn trên tổng 5 đơn.")).toBeVisible();
    await expect(page.getByText("Theo giờ ghi trong tệp xuất TikTok.", { exact: true })).toBeVisible();

    const toggle = page.getByRole("group", { name: "Chỉ số trên lưới giờ" });
    const commission = toggle.getByRole("button", { name: "Hoa hồng thực tế" });
    for (const button of [toggle.getByRole("button", { name: "Số đơn" }), commission]) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(42);
    }
    await expect(toggle.getByRole("button", { name: "Số đơn" })).toHaveAttribute("aria-pressed", "true");
    await commission.click();
    await expect(commission).toHaveAttribute("aria-pressed", "true");

    const money = page.getByRole("table", { name: COMMISSION_GRID });
    const wednesday = money.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Thứ Tư" }) });
    const wednesdayAt9 = wednesday.getByRole("cell").nth(9);
    await expect(wednesdayAt9).toHaveAttribute("data-peak", "true");
    await expect(wednesdayAt9).toContainText("110");
    // The ineligible HRS-O3 earns nothing: Monday 20h holds HRS-O1 and HRS-O2 only.
    await expect(money.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Thứ Hai" }) }).getByRole("cell").nth(20)).toContainText("40");
    await expect(page.getByText("Số trong ô: nghìn ₫")).toBeVisible();
    await expect(page.getByText(/^Hoa hồng cao nhất: Thứ Tư, 09:00–09:59 với 110\.000\s₫ trên tổng 170\.000\s₫\.$/)).toBeVisible();
  });

  test("a range without orders says so instead of drawing an empty grid", async ({ page }) => {
    await openHoursTab(page, EMPTY);
    await expect(page.getByText("Chưa có đơn nào trong phạm vi này.")).toBeVisible();
    await expect(page.getByRole("table", { name: ORDERS_GRID })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Chỉ số trên lưới giờ" })).toHaveCount(0);
  });

  for (const viewport of WIDTHS) {
    test(`the grid, its commission view and the empty state are not clipped and pass axe @${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openHoursTab(page);
      await expect(page.getByRole("table", { name: ORDERS_GRID })).toBeVisible();
      if (viewport.width >= 768) {
        // The sixth tab must not push the others out of view on tablet and desktop widths.
        const tabs = page.getByRole("tablist", { name: "Nhóm phân tích" });
        expect(await tabs.evaluate((element) => element.scrollWidth - element.clientWidth), `tabs @${viewport.width}`).toBeLessThanOrEqual(0);
      }
      await expectHintMatchesOverflow(page, `orders @${viewport.width}`);
      await expectCleanState(page, `orders @${viewport.width}`);

      await page.getByRole("group", { name: "Chỉ số trên lưới giờ" }).getByRole("button", { name: "Hoa hồng thực tế" }).click();
      await expect(page.getByRole("table", { name: COMMISSION_GRID })).toBeVisible();
      await expectHintMatchesOverflow(page, `commission @${viewport.width}`);
      await expectCleanState(page, `commission @${viewport.width}`);

      await openHoursTab(page, EMPTY);
      await expect(page.getByText("Chưa có đơn nào trong phạm vi này.")).toBeVisible();
      await expectCleanState(page, `empty @${viewport.width}`);
    });
  }
});
