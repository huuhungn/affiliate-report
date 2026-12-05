import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { findClippedElements } from "./clipping";

// PR-A of the v2.4.0 plan: a day without an imported file is "not imported", never zero.
const ROOT = resolve(__dirname, "..", "..");
// The sample's two orders are on 2026-03-10.
const SAMPLE = join(ROOT, "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx");
const VENV_PYTHON = join(ROOT, ".venv", "Scripts", "python.exe");
// Same interpreter as the API server in playwright.config.ts.
const PYTHON = process.env.E2E_PYTHON ?? (existsSync(VENV_PYTHON) ? VENV_PYTHON : "python");
// Unique codes: the e2e database is shared by every spec in the run. COVA imports the sample,
// COVB only a file dated 2026-04-20 (outside the range below), NEVER never imports anything.
// NEVER's code is long and unbreakable, so the notes that name it must still wrap on a phone.
const NEVER = "COVC_NEVER_IMPORTED_WITH_A_LONG_CODE";
const RANGE = `account=COVA&account=COVB&account=${NEVER}&start=2026-03-08&end=2026-03-12&month=2026-03`;
const ESTIMATE = "ước tính theo ngày đặt đơn trong các tệp đã nhập";
const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

// Opens a <details> by its summary text when it is shown collapsed (phones, compact widgets).
async function openSummary(page: Page, text: string) {
  const summary = page.locator("summary", { hasText: text });
  if (!(await summary.count()) || !(await summary.isVisible())) return;
  if (!(await summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open))) await summary.click();
}

