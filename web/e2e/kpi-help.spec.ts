import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

// The sample's two orders are on 2026-03-10.
const SAMPLE = resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const ACCOUNT = `KPIHELP_${RUN}`;
// A second account keeps ACCOUNT a subset of the scope even when this spec runs alone.
const OTHER = `KPIHELP_OTHER_${RUN}`;
const DASHBOARD = `/?account=${ACCOUNT}&start=2026-03-01&end=2026-03-31&month=2026-03`;
const ANALYTICS = `/analytics/?account=${ACCOUNT}&start=2026-03-01&end=2026-03-31&month=2026-03`;
const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }];

type Definition = { label: string; definition: string; formula: string };

async function definitions(page: Page): Promise<Record<string, Definition>> {
  const response = await page.request.get("/api/v1/meta");
  expect(response.ok()).toBe(true);
  return (await response.json()).kpi_definitions;
}

async function expectOpenDefinition(page: Page, definition: Definition) {
  const popover = page.getByRole("dialog", { name: definition.label });
  await expect(popover).toBeVisible();
  await expect(popover.getByTestId("kpi-help-definition")).toHaveText(definition.definition);
  await expect(popover.getByTestId("kpi-help-formula")).toHaveText(definition.formula);
  // Screen readers announce the definition with the title, not only the title.
  const describedBy = await popover.getAttribute("aria-describedby");
  await expect(page.locator(`[id="${describedBy}"]`)).toContainText(definition.definition);
  return popover;
}