async function expectNoAxeViolations(page: Page, state: string) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`), state).toEqual([]);
}

async function expectNoClipping(page: Page, state: string, prepare: () => Promise<void> = async () => {}) {
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await prepare();
    // Poll: charts re-measure on ResizeObserver, so the first frame after a resize can still be wider than the page.
    await expect.poll(() => findClippedElements(page), { message: `${state} @${size.width}` }).toEqual([]);
  }
  await expectNoAxeViolations(page, state);
}

// The dot's own position, as a user's pointer would reach it: both series can put a dot on the
// same spot, and recharts draws its active dot on top once the chart is hovered. The highest value
// sits on the plot's top edge, where a pointer rounded to whole pixels can land just outside the
// plot, so aim 2px below the centre (still inside the 4px dot).
async function dotCenter(dot: Locator) {
  await dot.scrollIntoViewIfNeeded();
  const box = await dot.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 + 2 };
}

async function expectNotImportedRow(row: Locator) {
  await expect(row).toContainText("Chưa nhập");
  await expect(row.getByRole("link")).toHaveCount(0);
  for (const cell of await row.getByRole("cell").all()) expect((await cell.textContent())?.trim()).not.toMatch(/^0/);
}

const tooltip = (scope: Page | Locator) => scope.locator(".recharts-tooltip-wrapper").first();

// The first plotted day sits on the left edge of the plot area.
async function hoverFirstDay(page: Page, scope: Locator) {
  const grid = scope.locator(".recharts-cartesian-grid").first();
  await grid.scrollIntoViewIfNeeded();
  const box = await grid.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 2, box!.y + box!.height / 2);
}

test.describe.serial("per-day import coverage", () => {
  test("set up three accounts: imported, imported elsewhere, never imported", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const account of ["COVA", "COVB", NEVER]) {
      await page.goto("/accounts/");
      await page.getByLabel("Mã tài khoản").fill(account);
      await page.getByRole("button", { name: "Tạo tài khoản" }).click();
      await expect(page.getByText(`Đã tạo tài khoản ${account}.`)).toBeVisible();
    }
    const shifted = testInfo.outputPath("affiliate_orders_shifted.xlsx");
    execFileSync(PYTHON, [join(ROOT, "tests", "fixtures", "make_shifted_export.py"), shifted, "20/04/2026"]);
    for (const [account, file] of [["COVA", SAMPLE], ["COVB", shifted]]) {
      await page.goto("/imports/");
      await page.getByLabel("Tài khoản TikTok").selectOption(account);
      await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(file);
      await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
      await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
    }
  });

  test("dashboard trend shows gaps, the partial day and the never-imported account", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?${RANGE}`);
    const panel = page.locator('details[data-widget-id="trend"]');
    await expect(panel.locator("p", { hasText: ESTIMATE })).toBeVisible();
    await expect(panel.getByText(`Chưa từng nhập: ${NEVER}`)).toBeVisible();

    // The 10th has both neighbours missing, so it is drawn as a dot instead of vanishing.
    const tenth = panel.locator('[data-period="2026-03-10"]').first();
    await expect(tenth).toBeVisible();

    const table = panel.locator("table", { has: page.locator("caption", { hasText: ESTIMATE }) });
    await expect(table.getByRole("row").filter({ hasText: "2026-03-10" })).toContainText("Một phần (thiếu: COVB)");
    for (const day of ["2026-03-08", "2026-03-09", "2026-03-11", "2026-03-12"]) {
      await expectNotImportedRow(table.getByRole("row").filter({ hasText: day }));
    }
    // The collapsed panel on a phone counts the days with data, not every day of the range.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel.locator("summary")).toContainText("1 mốc thời gian trong phạm vi");

    await expectNoClipping(page, "dashboard trend with gaps", () => openSummary(page, "Xu hướng hoa hồng"));

    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await openSummary(page, "Xu hướng hoa hồng");
      // Retried: the chart re-measures after a resize, so the dot can still move under the pointer.
      await expect(async () => {
        const { x, y } = await dotCenter(tenth);
        await page.mouse.move(x, y);
        await expect(tooltip(panel)).toContainText("Thiếu dữ liệu: COVB", { timeout: 1_000 });
        // Each series keeps its own name: commission must not be labelled as received.
        await expect(tooltip(panel).locator(".recharts-tooltip-item-name")).toHaveText(["Hoa hồng", "Đã nhận"], { timeout: 1_000 });
      }, `partial-day tooltip @${size.width}`).toPass();
      await expect.poll(() => findClippedElements(page), { message: `partial-day tooltip @${size.width}` }).toEqual([]);
      if (size.width === 1440) await expectNoAxeViolations(page, "partial-day tooltip");
      await expect(async () => {
        await hoverFirstDay(page, panel);
        await expect(tooltip(panel)).toContainText("Chưa nhập", { timeout: 1_000 });
      }, `not-imported tooltip @${size.width}`).toPass();
      await expect(tooltip(panel)).not.toContainText("Bấm để xem đơn");
      await expect.poll(() => findClippedElements(page), { message: `not-imported tooltip @${size.width}` }).toEqual([]);
      if (size.width === 1440) await expectNoAxeViolations(page, "not-imported tooltip");
    }
  });

  test("a click on a not-imported day opens nothing; the partial day still opens its orders", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?${RANGE}`);
    const visited: string[] = [];
    page.on("framenavigated", (frame) => visited.push(frame.url()));
    const panel = page.locator('details[data-widget-id="trend"]');
    await hoverFirstDay(page, panel);
    await expect(tooltip(panel)).toContainText("Chưa nhập");
    await page.mouse.down();
    await page.mouse.up();
    const { x, y } = await dotCenter(panel.locator('[data-period="2026-03-10"]').first());
    // The click opens the tooltip's day, so wait for it to move off the not-imported day first.
    await page.mouse.move(x, y);
    await expect(tooltip(panel)).toContainText("Thiếu dữ liệu: COVB");
    await page.mouse.click(x, y);
    await expect(page).toHaveURL(/\/orders\/?\?.*start=2026-03-10&end=2026-03-10/);
    expect(visited.filter((url) => url.includes("2026-03-08"))).toEqual([]);
  });

  test("analytics table names the missing account and never shows 0 for a missing day", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/analytics/?${RANGE}`);
    const openTable = async () => {
      await openSummary(page, "Mở biểu đồ và bảng dữ liệu theo thời gian");
      await openSummary(page, "Xem bảng dữ liệu biểu đồ");
    };
    // openSummary skips a summary that is not there yet, so wait for the data to render first.
    await expect(page.getByText(`Chưa từng nhập: ${NEVER}`)).toBeVisible();
    await openTable();
    const table = page.getByRole("region", { name: "Bảng dữ liệu xu hướng" });
    await expect(table.locator("caption")).toContainText(ESTIMATE);
    const partial = table.getByRole("row").filter({ hasText: "2026-03-10" });
    await expect(partial).toContainText("Một phần (thiếu: COVB)");
    await expect(partial.getByRole("link", { name: "Xem đơn của kỳ 2026-03-10" })).toBeVisible();
    for (const day of ["2026-03-08", "2026-03-09", "2026-03-11", "2026-03-12"]) {
      await expectNotImportedRow(table.getByRole("row").filter({ hasText: day }));
    }

    await expectNoClipping(page, "analytics table with a partial day", openTable);
  });

  test("a long range whose imports end early says so and links to the earlier days", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/?account=COVB&start=2026-04-01&end=2026-06-30&month=2026-04");
    await expect(page.getByText("30 ngày cuối của khoảng này chưa có dữ liệu nhập")).toBeVisible();
    // The dashboard has no visible table, so it links to analytics in the same scope instead.
    const earlier = page.getByRole("link", { name: "xem các ngày trước ở trang Phân tích" });
    expect((await earlier.boundingBox())?.height).toBeGreaterThanOrEqual(42);
    await expectNoClipping(page, "window_empty message", () => openSummary(page, "Xu hướng hoa hồng"));

    await page.setViewportSize({ width: 1440, height: 900 });
    await earlier.click();
    await expect(page).toHaveURL(/\/analytics\/?\?(?=.*account=COVB)(?=.*start=2026-04-01)(?=.*end=2026-06-30)/);
    await expect(page.getByText("30 ngày cuối của khoảng này chưa có dữ liệu nhập; xem bảng để thấy các ngày trước")).toBeVisible();
  });

  test("a range with no imported day says it was not imported", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/?account=COVA&start=2026-01-01&end=2026-01-05&month=2026-01");
    await expect(page.getByText("Chưa nhập dữ liệu cho khoảng ngày này")).toBeVisible();
    await expectNoClipping(page, "all not imported", () => openSummary(page, "Xu hướng hoa hồng"));
  });

  test("not-imported days break the line instead of dropping to zero", async ({ page }) => {
    await page.route("**/api/v1/analytics?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.trend = [12000, 15000, null, null, 9000, 11000].map((value, index) => ({
        period: `2026-03-0${index + 1}`,
        coverage: value == null ? "not_imported" : "covered",
        missing_accounts: value == null ? ["COVA"] : [],
        orders: value == null ? null : 1,
        order_lines: value == null ? null : 1,
        gross_gmv: value == null ? null : value * 10,
        actual_gmv: value == null ? null : value * 10,
        actual_commission: value,
        final_received: value == null ? null : value / 2,
      }));
      await route.fulfill({ response, json: body });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/analytics/?account=COVA&start=2026-03-01&end=2026-03-06&month=2026-03");
    const curve = page.locator(".recharts-area").first().locator(".recharts-area-curve");
    await expect.poll(async () => (await curve.getAttribute("d"))?.match(/M/g)?.length ?? 0).toBe(2);

    const grid = page.locator(".recharts-cartesian-grid").first();
    await grid.scrollIntoViewIfNeeded();
    const box = await grid.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(tooltip(page)).toContainText("Chưa nhập");
    await expect(tooltip(page)).not.toContainText("0 ₫");
  });
});

// PR-C of the v2.5.0 plan: a dashed daily-target step line, and a missed day marked by a glyph and
// text, judged by the API (target_met) only on fully imported, finished days.
// Unique per run: every spec shares one e2e database. Each order of the sample is 20,000 of
// commission. TGTA's file holds the 10th and the 12th (so its 11th is a real 0), TGTB's the 11th
// and the 12th, and the scope's target is 15,000 + 10,000 a day:
// 9th and 13th not imported, 10th partial (20,000), 11th covered and missed by 5,000, 12th met.
const RUN = Date.now().toString(36).toUpperCase();
const TGTA = `TGTA_${RUN}`;
const TGTB = `TGTB_${RUN}`;
// Outside the scope, so the scope stays a subset (the sum of its accounts' targets) even when this
// describe runs alone; a scope of every active account would use the ALL target instead.
const TGTC = `TGTC_${RUN}`;
const TARGET_RANGE = `account=${TGTA}&account=${TGTB}&start=2026-03-09&end=2026-03-13&month=2026-03`;

async function setDailyTarget(page: Page, account: string, daily: number) {
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "csrf_token")?.value ?? "";
  const response = await page.request.put(`/api/v1/targets/${account}/2026-03`, {
    data: { daily_target_commission: daily },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(response.status()).toBe(200);
}

async function expectTargetRows(rows: Locator) {
  await expect(rows.filter({ hasText: "2026-03-11" })).toContainText("Chưa đạt");
  await expect(rows.filter({ hasText: "2026-03-12" })).toContainText("Đạt");
  // Not imported and partial days are never judged, even below the target.
  for (const day of ["2026-03-09", "2026-03-10", "2026-03-13"]) {
    const row = rows.filter({ hasText: day });
    await expect(row).toContainText("25.000");
    await expect(row).not.toContainText("Đạt");
  }
}

test.describe.serial("daily target line and missed days", () => {
  test("set up two accounts with March targets and one outside the scope", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const account of [TGTA, TGTB, TGTC]) {
      await page.goto("/accounts/");
      await page.getByLabel("Mã tài khoản").fill(account);
      await page.getByRole("button", { name: "Tạo tài khoản" }).click();
      await expect(page.getByText(`Đã tạo tài khoản ${account}.`)).toBeVisible();
    }
    for (const [account, days] of [[TGTA, ["10/03/2026", "12/03/2026"]], [TGTB, ["11/03/2026", "12/03/2026"]]] as const) {
      const file = testInfo.outputPath(`affiliate_orders_${account}.xlsx`);
      execFileSync(PYTHON, [join(ROOT, "tests", "fixtures", "make_shifted_export.py"), file, ...days]);
      await page.goto("/imports/");
      await page.getByLabel("Tài khoản TikTok").selectOption(account);
      await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(file);
      await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
      await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
    }
    await setDailyTarget(page, TGTA, 15000);
    await setDailyTarget(page, TGTB, 10000);
  });

  test("dashboard: dashed target line, one missed marker with its shortfall, dd/MM ticks", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?${TARGET_RANGE}`);
    const panel = page.locator('details[data-widget-id="trend"]');
    const legend = panel.getByLabel("Chú giải biểu đồ");
    await expect(legend).toContainText("Mục tiêu ngày");
    await expect(legend).toContainText("Chưa đạt");
    await expect(panel.locator('.recharts-area-curve[stroke-dasharray="6 4"]')).toHaveCount(1);
    // Only the covered day below the target is marked, never the partial 10th.
    const missed = panel.locator("[data-missed]");
    await expect(missed).toHaveCount(1);
    await expect(missed).toHaveAttribute("data-period", "2026-03-11");
    const ticks = panel.locator(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value");
    await expect(ticks.first()).toBeVisible();
    for (const tick of await ticks.allTextContents()) expect(tick).toMatch(/^\d{2}\/\d{2}$/);

    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await openSummary(page, "Xu hướng hoa hồng");
      await expect(async () => {
        const { x, y } = await dotCenter(missed);
        await page.mouse.move(x, y);
        await expect(tooltip(panel)).toContainText("11/03/2026", { timeout: 1_000 });
        await expect(tooltip(panel)).toContainText("Chưa đạt mục tiêu ngày (thiếu 5.000 ₫)", { timeout: 1_000 });
        await expect(tooltip(panel).locator(".recharts-tooltip-item-name")).toHaveText(["Hoa hồng", "Mục tiêu ngày", "Đã nhận"], { timeout: 1_000 });
      }, `missed-day tooltip @${size.width}`).toPass();
      await expect.poll(() => findClippedElements(page), { message: `missed-day tooltip @${size.width}` }).toEqual([]);
    }
    await expectNoAxeViolations(page, "missed-day tooltip");

    // The screen-reader table says the same in text.
    const table = panel.locator("table", { has: page.locator("caption", { hasText: ESTIMATE }) });
    await expect(table.locator("thead")).toContainText("Mục tiêu ngày");
    await expectTargetRows(table.getByRole("row"));
  });

  test("analytics: target and result columns; the table scrolls inside its box on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/analytics/?${TARGET_RANGE}`);
    const openTable = async () => {
      // The compact layout (760px and less) follows a resize one render later and replaces the
      // table's summary, so wait for the layout of this width before opening anything.
      const chartSummary = page.locator("summary", { hasText: "Mở biểu đồ và bảng dữ liệu theo thời gian" });
      if ((page.viewportSize()?.width ?? 1440) <= 760) await expect(chartSummary).toBeVisible();
      else await expect(chartSummary).toBeHidden();
      await openSummary(page, "Mở biểu đồ và bảng dữ liệu theo thời gian");
      await expect(page.locator("summary", { hasText: "Xem bảng dữ liệu biểu đồ" })).toBeVisible();
      await openSummary(page, "Xem bảng dữ liệu biểu đồ");
    };
    await expect(page.getByText("Hoa hồng và dòng tiền theo thời gian")).toBeVisible();
    await openTable();
    await expect(page.getByLabel("Chú giải biểu đồ")).toContainText("Mục tiêu ngày");
    const table = page.getByRole("region", { name: "Bảng dữ liệu xu hướng" });
    await expect(table.locator("thead")).toContainText("Mục tiêu ngày");
    await expect(table.locator("thead")).toContainText("Kết quả");
    await expectTargetRows(table.getByRole("row"));

    await expectNoClipping(page, "analytics target columns", openTable);
  });
});