async function expectTouchTarget(trigger: Locator) {
  const box = (await trigger.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(42);
  expect(box.height).toBeGreaterThanOrEqual(42);
}

test.describe.serial("how-calculated popovers on KPI labels", () => {
  test("seed one imported account", async ({ page }) => {
    for (const code of [ACCOUNT, OTHER]) {
      await page.goto("/accounts/");
      await page.getByLabel("Mã tài khoản").fill(code);
      await page.getByRole("button", { name: "Tạo tài khoản" }).click();
      await expect(page.getByText(`Đã tạo tài khoản ${code}.`)).toBeVisible();
    }
    await page.goto("/imports/");
    await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
    await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
    await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
  });

  test("click, Enter and Space open the API definition; Esc closes and returns focus", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const defs = await definitions(page);
    await page.goto(DASHBOARD);
    const pulse = page.locator("[data-widget-id='today_pulse']");
    const pace = page.locator("[data-widget-id='target_progress']");
    await expect(pulse.getByTestId("dashboard-metric").first()).toBeVisible();

    // Every summary and pace KPI with a definition has a trigger; the ones without (days left) have none.
    await expect(pulse.getByRole("button", { name: /^Cách tính / })).toHaveCount(4);
    await expect(pace.getByRole("button", { name: /^Cách tính / })).toHaveCount(3);
    await expect(pace.getByRole("button", { name: "Cách tính Ngày còn lại" })).toHaveCount(0);

    const commission = pulse.getByRole("button", { name: "Cách tính Hoa hồng thực tế" });
    await expectTouchTarget(commission);
    await expect(commission).toHaveAttribute("aria-expanded", "false");
    // The popover's title is the API label, which must match the card's own label.
    expect(defs.actual_commission.label).toBe("Hoa hồng thực tế");

    await test.step("click opens, Esc closes and focus returns", async () => {
      await commission.click();
      await expect(commission).toHaveAttribute("aria-expanded", "true");
      await expectOpenDefinition(page, defs.actual_commission);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(commission).toBeFocused();
    });

    await test.step("Tab reaches the trigger, Enter opens, Esc returns focus", async () => {
      // The name toggle of the summary image is the last control before the KPI rail.
      await page.getByRole("checkbox", { name: "Ẩn tên tài khoản trong ảnh" }).focus();
      await page.keyboard.press("Tab");
      await expect(commission).toBeFocused();
      await page.keyboard.press("Enter");
      await expectOpenDefinition(page, defs.actual_commission);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(commission).toBeFocused();
    });

    await test.step("Space opens a pace definition", async () => {
      const required = pace.getByRole("button", { name: "Cách tính Cần đạt mỗi ngày" });
      await expectTouchTarget(required);
      await required.focus();
      await page.keyboard.press("Space");
      await expectOpenDefinition(page, defs.required_per_remaining_day);
      await page.keyboard.press("Escape");
      await expect(required).toBeFocused();
    });

    await test.step("axe reports nothing with a popover open", async () => {
      await pulse.getByRole("button", { name: "Cách tính GMV thực tế" }).click();
      await expectOpenDefinition(page, defs.actual_gmv);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(axe.violations.map((violation) => violation.id)).toEqual([]);
      await page.keyboard.press("Escape");
    });
  });

  test("the analytics rail explains its KPIs too", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const defs = await definitions(page);
    await page.goto(ANALYTICS);
    const rail = page.locator("section[aria-labelledby='analytics-summary-title']");
    await expect(rail.getByRole("button", { name: /^Cách tính / })).toHaveCount(3);
    await expect(rail.getByRole("button", { name: "Cách tính Chất lượng dữ liệu" })).toHaveCount(0);
    const rate = rail.getByRole("button", { name: "Cách tính Tỷ lệ hoa hồng" });
    await expectTouchTarget(rate);
    await rate.click();
    await expectOpenDefinition(page, defs.effective_commission_rate);
    await page.keyboard.press("Escape");
    await expect(rate).toBeFocused();
  });

  test("no clipping with the triggers and with one popover open per surface", async ({ page }) => {
    const surfaces = [
      { url: DASHBOARD, name: "Cách tính Hoa hồng thực tế", label: "pulse" },
      { url: DASHBOARD, name: "Cách tính Dự báo cuối tháng", label: "pace" },
      { url: ANALYTICS, name: "Cách tính Đã nhận cuối cùng", label: "analytics" },
    ];
    for (const viewport of WIDTHS) {
      await page.setViewportSize(viewport);
      for (const surface of surfaces) {
        await page.goto(surface.url);
        const trigger = page.getByRole("button", { name: surface.name });
        await expect(trigger).toBeVisible();
        await expect.poll(() => findClippedElements(page), { message: `${surface.label} triggers @${viewport.width}` }).toEqual([]);
        await trigger.click();
        const popover = page.getByRole("dialog");
        await expect(popover).toBeVisible();
        await expect.poll(() => findClippedElements(page), { message: `${surface.label} popover @${viewport.width}` }).toEqual([]);
        // Collision padding keeps the whole popover on screen.
        const box = (await popover.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        await page.keyboard.press("Escape");
      }
    }
  });

  test("an older API without definitions shows no triggers", async ({ page }) => {
    await page.route("**/api/v1/meta", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      delete body.kpi_definitions;
      await route.fulfill({ response, json: body });
    });
    await page.goto(DASHBOARD);
    await expect(page.getByTestId("dashboard-metric").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Cách tính / })).toHaveCount(0);
  });

  test.describe("with reduced motion", () => {
    test("the popover opens without animation", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(DASHBOARD);
      await page.getByRole("button", { name: "Cách tính Đơn hàng" }).click();
      const popover = page.getByRole("dialog");
      await expect(popover).toBeVisible();
      expect(await popover.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
    });
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test("a tap opens the definition, which a tooltip never does", async ({ page }) => {
      const defs = await definitions(page);
      await page.goto(DASHBOARD);
      expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);
      const trigger = page.getByRole("button", { name: "Cách tính Đã nhận cuối cùng" });
      await trigger.scrollIntoViewIfNeeded();
      await expectTouchTarget(trigger);
      await trigger.tap();
      const popover = await expectOpenDefinition(page, defs.final_received);
      const box = (await popover.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      // A tap outside closes it.
      await page.getByRole("heading", { name: "Kết quả trong phạm vi đang xem" }).tap();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  });
});