// An isolated day (data with not-imported days on both sides) draws no line, only markers. Each
// account imports the sample's two orders (40,000 of commission and of received) on one day: ISOM
// on 11 March with a target of 50,000 a day, so the day is missed; ISOA on 11 April with 40,000, so
// the commission sits on the target line. Each scope is one account of three, so its target is that
// account's own.
const ISOM = `ISOM_${RUN}`;
const ISOA = `ISOA_${RUN}`;
// Set EVIDENCE_DIR to keep screenshots of the markers.
const EVIDENCE = process.env.EVIDENCE_DIR;

type Painted = { tag: string; fill: string | null; missed: boolean } | null;

// The element painted on top at a point, as the eye sees it.
function paintedAt(page: Page, x: number, y: number): Promise<Painted> {
  return page.evaluate(([px, py]) => {
    const element = document.elementFromPoint(px, py);
    return element ? { tag: element.tagName.toLowerCase(), fill: element.getAttribute("fill"), missed: element.hasAttribute("data-missed") } : null;
  }, [x, y]);
}

async function isolatedChart(page: Page, account: string, month: string) {
  await page.goto(`/?account=${account}&start=${month}-09&end=${month}-13&month=${month}`);
  const chart = page.locator('details[data-widget-id="trend"] figure', { has: page.locator("figcaption", { hasText: /^Xu hướng/ }) });
  // The widget is collapsed on a phone, which the page knows only once it has drawn: retried.
  await expect(async () => {
    await openSummary(page, "Xu hướng hoa hồng");
    await expect(chart.locator(".recharts-surface").first()).toBeVisible({ timeout: 1_000 });
  }).toPass();
  // The checks look up what is painted at a point, which must be on screen; the pointer stays off the chart.
  await chart.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  return chart;
}

async function keepMarkers(page: Page, chart: Locator, marker: Locator, name: string) {
  if (!EVIDENCE) return;
  await page.screenshot({ path: join(EVIDENCE, `${name}.png`), clip: (await chart.boundingBox())!, animations: "disabled" });
  const box = (await marker.boundingBox())!;
  await page.screenshot({ path: join(EVIDENCE, `${name}-zoom.png`), clip: { x: box.x + box.width / 2 - 24, y: box.y + box.height / 2 - 24, width: 48, height: 48 }, animations: "disabled", scale: "device" });
}

test.describe.serial("an isolated day keeps every marker visible", () => {
  // Zoomed evidence screenshots stay legible.
  test.use({ deviceScaleFactor: 4 });

  test("set up an account with an isolated missed day in March, one with an isolated met day in April", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const account of [ISOM, ISOA, `ISOB_${RUN}`]) {
      await page.goto("/accounts/");
      await page.getByLabel("Mã tài khoản").fill(account);
      await page.getByRole("button", { name: "Tạo tài khoản" }).click();
      await expect(page.getByText(`Đã tạo tài khoản ${account}.`)).toBeVisible();
    }
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "csrf_token")?.value ?? "";
    for (const [account, day, month, daily] of [[ISOM, "11/03/2026", "2026-03", 50_000], [ISOA, "11/04/2026", "2026-04", 40_000]] as const) {
      const file = testInfo.outputPath(`affiliate_orders_${account}.xlsx`);
      execFileSync(PYTHON, [join(ROOT, "tests", "fixtures", "make_shifted_export.py"), file, day]);
      await page.goto("/imports/");
      await page.getByLabel("Tài khoản TikTok").selectOption(account);
      await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(file);
      await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
      await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
      const response = await page.request.put(`/api/v1/targets/${account}/${month}`, { data: { daily_target_commission: daily }, headers: { "X-CSRF-Token": csrf } });
      expect(response.status()).toBe(200);
    }
  });

  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`a missed isolated day shows its triangle and its received dot on top @${size.width}`, async ({ page }) => {
      await page.setViewportSize(size);
      const chart = await isolatedChart(page, ISOM, "2026-03");
      const missed = chart.locator('[data-missed][data-period="2026-03-11"]');
      await expect(missed).toHaveCount(1);
      await keepMarkers(page, chart, missed, `isolated-missed-${size.width}`);
      // The triangle is the commission point: no commission dot peeks out from under it.
      await expect(chart.locator('circle[data-period="2026-03-11"][fill="var(--chart-cyan)"]')).toHaveCount(0);
      // Received equals commission here, and its dot is painted over the triangle, not hidden by it.
      const box = (await missed.boundingBox())!;
      expect(await paintedAt(page, box.x + box.width / 2, box.y + box.height / 2)).toEqual({ tag: "circle", fill: "var(--chart-lime)", missed: false });
      await expect.poll(() => findClippedElements(page), { message: `missed isolated day @${size.width}` }).toEqual([]);
    });

    test(`an isolated day on the target line shows both series above the line @${size.width}`, async ({ page }) => {
      await page.setViewportSize(size);
      const chart = await isolatedChart(page, ISOA, "2026-04");
      await expect(chart.locator("[data-missed]")).toHaveCount(0);
      const commission = chart.locator('circle[data-period="2026-04-11"][fill="var(--chart-cyan)"]');
      const received = chart.locator('circle[data-period="2026-04-11"][fill="var(--chart-lime)"]');
      await expect(commission).toHaveCount(1);
      await expect(received).toHaveCount(1);
      await keepMarkers(page, chart, commission, `isolated-on-target-${size.width}`);
      // Same value: the smaller received dot sits inside the commission dot, which still shows around it.
      const box = (await commission.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      expect(await paintedAt(page, x, y)).toEqual({ tag: "circle", fill: "var(--chart-lime)", missed: false });
      expect(await paintedAt(page, x - 4.5, y)).toEqual({ tag: "circle", fill: "var(--chart-cyan)", missed: false });
      // Both dots are painted after the dashed target line, so it never crosses them.
      const target = chart.locator('.recharts-area-curve[stroke-dasharray="6 4"]');
      await expect(target).toHaveCount(1);
      for (const dot of [commission, received]) {
        expect(await target.evaluate((line, node) => Boolean(line.compareDocumentPosition(node!) & Node.DOCUMENT_POSITION_FOLLOWING), await dot.elementHandle())).toBe(true);
      }
      await expect.poll(() => findClippedElements(page), { message: `isolated day on the target @${size.width}` }).toEqual([]);
    });
  }
});
