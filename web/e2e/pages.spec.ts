import { execFileSync } from "node:child_process";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Browser, type Page, type Route } from "@playwright/test";
import { EXPECTED_HEADERS } from "../src/lib/engine/parser.ts";

// Every signed-in page against made-up shops (e2e/seed.mjs) on the Firebase emulator. Run like page-transitions.spec.ts.
test.skip(process.env.NEXT_PUBLIC_FIREBASE_EMULATOR !== "1", "Requires the local Firebase emulator build.");

const ROUTES = ["/", "/orders/", "/imports/", "/analytics/", "/race/", "/targets/", "/accounts/", "/samples/", "/settings/preferences/", "/settings/update/"];

let page: Page;

async function signedIn(browser: Browser, prepare?: (opened: Page) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", timezoneId: "Asia/Ho_Chi_Minh" });
  const opened = await context.newPage();
  // Fail closed: this suite must never reach the production project.
  await opened.route(/https:\/\/.*(?:googleapis\.com|firebaseapp\.com|githubusercontent\.com)/, (route) => route.abort());
  await prepare?.(opened);
  await opened.goto("/login/");
  await opened.getByRole("textbox", { name: "Email", exact: true }).fill("owner@example.test");
  await opened.getByLabel("Mật khẩu", { exact: true }).fill("correct-horse-1");
  await opened.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(opened.locator(".workspace-frame")).toBeVisible();
  return opened;
}

/** Sixty days of the demo: the default "this month" can still be empty in its first days. */
const sixtyDays = () => {
  const day = (ago: number) => new Date(Date.now() + 7 * 3_600_000 - ago * 86_400_000).toISOString().slice(0, 10);
  return `start=${day(60)}&end=${day(0)}`;
};

async function open(path: string) {
  await page.goto(path);
  await expect(page.locator(".workspace-frame")).toBeVisible();
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
}

/** Call after a theme switch, before reading colours: reduced motion shortens colour transitions but keeps them, so
 * text can still have the old theme's ink on the new background. Finished by hand: a headless page that draws no frame
 * leaves them pending for good. */
async function settleColours(target: Page) {
  await expect.poll(() => target.evaluate(() => {
    const running = document.getAnimations().filter((item) => item instanceof CSSTransition);
    running.forEach((item) => item.finish());
    return running.length;
  })).toBe(0);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(__dirname, "seed.mjs"), "many", "0.3"], { stdio: "inherit" });
  page = await signedIn(browser);
});

test.afterAll(async () => { await page?.context().close(); });

test.beforeEach(async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
});

for (const path of ROUTES) {
  test(`${path} fits every width and has no accessibility violation in either theme`, async () => {
    await open(path);
    for (const width of [1440, 1366, 768, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      // Says what sticks out: on 2026-12-27 /samples/ failed here once at 1366px and never again, so the cause is unknown.
      await expect.poll(() => page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        if (scrollWidth <= window.innerWidth) return "";
        const out = [...document.querySelectorAll("body *")].filter((item) => item.getBoundingClientRect().right > window.innerWidth + 0.5);
        return `page ${scrollWidth}, layout ${clientWidth}, window ${window.innerWidth}: ${out.slice(0, 8).map((item) => `${item.tagName}.${item.getAttribute("class")}`).join(" | ")}`;
      }), { message: `sideways scroll at ${width}px`, timeout: 3000 }).toBe("");
    }
    for (const [colorScheme, width] of [["light", 1440], ["dark", 390]] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await settleColours(page);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.target.join(" ")).slice(0, 3).join(" | ")}`), colorScheme).toEqual([]);
    }
  });
}

test("orders: a long account name stays in its column and the money needs no sideways scroll", async () => {
  // Not the default "this month", which holds few orders in its first hours.
  const day = (offset: number) => new Date(Date.now() + 7 * 3_600_000 - offset * 86_400_000).toISOString().slice(0, 10);
  await open(`/orders/?start=${day(7)}&end=${day(0)}`);
  const table = page.getByRole("region", { name: /^Danh sách đơn hàng/ });
  await expect(table.getByText("Mẹ và Bé Review Đồ Gia Dụng Thông Minh").first()).toBeVisible();
  const spill = await table.locator("tbody td").evaluateAll((cells) => cells.filter((cell) => {
    const box = cell.getBoundingClientRect();
    return [...cell.querySelectorAll(".account-identity > span")].some((name) => {
      const range = document.createRange();
      range.selectNodeContents(name);
      return range.getBoundingClientRect().right > box.right + 1;
    });
  }).length);
  expect(spill).toBe(0);
  const region = (await table.boundingBox())!;
  const commission = (await table.getByRole("columnheader", { name: /Hoa hồng ước tính/ }).boundingBox())!;
  expect(commission.x + commission.width).toBeLessThanOrEqual(region.x + region.width);
});

test("orders: the whole order code shows on a laptop, and each account code stays on one line", async () => {
  await open(`/orders/?${sixtyDays()}`);
  const table = page.getByRole("region", { name: /^Danh sách đơn hàng/ });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const region = (await table.boundingBox())!;
    const code = table.locator("tbody tr").first().getByText(/^\d{12,}$/).first();
    const box = (await code.boundingBox())!;
    expect(box.x + box.width, `order code inside the table at ${width}px`).toBeLessThanOrEqual(region.x + region.width);
    const wrapped = await table.locator("tbody .account-identity-code").evaluateAll((all) => all.filter((item) => item.getClientRects().length > 1 || item.getBoundingClientRect().height > 20).length);
    expect(wrapped, `account codes broken at ${width}px`).toBe(0);
  }
});

test("filters: the phone sheet keeps Apply in view and names no month for a custom range", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(`/orders/?${sixtyDays()}`);
  await page.locator(".filter-toggle").click();
  const month = page.getByLabel("Tháng báo cáo");
  await expect(month).toHaveValue("");
  await expect(month).toHaveAccessibleDescription(/^Tuỳ chọn/);
  const apply = page.getByRole("button", { name: "Áp dụng bộ lọc" });
  await expect(apply).toBeInViewport({ ratio: 1 });
  // The bar spans the sheet, so no option scrolls past beside it and stays pressable there.
  const sheet = page.locator(".filter-body.is-open");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const inner = await sheet.evaluate((node) => node.clientWidth);
    expect((await sheet.locator(".filter-actions").boundingBox())!.width, `bar at ${width}px`).toBeGreaterThanOrEqual(inner - 1);
  }
  // What Apply refuses is said inside the sheet, not behind it.
  await page.getByRole("checkbox", { name: "Tất cả tài khoản" }).uncheck();
  await apply.click();
  await expect(page.getByRole("alert").filter({ hasText: "ít nhất một tài khoản" })).toBeInViewport({ ratio: 1 });
  await month.fill("2026-03");
  await expect(month).toHaveValue("2026-03");
  await expect(month).toHaveAccessibleDescription("");
  // Typed dates carry their month with them: a whole April is April, not the March picked above.
  const from = page.getByLabel("Từ ngày");
  const to = page.getByLabel("Đến ngày");
  await from.fill("2026-04-01");
  await to.fill("2026-04-30");
  await expect(month).toHaveValue("2026-04");
  // A range over two months names none, and is filed under the month it ends in.
  await to.fill("2026-05-02");
  await expect(month).toHaveValue("");
  await page.getByRole("checkbox", { name: "Tất cả tài khoản" }).check();
  await apply.click();
  await expect(page).toHaveURL(/month=2026-05/);
});

test("orders: only the list this width shows is in the page", async () => {
  await open("/orders/");
  const table = page.locator(".orders-table");
  const cards = page.locator(".orders-card-list");
  await expect(table).toHaveCount(1);
  await expect(cards).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cards.locator(".order-card").first()).toBeVisible();
  await expect(table).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(table).toHaveCount(1);
});

test("orders: the first phone screen names the first order without scrolling", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(`/orders/?${sixtyDays()}`);
  // Its code, status and product; the amounts of the card come after a scroll.
  const product = (await page.locator(".orders-card-list .order-card").first().locator(".product-cell").boundingBox())!;
  const bar = (await page.getByRole("navigation", { name: "Điều hướng nhanh mobile" }).boundingBox())!;
  expect(product.y + product.height).toBeLessThanOrEqual(bar.y);
});

test("orders: a phone card is compact and names its code once", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(`/orders/?${sixtyDays()}`);
  const cards = page.locator(".orders-card-list .order-card");
  await expect(cards.first()).toBeVisible();
  const heights = await cards.evaluateAll((all) => all.map((card) => card.getBoundingClientRect().height));
  // The median: a long product or account name may take one more line, the usual card may not.
  expect(heights.sort((a, b) => a - b)[Math.floor(heights.length / 2)]).toBeLessThanOrEqual(180);
  const summary = cards.first().locator("summary").first();
  await expect(summary).toHaveText(/^Chi tiết \d+$/);
  // The code after "Chi tiết" is for screen readers only.
  expect((await summary.locator("span").boundingBox())!.width).toBeLessThanOrEqual(1);
  expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("orders: the search field on the page asks on Enter or its button, and clears", async () => {
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await open(`/orders/?${sixtyDays()}`);
    const field = page.getByRole("searchbox", { name: "Tìm đơn/SKU" });
    const count = page.getByRole("heading", { name: /đơn trong bộ lọc$/ });
    const all = await count.innerText();
    await field.pressSequentially("khong co don nay");
    expect(new URL(page.url()).searchParams.get("search")).toBeNull();
    await field.press("Enter");
    await expect(count).toHaveText("0 đơn trong bộ lọc");
    await expect(field).toBeFocused();
    // Emptied by hand, the list is still filtered: the page says so and the clear button stays.
    await field.fill("");
    await expect(page.getByText("Danh sách vẫn đang lọc theo “khong co don nay”.")).toBeVisible();
    await page.getByRole("button", { name: "Xoá tìm kiếm" }).click();
    await expect(count).toHaveText(all);
    await expect(field).toBeFocused();
    await field.fill("khong co don nay");
    await page.getByRole("search").getByRole("button", { name: "Tìm", exact: true }).click();
    await expect(count).toHaveText("0 đơn trong bộ lọc");
    // The one search field: the scope panel has none, and Back brings the field along with the list.
    await expect(page.getByLabel("Tìm đơn/SKU")).toHaveCount(1);
    await page.goBack();
    await expect(field).toHaveValue("");
  }
});

test("orders: hidden columns stay hidden after a reload", async () => {
  await open("/orders/");
  const toggle = async () => {
    await page.locator("summary", { hasText: "Cột hiển thị" }).click();
    await page.getByRole("checkbox", { name: "SKU" }).click();
  };
  await toggle();
  await open("/orders/");
  await expect(page.getByRole("columnheader", { name: /Mã đơn/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /SKU/ })).toHaveCount(0);
  await toggle();
  await expect(page.getByRole("columnheader", { name: /SKU/ })).toBeVisible();
});

test("orders: the page size sits with the page buttons, and the toolbar only repeats filters the scope bar cannot show", async () => {
  await open(`/orders/?${sixtyDays()}`);
  await expect(page.getByRole("group", { name: "Bộ lọc đang áp dụng" })).toHaveCount(0);
  const paging = page.getByRole("navigation", { name: "Phân trang đơn hàng" });
  await paging.getByLabel("Dòng mỗi trang").selectOption("50");
  await expect(paging).toContainText(/Trang 1 \/ \d+/);
  await expect(page).toHaveURL(/size=50/);
  await expect(page.locator(".orders-workflow-page tbody tr")).toHaveCount(50);
  await open("/orders/?shop_id=749500000001");
  const applied = page.getByRole("group", { name: "Bộ lọc đang áp dụng" });
  await applied.getByRole("button", { name: "Bỏ lọc cửa hàng 749500000001" }).click();
  await expect(applied).toHaveCount(0);
});

test("targets: Enter saves one KPI, keeps what was typed for another account, and an empty box removes the KPI", async () => {
  await open("/targets/");
  const sarah = page.getByLabel(/^KPI ngày Sarah Reign/);
  const tech = page.getByLabel(/^KPI ngày Tech Daily/);
  await expect(sarah).toHaveValue("1.000.000");
  await tech.fill("450000");
  await expect(tech).toHaveValue("450.000");
  await sarah.fill("");
  await sarah.pressSequentially("1500000");
  await expect(sarah).toHaveValue("1.500.000");
  await sarah.press("Enter");
  await expect(page.getByText(/^Đã lưu KPI\/ngày cho Sarah Reign/)).toBeVisible();
  await expect(sarah).toBeFocused();
  await expect(tech).toHaveValue("450.000");
  await open("/targets/");
  await expect(sarah).toHaveValue("1.500.000");
  await expect(tech).toHaveValue("");

  // Typing in the middle keeps the caret there: 1.500.000 -> 17.500.000.
  await sarah.focus();
  await sarah.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 1));
  await page.keyboard.type("7");
  await expect(sarah).toHaveValue("17.500.000");
  await expect.poll(() => sarah.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(2);

  await sarah.fill("");
  await sarah.press("Enter");
  await expect(page.getByText(/^Đã xoá KPI\/ngày của Sarah Reign/)).toBeVisible();
  // The copied KPI equals the one just removed and still has to show up in the box.
  await page.getByRole("button", { name: /^Chép KPI từ/ }).click();
  await expect(sarah).toHaveValue("1.500.000");

  // Replacing the first digit keeps the zeros behind it, and Delete steps over a separator.
  const caret = (at: number) => sarah.evaluate((input: HTMLInputElement, to) => { input.focus(); input.setSelectionRange(to, to); }, at);
  await caret(1);
  await page.keyboard.press("Backspace");
  await expect(sarah).toHaveValue("500.000");
  await page.keyboard.type("2");
  await expect(sarah).toHaveValue("2.500.000");
  await caret(1);
  await page.keyboard.press("Delete");
  await expect.poll(() => sarah.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(2);
  await page.keyboard.press("Delete");
  await expect(sarah).toHaveValue("200.000");

  await sarah.fill("");
  await sarah.press("Enter");
  await expect(page.getByText(/^Đã xoá KPI\/ngày của Sarah Reign/)).toBeVisible();
  await open("/targets/");
  await expect(sarah).toHaveValue("");
  await expect(page.getByRole("button", { name: /^Dùng tổng 1 tài khoản/ })).toBeVisible();
});

test("race: the dream fund is kept across a reload, edited, removed and put back", async () => {
  await open("/race/");
  const card = page.locator('section[aria-labelledby="fund-title"]');
  const title = card.getByRole("heading", { level: 2 });
  const dialog = page.getByRole("dialog");
  await card.getByRole("button", { name: "Đặt món đầu tiên" }).click();
  await dialog.getByLabel("Món bạn muốn").fill("Điện thoại mới");
  await dialog.getByLabel("Giá (₫)").pressSequentially("30000000000");
  await expect(dialog.getByLabel("Giá (₫)")).toHaveValue("30.000.000.000");
  await dialog.getByRole("button", { name: "Lưu quỹ" }).click();
  await expect(dialog).toHaveCount(0);
  await open("/race/");
  await expect(title).toHaveText("Điện thoại mới");
  await expect(card).toContainText("30.000.000.000 ₫");

  await card.getByRole("button", { name: "Sửa quỹ" }).click();
  await dialog.getByLabel("Món bạn muốn").fill("Ốp điện thoại");
  await dialog.getByLabel("Giá (₫)").fill("1000");
  // Money the demo shops were paid over the last two months.
  await dialog.getByLabel("Tính tiền nhận từ ngày").fill(new Date(Date.now() + 7 * 3_600_000 - 60 * 86_400_000).toISOString().slice(0, 10));
  await dialog.getByRole("button", { name: "Lưu quỹ" }).click();
  await expect(card).toContainText("Đầy hũ rồi!");
  await expect(card.getByRole("button", { name: "Đặt món tiếp theo" })).toBeVisible();
  await expect(card.locator("svg[data-cheer]")).toHaveCount(1);
  // Renamed and read on another device (nothing kept in this one): it has cheered already.
  await card.getByRole("button", { name: "Sửa quỹ" }).click();
  await dialog.getByLabel("Món bạn muốn").fill("Ốp điện thoại");
  await dialog.getByLabel("Giá (₫)").fill("1.000");
  await dialog.getByRole("button", { name: "Lưu quỹ" }).click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem("tiktok-affiliate-fund-full"));
  await open("/race/");
  await expect(card).toContainText("Đầy hũ rồi!");
  await expect(card.locator("svg[data-cheer]")).toHaveCount(0);

  await card.getByRole("button", { name: "Xoá quỹ" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Đã xoá quỹ" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Đặt món đầu tiên" })).toBeVisible();
  await card.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(title).toHaveText("Ốp điện thoại");
  await open("/race/");
  await expect(title).toHaveText("Ốp điện thoại");
  await card.getByRole("button", { name: "Xoá quỹ" }).click();
  await expect(card.getByRole("button", { name: "Đặt món đầu tiên" })).toBeVisible();
});

test("race: a link to the milestones lands on them, and the video stepper stays on one line on a phone", async () => {
  await open("/race/#cot-moc");
  await expect(page.locator("#cot-moc")).toBeInViewport({ ratio: 0.5 });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    const stepper = page.getByRole("group", { name: "Số video đăng thêm mỗi tuần" });
    await expect(stepper.locator("xpath=..")).toContainText("nếu mỗi video có đơn như các video ở trên");
    // Both in one read: the page still scrolls after the resize, so two reads can see two positions.
    const middles = await stepper.evaluate((group) => ["Đăng thêm", "video mỗi tuần"].map((text) => {
      const box = [...group.querySelectorAll("*")].find((item) => !item.children.length && item.textContent?.trim() === text)!.getBoundingClientRect();
      return Math.round(box.y + box.height / 2);
    }));
    expect(middles[1]).toBe(middles[0]);
  } finally {
    await page.setViewportSize(size);
  }
});

const fixture = (name: string) => join(__dirname, "..", "..", "tests", "fixtures", name);
const phone = { width: 360, height: 780 };

test("phone: an order's details are one line each and no amount drops its currency sign", async () => {
  await page.setViewportSize(phone);
  await open(`/orders/?${sixtyDays()}`);
  const details = page.locator("details.order-detail").first();
  await details.locator("> summary").click();
  const tops = await details.locator("> span").evaluateAll((all) => all.map((line) => line.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(8);
  await open(`/?${sixtyDays()}`);
  const amounts = page.getByTestId("dashboard-metric").locator("strong").filter({ hasText: "₫" });
  await expect(amounts.first()).toBeVisible();
  const lines = await amounts.evaluateAll((all) => all.map((amount) => { const range = document.createRange(); range.selectNodeContents(amount); return range.getBoundingClientRect().height / parseFloat(getComputedStyle(amount).fontSize); }));
  expect(Math.max(...lines)).toBeLessThan(2);
  // One column at 320px: the amounts keep their size there.
  await page.setViewportSize({ width: 320, height: 780 });
  await expect(amounts.first()).toHaveCSS("font-size", "17.92px");
});

test("phone: the file button and then the import button are on the screen", async () => {
  await page.setViewportSize(phone);
  await open("/imports/?account=TECH.DAILY");
  // Out of sight, still a heading: the steps below are level three.
  const introduction = page.getByRole("heading", { level: 2, name: "Đưa tệp TikTok vào đúng tài khoản" });
  await expect(introduction).toHaveCount(1);
  expect((await introduction.locator("xpath=../..").boundingBox())!.width).toBeLessThanOrEqual(1);
  const bar = (await page.getByRole("navigation", { name: "Điều hướng nhanh mobile" }).boundingBox())!;
  const pick = (await page.locator('label[for="import-files"]').boundingBox())!;
  // Linux lays this screen out taller than Windows.
  expect(bar.y - (pick.y + pick.height)).toBeGreaterThanOrEqual(80);
  await page.getByLabel("Tệp Excel đã xuất từ TikTok").setInputFiles(fixture("affiliate_orders_e2e-sample.xlsx"));
  const start = page.getByRole("button", { name: "Nhập dữ liệu", exact: true });
  await expect.poll(async () => { const at = (await start.boundingBox())!; return at.y + at.height; }).toBeLessThanOrEqual(bar.y);
});

test("back finds the analytics tab and the samples filter again, and a product chip names its product", async () => {
  await open(`/analytics/?${sixtyDays()}`);
  await page.getByRole("tab", { name: "Sản phẩm & nội dung" }).click();
  await expect(page).toHaveURL(/tab=commerce/);
  await page.getByRole("link", { name: "Đơn hàng" }).first().click();
  await expect(page).toHaveURL(/\/orders\//);
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Sản phẩm & nội dung" })).toHaveAttribute("aria-selected", "true");

  await open("/samples/");
  const overdue = page.getByRole("group", { name: "Lọc theo hạn chót" }).getByRole("button", { name: /^Quá hạn/ });
  await overdue.click();
  await expect(page).toHaveURL(/filter=overdue/);
  await page.getByRole("link", { name: "Đơn hàng" }).first().click();
  await expect(page).toHaveURL(/\/orders\//);
  await page.goBack();
  await expect(overdue).toHaveAttribute("aria-pressed", "true");

  await open(`/orders/?${sixtyDays()}&product_id=173000000000005`);
  const chip = page.getByRole("group", { name: "Bộ lọc đang áp dụng" }).getByRole("button");
  await expect(chip).toHaveText(/^Sản phẩm (?!173000000000005)\S/);
});

test("analytics: the tab in the address costs no filter on its way, and Back finds each tab", async () => {
  const tab = (name: string) => page.getByRole("tab", { name });
  const asked = (key: string) => () => new URL(page.url()).searchParams.get(key);
  await open(`/analytics/?${sixtyDays()}&tab=nonsense`);
  await expect(tab("Tài chính")).toHaveAttribute("aria-selected", "true");
  await expect.poll(asked("tab")).toBe("finance");
  const start = asked("start")();

  // A preset and a tab in one task: the filter is still on its way when the tab is written.
  await page.evaluate(() => {
    const find = (selector: string, text: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((node) => node.textContent?.trim() === text)!;
    find("button", "7 ngày").click();
    find('[role="tab"]', "Giờ đặt").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  await expect.poll(asked("start")).not.toBe(start);
  await expect.poll(asked("tab")).toBe("hours");
  await expect(tab("Giờ đặt")).toHaveAttribute("aria-selected", "true");

  // Back and Forward inside the page: each entry keeps the tab it last showed.
  await tab("Đối soát").click();
  await expect.poll(asked("tab")).toBe("settlement");
  await page.goBack();
  await expect.poll(asked("start")).toBe(start);
  await expect(tab("Giờ đặt")).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(tab("Đối soát")).toHaveAttribute("aria-selected", "true");
});

test("analytics: writing the address for a tab does not cancel a link that is still loading", async ({ browser }) => {
  // No service worker: it would answer for the held page payload.
  const context = await browser.newContext({ storageState: await page.context().storageState({ indexedDB: true }), serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  try {
    const slow = await context.newPage();
    await slow.route(/https:\/\/.*(?:googleapis\.com|firebaseapp\.com|githubusercontent\.com)/, (route) => route.abort());
    await slow.route(/\/orders\/[^?]*\.txt/, async (route) => { await held; await route.continue(); });
    await slow.goto(`/analytics/?${sixtyDays()}`);
    const tab = slow.getByRole("tab", { name: "Sản phẩm & nội dung" });
    await expect(tab).toBeVisible();
    await slow.getByRole("link", { name: "Đơn hàng" }).first().click();
    await tab.click();
    await expect(slow).toHaveURL(/tab=commerce/);
    release();
    await expect(slow).toHaveURL(/\/orders\//);
  } finally {
    release();
    await context.close();
  }
});

test("phone: large text cuts no button of the next sample to return, and the small actions take a finger", async () => {
  await page.setViewportSize(phone);
  await open("/samples/");
  const heights = (name: RegExp, role: "button" | "link") => page.getByRole("main").getByRole(role, { name }).evaluateAll((all) => all.map((item) => item.getBoundingClientRect().height));
  await expect.poll(async () => (await heights(/^Ghi nhận/, "button")).length).toBeGreaterThan(0);
  for (const height of [...await heights(/^Ghi nhận/, "button"), ...await heights(/^Mở video/, "link")]) expect(height).toBeGreaterThanOrEqual(44);
  expect((await heights(/^Mở video/, "link")).length).toBeGreaterThan(0);
  // Android's text zoom scales every font size and no box.
  await page.evaluate(() => {
    const sizes = [...document.querySelectorAll<HTMLElement>("body *")].map((node) => [node, parseFloat(getComputedStyle(node).fontSize)] as const);
    sizes.forEach(([node, size]) => { node.style.fontSize = `${size * 2}px`; });
  });
  const edges = await page.locator('[class*="nextUp"] button, [class*="focusTitle"], [class*="insights"] > div').evaluateAll((all) => all.map((item) => item.getBoundingClientRect().right));
  expect(edges.length).toBeGreaterThan(1);
  expect(Math.max(...edges)).toBeLessThanOrEqual(phone.width);
  // The import steps wrap between words, never inside one, and stay on the screen.
  await open("/imports/?account=TECH.DAILY");
  await page.evaluate(() => {
    const sizes = [...document.querySelectorAll<HTMLElement>("body *")].map((node) => [node, parseFloat(getComputedStyle(node).fontSize)] as const);
    sizes.forEach(([node, size]) => { node.style.fontSize = `${size * 2}px`; });
  });
  const words = await page.getByRole("list", { name: "Các bước nhập dữ liệu" }).locator("strong").evaluateAll((all) => all.flatMap((label) => [...label.textContent!.matchAll(/\S+/g)].map((word) => {
    const range = document.createRange();
    range.setStart(label.firstChild!, word.index);
    range.setEnd(label.firstChild!, word.index + word[0].length);
    return { word: word[0], lines: range.getClientRects().length, right: range.getBoundingClientRect().right };
  })));
  expect(words.filter((word) => word.lines > 1 || word.right > phone.width)).toEqual([]);
});

test("links styled as quiet buttons stay readable under the pointer in both themes", async () => {
  for (const [path, name] of [["/accounts/", /^Nhập tệp cho/], ["/", /^Xuất/]] as const) {
    await open(path);
    const link = page.locator("main a.secondary-link").filter({ visible: true }).first();
    await expect(link).toHaveAccessibleName(name);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await link.hover();
      await settleColours(page);
      const { violations } = await new AxeBuilder({ page }).include("main a.secondary-link").withRules(["color-contrast"]).analyze();
      expect(violations.flatMap((item) => item.nodes.map((node) => node.any[0]?.message)), `${path} ${colorScheme}`).toEqual([]);
    }
  }
});

test("race and imports: at twice the text size a phone cuts nothing off the right side", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const session = await page.context().newCDPSession(page);
  await session.send("Page.enable");
  await session.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  try {
    for (const path of ["/race/", "/imports/"]) {
      await open(path);
      if (path === "/race/") await expect(page.getByRole("main").getByRole("figure")).toBeVisible();
      // The page clips sideways, so what sticks out is lost rather than scrolled to.
      await expect.poll(() => page.evaluate(() => document.querySelector(".workspace-frame")!.scrollWidth - document.querySelector(".workspace-frame")!.clientWidth), { message: path }).toBe(0);
    }
  } finally {
    await session.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
    await session.detach();
  }
});

for (const zoom of ["browser font size", "Android text zoom"] as const) {
  test(`phone with twice the text size (${zoom}): an amount of nine digits stays whole and inside its own cell`, async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    const session = await page.context().newCDPSession(page);
    await session.send("Page.enable");
    if (zoom === "browser font size") await session.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    const analytics = `/analytics/?${sixtyDays()}`;
    try {
      for (const [path, amounts, tab, sheet] of [["/", 9], ["/?account=MEVABE.REVIEW", 6], [analytics, 5], [analytics, 4, "Tài khoản"], [analytics, 15, "Sản phẩm & nội dung"], [analytics, 5, "Đối soát"], [analytics, 6, "Sản phẩm & nội dung", "product"], ["/targets/", 1], [`/orders/?${sixtyDays()}`, 4], ["/samples/?account=SARAH.REIGN", 2], ["/samples/", 0, "", "time"]] as [string, number, string?, string?][]) {
        await open(path);
        if (tab) {
          const picked = page.getByRole("tab", { name: tab });
          await picked.click();
          // Half off the edge before the tap, it is whole after it.
          await expect.poll(() => picked.evaluate((node) => { const box = node.getBoundingClientRect(), list = node.parentElement!.getBoundingClientRect(); return box.width > list.width || (box.left >= list.left - 1 && box.right <= list.right + 1); }), { message: tab }).toBe(true);
        }
        if (sheet === "product") await page.locator('ol[class*="dimensionRanks"] a').first().click();
        else if (sheet === "time") await page.getByRole("main").getByRole("button", { name: /^Đánh dấu đã trả/ }).first().click();
        else await page.evaluate(() => { for (const part of document.querySelectorAll<HTMLDetailsElement>("main details:not([open])")) part.open = true; });
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        if (path.includes("SARAH")) await page.getByRole("group", { name: "Lọc theo hạn chót" }).getByRole("button", { name: /^Đã trả/ }).click();
        const measure = () => page.evaluate((android) => {
          if (android) {
            // It scales every font size and no box. What mounts later gets its size at the next pass.
            const sizeOf = (node: Element) => parseFloat(getComputedStyle(node).fontSize), inherits = new Set<Element>();
            const sizes = [...document.querySelectorAll<HTMLElement>("body *:not([data-zoomed])")].map((node) => {
              const parent = node.parentElement!, size = sizeOf(node);
              if ((parent.dataset.zoomed || inherits.has(parent)) && size === sizeOf(parent)) inherits.add(node);
              return [node, size] as const;
            });
            for (const [node, size] of sizes) {
              if (!inherits.has(node)) node.style.fontSize = `${size * 2}px`;
              node.dataset.zoomed = "true";
            }
          }
          const root = document.querySelector("[role=dialog]") ?? document.querySelector("main")!;
          const cells = [...root.querySelectorAll<HTMLElement>("dd, strong, b, h2")].filter((cell) => /^[~+−-]?[\d.]+\s₫$/u.test(cell.innerText.trim()) && !cell.childElementCount && cell.checkVisibility());
          // The made-up orders are small; a good month is not.
          const amounts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let text = amounts.nextNode(); text; text = amounts.nextNode()) if (/\d\s₫/u.test(text.nodeValue!)) text.nodeValue = text.nodeValue!.replace(/\d[\d.]*(?=\s₫)/gu, "123.456.789");
          const faults: string[] = [], boxes: DOMRect[] = [];
          for (const cell of cells) {
            const range = document.createRange();
            range.selectNodeContents(cell);
            const box = range.getBoundingClientRect(), label = (cell.closest("li, article, div") ?? cell).textContent!.replace(/\s+/g, " ").slice(0, 60);
            // The cell grows with its amount, so what clips the cell counts as well.
            let edge = cell.parentElement!.getBoundingClientRect().right;
            for (let node = cell.parentElement; node && node.tagName !== "MAIN"; node = node.parentElement) if (getComputedStyle(node).overflowX !== "visible") edge = Math.min(edge, node.getBoundingClientRect().right);
            if (box.height > 1.9 * parseFloat(getComputedStyle(cell).fontSize)) faults.push(`two lines: ${label}`);
            if (box.right > edge + 1) faults.push(`leaves its cell by ${Math.round(box.right - edge)}px: ${label}`);
            if (boxes.some((other) => box.left < other.right - 1 && other.left < box.right - 1 && box.top < other.bottom - 6 && other.top < box.bottom - 6)) faults.push(`over another amount: ${label}`);
            boxes.push(box);
          }
          // Dates and amounts inside a sentence, and names beside an amount.
          const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let text = texts.nextNode(); text; text = texts.nextNode()) {
            if (!text.parentElement!.checkVisibility()) continue;
            const pattern = text.parentElement!.closest(".account-identity-name") ? /\p{L}+/gu : /\d[\d.]*\s₫|\d\d\/\d\d\/\d{4}/gu;
            for (const found of text.nodeValue!.matchAll(pattern)) {
              const part = document.createRange();
              part.setStart(text, found.index);
              part.setEnd(text, found.index + found[0].length);
              if (new Set([...part.getClientRects()].map((line) => Math.round(line.top))).size > 1) faults.push(`over two lines: ${found[0]}`);
            }
          }
          // The button beside the hour and the minute stays off them.
          const button = root.querySelector('[class*="todayButton"]')?.getBoundingClientRect();
          for (const field of button ? root.querySelectorAll('[class*="timeSelects"] select') : []) {
            const box = field.getBoundingClientRect();
            if (box.left < button!.right - 1 && button!.left < box.right - 1 && box.top < button!.bottom - 1 && button!.top < box.bottom - 1) faults.push("a button over the time");
          }
          return { faults, count: boxes.length };
        }, zoom === "Android text zoom");
        await expect.poll(async () => (await measure()).count, { message: path }).toBeGreaterThanOrEqual(amounts);
        expect((await measure()).faults, [path, tab, sheet].filter(Boolean).join(" ")).toEqual([]);
        // This account has a target: the amount beside the ring is one of those measured.
        if (path.includes("MEVABE")) await expect(page.locator('[class*="targetFigures"] > strong')).toHaveText("123.456.789\u00a0₫");
      }
    } finally {
      await session.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
      await session.detach();
    }
  });
}

test("phone: the four date presets share one row at normal text size", async () => {
  for (const width of [320, 360, 375, 390, 412]) {
    await page.setViewportSize({ width, height: 800 });
    await open("/");
    expect(await page.locator(".filter-head .segmented button").evaluateAll((all) => new Set(all.map((item) => item.getBoundingClientRect().top)).size), `${width} px`).toBe(1);
  }
});

test("laptop: the page title and the controls beside it share one row", async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  for (const path of ["/", "/samples/"]) {
    await open(path);
    const title = (await page.locator(".page-heading").boundingBox())!, controls = (await page.locator(".header-actions").boundingBox())!;
    expect(controls.x, path).toBeGreaterThanOrEqual(title.x + title.width);
    expect(controls.y, path).toBeLessThan(title.y + title.height);
  }
});

test("quick search: a page is found by its name typed without Vietnamese marks", async () => {
  await open("/");
  await page.getByRole("button", { name: /Tìm nhanh/ }).first().click();
  await page.keyboard.type("don hang");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Hạn trả mẫu, đếm ngược")).toHaveCount(0);
  await expect(dialog.getByText("Tra cứu và xuất Excel")).toBeVisible();
  // The Excel export names the orders too, but Enter opens the page of that name.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/orders\//);
});

test("samples: a dialog closed with Escape gives the focus back to its button", async () => {
  await open("/samples/");
  for (const opener of [page.getByRole("button", { name: "Thêm hàng mẫu" }).first(), page.getByRole("main").getByRole("button", { name: /^Sửa/ }).first()]) {
    await opener.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
});

test("samples: a refused save brings its message into view and focuses the field at fault", async () => {
  await page.setViewportSize({ width: 390, height: 664 });
  await open("/samples/?account=SARAH.REIGN");
  const shown = async (field: Locator, message: string) => {
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport();
    await expect(page.getByRole("dialog").getByText(message)).toBeInViewport({ ratio: 1 });
  };

  await page.getByRole("button", { name: "Thêm hàng mẫu" }).first().click();
  const add = page.getByRole("dialog", { name: "Thêm hàng mẫu" });
  await add.getByLabel("Tên sản phẩm").fill("Không lưu e2e");
  await add.getByRole("button", { name: "Thêm sản phẩm" }).click();
  const day = add.locator('[data-day][tabindex="0"]'), missing = "Chọn ngày trên lịch và giờ hạn chót.";
  await shown(day, missing);
  // Whatever today is: a day of the first week of the month, then one three weeks later.
  for (let up = Math.floor((Number((await day.getAttribute("data-day"))!.slice(-2)) - 1) / 7); up > 0; up -= 1) await page.keyboard.press("ArrowUp");
  for (const down of [0, 3]) {
    for (let step = 0; step < down; step += 1) await page.keyboard.press("ArrowDown");
    await add.getByRole("button", { name: "Thêm sản phẩm" }).click();
    await shown(day, missing);
  }
  await add.getByRole("button", { name: "Huỷ" }).click();

  await page.getByRole("button", { name: "Đánh dấu đã trả Nồi chiên không dầu 6L" }).first().click();
  const post = page.getByRole("dialog", { name: "Đánh dấu đã trả mẫu" });
  const link = post.getByLabel(/^Link video/);
  // A pasted link fills the time in, so its field comes before the calendar.
  expect((await link.boundingBox())!.y).toBeLessThan((await post.getByRole("group", { name: "Video lên sóng lúc" }).boundingBox())!.y);
  await link.fill("tiktok video");
  await post.locator('[class*="dialogBody"]').evaluate((body) => body.scrollTo(0, body.scrollHeight));
  await post.getByRole("button", { name: "Lưu giờ đăng" }).click();
  await shown(link, "Link video phải bắt đầu bằng https://.");
  await post.getByRole("button", { name: "Huỷ" }).click();

  await page.getByRole("main").getByRole("button", { name: /^Sửa/ }).first().click();
  const edit = page.getByRole("dialog", { name: "Sửa hàng mẫu" });
  await edit.getByLabel("Tên sản phẩm").fill("");
  await edit.locator('[class*="dialogBody"]').evaluate((body) => body.scrollTo(0, body.scrollHeight));
  await edit.getByRole("button", { name: "Lưu", exact: true }).click();
  await shown(edit.getByLabel("Tên sản phẩm"), "Tên sản phẩm là bắt buộc.");
  await edit.getByRole("button", { name: "Huỷ" }).click();
});

test("samples: saving the next return leaves no focus on the button of the one after it", async () => {
  await open("/samples/?account=SARAH.REIGN");
  const next = page.locator('[class*="nextUp"] button');
  const first = await next.getAttribute("aria-label");
  await next.press("Enter");
  await page.getByRole("dialog", { name: "Đánh dấu đã trả mẫu" }).getByRole("button", { name: /^Lưu/ }).click();
  await expect(next).not.toHaveAttribute("aria-label", first!);
  await expect(next).not.toBeFocused();
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(next).toHaveAttribute("aria-label", first!);
});

test("analytics: a video can be opened on TikTok from its product and from the video panel", async () => {
  await open(`/analytics/?tab=commerce&account=SARAH.REIGN&${sixtyDays()}`);
  const link = /^https:\/\/www\.tiktok\.com\/@_\/video\/\d+$/;
  await expect(page.getByRole("main").getByRole("link", { name: /^Mở video \d+$/ }).first()).toHaveAttribute("href", link);
  await page.getByRole("link", { name: "Xem chi tiết Đèn ngủ cảm ứng" }).first().press("Enter");
  await expect(page.getByRole("dialog").getByRole("link", { name: /^Mở video \d+$/ }).first()).toHaveAttribute("href", link);
  await page.keyboard.press("Escape");
});

test("imports: no account is assumed, a failed file can be sent again, and new files start clean", async () => {
  // A worker that cannot start falls back to the page's own thread without a word, so the built one is checked here.
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event) => {
          if (event.data?.dataRows) document.documentElement.dataset.readInWorker = "1";
        });
      }
    };
  });
  await open("/imports/");
  const account = page.getByLabel("Tài khoản TikTok");
  await expect(account).toHaveValue("");
  await expect(account.getByRole("option", { name: "Kênh mới — KENH.MOI (chưa nhập)" })).toBeAttached();
  const files = page.getByLabel("Tệp Excel đã xuất từ TikTok");
  await files.setInputFiles(fixture("affiliate_orders_e2e-sample.xlsx"));
  const start = page.getByRole("button", { name: "Nhập dữ liệu", exact: true });
  await start.click();
  await expect(account).toBeFocused();
  await expect(page.getByText("Hãy chọn tài khoản nhận dữ liệu ở bước 1.")).toBeVisible();

  await account.selectOption("KENH.MOI");
  const results = page.getByRole("list", { name: "Kết quả nhập theo từng tệp" });
  await page.context().setOffline(true);
  try {
    await start.click();
    await expect(results.getByText("Lỗi", { exact: true })).toBeVisible({ timeout: 45_000 });
  } finally {
    await page.context().setOffline(false);
  }
  // The retry belongs to the run that failed, not to whatever the box says now.
  await account.selectOption("TECH.DAILY");
  await page.getByRole("button", { name: "Nhập lại 1 tệp vào Kênh mới" }).click();
  await expect(results.getByText("Đã nhập", { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator("html[data-read-in-worker]")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Kết quả nhập" })).toBeFocused();
  // The receipt says what the new file changed for the creator, not only how many lines it had.
  // The file holds two new orders of 20,000 VND commission each.
  await expect(page.getByTestId("import-receipt").getByRole("listitem")).toHaveText(["2 đơn mới", "Hoa hồng thực tế +40.000 ₫"]);
  await expect(start).toHaveCount(0);
  await expect(page.locator("#recent-imports").getByRole("article").first()).toContainText("Kênh mới");

  // A phone keyboard picks the letter case of the undo phrase itself; the page still sends its own copy on.
  await page.locator("#recent-imports").getByRole("article").first().getByRole("button", { name: /^Hoàn tác/ }).click();
  const dialog = page.getByRole("dialog");
  const box = dialog.getByRole("textbox");
  // Nothing was overwritten, so nothing is said about it.
  await expect(dialog).toContainText("Hệ thống sẽ gỡ 2 dòng vừa nhập. Các đơn hàng khác không bị ảnh hưởng.");
  await expect(box).toHaveAttribute("autocapitalize", "characters");
  const phrase = (await dialog.locator("label strong").innerText()).toLowerCase();
  const confirm = dialog.getByRole("button").last();
  await box.fill(`${phrase}0`);
  await expect(confirm).toBeDisabled();
  await box.fill(` ${phrase} `);
  await confirm.click();
  await expect(page.getByText(/^Đã hoàn tác affiliate_orders_e2e-sample\.xlsx/)).toBeVisible({ timeout: 45_000 });
  await expect(files).toBeEnabled();

  await files.setInputFiles(fixture("affiliate_orders_e2e-hours.xlsx"));
  await expect(results).toHaveCount(0);
  await expect(page.locator(".import-queue li")).toHaveAttribute("data-state", "pending");
});

test("imports: coming back while an import runs cannot start a second one", async () => {
  await open("/imports/");
  await page.getByLabel("Tài khoản TikTok").selectOption("KENH.MOI");
  await page.getByLabel("Tệp Excel đã xuất từ TikTok").setInputFiles(fixture("affiliate_orders_e2e-hours.xlsx"));
  // A file this account has not had: a duplicate is answered from what is already loaded.
  // Nothing reaches the database until released, so the import is still running when the page is opened again.
  const database = /127\.0\.0\.1:8088\//;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let waiting = 0;
  await page.route(database, async (route) => { waiting += 1; await held; await route.continue(); });
  try {
    await page.getByRole("button", { name: "Nhập dữ liệu", exact: true }).click();
    await expect.poll(() => waiting).toBeGreaterThan(0);
    // Inside the app, so the import goes on: a full load would end it.
    await page.locator('a[href="/orders/"]:visible').first().click();
    await expect(page).toHaveURL(/\/orders\//);
    await page.locator('a[href="/imports/"]:visible').first().click();
    await expect(page).toHaveURL(/\/imports\//);
    await expect(page.getByLabel("Tệp Excel đã xuất từ TikTok")).toBeDisabled();
    await expect(page.getByLabel("Tài khoản TikTok")).toBeDisabled();
    await expect(page.getByText("Một lần nhập đang chạy")).toBeVisible();
  } finally {
    release();
    await page.unroute(database);
  }
  await expect(page.getByLabel("Tệp Excel đã xuất từ TikTok")).toBeEnabled({ timeout: 45_000 });
  await expect(page.getByText("Một lần nhập đang chạy")).toHaveCount(0);
  // The page that started the import is gone: this one lists it by itself.
  await expect(page.locator("#recent-imports").getByRole("article").first()).toContainText("affiliate_orders_e2e-hours.xlsx");
});

test("imports: an import is undone only after its phrase is typed, in any letter case", async () => {
  await open("/imports/?account=TECH.DAILY");
  await page.locator("#recent-imports").getByRole("button", { name: /Hoàn tác/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /^Hoàn tác lần nhập/ });
  const confirm = dialog.getByRole("button", { name: "Hoàn tác lần nhập" });
  const phrase = dialog.getByRole("textbox");
  await expect(confirm).toBeDisabled();
  await phrase.fill("hoan tac");
  await expect(dialog).toContainText("Chưa khớp với cụm ở trên.");
  await expect(confirm).toBeDisabled();
  await phrase.fill((await dialog.locator("label strong").innerText()).toLowerCase());
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("button", { name: "Huỷ" }).click();
  await expect(dialog).toBeHidden();
});

test("imports: a dropped file joins the queue instead of leaving the app", async () => {
  await open("/imports/?account=TECH.DAILY");
  await expect(page.getByLabel("Tài khoản TikTok")).toHaveValue("TECH.DAILY");
  const data = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["x"], "affiliate_orders_dropped.xlsx"));
    return transfer;
  });
  // On the page heading, outside the import page altogether.
  await page.getByRole("heading", { level: 1 }).dispatchEvent("drop", { dataTransfer: data });
  await expect(page.locator(".import-queue li")).toContainText("affiliate_orders_dropped.xlsx");
});

test("dashboard: the running month is compared with the same days of the month before, and links keep the scope", async () => {
  await open("/?account=MEVABE.REVIEW");
  const day = String(new Date(Date.now() + 7 * 3_600_000).getUTCDate()).padStart(2, "0");
  const compared = await page.getByTestId("previous-range").innerText();
  const [from, to] = compared.match(/\d{2}\/\d{2}\/\d{4}/g)!;
  expect(from.slice(0, 2)).toBe("01");
  // Through the newest order day, never the whole month before (the seed has orders up to yesterday or today).
  expect(Number(to.slice(0, 2))).toBeLessThanOrEqual(Number(day));
  await expect(page.getByRole("link", { name: "Điều chỉnh mục tiêu" })).toHaveAttribute("href", /account=MEVABE\.REVIEW/);
  await page.getByRole("link", { name: "Mở đối soát" }).first().click();
  await expect(page.getByRole("tab", { name: "Đối soát" })).toHaveAttribute("aria-selected", "true");
});

test("dashboard: without a common target, what is left counts only the accounts that have one, and says so", async () => {
  await open("/");
  await expect(page.getByTestId("target-own-pace")).toHaveText(/chỉ gồm \d+ tài khoản có mục tiêu/);
  const pace = page.locator('[data-widget-id="target_progress"] dl > div');
  for (const label of ["Còn thiếu", "Cần đạt mỗi ngày"]) await expect(pace.filter({ hasText: label }).locator("dd")).toContainText("₫");
  // The forecast beside them is of the same accounts.
  await expect(page.getByTestId("target-own-pace")).toHaveText(/^Dự báo cuối tháng, /);
});

test("orders: a search with its match outside the dates says where it is, and one without any says that", async () => {
  const past = "/orders/?start=2000-01-01&end=2000-01-31";
  await open(`${past}&search=${encodeURIComponent("Nồi chiên")}`);
  await expect(page.getByText("Không có đơn khớp trong khoảng ngày này")).toBeVisible();
  await expect(page.getByText(/^Đơn khớp (có từ|nằm ở ngày) \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
  await page.getByRole("link", { name: "Xem đơn khớp" }).click();
  await expect(page).toHaveURL(/search=/);
  await expect(page.getByRole("region", { name: /^Danh sách đơn hàng/ }).getByText("Nồi chiên không dầu 6L").first()).toBeVisible();
  await open(`${past}&search=khong-co-don-nao`);
  await expect(page.getByText("Không tìm thấy đơn khớp")).toBeVisible();
});

test("dashboard: everything that sends the figures sits behind one button, by keyboard and from the command palette", async () => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await open("/");
  const share = page.getByRole("button", { name: /^Chia sẻ($| ?,)/ });
  const menu = page.getByRole("dialog", { name: "Chia sẻ" });
  await expect(page.getByRole("button", { name: "Sao chép tóm tắt" })).toHaveCount(0);
  await share.press("Enter");
  for (const name of ["Sao chép tóm tắt", "Lưu ảnh tóm tắt", /tổng kết (tháng|năm)/i]) await expect(menu.getByRole("button", { name }).first()).toBeVisible();
  await expect(menu.getByRole("checkbox", { name: "Ẩn tên tài khoản trong ảnh" })).toBeVisible();
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(share).toBeFocused();

  // A choice to hide the names holds after the menu closes and the page reloads its figures: sharing again keeps them.
  const hideNames = menu.getByRole("checkbox", { name: "Ẩn tên tài khoản trong ảnh" });
  await share.click();
  await hideNames.check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Tháng trước", exact: true }).click();
  await share.click();
  await expect(hideNames).toBeChecked();
  await page.keyboard.press("Escape");

  await share.click();
  await menu.getByRole("button", { name: "Sao chép tóm tắt" }).click();
  await expect(menu).toHaveCount(0);
  const status = page.getByText("Đã sao chép, dán vào Zalo để gửi.");
  await expect(status).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Hoa hồng");

  await open("/");
  await expect(status).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.getByLabel("Tìm trang, hành động hoặc mã đơn").fill("Sao chép tóm tắt");
  await page.keyboard.press("Enter");
  await expect(status).toBeVisible();
});

test("dashboard: the first phone screen says what needs doing today, each line a link, and nothing twice", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/");
  const card = page.getByTestId("today-card");
  await expect(card.getByRole("heading", { level: 2 })).toHaveText(/^(Sáng|Hôm) nay$/);
  const rows = card.getByRole("link");
  await expect(rows).toHaveText([
    /^\d+ hàng mẫu cần trả gấp(Còn|Quá hạn) .+/,
    /^[\d.]+\s₫ ngày \d{2}\/\d{2}((Tháng đang chậm · cần|Cần|Đạt mức) [\d.]+\s₫\/ngày cho \d+ tài khoản có mục tiêu|\d+ tài khoản có mục tiêu được [\d.]+\s₫, (cần|đạt mức) [\d.]+\s₫\/ngày)( · có số của \d+\/\d+ tài khoản)?$/,
    /^Quay lại: .+Mức giữa [\d.]+\s₫\/video · nghỉ \d+ ngày tính đến \d{2}\/\d{2} · .+/,
  ]);
  // All of it on the first screen, above the bottom bar.
  const bar = (await page.getByRole("navigation", { name: "Điều hướng nhanh mobile" }).boundingBox())!;
  const box = (await card.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  // The money is of every account in scope, so the link filters none: only the daily need is about those with a target.
  await expect(rows.nth(1)).toHaveAttribute("href", /\/orders\/?\?start=\d{4}-\d{2}-\d{2}&end=\d{4}-\d{2}-\d{2}$/);
  await expect(rows.nth(2)).toHaveAttribute("href", /\/analytics\/?\?tab=commerce#quay-lai$/);
  await expect(page.getByText(/hàng mẫu cần trả gấp/).filter({ visible: true })).toHaveCount(1);
  expect((await new AxeBuilder({ page }).include('[data-testid="today-card"]').analyze()).violations).toEqual([]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId("dashboard-metric").first()).toBeInViewport({ ratio: 1 });

  const hide = page.getByRole("button", { name: "Ẩn số tiền" });
  await hide.click();
  try {
    await expect(card).not.toContainText(/\d\s*₫/);
  } finally {
    await hide.click();
  }
  await rows.first().click();
  await expect(page).toHaveURL(/\/samples/);
});

test("dashboard: a month behind its pace is said on the card, and the action list does not repeat it", async () => {
  test.skip(new Date(Date.now() + 7 * 3_600_000).getUTCDate() === 1, "no finished day yet this month");
  await open("/targets/");
  const common = page.getByLabel("KPI ngày Tất cả tài khoản");
  await common.fill("900000000");
  await common.press("Enter");
  await expect(page.getByText(/^Đã lưu KPI\/ngày cho/)).toBeVisible();
  try {
    await open("/");
    const row = page.getByTestId("today-card").locator('[data-key="commission"]');
    await expect(row).toContainText("Tháng đang chậm");
    await expect(row).toHaveAttribute("data-tone", "warning");
    // The card says the daily need, so the action list does not say it again, and calls nothing all clear.
    await expect(page.getByText("Nhịp mục tiêu đang chậm")).toHaveCount(0);
    await expect(page.getByText("Không có cảnh báo ưu tiên")).toHaveCount(0);
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const [day, lastDay] = [Number(today.slice(8)), new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate()];
    const videos = page.getByText(/cần thêm khoảng [\d.]+ video có đơn trong \d+ ngày còn lại \(nếu đăng ngay\)/);
    // Today is one of the days left.
    await expect(page.locator("dl div").filter({ hasText: "Ngày còn lại" }).locator("dd")).toHaveText(String(lastDay - day + 1));
    // A target of 900 million is beyond any number of videos: nothing is said.
    await expect(videos).toHaveCount(0);
    // A range that is not the whole month has no daily need on the card: the alert stays. It needs two finished days.
    if (day >= 3) {
      await open(`/?start=${today.slice(0, 7)}-02&end=${today.slice(0, 7)}-${lastDay}`);
      await expect(page.getByText("Nhịp mục tiêu đang chậm")).toBeVisible();
    }
    // A realistic target, a twentieth above what the finished days are heading for.
    if (day >= 3 && lastDay - day >= 2) {
      // An account whose last file is old silences the sentence, and an earlier test imports an old file into this one.
      await open("/accounts/");
      await page.getByRole("button", { name: "Lưu trữ Kênh mới" }).click();
      await expect(page.getByRole("button", { name: "Kích hoạt lại Kênh mới" })).toBeVisible();
      try {
        await open("/");
        const forecast = page.locator("dl div").filter({ hasText: "Dự báo cuối tháng" }).locator("dd");
        const amount = async (of: typeof forecast) => Number((await of.innerText()).split("₫")[0].replace(/\D/g, ""));
        const shown = await amount(forecast);
        // The forecast takes the finished days' commission over their number, or everything over one day more when that is more.
        const hero = page.getByTestId("dashboard-metric").filter({ hasText: "Hoa hồng thực tế" }).first().locator("strong").first();
        const earned = await amount(hero);
        await open(`/?start=${today}&end=${today}`);
        const earnedToday = await amount(hero);
        expect(Math.abs(shown - Math.round(Math.max((earned - earnedToday) / (day - 1), earned / day) * lastDay))).toBeLessThanOrEqual(1);
        await open("/targets/");
        await common.fill(String(Math.ceil((shown * 1.05) / lastDay)));
        await common.press("Enter");
        await expect(page.getByText(/^Đã lưu KPI\/ngày cho/)).toBeVisible();
        await open("/");
        await expect(videos).toBeVisible();
        // With a target of one account only, the sentence says whose it is. Its own finished days set the target.
        await open("/targets/");
        await common.fill("");
        await common.press("Enter");
        await expect(page.getByText(/^Đã xoá KPI\/ngày của/)).toBeVisible();
        await open(`/?account=MEVABE.REVIEW`);
        const ownDaily = Math.ceil(((await amount(hero)) / (day - 1)) * 1.1);
        await open("/targets/");
        const own = page.getByLabel(/^KPI ngày Mẹ và Bé/);
        const before = await own.inputValue();
        const save = async (value: string) => {
          await own.fill(value);
          await own.press("Enter");
          await expect(page.getByText(value ? /^Đã lưu KPI\/ngày cho/ : /^Đã xoá KPI\/ngày của/)).toBeVisible();
        };
        await save(String(ownDaily));
        try {
          // With an account that has no target, so that other accounts' own targets are out of the view.
          await open("/?account=MEVABE.REVIEW&account=TECH.DAILY");
          await expect(page.getByText(/để Mẹ và Bé .+ đạt mục tiêu riêng cần thêm khoảng [\d.]+ video có đơn/)).toBeVisible();
        } finally {
          await open("/targets/");
          await save(before);
        }
      } finally {
        await open("/accounts/");
        await page.getByRole("button", { name: "Kích hoạt lại Kênh mới" }).click();
        await expect(page.getByRole("button", { name: "Lưu trữ Kênh mới" })).toBeVisible();
      }
    }
  } finally {
    await open("/targets/");
    if (await common.inputValue()) {
      await common.fill("");
      await common.press("Enter");
      await expect(page.getByText(/^Đã xoá KPI\/ngày của/)).toBeVisible();
    }
  }
});

test("dashboard: the commission calendar is one tab stop, and Enter opens that day's orders", async () => {
  await open("/?account=MEVABE.REVIEW");
  const calendar = page.getByTestId("commission-calendar");
  await expect(calendar.locator('[data-day][tabindex="0"]')).toHaveCount(1);
  // A day without a file says so instead of showing a zero.
  await expect(calendar.locator('[data-day][data-level="none"]').first()).toHaveAttribute("aria-label", /chưa (nhập|có) dữ liệu$/);
  const day = calendar.locator("a[data-day]").last();
  const date = (await day.getAttribute("data-day"))!;
  await day.focus();
  await expect(page.getByTestId("calendar-readout")).toContainText("hoa hồng");
  await page.keyboard.press("ArrowUp");
  await expect(day).not.toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/orders/?\\?.*start=${date}&end=${date}&account=MEVABE\\.REVIEW`));
});

test("analytics: changing the date range keeps the open tab", async () => {
  await open("/analytics/");
  await page.getByRole("tab", { name: "Giờ đặt" }).click();
  // The content follows the press by one render; the focus stays on the tab.
  await expect(page.getByRole("tab", { name: "Giờ đặt" })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Giờ đặt" })).not.toBeEmpty();
  await page.getByRole("button", { name: "7 ngày", exact: true }).click();
  await expect(page).toHaveURL(/start=/);
  await expect(page.getByRole("tab", { name: "Giờ đặt" })).toHaveAttribute("aria-selected", "true");
});

test("analytics: hidden tab panels take no room, and each status has its share of orders", async () => {
  await open("/analytics/");
  const gap = async () => {
    const list = (await page.getByRole("tablist", { name: "Nhóm phân tích" }).boundingBox())!;
    const panel = (await page.getByRole("tabpanel", { name: /^(Tài chính|Chất lượng dữ liệu)$/ }).boundingBox())!;
    return Math.round(panel.y - list.y - list.height);
  };
  await expect(page.getByRole("progressbar", { name: /tỷ lệ trên số đơn/ }).first()).toBeVisible();
  const first = await gap();
  await page.getByRole("tab", { name: "Chất lượng dữ liệu" }).click();
  expect(await gap()).toBe(first);
});

test("saved views open from the scope bar and keep the keyboard, with no entrance under reduced motion", async () => {
  await open("/analytics/");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const trigger = page.getByRole("form", { name: "Phạm vi báo cáo" }).getByRole("button", { name: "Chế độ xem", exact: true });
  await trigger.press("Enter");
  const views = page.getByRole("dialog", { name: "Chế độ xem đã lưu" });
  await expect(views).toHaveCSS("animation-name", "surface-in");
  await expect(views.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(views).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await trigger.press("Enter");
  await expect(views).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
});

test("analytics: overwriting and deleting a saved view can be taken back", async () => {
  const scope = page.getByRole("form", { name: "Phạm vi báo cáo" });
  const views = page.getByRole("dialog", { name: "Chế độ xem đã lưu" });
  const openViews = async () => {
    await scope.getByRole("button", { name: /Chế độ xem|Xem thử/ }).click();
    await expect(views).toBeVisible();
  };
  const trigger = (name: string) => scope.getByRole("button", { name, exact: true });
  await open("/analytics/?start=2026-03-01&end=2026-03-31");
  await openViews();
  await views.getByRole("textbox", { name: "Tên chế độ xem mới" }).fill("Xem thử");
  await views.getByRole("button", { name: "Lưu mới" }).click();
  await expect(views.getByRole("status")).toContainText("Đã lưu");
  await page.keyboard.press("Escape");
  await expect(trigger("Xem thử")).toBeVisible();

  await open("/analytics/?start=2026-04-01&end=2026-04-30");
  await openViews();
  await views.getByRole("combobox").selectOption({ label: "Xem thử" });
  await views.getByRole("button", { name: "Ghi đè" }).click();
  await expect(views.getByRole("status")).toContainText("Đã cập nhật");
  await expect(trigger("Xem thử")).toBeVisible();
  await views.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(views.getByRole("status")).toContainText("về bộ lọc cũ");
  // The view holds March again, so April is no longer called by its name.
  await expect(trigger("Chế độ xem")).toBeVisible();

  const remove = async () => {
    await views.getByRole("button", { name: "Xóa chế độ xem" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: "Xóa chế độ xem" }).click();
    await expect(views.getByRole("status")).toContainText("Đã xóa");
  };
  await remove();
  await views.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(views.getByRole("status")).toContainText("Đã đưa lại");
  await expect(views.getByRole("combobox").locator("option", { hasText: "Xem thử" })).toHaveCount(1);
  await remove();
  await page.keyboard.press("Escape");
});

test("phone: at 320 px every period preset and navigation label is shown whole", async () => {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 720 });
  await open("/");
  await expect(page.getByRole("button", { name: "Tháng trước", exact: true })).toBeInViewport({ ratio: 1 });
  const bar = page.getByRole("navigation", { name: "Điều hướng nhanh mobile" });
  // Samples is daily work: a tab of its own, with its urgent count on it.
  await expect(bar.locator("strong")).toHaveText(["Tổng quan", "Đơn hàng", "Nhập", "Hàng mẫu", "Thêm"]);
  await expect(bar.getByRole("link", { name: /^Hàng mẫu\s?, \d+ cần trả gấp$/ })).toBeVisible();
  // Whole: not cut with an ellipsis and on one line.
  expect(await bar.locator("strong").evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth || node.getClientRects()[0].height > 20).map((node) => node.textContent))).toEqual([]);
  const small = await bar.locator(".mobile-nav-link").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).filter((box) => box.width < 48 || box.height < 48).length);
  expect(small).toBe(0);
  await page.setViewportSize(size);
});

test("phone: the bottom bar labels stay whole with large text at 320 px", async () => {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 720 });
  await open("/");
  await page.addStyleTag({ content: "html { font-size: 150% !important }" });
  const labels = page.getByRole("navigation", { name: "Điều hướng nhanh mobile" }).locator("strong");
  await expect(labels).toHaveCount(5);
  expect(await labels.evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + 1).map((node) => node.textContent))).toEqual([]);
  await page.setViewportSize(size);
});

test("phone: every link of the More sheet opens its page", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/");
  const sheet = page.getByRole("dialog", { name: "Thêm mục" });
  const more = page.getByRole("navigation", { name: "Điều hướng nhanh mobile" }).getByRole("button", { name: "Thêm" });
  await more.click();
  await expect(sheet.getByRole("link").first()).toBeVisible();
  const paths = await sheet.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  expect(paths.map((path) => path.replace(/\/$/, ""))).toEqual(["/analytics", "/race", "/targets", "/accounts", "/settings/preferences", "/settings/update"]);
  await page.keyboard.press("Escape");
  for (const path of paths) {
    await open("/");
    await more.click();
    await sheet.locator(`a[href="${path}"]`).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${path.replace(/\/$/, "")}/?$`));
    await expect(page.locator("main h2:visible").first()).toBeVisible();
  }
});

test("analytics: money received is listed by settlement month and ignores the viewed dates", async () => {
  await open("/analytics/?tab=settlement&start=2020-01-01&end=2020-01-31");
  const cash = page.getByRole("list", { name: "Tiền đã nhận theo tháng quyết toán" });
  await expect(cash.getByRole("listitem").first()).toContainText(/Tháng \d{2}\/\d{4}.*[\d.]+\s₫\d+ dòng/);
  const all = await cash.innerText();
  // The demo pays a tenth less than the commission: every month says so, and the year can be saved as a file.
  await expect(cash.getByRole("listitem").first()).toContainText(/TikTok trừ [\d.]+\s₫ \(10,0%: thuế, hoàn tiền\)/);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /^Tải Excel \d{4}$/ }).last().click()]);
  expect(file.suggestedFilename()).toMatch(/^affiliate-thu-nhap-\d{4}\.xlsx$/);
  await open("/analytics/?tab=settlement&account=TECH.DAILY");
  await expect(cash.getByRole("listitem").first()).toBeVisible();
  expect(await cash.innerText()).not.toBe(all);
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="cash-by-month"]').analyze();
  expect(violations).toEqual([]);
});

test("analytics: products that changed since the range before are ranked, and an unimported range shows none", async () => {
  // The import test above gives another account two days of data, which makes the whole scope incomparable.
  await open("/analytics/?tab=commerce&account=SARAH.REIGN");
  const products = page.getByRole("list", { name: "Sản phẩm thay đổi nhiều nhất" });
  await expect(products.getByRole("listitem").first()).toContainText(/[+-][\d.]+\s₫(Tăng|Giảm|Mới có đơn|Không còn đơn)/);
  await expect(page.getByText(/Kỳ này chưa nhập đủ ngày/)).toHaveCount(0);
  await open("/analytics/?tab=commerce&account=SARAH.REIGN&start=2020-01-01&end=2020-01-31");
  await expect(page.getByText("Kỳ đang xem chưa nhập dữ liệu nên chưa biết sản phẩm nào tăng hay giảm.")).toBeVisible();
  await expect(products).toHaveCount(0);
});

test("analytics: products and shops show the commission rate they really paid", async () => {
  await open("/analytics/?tab=commerce");
  const table = page.getByRole("region", { name: "Bảng sản phẩm dẫn đầu" });
  await expect(table.getByRole("columnheader", { name: "Tỷ lệ hoa hồng" })).toBeVisible();
  const [gmv, commission, rate] = await table.locator("tbody tr").first().locator("td").evaluateAll((cells) => cells.slice(4, 7).map((cell) => Number(cell.textContent!.replace(/[^\d,-]/g, "").replace(",", "."))));
  expect(Math.abs((commission / gmv) * 100 - rate)).toBeLessThan(0.06);
});

test("film again: the card row lands on its section once, and goes when the files are stale", async ({ browser }) => {
  // The account whose videos have a product that stands out; its name is long.
  await open("/?account=MEVABE.REVIEW");
  const row = page.getByTestId("today-card").locator('[data-key="film"]');
  // One account is viewed, so the row does not name it and the link keeps it.
  await expect(row).toHaveText(/^Quay lại: .+Mức giữa [\d.]+\s₫\/video · nghỉ \d+ ngày tính đến \d{2}\/\d{2}$/);
  await expect(row).toHaveAttribute("href", /\/analytics\/?\?tab=commerce&account=MEVABE\.REVIEW#quay-lai$/);
  await row.click();
  const section = page.locator("#quay-lai");
  await expect(section).toBeFocused();
  await expect(section).toBeInViewport();
  await expect(page).toHaveURL(/\/analytics\/?\?tab=commerce&account=MEVABE\.REVIEW$/);
  const products = section.getByRole("list", { name: "Sản phẩm nên quay lại" }).getByRole("listitem");
  await expect(products.first()).toContainText(/\d+ video có đơn, mức giữa [\d.]+\s₫ trong 30 ngày đầu/);
  await expect(products.first()).toContainText(/Video có đơn gần nhất đăng \d{2}\/\d{2}, nghỉ \d+ ngày tính đến \d{2}\/\d{2}\/\d{4} · 14 ngày gần đây có \d+ đơn/);
  await expect(products.first().getByRole("link", { name: /^Mở video bán tốt nhất: ./ })).toHaveAttribute("href", /^https:\/\/www\.tiktok\.com\/@_\/video\/\d{19}$/);
  await expect(section.getByText(/Chưa thấy đơn thành công ở/)).toHaveCount(0);
  expect((await new AxeBuilder({ page }).include("#quay-lai").analyze()).violations).toEqual([]);
  await expect(page.getByRole("heading", { name: "Nội dung chuyển đổi" })).toHaveCount(0);

  // Back on the tab later, the focus stays on the tab, so the arrow keys pass it.
  await page.getByRole("tab", { name: "Tài khoản", exact: true }).click();
  await page.keyboard.press("ArrowRight");
  await expect(products.first()).toBeVisible();
  await expect(page.getByRole("tab", { name: "Sản phẩm & nội dung" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Giờ đặt" })).toBeFocused();

  await open("/analytics/?tab=commerce");
  // With several accounts viewed, each product says whose it is.
  await expect(products.first().locator("small").first()).toHaveText(/^(Sarah Reign|Mẹ và Bé Review Đồ Gia Dụng Thông Minh|Tech Daily) — /);

  // Eight days on without a newer file there is nothing to suggest: the card says when to post again.
  const context = await browser.newContext({ storageState: await page.context().storageState({ indexedDB: true }), serviceWorkers: "block", timezoneId: "Asia/Ho_Chi_Minh" });
  try {
    const later = await context.newPage();
    await later.clock.setFixedTime(Date.now() + 8 * 86_400_000);
    await later.goto(new URL("/", page.url()).href);
    const card = later.getByTestId("today-card");
    await expect(card.locator('[data-key="posting"]')).toHaveText(/giờBuổi đăng từng bán tốt$/);
    await expect(card.locator('[data-key="posting"]')).toHaveAttribute("href", /\/analytics\/?\?tab=commerce$/);
    await expect(card.locator('[data-key="film"]')).toHaveCount(0);
    await later.goto(new URL("/analytics/?tab=commerce", page.url()).href);
    await expect(later.locator("#quay-lai")).toContainText("Chưa có sản phẩm nào đủ điều kiện");
  } finally {
    await context.close();
  }
});

test("analytics: videos show when they were posted, how long they earned, and too few videos name no best time", async () => {
  await open(`/analytics/?tab=commerce&account=SARAH.REIGN&${sixtyDays()}`);
  const videos = page.getByRole("list", { name: "Video ra hoa hồng nhiều nhất trong kỳ" });
  await expect(videos.getByRole("listitem").filter({ hasText: /^Đăng \d{2}\/\d{2}\/\d{4}/ }).first()).toContainText(/ngày tuổi · \d+ đơn trong kỳ/);
  // Three shares of one video add up to the whole; a window it has not reached is named, not 0 %.
  const shares = (await videos.getByText(/^Sau 30 ngày \d/).first().locator("xpath=..").getByRole("listitem").allInnerTexts()).map((text) => Number(text.match(/([\d,]+)%$/)![1].replace(",", ".")));
  expect(shares).toHaveLength(3);
  expect(Math.abs(shares.reduce((sum, share) => sum + share, 0) - 100)).toBeLessThan(0.2);
  await expect(videos.getByText("Sau 30 ngày chưa có dữ liệu").first()).toBeVisible();
  // The demo posts one video 130 days ago and starts its files 95 days ago.
  await expect(page.getByText(/^Chưa tính: 6 video chưa đủ 60 ngày, 1 video chưa có đủ tệp của 60 ngày đầu \(ước tính/)).toBeVisible();
  await expect(page.getByText("Ngày đăng được đọc từ mã video", { exact: false })).toHaveCount(1);
  // The demo has two LIVEs per account.
  const lives = page.getByRole("list", { name: "Buổi LIVE mới nhất" });
  await expect(page.getByRole("heading", { name: "Buổi LIVE", exact: true })).toBeVisible();
  await expect(lives.getByRole("listitem")).toHaveCount(2);
  await expect(lives.getByRole("listitem").first()).toContainText(/\d+ đơn · \d+ sản phẩm.*Bán tốt nhất: /);
  // The demo sells its products through LIVEs and videos alike.
  await expect(page.getByRole("heading", { name: "LIVE so với video, theo sản phẩm" })).toBeVisible();
  await expect(page.getByRole("list", { name: "So sánh LIVE và video theo sản phẩm" }).getByRole("listitem").first()).toContainText(/Mỗi buổi LIVE có đơn: .*Mỗi video có đơn: /);
  // One account has three finished videos, spread over the week: no weekday or time of day is compared.
  await expect(page.getByText("Chưa có thứ hay buổi nào đủ video để so sánh.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Theo thứ" })).toHaveCount(0);
  // Every account posted at the same times, so together a weekday has three videos, or six.
  await open("/analytics/?tab=commerce");
  await expect(page.getByRole("list", { name: "Theo thứ" }).getByText(/^[36] video$/).first()).toBeVisible();
});

test("analytics: a product opens its own sheet, gives the focus back and keeps the link to its orders", async () => {
  await open(`/analytics/?tab=commerce&account=SARAH.REIGN&${sixtyDays()}`);
  const row = page.getByRole("region", { name: "Bảng sản phẩm dẫn đầu" }).locator("tbody tr").filter({ hasText: "Đèn ngủ cảm ứng" });
  const link = row.getByRole("link", { name: "Xem chi tiết Đèn ngủ cảm ứng" });
  const [orders, , , gmv, commission] = (await row.locator("td").allInnerTexts()).slice(1);
  await link.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Đèn ngủ cảm ứng" });
  for (const value of [orders, gmv, commission]) await expect(sheet.locator("dl")).toContainText(value);
  await expect(sheet.getByRole("heading", { name: "Video đã bán sản phẩm này" })).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "Hàng mẫu cùng tên" })).toBeVisible();
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((violation) => violation.id)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(link).toBeFocused();

  const href = await link.getAttribute("href");
  expect(href).toMatch(/^\/orders\/?\?.*product_id=/);
  // About once in 400 presses headless Chromium opens no tab although the link got the whole, unprevented middle click.
  await expect(async () => {
    const [tab] = await Promise.all([page.context().waitForEvent("page", { timeout: 10_000 }), link.click({ button: "middle" })]);
    await expect(tab).toHaveURL(/\/orders\/?\?.*product_id=/);
    await tab.close();
  }).toPass({ timeout: 40_000 });
  await link.click();
  await expect(sheet.getByRole("link", { name: "Xem đơn của sản phẩm" })).toHaveAttribute("href", href!);
  await sheet.getByRole("link", { name: "Xem đơn của sản phẩm" }).press("Enter");
  await expect(page).toHaveURL(/\/orders\/?\?.*product_id=/);
});

test("analytics: days of the viewed range without a file are named next to the falls they cause", async ({ browser }) => {
  const context = await browser.newContext({ storageState: await page.context().storageState({ indexedDB: true }), serviceWorkers: "block", timezoneId: "Asia/Ho_Chi_Minh" });
  try {
    const later = await context.newPage();
    // Six days on, still without a newer file.
    await later.clock.setFixedTime(Date.now() + 6 * 86_400_000);
    const day = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
    await later.goto(new URL(`/analytics/?tab=commerce&account=SARAH.REIGN&start=${day(-5)}&end=${day(5)}`, page.url()).href);
    await expect(later.getByText(/^Kỳ này chưa nhập đủ ngày của Sarah Reign/)).toBeVisible();
  } finally {
    await context.close();
  }
});

test("dashboard: the first phone screen shows every headline number, and long account names stay whole", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/");
  const top = async (locator: Locator) => (await locator.boundingBox())!;
  const nav = await top(page.locator(".mobile-bottom-nav"));
  for (const label of ["Hoa hồng thực tế", "GMV thực tế", "Đơn hàng", "Đã nhận cuối cùng"]) {
    const box = await top(page.locator('[data-widget-id="today_pulse"]').getByText(label, { exact: true }).first());
    expect(box.y + box.height, label).toBeLessThan(nav.y);
  }
  const heading = await top(page.getByRole("heading", { level: 1 }));
  const search = await top(page.getByRole("button", { name: "Tìm nhanh" }));
  expect(search.y).toBeLessThan(heading.y + heading.height);

  await page.setViewportSize({ width: 1440, height: 900 });
  const shares = page.getByRole("list", { name: "Đóng góp hoa hồng theo tài khoản" });
  await expect(shares.getByRole("listitem")).toHaveCount(3);
  await expect(shares).toContainText("Mẹ và Bé Review Đồ Gia Dụng Thông Minh");
  // The seed has settled orders to learn from and pending ones to place.
  const forecast = page.getByTestId("payout-forecast");
  await expect(forecast).toContainText(/7 ngày tới~[\d.]+\s₫/);
  // Neither the streaks nor the forecast depends on the period: a period change shows them without loading again.
  await page.locator("form.command-bar .segmented button", { hasText: "7 ngày" }).click();
  await expect(forecast).toContainText(/7 ngày tới~[\d.]+\s₫/);
  await expect(page.getByTestId("dashboard-streaks")).toContainText("Chuỗi hiện tại");
  await expect(page.getByRole("status", { name: /Đang tính chuỗi ngày|Đang ước tính tiền sắp về/ })).toHaveCount(0);
  // Old dates without a pending order must not hide the money that is still coming.
  await page.goto("/?start=2020-01-01&end=2020-01-31");
  await expect(forecast).toContainText(/7 ngày tới~[\d.]+\s₫/);
});

test("a quick range keeps the keyboard focus and the closed filter bar names the applied account", async () => {
  await open("/?account=TECH.DAILY");
  const bar = page.getByRole("form", { name: "Phạm vi báo cáo" });
  await expect(bar.getByRole("button", { name: /Phạm vi báo cáo/ })).toContainText("Tech Daily");
  const week = bar.getByRole("button", { name: "7 ngày", exact: true });
  await week.focus();
  await page.keyboard.press("Enter");
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(week).toBeFocused();
  // An open, unapplied choice changes nothing on the page, so the bar must not claim it.
  await bar.getByRole("button", { name: /Phạm vi báo cáo/ }).click();
  await bar.getByLabel(/^Sarah Reign/).check();
  await expect(bar.getByRole("button", { name: /Phạm vi báo cáo/ })).toContainText("Tech Daily");
});

test("offline: the page says so, and a device without any data waits for the network instead of offering a new setup", async ({ browser }) => {
  await open("/");
  await page.context().setOffline(true);
  try {
    await expect(page.getByText("Đang ngoại tuyến")).toBeVisible();
  } finally {
    await page.context().setOffline(false);
  }
  await expect(page.getByText("Đang ngoại tuyến")).toHaveCount(0);

  // Signed in on this device, but the data has never arrived: only the database is out of reach.
  const context = await browser.newContext({ storageState: await page.context().storageState({ indexedDB: true }), serviceWorkers: "block" });
  try {
    const fresh = await context.newPage();
    await fresh.addInitScript(() => {
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name: string, version?: number) => open(name.startsWith("firestore") ? `${name}-fresh` : name, version);
    });
    await context.route(/:8088\//, (route) => route.abort());
    await fresh.goto("/");
    await expect(fresh.getByText(/Chưa tải được dữ liệu của bạn lần đầu/)).toBeVisible({ timeout: 30_000 });
    await expect(fresh.getByText("Tạo tài khoản")).toHaveCount(0);
    await context.unroute(/:8088\//);
    await expect(fresh.getByTestId("commerce-dashboard")).toBeVisible({ timeout: 60_000 });
  } finally {
    await context.close();
  }
});

test("accounts: a new name reaches the other pages, and archiving moves the card without losing the keyboard", async () => {
  await open("/accounts/");
  await page.getByLabel("Mã tài khoản").fill("xấu mã");
  await page.getByLabel("Mã tài khoản").press("Enter");
  await expect(page.getByText(/^Mã tài khoản chỉ gồm/)).toBeVisible();
  await page.getByLabel("Mã tài khoản").fill("e2e.shop");
  await page.getByLabel("Mã tài khoản").press("Enter");
  await expect(page.getByText("Đã tạo tài khoản E2E.SHOP.")).toBeVisible();

  await page.getByRole("button", { name: "Sửa E2E.SHOP" }).click();
  await expect(page.getByLabel("Tên hiển thị", { exact: true })).toBeFocused();
  await page.getByLabel("Tên hiển thị", { exact: true }).fill("Shop thử");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Sửa Shop thử" })).toBeFocused();

  await page.getByRole("button", { name: "Lưu trữ Shop thử" }).click();
  await expect(page.getByRole("region", { name: /^Đã lưu trữ/ })).toContainText("Shop thử");
  await expect(page.getByRole("button", { name: "Kích hoạt lại Shop thử" })).toBeFocused();
  await page.getByRole("button", { name: "Kích hoạt lại Shop thử" }).click();

  // In-app navigation: the shell's own account list has to know the new name without a reload.
  await page.getByRole("link", { name: "Nhập tệp cho Shop thử" }).click();
  await expect(page.getByLabel("Tài khoản TikTok").locator("option:checked")).toContainText("Shop thử");

  await open("/accounts/");
  await page.getByRole("button", { name: "Lưu trữ Shop thử" }).click();
  await expect(page.getByRole("button", { name: "Kích hoạt lại Shop thử" })).toBeVisible();
});

test("samples: a pasted list survives Esc, asks for its account, and deleting takes a second, separate button", async () => {
  await open("/samples/?new=1");
  const dialog = page.getByRole("dialog", { name: "Thêm hàng mẫu" });
  const names = dialog.getByLabel("Tên sản phẩm");
  await names.fill("Máy sấy e2e\nBàn chải e2e");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Thêm hàng mẫu" }).first().click();
  await expect(names).toHaveValue("Máy sấy e2e\nBàn chải e2e");

  // The six-week grid also shows the first days of the next month.
  const day = new Date(Date.now() + 2 * 86_400_000);
  const key = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
  await dialog.locator(`[data-day="${key}"]`).click();
  const submit = dialog.getByRole("button", { name: "Thêm 2 sản phẩm" });
  // The actions stay on screen under the long form.
  await expect(submit).toBeInViewport({ ratio: 1 });
  await submit.click();
  await expect(dialog.getByLabel("Tài khoản TikTok")).toBeFocused();
  await expect(dialog.getByText("Hãy chọn tài khoản nhận hàng mẫu.")).toBeInViewport();
  await dialog.getByLabel("Tài khoản TikTok").selectOption("TECH.DAILY");
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Máy sấy e2e")).toHaveCount(1);

  await page.getByRole("button", { name: /^Sửa.*Máy sấy e2e/ }).click();
  const edit = page.getByRole("dialog", { name: "Sửa hàng mẫu" });
  await edit.getByRole("button", { name: "Xoá", exact: true }).dblclick();
  await edit.getByRole("button", { name: "Giữ lại" }).click();
  await edit.getByRole("button", { name: "Xoá", exact: true }).click();
  await expect(edit.getByRole("button", { name: "Giữ lại" })).toBeFocused();
  await edit.getByRole("button", { name: "Xoá hẳn" }).click();
  await expect(page.getByRole("button", { name: "Sửa Máy sấy e2e" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sửa Bàn chải e2e" })).toHaveCount(1);

  // The sample of an archived account stays with that account when only its note changes.
  await open("/accounts/");
  await page.getByRole("button", { name: "Lưu trữ Tech Daily" }).click();
  await expect(page.getByRole("button", { name: "Kích hoạt lại Tech Daily" })).toBeVisible();
  await open("/samples/");
  await page.getByRole("button", { name: "Sửa Bàn chải e2e" }).click();
  await expect(edit.getByLabel("Tài khoản TikTok")).toHaveValue("TECH.DAILY");
  await edit.getByRole("button", { name: "Huỷ" }).click();
  await open("/accounts/");
  await page.getByRole("button", { name: "Kích hoạt lại Tech Daily" }).click();
  await expect(page.getByRole("button", { name: "Lưu trữ Tech Daily" })).toBeVisible();
});

test("samples: what the returned ones paid is summed above their list", async () => {
  await open("/samples/?account=SARAH.REIGN");
  await page.getByRole("group", { name: "Lọc theo hạn chót" }).getByRole("button", { name: /^Đã trả/ }).click();
  await expect(page.getByRole("region", { name: "Kết quả mẫu đã trả" })).toContainText("số liệu đơn");
  await page.setViewportSize({ width: 390, height: 844 });
  // A letter or an amount broken over lines makes its cell taller than one line of the value and two of the label.
  const cells = page.getByRole("region", { name: "Kết quả mẫu đã trả" }).locator("dl > div");
  await expect.poll(() => cells.count()).toBeGreaterThan(2);
  for (const cell of await cells.all()) {
    const lines = await cell.evaluate((node) => [...node.children].map((part) => { const range = document.createRange(); range.selectNodeContents(part); return Math.round(range.getBoundingClientRect().height / parseFloat(getComputedStyle(part).fontSize) / 1.3); }));
    expect(lines[0], await cell.innerText()).toBeLessThanOrEqual(2);
    expect(lines[1], await cell.innerText()).toBe(1);
  }
  // The returned headphones are Tech Zone's; its colouring book is an open sample and is not offered as another product.
  const shops = page.getByRole("region", { name: "Shop có mẫu ra hoa hồng tốt" });
  await expect(shops).toContainText("Tech Zone Official");
  await expect(shops).toContainText("Tai nghe bluetooth chống ồn pin 40 giờ");
  await expect(shops).not.toContainText("Sách tô màu");
});

test("samples: a full video link fills the posting time until another one is chosen, a short link does not", async () => {
  await open("/samples/?account=SARAH.REIGN");
  await page.getByRole("button", { name: "Đánh dấu đã trả Nồi chiên không dầu 6L" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Đánh dấu đã trả mẫu" });
  const url = dialog.getByLabel(/^Link video/);
  const chosen = dialog.locator("strong[aria-live]");
  const opened = await chosen.innerText();
  await url.fill("https://vt.tiktok.com/ZSabcdef/");
  await expect(chosen).toHaveText(opened);
  // 40 days ago at 09:05 in Vietnam: another month than the calendar opened on.
  const day = new Date(Date.now() + 7 * 3_600_000 - 40 * 86_400_000).toISOString().slice(0, 10);
  const id = String((BigInt(Date.parse(`${day}T09:05:00+07:00`) / 1000) * BigInt(2 ** 32)) + BigInt(7));
  await url.fill(`https://www.tiktok.com/@shop/video/${id}?lang=vi`);
  await expect(chosen).toHaveText(new RegExp(`^09:05 · .*${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}$`));
  await expect(dialog.getByText(/^Giờ đăng lấy từ link video/)).toBeVisible();
  await expect(dialog.locator(`[data-day="${day}"]`)).toBeVisible();
  await dialog.getByLabel("Giờ", { exact: true }).selectOption("08");
  await expect(dialog.getByText(/^Giờ đăng lấy từ link video/)).toHaveCount(0);
  await url.fill("https://www.tiktok.com/@shop/video/");
  await expect(chosen).toHaveText(new RegExp(`^08:05 · .*${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}$`));
  await dialog.getByRole("button", { name: "Huỷ" }).click();
});

test("samples: the part of the day that sold better is named for the account to post for, and only where its videos show one", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/samples/?account=MEVABE.REVIEW");
  const hint = page.locator("details").filter({ hasText: "Buổi đăng từng bán tốt" });
  await expect(hint.locator("summary")).toContainText("Tối, 18–24 giờ");
  // One closed line, so that the samples below it stay on the first screen.
  await expect(hint).not.toHaveAttribute("open", "");
  await hint.locator("summary").press("Enter");
  await expect(hint.getByText(/^Mẹ và Bé .*: 1\d video đăng buổi này .* gấp \d(,\d)? lần mức giữa của 1\d video đăng buổi khác\./)).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include("details").analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);
  await hint.getByRole("link").click();
  await expect(page).toHaveURL(/\/analytics\/?\?tab=commerce&account=MEVABE\.REVIEW/);
  // Four old videos prove nothing. The earnings come from the same order data, so it is loaded once they show.
  await open("/samples/?account=SARAH.REIGN");
  await expect(page.getByText(/đơn · hoa hồng đã quyết toán/).first()).toBeVisible();
  await expect(hint).toHaveCount(0);
});

test("samples: a LIVE meets the criteria at once, for several samples together, and can be undone", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/samples/?account=TECH.DAILY");
  await page.getByRole("button", { name: "Trả bằng LIVE" }).click();
  const dialog = page.getByRole("dialog", { name: "Trả mẫu bằng LIVE" });
  await expect(dialog.getByLabel("Tài khoản LIVE")).toHaveValue("TECH.DAILY");
  await dialog.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Chọn ít nhất một mẫu.");
  await expect(dialog.locator("[aria-invalid=true]")).toBeFocused();
  // What each product has already earned helps choose what goes into the basket.
  await expect(dialog.locator("label small").filter({ hasText: /· hoa hồng [\d,]+ (N|Tr|Tỷ) \(gồm đang chờ\)$/ }).first()).toBeVisible();
  await dialog.getByRole("checkbox", { name: /^Đèn ngủ cảm ứng/ }).check();
  await dialog.getByRole("checkbox", { name: /^Sách tô màu cho bé/ }).check();
  const { violations } = await new AxeBuilder({ page }).include("[role=dialog]").analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);
  await dialog.getByRole("button", { name: "Lưu 2 mẫu" }).click();
  await expect(dialog).toHaveCount(0);

  const message = page.getByRole("status").filter({ hasText: "2 mẫu: đã đáp ứng tiêu chí qua LIVE." });
  await expect(message).toBeVisible();
  // Straight to the finished ones: no three days to keep anything up.
  const met = page.locator("details").filter({ hasText: /^Đã đáp ứng tiêu chí/ });
  await met.locator("summary").click();
  for (const name of ["Đèn ngủ cảm ứng", "Sách tô màu cho bé"]) {
    const row = met.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText(/LIVE \d{2}:\d{2}/);
    await expect(row.getByRole("progressbar")).toHaveCount(0);
  }
  await message.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(page.getByText("Đã hoàn tác 2 mẫu.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Đánh dấu đã trả Đèn ngủ cảm ứng" })).toBeVisible();
  // Back as it was before, not as a sample that waits for a LIVE.
  await expect(page.getByText("Chờ LIVE")).toHaveCount(0);
});

test("samples: a running LIVE is timed per sample, survives a reload, and saves only what qualified", async () => {
  await open("/samples/?account=TECH.DAILY");
  await page.getByRole("button", { name: "Trả bằng LIVE" }).click();
  const dialog = page.getByRole("dialog", { name: "Trả mẫu bằng LIVE" });
  await dialog.getByRole("button", { name: "Đang LIVE, tính giờ" }).click();
  await dialog.getByRole("checkbox", { name: /^Đèn ngủ cảm ứng/ }).check();
  await dialog.getByRole("checkbox", { name: /^Sách tô màu cho bé/ }).check();
  await dialog.getByRole("button", { name: "Bắt đầu tính giờ 2 mẫu" }).click();
  const live = page.getByRole("region", { name: /^Đang LIVE/ });
  await expect(live.getByText("0/2 mẫu đã đáp ứng tiêu chí.", { exact: false })).toBeVisible();
  // Unpinned reads as the step to take, pinned as a state: two different names, not one word in two colours.
  await live.getByRole("button", { name: "Ghim xong Đèn ngủ cảm ứng" }).click();
  await expect(live.getByRole("button", { name: "Đã ghim Đèn ngủ cảm ứng, bấm để bỏ ghim" })).toHaveText("Đã ghim");
  await expect(live.getByRole("button", { name: "Ghim xong Sách tô màu cho bé" })).toHaveText("Ghim xong");
  expect((await live.getByRole("button", { name: "Ghim xong Sách tô màu cho bé" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Twelve minutes later, back on the page.
  await page.evaluate(() => {
    const key = "affiliate-report.sample-live";
    const session = JSON.parse(localStorage.getItem(key)!);
    const back = 12 * 60_000;
    session.started_at -= back;
    for (const item of Object.values<{ added_at: number; pinned_at: number | null }>(session.items)) {
      item.added_at -= back;
      if (item.pinned_at) item.pinned_at -= back;
    }
    localStorage.setItem(key, JSON.stringify(session));
  });
  await page.reload();
  await expect(live.getByRole("listitem").filter({ hasText: "Đèn ngủ cảm ứng" })).toContainText("Đã đáp ứng tiêu chí");
  await expect(live.getByRole("listitem").filter({ hasText: "Sách tô màu cho bé" })).toContainText("Đủ 10 phút, còn thiếu ghim");
  // Ten minutes change the whole row, and are said aloud even while the pin is missing.
  await expect(live.locator("li[data-full]")).toHaveCount(2);
  await expect(live.getByRole("status")).toContainText("còn thiếu ghim: Sách tô màu cho bé");
  const { violations } = await new AxeBuilder({ page }).include("section[aria-labelledby=live-heading]").analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);

  await live.getByRole("button", { name: "Kết thúc LIVE" }).click();
  const end = page.getByRole("dialog", { name: "Kết thúc LIVE" });
  // The LIVE was over after nine minutes: nothing qualified after all.
  await end.getByLabel("LIVE đã chạy (phút)").fill("9");
  await expect(end.getByRole("button", { name: "Kết thúc", exact: true })).toBeVisible();
  await end.getByLabel("LIVE đã chạy (phút)").fill("12");
  await expect(end.getByText("Sách tô màu cho bé: chưa ghim")).toBeVisible();
  await end.getByRole("button", { name: "Lưu 1 mẫu" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Đèn ngủ cảm ứng: đã đáp ứng tiêu chí qua LIVE." })).toBeVisible();
  await expect(live).toHaveCount(0);
  // Ended by mistake: the samples are open again and the LIVE runs on, its minutes and pins kept.
  await page.getByRole("button", { name: "Hoàn tác", exact: true }).click();
  await expect(live.getByRole("listitem").filter({ hasText: "Đèn ngủ cảm ứng" })).toContainText("Đã đáp ứng tiêu chí");
  await expect(live.getByRole("listitem").filter({ hasText: "Sách tô màu cho bé" })).toContainText("Đủ 10 phút, còn thiếu ghim");
  // The pin taken off and put back keeps its time: the sample still met the criteria at ten minutes, not now.
  const pinned = () => page.evaluate(() => Object.values<{ pinned_at: number | null }>(JSON.parse(localStorage.getItem("affiliate-report.sample-live")!).items).find((item) => item.pinned_at)?.pinned_at);
  const before = await pinned();
  await live.getByRole("button", { name: "Đã ghim Đèn ngủ cảm ứng" }).click();
  await live.getByRole("button", { name: "Ghim xong Đèn ngủ cảm ứng" }).click();
  expect(await pinned()).toBe(before);
  await live.getByRole("button", { name: "Kết thúc LIVE" }).click();
  await end.getByRole("button", { name: "Lưu 1 mẫu" }).click();
  await expect(live).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Đánh dấu đã trả Sách tô màu cho bé" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Đánh dấu đã trả Đèn ngủ cảm ứng" })).toHaveCount(0);
});

test("samples: a timed LIVE of an account that is gone can still be discarded, after a second press", async () => {
  await open("/samples/");
  await page.evaluate(() => localStorage.setItem("affiliate-report.sample-live", JSON.stringify({ account: "GONE", started_at: Date.now() - 60_000, items: {} })));
  await page.reload();
  const live = page.getByRole("region", { name: "Đang LIVE" });
  await live.getByRole("button", { name: "Kết thúc LIVE" }).click();
  const end = page.getByRole("dialog", { name: "Kết thúc LIVE" });
  await end.getByRole("button", { name: "Bỏ phiên" }).click();
  await expect(end.getByRole("button", { name: "Giữ lại" })).toBeFocused();
  await end.getByRole("button", { name: "Bỏ hẳn" }).click();
  await expect(live).toHaveCount(0);
  await page.getByRole("button", { name: "Trả bằng LIVE" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Đang LIVE, tính giờ" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("samples: the screen stays on for as long as a LIVE is timed here", async () => {
  await open("/samples/");
  await page.evaluate(() => {
    // Stands in for the screen wake lock: every lock asked for, so the test can drop one as a hidden page does.
    const locks: { released: boolean }[] = [];
    Object.assign(window, { locks });
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: async () => {
      const lock = { released: false, release: async () => { lock.released = true; } };
      locks.push(lock);
      return lock;
    } } });
    // As another tab starting a LIVE would.
    localStorage.setItem("affiliate-report.sample-live", JSON.stringify({ account: "GONE", started_at: Date.now() - 60_000, items: {} }));
    window.dispatchEvent(new StorageEvent("storage", { key: "affiliate-report.sample-live" }));
  });
  const locks = () => page.evaluate(() => (window as unknown as { locks: { released: boolean }[] }).locks.map((lock) => lock.released));
  const shown = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(locks).toEqual([false]);
  await shown();
  expect(await locks()).toEqual([false]);
  await page.evaluate(() => { (window as unknown as { locks: { released: boolean }[] }).locks[0].released = true; });
  await shown();
  await expect.poll(locks).toEqual([true, false]);
  await page.getByRole("button", { name: "Kết thúc LIVE" }).click();
  const end = page.getByRole("dialog", { name: "Kết thúc LIVE" });
  await end.getByRole("button", { name: "Bỏ phiên" }).click();
  await end.getByRole("button", { name: "Bỏ hẳn" }).click();
  await expect.poll(locks).toEqual([true, true]);
  // A LIVE forgotten for hours is still shown, without holding the screen: the lock ends at the limit.
  const startedAgo = (ms: number) => page.evaluate((ago) => {
    localStorage.setItem("affiliate-report.sample-live", JSON.stringify({ account: "GONE", started_at: Date.now() - ago, items: {} }));
    window.dispatchEvent(new StorageEvent("storage", { key: "affiliate-report.sample-live" }));
  }, ms);
  await startedAgo(7 * 3_600_000);
  await expect(page.getByRole("button", { name: "Kết thúc LIVE" })).toBeVisible();
  await shown();
  expect(await locks()).toEqual([true, true]);
  await startedAgo(6 * 3_600_000 - 3_000);
  await expect.poll(locks).toEqual([true, true, false]);
  await expect.poll(locks, { timeout: 8_000 }).toEqual([true, true, true]);
  // The tests after this one start without a LIVE.
  await page.evaluate(() => {
    localStorage.removeItem("affiliate-report.sample-live");
    window.dispatchEvent(new StorageEvent("storage", { key: "affiliate-report.sample-live" }));
  });
});

test("samples: a sample meant for a LIVE says so and is picked for one", async () => {
  await open("/samples/?account=MEVABE.REVIEW");
  await page.getByRole("button", { name: "Sửa Nồi chiên không dầu 6L" }).click();
  const edit = page.getByRole("dialog", { name: "Sửa hàng mẫu" });
  await edit.getByRole("button", { name: "Livestream" }).click();
  await edit.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: "Nồi chiên không dầu 6L" }).filter({ hasText: "Hạn" })).toContainText("Chờ LIVE");
  await page.getByRole("button", { name: "Trả bằng LIVE" }).click();
  await expect(page.getByRole("dialog").getByRole("checkbox", { name: /^Nồi chiên không dầu 6L/ })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Đánh dấu đã trả Nồi chiên không dầu 6L" }).last().click();
  const post = page.getByRole("dialog", { name: "Đánh dấu đã trả mẫu" });
  await expect(post.getByRole("button", { name: "Livestream" })).toHaveAttribute("aria-pressed", "true");
  await expect(post.getByLabel(/^Link video/)).toHaveCount(0);
  await post.getByRole("button", { name: "Huỷ" }).click();
});

test("samples: a video that already sold the product of an open sample is offered as its return", async () => {
  await open("/samples/?account=SARAH.REIGN");
  const offer = page.getByRole("button", { name: /^Ghi nhận video đã trả/ }).first();
  await expect(offer).toBeVisible();
  const product = (await offer.getAttribute("aria-label"))!.replace("Ghi nhận video đã trả ", "");
  const said = await page.getByRole("listitem").filter({ has: page.getByRole("button", { name: `Ghi nhận video đã trả ${product}`, exact: true }) }).getByText(/^Có vẻ đã trả/).innerText();
  await offer.click();
  const dialog = page.getByRole("dialog", { name: "Đánh dấu đã trả mẫu" });
  await expect(dialog.getByLabel(/^Link video/)).toHaveValue(/^https:\/\/www\.tiktok\.com\/@_\/video\/\d{19}$/);
  // The time comes from the same video; nothing is saved before the user agrees.
  const [, time, day] = /video đăng (\d{2}:\d{2}) · (\d{2}\/\d{2})/.exec(said)!;
  await expect(dialog.getByText(new RegExp(`^${time} · .*${day}/`))).toBeVisible();
  await dialog.getByRole("button", { name: "Lưu giờ đăng" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${product}: ` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Ghi nhận video đã trả ${product}` })).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Hoàn tác" }).click();
  await expect(page.getByRole("button", { name: `Ghi nhận video đã trả ${product}` })).toBeVisible();
});

test("samples: a LIVE that already sold the product of an open sample is offered as its return, with the time of that order", async () => {
  await open("/samples/?account=MEVABE.REVIEW");
  const product = "Đèn ngủ cảm ứng";
  const offer = page.getByRole("button", { name: `Ghi nhận LIVE đã trả ${product}`, exact: true });
  await expect(offer).toBeVisible();
  const said = await page.getByRole("listitem").filter({ has: offer }).getByText(/^Có vẻ đã trả/).innerText();
  const [, time, day] = /LIVE có đơn đầu lúc (\d{2}:\d{2}) · (\d{2}\/\d{2}), đã có \d+ đơn/.exec(said)!;
  await offer.click();
  const dialog = page.getByRole("dialog", { name: "Đánh dấu đã trả mẫu" });
  const chosen = dialog.locator("strong[aria-live]");
  const source = dialog.getByText(/^Giờ lấy từ đơn đầu của sản phẩm trong buổi LIVE/);
  await expect(dialog.getByRole("button", { name: "Livestream" })).toHaveAttribute("aria-pressed", "true");
  await expect(chosen).toHaveText(new RegExp(`^${time} · .*${day}/`));
  await expect(source).toBeVisible();
  // The time belongs to the LIVE: a video starts from now, as it does without the offer.
  await dialog.getByRole("button", { name: "Video", exact: true }).click();
  await expect(chosen).not.toHaveText(new RegExp(` · .*${day}/`));
  await expect(source).toHaveCount(0);
  await dialog.getByRole("button", { name: "Livestream" }).click();
  await expect(chosen).toHaveText(new RegExp(`^${time} · .*${day}/`));
  await dialog.getByRole("button", { name: "Lưu đã đáp ứng tiêu chí" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${product}: ` })).toBeVisible();
  await expect(offer).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Hoàn tác" }).click();
  await expect(offer).toBeVisible();
});

test("samples: every step pressed by mistake can be taken back from its message", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/samples/?account=TECH.DAILY");
  const name = "Đèn bàn thử hoàn tác";
  const undo = page.getByRole("status").getByRole("button", { name: "Hoàn tác" });
  const undone = page.getByRole("status").filter({ hasText: `Đã hoàn tác ${name}.` });
  const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: `Sửa ${name}`, exact: true }) });
  const add = async () => {
    await page.getByRole("button", { name: "Thêm hàng mẫu" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Thêm hàng mẫu" });
    await dialog.getByLabel(/^Tên sản phẩm/).fill(name);
    await dialog.getByRole("button", { name: /^Nhận hàng hôm nay/ }).click();
    await dialog.getByLabel(/^Ghi chú/).fill("màu xanh");
    await dialog.getByRole("button", { name: "Thêm sản phẩm" }).click();
    await expect(row).toHaveCount(1);
  };

  await add();
  await undo.click();
  await expect(undone).toBeVisible();
  await expect(row).toHaveCount(0);
  await add();

  // Edited: the old note is back.
  await page.getByRole("button", { name: `Sửa ${name}`, exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Sửa hàng mẫu" });
  await edit.getByLabel(/^Ghi chú/).fill("nhầm");
  await edit.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(row).toContainText("nhầm");
  await undo.click();
  await expect(row).toContainText("màu xanh");

  // Returned, then moved back from the row's own dialog, then that is taken back too.
  await row.getByRole("button", { name: `Đánh dấu đã trả ${name}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Lưu giờ đăng" }).click();
  await page.getByRole("button", { name: `Sửa giờ trả của ${name}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Chuyển về chưa trả" }).click();
  await expect(row.getByRole("button", { name: `Đánh dấu đã trả ${name}` })).toBeVisible();
  // The message, with its button, stays in view however far down the list the row was.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(undo).toBeInViewport();
  await undo.click();
  await expect(page.getByRole("button", { name: `Sửa giờ trả của ${name}` })).toBeVisible();

  // Deleted: back as it was, still returned.
  await page.getByRole("button", { name: `Sửa ${name}`, exact: true }).click();
  await edit.getByRole("button", { name: "Xoá", exact: true }).click();
  await edit.getByRole("button", { name: "Xoá hẳn" }).click();
  await expect(row).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);
  await undo.click();
  await expect(undone).toBeVisible();
  await expect(page.getByRole("button", { name: `Sửa giờ trả của ${name}` })).toBeVisible();
  await expect(row).toContainText("màu xanh");
  await page.getByRole("button", { name: "Đóng thông báo" }).click();
  await expect(undone).toHaveCount(0);
  await expect(page.locator("#samples-heading")).toBeFocused();

  // Leaves the shared data as it was.
  await page.getByRole("button", { name: `Sửa ${name}`, exact: true }).click();
  await edit.getByRole("button", { name: "Xoá", exact: true }).click();
  await edit.getByRole("button", { name: "Xoá hẳn" }).click();
  await expect(row).toHaveCount(0);
});

test("samples: the first sample is on the first phone screen, above the bottom navigation", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/samples/");
  const name = page.getByRole("button", { name: /^Sửa (?!giờ)/ }).first().locator("xpath=ancestor::li").locator("p").first();
  await expect(name).toBeVisible();
  // The first paint can still use the system's fallback font, which is wider on some systems and wraps more lines.
  await page.evaluate(() => document.fonts.ready);
  const first = (await name.boundingBox())!;
  const bar = (await page.getByRole("navigation", { name: "Điều hướng nhanh mobile" }).boundingBox())!;
  const above = await name.evaluate((node) => {
    const parts: string[] = [];
    for (let at: Element | null = node; at && at.tagName !== "MAIN"; at = at.parentElement) {
      for (let block = at.previousElementSibling; block; block = block.previousElementSibling) parts.unshift(`${Math.round(block.getBoundingClientRect().height)}px ${block.textContent?.slice(0, 60)}`);
    }
    return parts.join("\n");
  });
  expect(first.y + first.height, above).toBeLessThanOrEqual(bar.y);
  // The filters are one row to swipe, and every one can still be brought into view and pressed.
  const chips = page.getByRole("group", { name: "Lọc theo hạn chót" }).getByRole("button");
  const tops = await chips.evaluateAll((all) => [...new Set(all.map((chip) => Math.round(chip.getBoundingClientRect().top)))]);
  expect(tops).toHaveLength(1);
  expect((await chips.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chips.last().click();
  await expect(chips.last()).toHaveAttribute("aria-pressed", "true");
  await chips.first().click();
});

test("samples: a posted video with a full link shows what it earned", async () => {
  await open("/samples/");
  await expect(page.getByText(/^\d+ đơn · hoa hồng đã quyết toán [\d.]+\s₫, đang chờ [\d.]+\s₫$/).first()).toBeVisible();
});

test("samples: a pasted product is checked against its own history, and removing it keeps the other lines", async () => {
  const empty = "Máy hút bụi e2e";
  const sells = "Kem chống nắng SPF50+";
  await open("/samples/?new=1");
  const dialog = page.getByRole("dialog", { name: "Thêm hàng mẫu" });
  const names = dialog.getByLabel("Tên sản phẩm");
  const account = dialog.getByLabel("Tài khoản TikTok");
  const save = async (count: number) => {
    await account.selectOption("TECH.DAILY");
    await dialog.getByRole("button", { name: /^Nhận hàng hôm nay/ }).click();
    await dialog.getByRole("button", { name: count > 1 ? `Thêm ${count} sản phẩm` : "Thêm sản phẩm" }).click();
    await expect(dialog).toHaveCount(0);
  };
  // Two samples of a product nothing sells, returned with videos of 45 days ago: the id of a video holds its time.
  await names.fill(`${empty}\n${empty}`);
  await save(2);
  const posted = BigInt(Math.floor(Date.now() / 1000) - 45 * 86_400) << BigInt(32);
  for (const n of [1, 2]) {
    await page.getByRole("button", { name: `Đánh dấu đã trả ${empty}` }).first().click();
    const returning = page.getByRole("dialog", { name: "Đánh dấu đã trả mẫu" });
    await returning.getByLabel("Link video").fill(`https://www.tiktok.com/@_/video/${posted + BigInt(n)}`);
    await returning.getByRole("button", { name: "Lưu giờ đăng" }).click();
    await expect(returning).toHaveCount(0);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Thêm hàng mẫu" }).first().click();
  const list = dialog.getByRole("list", { name: "Lịch sử bán của các sản phẩm vừa dán" });
  const lines = list.getByRole("listitem");
  // Ten names at most; the rest are only counted.
  await names.fill(Array.from({ length: 12 }, (_, n) => `Tên lạ ${n + 1}`).join("\n"));
  await expect(lines).toHaveCount(11);
  await expect(lines.last()).toHaveText("và 2 sản phẩm khác");
  const fine = "Đã xem lịch sử, không có sản phẩm nào cần cân nhắc.";
  await expect(dialog.getByRole("status")).toHaveText(fine);
  await names.fill(`  ${sells.toUpperCase()}  \n${empty}\n Tên   lạ e2e`);
  // Said of the old names: it must not stay while the new ones are unchecked.
  expect(await dialog.getByRole("status").textContent()).not.toBe(fine);
  await expect(lines).toHaveCount(3);
  // Only a doubtful product offers to be removed.
  await expect(list.getByRole("button")).toHaveCount(1);
  // The doubtful one is first, whatever the order pasted.
  await expect(lines.first()).toContainText("2 mẫu đã trả từ 30 ngày trước trở lên, chưa thấy đơn nào.");
  await expect(lines.nth(1)).toContainText(/Từng bán [\d.]+ đơn, hoa hồng [\d.]+\s₫, đơn gần nhất \d\d\/\d\d(\/\d{4})?\./);
  await expect(lines.nth(2)).toContainText("Chưa có đơn nào trùng tên trong tệp đã nhập.");
  await expect(dialog.getByRole("status")).toHaveText("1 sản phẩm nên cân nhắc, xem dưới ô tên.");
  await expect(dialog.getByRole("button", { name: "Thêm 3 sản phẩm" })).toBeInViewport({ ratio: 1 });
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
  await list.getByRole("button", { name: `Bỏ khỏi danh sách: ${empty}` }).click();
  await expect(names).toHaveValue(`  ${sells.toUpperCase()}  \n Tên   lạ e2e`);
  await expect(lines).toHaveCount(2);
  // The button left with its line; the focus is on something a screen reader can name.
  await expect(dialog.getByRole("group", { name: "Đối chiếu lịch sử bán" })).toBeFocused();
  await save(2);
  await expect(page.getByText("Đã thêm 2 hàng mẫu.")).toBeVisible();

  // Leaves the shared samples as they were.
  for (const name of [empty, empty, sells.toUpperCase(), "Tên lạ e2e"]) {
    await open("/samples/");
    await page.getByRole("group", { name: "Lọc theo hạn chót" }).getByRole("button", { name: name === empty ? /^Đã trả/ : /^Chưa trả/ }).click();
    await page.getByRole("button", { name: `Sửa ${name}`, exact: true }).first().click();
    const edit = page.getByRole("dialog", { name: "Sửa hàng mẫu" });
    await edit.getByRole("button", { name: "Xoá", exact: true }).click();
    await edit.getByRole("button", { name: "Xoá hẳn" }).click();
    await expect(edit).toHaveCount(0);
  }
});

test("samples: saving does not wait for the sales history", async ({ browser }) => {
  const name = "Lưu khi đang tải e2e";
  // Signed in with nothing cached, and the order data never arrives: the check of the pasted name stays loading.
  const context = await browser.newContext({ storageState: await page.context().storageState({ indexedDB: true }), serviceWorkers: "block", timezoneId: "Asia/Ho_Chi_Minh" });
  try {
    const fresh = await context.newPage();
    await fresh.route(/https:\/\/.*(?:googleapis\.com|firebaseapp\.com|githubusercontent\.com)/, (route) => route.abort());
    await fresh.addInitScript(() => {
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (database: string, version?: number) => open(database.startsWith("firestore") ? `${database}-unloaded` : database, version);
    });
    let held = 0;
    await fresh.route(/:8088\/.*\/Listen\/channel/, async (route) => {
      if (route.request().postData()?.includes("chunks")) held += 1;
      else await route.continue();
    });
    await fresh.goto("/samples/?new=1");
    const dialog = fresh.getByRole("dialog", { name: "Thêm hàng mẫu" });
    await dialog.getByLabel("Tên sản phẩm").fill(name);
    await dialog.getByLabel("Tài khoản TikTok").selectOption("TECH.DAILY");
    await dialog.getByRole("button", { name: /^Nhận hàng hôm nay/ }).click();
    await expect.poll(() => held).toBeGreaterThan(0);
    await expect(dialog.getByRole("list", { name: "Lịch sử bán của các sản phẩm vừa dán" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Thêm sản phẩm" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(fresh.getByText("Đã thêm 1 hàng mẫu.")).toBeVisible();
  } finally {
    await context.close();
  }

  // Leaves the shared samples as they were.
  await open("/samples/");
  await page.getByRole("button", { name: `Sửa ${name}`, exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Sửa hàng mẫu" });
  await edit.getByRole("button", { name: "Xoá", exact: true }).click();
  await edit.getByRole("button", { name: "Xoá hẳn" }).click();
  await expect(edit).toHaveCount(0);
});

test("samples: the number of samples due on a day never covers the day", async () => {
  await open("/samples/");
  for (const [width, height] of [[320, 700], [360, 800], [412, 900], [1366, 768]]) for (const zoom of [1, 1.3, 2]) {
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: "Thêm hàng mẫu" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator("[data-day] [data-count]").first()).toBeAttached();
    const covered = await dialog.evaluate((root, zoom) => {
      const all = [...root.querySelectorAll<HTMLElement>("*")], sizes = all.map((node) => parseFloat(getComputedStyle(node).fontSize));
      // Android scales every font size and no box.
      if (zoom !== 1) all.forEach((node, index) => { node.style.fontSize = `${sizes[index] * zoom}px`; });
      // Reduced motion gives every property a short transition, the count's ::before included, which still shows the old size.
      document.getAnimations().filter((item) => item instanceof CSSTransition).forEach((item) => item.finish());
      const faults: string[] = [], range = document.createRange();
      for (const count of ["3", "12"]) for (const badge of root.querySelectorAll<HTMLElement>("[data-day] [data-count]")) {
        badge.dataset.count = count;
        const day = badge.closest("[data-day]")!;
        range.selectNodeContents(day.firstElementChild!);
        const number = range.getBoundingClientRect(), box = badge.getBoundingClientRect(), cell = day.getBoundingClientRect();
        // The digits fill about three quarters of the font size, not the whole line.
        const middle = (number.top + number.bottom) / 2, half = parseFloat(getComputedStyle(day.firstElementChild!).fontSize) * 0.37;
        if (box.left < number.right && number.left < box.right && box.top < middle + half && middle - half < box.bottom) faults.push(`${count} over day ${day.textContent}`);
        if (box.left < cell.left - 1 || box.right > cell.right + 1 || box.top < cell.top - 1 || box.bottom > cell.bottom + 1) faults.push(`${count} outside day ${day.textContent}`);
      }
      return faults;
    }, zoom);
    expect(covered, `${width} px, text x${zoom}`).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

test("samples: a new sample's deadline calendar is whole above the buttons on a laptop screen", async () => {
  await open("/samples/");
  await page.getByRole("button", { name: "Thêm hàng mẫu" }).click();
  const dialog = page.getByRole("dialog");
  const lastDay = (await dialog.locator("[data-day]").last().boundingBox())!;
  const footer = (await dialog.getByRole("button", { name: "Thêm sản phẩm" }).boundingBox())!;
  expect(lastDay.y + lastDay.height).toBeLessThanOrEqual(footer.y);
  // The month arrows stay square, each arrow in its middle.
  const arrow = dialog.getByRole("button", { name: "Tháng trước" });
  const outer = (await arrow.boundingBox())!;
  const icon = (await arrow.locator("svg").boundingBox())!;
  expect(outer.height).toBe(32);
  expect(Math.abs(icon.x + icon.width / 2 - (outer.x + outer.width / 2))).toBeLessThanOrEqual(0.5);
  expect(Math.abs(icon.y + icon.height / 2 - (outer.y + outer.height / 2))).toBeLessThanOrEqual(0.5);
  await page.keyboard.press("Escape");
});

test("samples: the browser downloads the open deadlines as one calendar file", async () => {
  await open("/samples/");
  const reminder = page.getByRole("button", { name: "Tải lịch nhắc (.ics)" });
  // Set up once: it comes after the samples themselves.
  const [today, setup] = [await page.getByRole("button", { name: /^Sửa (?!giờ)/ }).last().boundingBox(), await reminder.boundingBox()];
  expect(setup!.y).toBeGreaterThan(today!.y);
  const downloading = page.waitForEvent("download");
  await reminder.click();
  expect((await downloading).suggestedFilename()).toBe("han-hang-mau.ics");
  // The phone switch belongs to the Android app only.
  await expect(page.getByRole("switch")).toHaveCount(0);
});

test("hidden amounts: no page shows, names or labels one, and the switch brings them back", async () => {
  // A digit before the currency sign, or a chart tick such as "1,4 Tr".
  const AMOUNT = /\d\s?₫|\d\s(?:Tr|N|Tỷ)(?![\p{L}])/u;
  const leaks = async () => {
    const texts = await page.locator("body").evaluate((body) => {
      const attributes = [...body.querySelectorAll("*")].flatMap((element) => ["aria-label", "aria-valuetext", "title", "placeholder"].map((name) => element.getAttribute(name) ?? ""));
      const inputs = [...body.querySelectorAll<HTMLInputElement>("input[inputmode=numeric]")].map((input) => (input.value ? `${input.value} ₫` : ""));
      const words = [...body.querySelectorAll("*")].filter((element) => !["SCRIPT", "STYLE"].includes(element.tagName) && !element.children.length).map((element) => element.textContent ?? "");
      return [...attributes, ...inputs, ...words, document.body.innerText];
    });
    return texts.filter((text) => AMOUNT.test(text)).map((text) => text.slice(0, 200));
  };
  await open("/");
  expect(await leaks()).not.toEqual([]);
  const hide = page.getByRole("button", { name: "Ẩn số tiền" });
  await hide.click();
  await expect(hide).toHaveAttribute("aria-pressed", "true");
  try {
    expect(await leaks()).toEqual([]);
    await page.locator(".recharts-wrapper").first().hover();
    await expect(page.locator(".recharts-tooltip-wrapper").first()).toContainText("••• ₫");
    expect(await leaks()).toEqual([]);
    for (const path of ["/orders/", "/race/", "/imports/", "/targets/", "/samples/", ...["finance", "accounts", "commerce", "hours", "settlement", "quality"].map((tab) => `/analytics/?tab=${tab}`)]) {
      await open(path);
      expect(await leaks(), path).toEqual([]);
    }
    // The lifetime steps are public, so a bar or a count of passed steps gives the total away.
    await open("/race/");
    await expect(page.locator("#cot-moc").getByRole("progressbar")).toHaveCount(0);
    await expect(page.locator("#cot-moc li, #cot-moc summary")).toHaveCount(0);
    await open(`/analytics/?tab=commerce&${sixtyDays()}`);
    await page.getByRole("link", { name: /^Xem chi tiết/ }).first().click();
    await expect(page.getByRole("dialog").locator("dl")).toContainText("••• ₫");
    expect(await leaks(), "product sheet").toEqual([]);
    // Nobody saves or removes a KPI that cannot be read.
    await open("/targets/");
    await expect(page.getByLabel(/^KPI ngày Mẹ và Bé/)).toBeDisabled();
    await expect(page.getByRole("button", { name: /Dùng tổng/ })).toHaveCount(0);
  } finally {
    await open("/");
    await hide.click();
  }
  expect(await leaks()).not.toEqual([]);
});

test("chart: the first tap on a day shows its numbers, the second one opens its orders", async ({ browser }) => {
  const context = await browser.newContext({ storageState: await page.context().storageState({ indexedDB: true }), serviceWorkers: "block", hasTouch: true, viewport: { width: 1024, height: 1100 }, reducedMotion: "reduce", timezoneId: "Asia/Ho_Chi_Minh" });
  try {
    const tablet = await context.newPage();
    // Two days to tap: on the 1st, this month has one.
    await tablet.goto(new URL(`/?${sixtyDays()}`, page.url()).href);
    const chart = tablet.locator(".recharts-wrapper").first();
    await chart.scrollIntoViewIfNeeded();
    const box = (await chart.boundingBox())!;
    const tap = (across: number) => tablet.touchscreen.tap(box.x + box.width * across, box.y + box.height * 0.4);
    const tooltip = chart.locator(".recharts-tooltip-wrapper");
    await tap(0.5);
    await expect(tooltip).toContainText("Bấm để xem đơn");
    const first = await tooltip.innerText();
    // Another day: its own numbers, not the orders of the day before.
    await tap(0.7);
    await expect(tooltip).not.toHaveText(first, { useInnerText: true });
    await expect(tooltip).toContainText("Bấm để xem đơn");
    const [, day, month] = (await tooltip.innerText()).match(/(\d{2})\/(\d{2})/)!;
    await expect(tablet).toHaveURL(/\/(\?|$)/);
    await tap(0.7);
    await expect(tablet).toHaveURL(new RegExp(`/orders/?\\?.*start=\\d{4}-${month}-${day}`));
  } finally {
    await context.close();
  }
});

test("chart: a day takes a note on both pages, and the period before is drawn behind this one", async () => {
  const day = (ago: number) => new Date(Date.now() + 7 * 3_600_000 - ago * 86_400_000).toISOString().slice(0, 10);
  // Thirty days with the note on the first one: at this width rounding puts that day a hair left of the axis.
  const first = day(29);
  const scope = `?start=${first}&end=${day(0)}&account=MEVABE.REVIEW`;
  await open(`/${scope}`);
  const legend = page.getByRole("group", { name: "Chú giải biểu đồ" });
  await expect(legend.getByText("Kỳ trước", { exact: true })).toBeVisible();
  await page.locator(".recharts-wrapper").first().hover();
  const tooltip = page.locator(".recharts-tooltip-wrapper").first();
  await expect(tooltip).toContainText(/Kỳ trước \(\d{2}\/\d{2}\) : [\d.]+\s₫/);
  // The line, its tooltip and its table column follow the chosen figure.
  await page.getByRole("tab", { name: /^Số đơn/ }).click();
  await page.locator(".recharts-wrapper").first().hover();
  await expect(tooltip).toContainText(/Kỳ trước \(\d{2}\/\d{2}\) : [\d.]+ đơn/);
  await expect(page.getByRole("columnheader", { name: "Số đơn kỳ trước" })).toHaveCount(1);
  await expect(legend.getByText("Ghi chú", { exact: true })).toHaveCount(0);

  const add = page.getByRole("button", { name: "Thêm ghi chú", exact: true });
  await add.click();
  const dialog = page.getByRole("dialog", { name: "Thêm ghi chú" });
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByLabel("Ngày", { exact: true }).fill(first);
  await dialog.getByRole("button", { name: "Lưu ghi chú" }).click();
  await expect(dialog.getByText("Nhập nội dung ghi chú.")).toBeVisible();
  await dialog.getByLabel("Nội dung", { exact: true }).fill("Chạy quảng cáo");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
  const line = `${first.slice(8)}/${first.slice(5, 7)} · Chạy quảng cáo`;
  const notes = page.getByRole("list", { name: "Ghi chú trên biểu đồ" });
  await expect(notes.getByRole("listitem")).toHaveText([line]);
  await expect(page.locator(`.recharts-wrapper [data-note="${first}"]`)).toHaveCount(1);
  await expect(legend.getByText("Ghi chú", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // The same day again says what a save replaces; editing keeps the day and gives the focus back to its button.
  await add.click();
  await dialog.getByLabel("Ngày", { exact: true }).fill(first);
  await expect(dialog.getByText('Ngày này đã có ghi chú "Chạy quảng cáo".')).toBeVisible();
  await dialog.getByRole("button", { name: "Huỷ" }).click();
  const edit = notes.getByRole("button", { name: /^Sửa ghi chú ngày/ });
  await edit.click();
  await page.getByRole("dialog", { name: /^Sửa ghi chú ngày/ }).getByLabel("Nội dung", { exact: true }).fill("Phiên live");
  await page.keyboard.press("Enter");
  await expect(notes.getByRole("listitem")).toHaveText([line.replace("Chạy quảng cáo", "Phiên live")]);
  await expect(edit).toBeFocused();
  await edit.click();
  await page.getByRole("dialog").getByLabel("Nội dung", { exact: true }).fill("Chạy quảng cáo");
  await page.keyboard.press("Enter");
  await expect(notes.getByRole("listitem")).toHaveText([line]);

  // Another account and another page show the same note.
  await open(`/analytics/${scope.replace("MEVABE.REVIEW", "SARAH.REIGN")}`);
  await expect(notes.getByRole("listitem")).toHaveText([line]);
  await notes.getByRole("button", { name: /^Xoá ghi chú ngày/ }).click();
  await expect(notes).toHaveCount(0);
  await expect(page.locator("[data-note]")).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.getByRole("button", { name: "Hoàn tác", exact: true }).click();
  await expect(notes.getByRole("listitem")).toHaveText([line]);
  // The note is back on screen before its write is confirmed, and a delete is ignored until then.
  await expect(notes.getByRole("button", { name: /^Xoá ghi chú ngày/ })).not.toHaveAttribute("aria-busy");
  await notes.getByRole("button", { name: /^Xoá ghi chú ngày/ }).click();
  await expect(notes).toHaveCount(0);
});

/** Firestore gets the writes sent during `check` only afterwards, so whatever saves stays busy (ACK_WAIT_MS at most). */
async function whileSaving(check: () => Promise<void>) {
  const writes = /google\.firestore\.v1\.Firestore\/Write\//;
  const held: Route[] = [];
  await page.route(writes, (route) => { held.push(route); });
  try {
    await check();
  } finally {
    await page.unroute(writes);
    for (const route of held) await route.continue();
  }
}

test("Android Back closes the topmost layer as Escape does, and nothing else", async () => {
  /** What MainActivity asks before it leaves the page. */
  const back = () => page.evaluate(() => window.affiliateReportBack?.());

  await page.setViewportSize({ width: 390, height: 844 });
  await open("/");
  const url = page.url();
  expect(await back()).toBe(false);

  // Between two stacked layers none may hear Escape for a moment: a dialog that is still open keeps Back anyway.
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div id="between-layers" role="dialog" data-state="open"></div>'));
  expect(await back()).toBe(true);
  await page.evaluate(() => document.getElementById("between-layers")!.remove());

  // The filter sheet is this app's own, not a Radix layer.
  const toggle = page.locator(".filter-toggle");
  const filters = page.locator(".filter-body.is-open");
  await toggle.click();
  await expect(filters).toBeVisible();
  await page.keyboard.press("Control+K");
  await expect(page.locator('[role="dialog"][data-state="open"]')).toHaveCount(1);
  expect(await back()).toBe(true);
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await expect(filters).toBeVisible();
  expect(await back()).toBe(true);
  await expect(filters).toHaveCount(0);
  expect(await back()).toBe(false);
  await toggle.click();
  await filters.locator('input[type="date"]').first().focus();
  await page.keyboard.press("Escape");
  await expect(filters).toHaveCount(0);
  await expect(toggle).toBeFocused();
  // On a wide screen the same panel is part of the page, not a layer over it.
  await page.setViewportSize({ width: 1440, height: 900 });
  await toggle.click();
  expect(await back()).toBe(false);
  await expect(filters).toBeVisible();
  await toggle.click();
  await page.setViewportSize({ width: 390, height: 844 });

  const sheet = page.getByRole("dialog", { name: "Thêm mục" });
  await page.locator('button.mobile-nav-link[aria-haspopup="dialog"]').click();
  await expect(sheet).toBeVisible();
  // A second layer above the sheet: only the top one goes.
  await page.keyboard.press("Control+K");
  // Counted by attribute: the sheet leaves the accessibility tree while something lies on top of it.
  const layers = page.locator('[role="dialog"]');
  await expect(layers).toHaveCount(2);
  // The sheet has given up the top: Radix says so with the same render that hands Escape over.
  await expect(layers.first()).toHaveCSS("pointer-events", "none");
  expect(await back()).toBe(true);
  await expect(layers).toHaveCount(1);
  await expect(sheet).toBeVisible();
  expect(await back()).toBe(true);
  await expect(layers).toHaveCount(0);

  const menu = page.getByRole("dialog", { name: "Chia sẻ" });
  await page.getByRole("button", { name: /^Chia sẻ($| ?,)/ }).click();
  await expect(menu).toBeVisible();
  expect(await back()).toBe(true);
  await expect(menu).toHaveCount(0);
  expect(await back()).toBe(false);
  expect(page.url()).toBe(url);

  // Back closes a confirmation; one at work refuses, and Back still counts as taken.
  await page.setViewportSize({ width: 1440, height: 900 });
  await open("/analytics/");
  const trigger = page.getByRole("form", { name: "Phạm vi báo cáo" }).getByRole("button", { name: /Chế độ xem|Back e2e/ });
  const views = page.getByRole("dialog", { name: "Chế độ xem đã lưu" });
  await trigger.click();
  await views.getByLabel("Tên chế độ xem mới").fill("Back e2e");
  await views.getByLabel("Tên chế độ xem mới").press("Enter");
  const askRemove = views.getByRole("button", { name: /^X(óa|oá)/ });
  const remove = page.getByRole("dialog", { name: /^Xóa chế độ xem/ });
  // A native modal dialog, which no script's Escape reaches. The page hears it too: it can ask again.
  await askRemove.click();
  await expect(remove).toBeVisible();
  expect(await back()).toBe(true);
  await expect(remove).toBeHidden();
  await askRemove.click();
  await expect(remove).toBeVisible();
  await whileSaving(async () => {
    await remove.getByRole("button", { name: "Xóa chế độ xem" }).click();
    await expect(remove.getByRole("button", { name: "Huỷ" })).toBeDisabled();
    expect(await back()).toBe(true);
    await expect(remove).toBeVisible();
    // Chromium lets a page refuse only so many close requests in a row.
    for (let press = 0; press < 6; press++) await page.keyboard.press("Escape");
    await expect(remove).toBeVisible();
  });
  await expect(remove).toBeHidden();

  // So does a Radix dialog that is saving.
  await open("/");
  await page.getByRole("button", { name: "Thêm ghi chú", exact: true }).click();
  const note = page.getByRole("dialog", { name: "Thêm ghi chú" });
  await note.getByLabel("Nội dung", { exact: true }).fill("Back e2e");
  await whileSaving(async () => {
    await note.getByRole("button", { name: "Lưu ghi chú" }).click();
    await expect(note.getByRole("button", { name: "Huỷ" })).toBeDisabled();
    expect(await back()).toBe(true);
    await expect(note).toBeVisible();
  });
  await expect(note).toHaveCount(0);
  // Leave the chart without a note, as the tests after this one expect.
  await page.getByRole("list", { name: "Ghi chú trên biểu đồ" }).getByRole("button", { name: /^Xoá ghi chú ngày/ }).click();
  await expect(page.locator("[data-note]")).toHaveCount(0);
});

test("the month recap: one whole month in short panels, by keyboard, without amounts when they are hidden, and as an image", async () => {
  await open("/");
  const share = page.getByRole("button", { name: /^Chia sẻ($| ?,)/ });
  // The first week of a month words the same button as an invitation.
  const entry = page.getByRole("dialog", { name: "Chia sẻ" }).getByRole("button", { name: /tổng kết (tháng|năm)/i }).and(page.locator(":not([aria-label])"));
  const openRecap = async () => {
    await share.click();
    await entry.click();
    // In the first week of January the invitation is to the year.
    const recap = page.getByRole("dialog", { name: /^Tổng kết/ });
    await expect(recap).toBeVisible();
    if (await recap.getByRole("heading", { name: /^Năm / }).isVisible()) await recap.getByRole("button", { name: "Tháng", exact: true }).click();
  };
  await openRecap();
  const dialog = page.getByRole("dialog", { name: "Tổng kết tháng" });
  const progress = dialog.getByRole("status").filter({ hasText: /^\d\/\d / });
  await expect(progress).toHaveText(/^1\/[2-6] Hoa hồng thực tế: .*\d\s₫$/);
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);

  await page.keyboard.press("ArrowRight");
  await expect(progress).toHaveText(/^2\//);
  await expect(dialog.getByTestId("recap-commission")).toHaveAttribute("inert", "");
  await page.keyboard.press("ArrowLeft");
  await expect(progress).toHaveText(/^1\//);

  const month = (await dialog.getByRole("heading", { level: 3 }).innerText()).match(/(\d{2})\/(\d{4})/)!;
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Lưu ảnh", exact: true }).click();
  expect((await download).suggestedFilename()).toBe(`tong-ket-thang-${month[2]}-${month[1]}.png`);
  // The choice to hide the account names stays while another month loads.
  await dialog.getByRole("checkbox", { name: "Ẩn tên tài khoản trong ảnh" }).check();
  await dialog.getByRole("button", { name: /^Xem tháng/ }).first().click();
  await expect(dialog.getByRole("heading", { level: 3 })).not.toContainText(month[0]);
  await expect(dialog.getByRole("checkbox", { name: "Ẩn tên tài khoản trong ảnh" })).toBeChecked();
  // Amounts hidden while the recap is open stay hidden when a panel comes back.
  await page.keyboard.press("Control+k");
  await page.getByLabel("Tìm trang, hành động hoặc mã đơn").fill("Ẩn số tiền");
  await page.keyboard.press("Enter");
  await expect(progress).not.toContainText("₫");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(progress).toHaveText(/^1\//);
  expect(await dialog.evaluate((node) => node.textContent)).not.toMatch(/\d\s*₫/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(share).toBeFocused();

  const hide = page.getByRole("button", { name: "Ẩn số tiền" });
  try {
    await expect(hide).toHaveAttribute("aria-pressed", "true");
    await openRecap();
    await expect(progress).toHaveText(/^1\//);
    // Counts and percentages stay; no panel, seen or still to come, holds an amount.
    expect(await dialog.evaluate((node) => node.textContent)).not.toMatch(/\d\s*₫/);
    await page.keyboard.press("Escape");
  } finally {
    await hide.click();
  }
});

test("the year recap: one button away from the month, in short panels and as an image", async ({ browser }) => {
  const fresh = await signedIn(browser);
  try {
    // In the next January the seed's newest orders are in the year that has just ended, whatever day the test runs.
    const year = new Date(Date.now() + 7 * 3_600_000).getUTCFullYear();
    await fresh.clock.setFixedTime(new Date(`${year + 1}-01-03T05:00:00Z`));
    await fresh.goto("/");
    await fresh.getByRole("button", { name: /^Chia sẻ($| ?,)/ }).click();
    await fresh.getByRole("dialog", { name: "Chia sẻ" }).getByRole("button", { name: /^(Xem tổng kết năm|Tổng kết tháng)/ }).click();
    const dialog = fresh.getByRole("dialog", { name: /^Tổng kết/ });
    await dialog.getByRole("button", { name: "Năm", exact: true }).click();
    await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(`Năm ${year}`);
    const progress = dialog.getByRole("status").filter({ hasText: /^\d\/\d / });
    await expect(progress).toHaveText(/^1\/[3-6] Hoa hồng thực tế cả năm: .*\d\s₫$/);
    await expect(dialog.getByTestId("recap-product")).toContainText("Sản phẩm của năm");
    const { violations } = await new AxeBuilder({ page: fresh }).include('[role="dialog"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((violation) => violation.id)).toEqual([]);
    await fresh.keyboard.press("ArrowRight");
    await expect(progress).toHaveText(/^2\//);
    const download = fresh.waitForEvent("download");
    await dialog.getByRole("button", { name: "Lưu ảnh", exact: true }).click();
    expect((await download).suggestedFilename()).toBe(`tong-ket-nam-${year}.png`);
    await dialog.getByRole("button", { name: "Tháng", exact: true }).click();
    await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(`Tháng 12/${year}`);
  } finally {
    await fresh.context().close();
  }
});

test("Android app: the widget gets the page's figures and none after sign-out, and a tap on its samples lines opens Samples", async ({ browser }) => {
  const sent: string[] = [];
  const fresh = await signedIn(browser, async (opened) => {
    await opened.exposeFunction("widgetSent", (payload: string) => { sent.push(payload); });
    await opened.addInitScript(() => {
      // The app's bridge, as after a tap on the widget's samples lines has started it on the login page.
      const app = window as unknown as { asked: string; widgetSent: (payload: string) => void };
      app.asked = location.pathname === "/login/" ? "samples" : "";
      Object.assign(window, {
        AffiliateReportAndroid: {
          updateWidget: (payload: string) => app.widgetSent(payload),
          takeOpenRequest: () => { const page = app.asked; app.asked = ""; return page; },
        },
      });
    });
  });
  const tap = (asked = "samples") => fresh.evaluate((page) => {
    (window as unknown as { asked: string }).asked = page;
    window.dispatchEvent(new Event("affiliate-report-open-request"));
  }, asked);
  const latest = () => JSON.parse(sent.at(-1) || "{}") as { day?: string; dayAmount?: string; monthAmount?: string; samples?: unknown[] };
  const money = /^[1-9][\d.]*\s₫$/;
  try {
    // The tap waited through the sign-in.
    await expect(fresh).toHaveURL(/\/samples\/$/);
    await expect.poll(() => latest().dayAmount ?? "").toMatch(money);
    // The last day with orders: the seed's newest are of today or, just after midnight, of yesterday.
    const vietnamDay = (ago: number) => new Date(Date.now() + 7 * 3_600_000 - ago * 86_400_000).toISOString().slice(0, 10);
    expect([vietnamDay(0), vietnamDay(1)]).toContain(latest().day);
    expect(latest().monthAmount).toMatch(money);
    expect(latest().samples?.length).toBeGreaterThan(0);

    // A tap while the app is open.
    await fresh.getByRole("link", { name: /^Đơn hàng/ }).first().click();
    await expect(fresh).toHaveURL(/\/orders\/$/);
    await tap();
    await expect(fresh).toHaveURL(/\/samples\/$/);
    // The "Nhập tệp" shortcut.
    await tap("imports");
    await expect(fresh).toHaveURL(/\/imports\/$/);
    await expect(fresh.locator(".workspace-frame")).toBeVisible();
    await expect.poll(() => latest().dayAmount ?? "").toMatch(money);

    const hide = fresh.getByRole("button", { name: "Ẩn số tiền" });
    let from = sent.length;
    await hide.click();
    await expect.poll(() => latest().dayAmount ?? "").toMatch(/^•+/);
    // An update of the page just opened may still go out before the click; from the clear on, no figure does.
    const after = sent.slice(from);
    expect(after).toContain("");
    expect(after.slice(after.indexOf("")).filter((payload) => payload && !/^•+/.test((JSON.parse(payload) as { dayAmount: string }).dayAmount))).toEqual([]);
    expect(latest().monthAmount).toMatch(/^•+/);
    await hide.click();
    await expect.poll(() => latest().dayAmount ?? "").toMatch(money);

    from = sent.length;
    await fresh.getByRole("button", { name: "Đăng xuất" }).first().click();
    await expect(fresh).toHaveURL(/\/login\/$/);
    await fresh.waitForTimeout(2_000); // a late update would arrive now
    expect(sent.length).toBeGreaterThan(from);
    expect(sent.slice(from).filter((payload) => payload !== "")).toEqual([]);
  } finally {
    await fresh.context().close();
  }
});

test("samples: a deleted sample that is put back stays in the running LIVE, unless that LIVE has ended", async () => {
  await open("/samples/?account=MEVABE.REVIEW");
  await page.getByRole("button", { name: "Trả bằng LIVE" }).click();
  const dialog = page.getByRole("dialog", { name: "Trả mẫu bằng LIVE" });
  await dialog.getByRole("button", { name: "Đang LIVE, tính giờ" }).click();
  await dialog.getByRole("checkbox", { name: /^Nồi chiên không dầu/ }).check();
  await dialog.getByRole("button", { name: /^Bắt đầu tính giờ/ }).click();
  const live = page.getByRole("region", { name: /^Đang LIVE/ });
  await live.getByRole("button", { name: "Ghim xong Nồi chiên không dầu 6L" }).click();
  const items = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("affiliate-report.sample-live")!)?.items ?? {}));
  await expect.poll(async () => (await items()).filter((item) => (item as { pinned_at: number | null }).pinned_at !== null).length).toBe(1);
  const before = await items();

  const remove = async () => {
    await page.getByRole("button", { name: "Sửa Nồi chiên không dầu 6L" }).click();
    const edit = page.getByRole("dialog");
    await edit.getByRole("button", { name: "Xoá", exact: true }).click();
    await edit.getByRole("button", { name: "Xoá hẳn" }).click();
    await expect(page.getByRole("button", { name: "Sửa Nồi chiên không dầu 6L" })).toHaveCount(0);
  };
  const undo = async () => {
    await page.getByRole("button", { name: "Hoàn tác", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sửa Nồi chiên không dầu 6L" })).toHaveCount(1);
  };
  await remove();
  await undo();
  await expect(live.getByRole("button", { name: "Đã ghim Nồi chiên không dầu 6L" })).toHaveText("Đã ghim");
  expect(new Set((await items()).map((item) => JSON.stringify(item)))).toEqual(new Set(before.map((item) => JSON.stringify(item))));

  await remove();
  // Ended from another tab: a session ended here offers its own undo in place of the delete's.
  await page.evaluate(() => {
    localStorage.removeItem("affiliate-report.sample-live");
    window.dispatchEvent(new StorageEvent("storage", { key: "affiliate-report.sample-live" }));
  });
  await expect(live).toHaveCount(0);
  await undo();
  await expect(live).toHaveCount(0);
  expect(await items()).toEqual([]);
});

test("samples: a sample of an archived account is marked on a narrow screen too", async () => {
  await open("/accounts/");
  await page.getByRole("button", { name: "Lưu trữ Sarah Reign" }).click();
  await expect(page.getByRole("button", { name: "Kích hoạt lại Sarah Reign" })).toBeVisible();
  try {
    await open("/samples/");
    const cards = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Sửa / }) });
    const marked = cards.filter({ hasText: "Sarah Reign" }).first();
    await expect(marked.getByText("Đã lưu trữ", { exact: true })).toBeVisible();
    await expect(cards.filter({ hasText: "Tech Daily" }).first()).not.toContainText("Đã lưu trữ");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), { message: `sideways scroll at ${width}px` }).toBeLessThanOrEqual(0);
      const box = (await marked.getByText("Đã lưu trữ", { exact: true }).boundingBox())!;
      expect(box.x + box.width, `badge inside the screen at ${width}px`).toBeLessThanOrEqual(width);
    }
    await page.getByRole("button", { name: "Trả bằng LIVE" }).click();
    const accountsOnLive = page.getByRole("dialog").getByLabel("Tài khoản LIVE").locator("option");
    await expect(accountsOnLive.filter({ hasText: "Sarah Reign" })).toContainText("Sarah Reign (đã lưu trữ) — SARAH.REIGN");
    await expect(accountsOnLive.filter({ hasText: "Tech Daily" })).not.toContainText("(đã lưu trữ)");
    await page.keyboard.press("Escape");
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open("/accounts/");
    await page.getByRole("button", { name: "Kích hoạt lại Sarah Reign" }).click();
    await expect(page.getByRole("button", { name: "Lưu trữ Sarah Reign" })).toBeVisible();
  }
});

// A background tab whose timers the browser holds back misses the signed-out moment and sees one user replace the other:
// the sign-in library reads IndexedDB when another tab says it changed, so holding that read in the first tab, and saying
// it again once released, gives the same order of events every run.
test("another user signing in from a second tab reloads the first tab into that user's data", async ({ browser }) => {
  execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(__dirname, "seed.mjs"), "second"], { stdio: "inherit" });
  const first = await signedIn(browser);
  const context = first.context();
  try {
    await context.route(/https:\/\/.*(?:googleapis\.com|firebaseapp\.com|githubusercontent\.com)/, (route) => route.abort());
    await first.goto("/samples/");
    await expect(first.getByText("Sarah Reign").first()).toBeVisible();
    await first.evaluate(() => {
      const held = window as unknown as { beforeSwitch: boolean; releaseAuth: () => void };
      const getAll = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function (...args) {
        if (this.name === "firebaseLocalStorage") throw new DOMException("held by the test", "AbortError");
        return getAll.apply(this, args);
      };
      held.releaseAuth = () => {
        IDBObjectStore.prototype.getAll = getAll;
        new BroadcastChannel("firebase:auth:idb").postMessage({});
      };
      held.beforeSwitch = true;
    });

    const second = await context.newPage();
    await second.goto("/orders/");
    await second.locator(".sidebar").getByRole("button", { name: "Đăng xuất", exact: true }).click();
    await expect(second).toHaveURL(/\/login\//);
    await second.getByRole("textbox", { name: "Email", exact: true }).fill("second@example.test");
    await second.getByLabel("Mật khẩu", { exact: true }).fill("correct-horse-1");
    await second.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await expect(second.locator(".workspace-frame")).toBeVisible();

    // Still the first user's page: it has not heard of either step.
    await expect(first).toHaveURL(/\/samples\/$/);
    await first.evaluate(() => (window as unknown as { releaseAuth: () => void }).releaseAuth());
    await expect(first.getByText("Mẫu của người thứ hai").first()).toBeVisible({ timeout: 30_000 });
    expect(await first.evaluate(() => (window as unknown as { beforeSwitch?: boolean }).beforeSwitch), "the first tab reloaded").toBeUndefined();
    await expect(first.locator("body")).not.toContainText(/Sarah Reign|Tech Daily|Nồi chiên/);
    await first.goto("/");
    await expect(first.locator(".workspace-frame")).toBeVisible();
    await expect(first.locator('main [aria-busy="true"]')).toHaveCount(0);
    await expect(first.locator("body")).not.toContainText(/Sarah Reign|Tech Daily|Nồi chiên/);
  } finally {
    await context.close();
  }
});

// The two tests from here on seed the emulator again, so they stay last.
/** The notifications plugin over a phone that only remembers, for the Android app's reminders. */
const fakeAndroidReminders = () => {
  type Item = { id: number; title: string; body: string; schedule: { on?: { hour: number; minute: number } } };
  let held: Item[] = [];
  const without = (gone: Array<{ id: number }>) => held.filter(({ id }) => !gone.some((item) => item.id === id));
  Object.assign(window, {
    liveHeld: () => held.filter(({ id }) => id >= 900_000_000),
    recapHeld: () => held.filter(({ id }) => id === 800_000_000 || id === 800_000_001),
    AffiliateReportAndroid: { runtimeInfo: () => JSON.stringify({ version: "3.7.0", legacyUnmigrated: false }) },
    Capacitor: { Plugins: { LocalNotifications: {
      checkPermissions: async () => ({ display: "granted" }),
      requestPermissions: async () => ({ display: "granted" }),
      createChannel: async () => undefined,
      getPending: async () => ({ notifications: held }),
      checkExactNotificationSetting: async () => ({ exact_alarm: "granted" }),
      cancel: async ({ notifications }: { notifications: Array<{ id: number }> }) => { held = without(notifications); },
      schedule: async ({ notifications }: { notifications: Item[] }) => { held = [...without(notifications), ...notifications]; },
      getDeliveredNotifications: async () => ({ notifications: [] }),
      removeDeliveredNotifications: async () => undefined,
      removeAllDeliveredNotifications: async () => undefined,
      addListener: (_event: string, listener: (event: unknown) => void) => {
        Object.assign(window, { tapNotification: (id: number) => listener({ notification: { id } }) });
        return { remove: () => undefined };
      },
    } } },
  });
};

test("Android app: notifications blocked under the sample switch are said above the list", async ({ browser }) => {
  const fresh = await signedIn(browser, async (opened) => {
    await opened.addInitScript(fakeAndroidReminders);
    await opened.addInitScript(() => {
      window.localStorage.setItem("affiliate-report.sample-reminders", "1");
      const bridge = window as unknown as { Capacitor: { Plugins: { LocalNotifications: { checkPermissions: () => Promise<{ display: string }> } } } };
      bridge.Capacitor.Plugins.LocalNotifications.checkPermissions = async () => ({ display: "denied" });
    });
  });
  try {
    await fresh.goto("/samples/");
    const warning = fresh.getByRole("alert").filter({ hasText: "đang chặn thông báo" });
    await expect(warning).toHaveCount(1);
    const chips = fresh.getByRole("group", { name: "Lọc theo hạn chót" });
    expect((await warning.boundingBox())!.y).toBeLessThan((await chips.boundingBox())!.y);
    // The switch itself stays after the list.
    expect((await fresh.getByRole("switch", { name: "Nhắc trên điện thoại" }).boundingBox())!.y).toBeGreaterThan((await chips.boundingBox())!.y);
  } finally {
    await fresh.context().close();
  }
});

test("Android app: a LIVE reminder reaches the seller's other phone and is switched off on both", async ({ browser }) => {
  const path = `/analytics/?tab=hours&account=SARAH.REIGN&${sixtyDays()}`;
  const phone = async (asked: boolean) => {
    const opened = await signedIn(browser, async (page) => {
      await page.addInitScript(fakeAndroidReminders);
      // A phone that was never asked: Android lets nothing through until the app asks and the user agrees.
      if (!asked) await page.addInitScript(() => {
        const plugin = (window as unknown as { Capacitor: { Plugins: { LocalNotifications: Record<string, () => Promise<{ display: string }>> } } }).Capacitor.Plugins.LocalNotifications;
        let display = "prompt";
        plugin.checkPermissions = async () => ({ display });
        plugin.requestPermissions = async () => ({ display: (display = "granted") });
      });
    });
    await opened.goto(path);
    const box = opened.getByRole("group", { name: "Nhắc giờ LIVE" });
    return {
      opened,
      box,
      toggle: box.getByRole("switch", { name: "Nhắc LIVE trước khung này 15 phút" }),
      held: () => opened.evaluate(() => (window as unknown as { liveHeld: () => Array<{ schedule: { on?: { hour: number; minute: number } } }> }).liveHeld().map((item) => item.schedule.on)),
    };
  };
  const first = await phone(true);
  const second = await phone(false);
  try {
    await expect(second.toggle).not.toBeChecked();
    await first.box.getByRole("combobox", { name: "Khung giờ LIVE" }).selectOption("9");
    await first.toggle.check();
    await expect.poll(first.held).toEqual([{ hour: 8, minute: 45 }]);

    // The other phone shows it without a reload, and rings once it may.
    await expect(second.toggle).toBeChecked();
    await expect(second.box.getByRole("combobox", { name: "Khung giờ LIVE" })).toHaveValue("9");
    await expect(second.box.getByRole("alert")).toContainText("Máy này chưa được phép hiện thông báo");
    expect(await second.held()).toEqual([]);
    // Allowed while it is offline and still shows the old hour: that hour must not go up over the newer one.
    await second.opened.context().setOffline(true);
    await first.box.getByRole("combobox", { name: "Khung giờ LIVE" }).selectOption("10");
    await expect.poll(first.held).toEqual([{ hour: 9, minute: 45 }]);
    await second.box.getByRole("button", { name: "Cho phép thông báo trên máy này" }).click();
    await expect.poll(second.held).toEqual([{ hour: 8, minute: 45 }]);
    await expect(second.box.getByRole("alert")).toHaveCount(0);
    await second.opened.context().setOffline(false);
    await expect.poll(second.held, { timeout: 30_000 }).toEqual([{ hour: 9, minute: 45 }]);
    await expect(first.box.getByRole("combobox", { name: "Khung giờ LIVE" })).toHaveValue("10");

    await second.toggle.uncheck();
    await expect(first.toggle).not.toBeChecked();
    await expect.poll(first.held).toEqual([]);
    expect(await second.held()).toEqual([]);
  } finally {
    await first.opened.context().close();
    await second.opened.context().close();
  }
});

test("Android app: a LIVE reminder is set for the best hour, moved and removed on the Analytics page", async ({ browser }) => {
  const path = `/analytics/?tab=hours&account=SARAH.REIGN&${sixtyDays()}`;
  // In a browser there is no control at all.
  await open(path);
  await expect(page.getByRole("heading", { name: "Giờ khách đặt đơn trong tuần" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Nhắc giờ LIVE" })).toHaveCount(0);

  const fresh = await signedIn(browser, async (opened) => { await opened.addInitScript(fakeAndroidReminders); });
  const held = () => fresh.evaluate(() => (window as unknown as { liveHeld: () => Array<{ title: string; schedule: { on?: { hour: number; minute: number } } }> }).liveHeld());
  try {
    await fresh.goto(path);
    const box = fresh.getByRole("group", { name: "Nhắc giờ LIVE" });
    const hours = box.getByRole("combobox", { name: "Khung giờ LIVE" });
    const toggle = box.getByRole("switch", { name: "Nhắc LIVE trước khung này 15 phút" });
    await expect(box).toContainText(/Gợi ý \d\d:00–\d\d:59/);
    const best = Number((await box.innerText()).match(/Gợi ý (\d\d):00/)![1]);
    await expect(hours).toHaveValue(String(best));
    await expect(toggle).not.toBeChecked();

    await toggle.check();
    await expect.poll(async () => (await held()).map((item) => item.schedule.on)).toEqual([{ hour: (best + 23) % 24, minute: 45 }]);
    expect((await held())[0].title).toMatch(/^Sắp đến giờ LIVE: /);

    await hours.selectOption("9");
    await expect.poll(async () => (await held()).map((item) => item.schedule.on)).toEqual([{ hour: 8, minute: 45 }]);

    await fresh.setViewportSize({ width: 390, height: 844 });
    await fresh.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => fresh.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await settleColours(fresh);
    const { violations } = await new AxeBuilder({ page: fresh }).include('[aria-label="Nhắc giờ LIVE"]').analyze();
    expect(violations).toEqual([]);

    await toggle.uncheck();
    await expect.poll(held).toEqual([]);
  } finally {
    await fresh.context().close();
  }
});

test("weekly recap: on the Race page in both themes, and in the Android app a Sunday notification that opens it", async ({ browser }) => {
  // A browser has the recap and no switch.
  await open("/race/");
  const section = page.locator("#tong-ket");
  await expect(section.getByRole("heading", { level: 2 })).toHaveText(/^Tuần \d\d\/\d\d – \d\d\/\d\d$/);
  await expect(section).toContainText("Nên làm:");
  // Accounts without a file for the week are not counted, so the page never says all of them are.
  await expect(section).not.toContainText("mọi tài khoản");
  await expect(section).toContainText("Tính gộp các tài khoản đang bán");
  for (const width of [390, 320]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expect.poll(() => page.evaluate(() => {
        const running = document.getAnimations().filter((item) => item instanceof CSSTransition);
        running.forEach((item) => item.finish());
        return running.length;
      })).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect((await new AxeBuilder({ page }).include("#tong-ket").analyze()).violations, `${width} ${colorScheme}`).toEqual([]);
      if (process.env.RECAP_SHOTS && width === 390) await section.screenshot({ path: join(process.env.RECAP_SHOTS, `weekly-recap-${colorScheme}.png`) });
    }
  }
  await page.goto(new URL("/samples/", page.url()).href);
  await expect(page.getByRole("button", { name: "Tải lịch nhắc (.ics)" })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Tổng kết tuần tối Chủ Nhật" })).toHaveCount(0);

  const fresh = await signedIn(browser, async (opened) => { await opened.addInitScript(fakeAndroidReminders); });
  const held = () => fresh.evaluate(() => (window as unknown as { recapHeld: () => Array<{ id: number; body: string; schedule: { at?: string } }> }).recapHeld());
  try {
    await fresh.setViewportSize({ width: 390, height: 844 });
    await fresh.goto(new URL("/samples/", fresh.url()).href);
    const toggle = fresh.getByRole("switch", { name: "Tổng kết tuần tối Chủ Nhật" });
    await expect(toggle).not.toBeChecked();
    expect(await held()).toEqual([]);
    await toggle.check();
    await expect.poll(async () => (await held()).length).toBe(1);
    const [recap] = await held();
    // A Sunday, 20:00 in Vietnam.
    expect(recap.schedule.at).toMatch(/T13:00:00\.000Z$/);
    expect(new Date(recap.schedule.at!).getUTCDay()).toBe(0);
    if (process.env.RECAP_SHOTS) await fresh.getByRole("group", { name: "Nhắc hạn ngoài ứng dụng" }).screenshot({ path: join(process.env.RECAP_SHOTS, "weekly-recap-switch.png") });

    await fresh.evaluate((id) => (window as unknown as { tapNotification: (id: number) => void }).tapNotification(id), recap.id);
    await expect(fresh).toHaveURL(/\/race\/#tong-ket$/);
    await expect(fresh.locator("#tong-ket")).toBeInViewport();
    await expect(fresh.locator("#tong-ket")).toBeFocused();

    // Hidden amounts: the words are written again, with no figure of money in them.
    await fresh.evaluate(() => localStorage.setItem("tiktok-affiliate-hide-amounts", "1"));
    await fresh.goto(new URL("/samples/", fresh.url()).href);
    await expect.poll(async () => (await held()).length).toBe(1);
    expect((await held())[0].body).not.toMatch(/\d\s*₫/);

    await toggle.uncheck();
    await expect.poll(held).toEqual([]);
  } finally {
    await fresh.context().close();
  }
});

test("a single account: its own KPI drives the dashboard without a separate overall KPI", async ({ browser }) => {
  execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(__dirname, "seed.mjs"), "one", "0.3"], { stdio: "inherit" });
  const fresh = await signedIn(browser);
  try {
    await fresh.goto(new URL("/", fresh.url()).href);
    await expect(fresh.getByText("Khả năng cán đích tháng này")).toBeVisible();
    await expect(fresh.locator("main")).not.toContainText("Chưa có mục tiêu cho phạm vi này");
    await expect(fresh.getByText("Mục tiêu ngày", { exact: true }).first()).toBeVisible();
    // An overall KPI alone still counts, and the setup steps do not ask for a KPI again.
    await fresh.goto(new URL("/targets/", fresh.url()).href);
    const own = fresh.getByLabel(/^KPI ngày Sarah Reign/);
    await expect(own).toHaveValue("1.000.000");
    await own.fill("");
    await own.press("Enter");
    await expect(fresh.getByText(/^Đã xoá KPI\/ngày của Sarah Reign/)).toBeVisible();
    const overall = fresh.getByLabel(/^KPI ngày Tất cả tài khoản/);
    await overall.fill("700000");
    await overall.press("Enter");
    await expect(fresh.getByText(/^Đã lưu KPI\/ngày cho Tất cả tài khoản/)).toBeVisible();
    await fresh.goto(new URL("/", fresh.url()).href);
    await expect(fresh.getByText("Khả năng cán đích tháng này")).toBeVisible();
    await expect(fresh.locator("main")).not.toContainText("Chưa có mục tiêu cho phạm vi này");
    await expect(fresh.locator("main")).not.toContainText("Đặt mục tiêu tháng");
    await expect(fresh.locator("main")).not.toContainText("Chưa có mục tiêu chung");
    // The other way round: only the account has a KPI. It still drives the ring, never "no target".
    await fresh.goto(new URL("/targets/", fresh.url()).href);
    await overall.fill("");
    await overall.press("Enter");
    await expect(fresh.getByText(/^Đã xoá KPI\/ngày của Tất cả tài khoản/)).toBeVisible();
    await own.fill("700000");
    await own.press("Enter");
    await expect(fresh.getByText(/^Đã lưu KPI\/ngày cho Sarah Reign/)).toBeVisible();
    await expect(fresh.getByRole("button", { name: /^Dùng tổng 1 tài khoản/ })).toBeVisible();
    await fresh.goto(new URL("/", fresh.url()).href);
    await expect(fresh.getByText("Khả năng cán đích tháng này")).toBeVisible();
    await expect(fresh.locator("main")).not.toContainText("Chưa có mục tiêu cho phạm vi này");
    // What is left reads as a warning only while something is left.
    const left = fresh.locator('[data-widget-id="target_progress"] dl > div').filter({ hasText: "Còn thiếu" });
    await expect(left).toHaveAttribute("data-tone", "warning");
    await fresh.goto(new URL("/targets/", fresh.url()).href);
    await own.fill("1000");
    await own.press("Enter");
    await expect(fresh.getByText(/^Đã lưu KPI\/ngày cho Sarah Reign/)).toBeVisible();
    await fresh.goto(new URL("/", fresh.url()).href);
    // Just after midnight on the 1st the new month may have no order yet, so nothing is reached then.
    const met = /^0\s₫/u.test(await left.locator("dd").innerText());
    if (new Date(Date.now() + 7 * 3_600_000).getUTCDate() > 1) expect(met).toBe(true);
    await expect(left).toHaveAttribute("data-tone", met ? "success" : "warning");
  } finally {
    await fresh.context().close();
  }
});

test("a new workspace: every page names the next step and none counts accounts that do not exist", async ({ browser }) => {
  execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(__dirname, "seed.mjs"), "empty"], { stdio: "inherit" });
  const fresh = await signedIn(browser);
  try {
    await fresh.goto(new URL("/orders/", fresh.url()).href);
    await expect(fresh.getByText("Chưa có tài khoản", { exact: false }).first()).toBeVisible();
    await expect(fresh.locator("body")).not.toContainText("0/0 tài khoản");
    await expect(fresh.getByRole("link", { name: "nhập thêm tệp TikTok" })).toBeVisible();
    // With no account there is nothing to set a KPI for: the next step only.
    await fresh.goto(new URL("/targets/", fresh.url()).href);
    await expect(fresh.getByRole("link", { name: "Tạo tài khoản đầu tiên" })).toBeVisible();
    await expect(fresh.getByRole("button", { name: /^Chép KPI/ })).toHaveCount(0);
    await expect(fresh.getByRole("table")).toHaveCount(0);
    // On a phone the button of the import notice keeps its label on one line.
    await fresh.setViewportSize({ width: 320, height: 800 });
    await fresh.goto(new URL("/imports/", fresh.url()).href);
    const create = fresh.getByRole("link", { name: "Tạo tài khoản đầu tiên" });
    await expect(create).toBeVisible();
    expect((await create.boundingBox())!.height).toBeLessThanOrEqual(56);
    await fresh.setViewportSize({ width: 1440, height: 900 });
    await fresh.goto(new URL("/race/", fresh.url()).href);
    await expect(fresh.getByRole("heading", { name: "Đường đua đang chờ vạch xuất phát" })).toBeVisible();
    await expect(fresh.getByRole("link", { name: "Tạo tài khoản" })).toBeVisible();
    await fresh.goto(new URL("/samples/", fresh.url()).href);
    await expect(fresh.getByRole("button", { name: "Thêm hàng mẫu" })).toHaveCount(0);
    await fresh.getByRole("link", { name: "Tạo tài khoản đầu tiên" }).click();
    await expect(fresh).toHaveURL(/\/accounts\/?$/);
    // The Android app offers its reminders before the first sample is in.
    await fresh.addInitScript(() => {
      Object.assign(window, {
        AffiliateReportAndroid: { runtimeInfo: () => JSON.stringify({ version: "3.0.0", legacyUnmigrated: false }) },
        Capacitor: { Plugins: { LocalNotifications: { addListener: () => ({ remove: () => undefined }) } } },
      });
    });
    await fresh.goto(new URL("/samples/", fresh.url()).href);
    await expect(fresh.getByText("Chưa có hàng mẫu nào")).toBeVisible();
    await expect(fresh.getByRole("switch", { name: "Nhắc trên điện thoại" })).not.toBeChecked();
  } finally {
    await fresh.context().close();
  }
});

// Last in the file: it imports orders into a month nothing else reads, and into the last two weeks.
test("dashboard: a product that loses its orders and one whose commission rate dropped or rose are named, and their links list the lines", async ({ browser }) => {
  test.setTimeout(180_000);
  // Its own shops and sign-in: the tests above reseed the emulator.
  execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(__dirname, "seed.mjs"), "many", "0.3"], { stdio: "inherit" });
  const { default: writeXlsxFile } = await import("write-excel-file/universal-single-thread");
  const name = "Máy xay sinh tố cầm tay mini sạc USB kèm cốc 500ml";
  const rows = (count: number, id: string, status: string, refunded = false) => Array.from({ length: count }, () => ({ id, status, refunded }));
  // Of the returned product: 20 refused, 4 sent back in full, 6 kept, 2 undecided. Of the other: 40 kept.
  const lines = [...rows(20, "bad", "Không đủ điều kiện"), ...rows(4, "bad", "Đã quyết toán", true), ...rows(6, "bad", "Đã quyết toán"), ...rows(2, "bad", "Đang chờ"), ...rows(40, "good", "Đã quyết toán")];
  const sheet = [EXPECTED_HEADERS, ...lines.map((line, index) => {
    const cells: Record<string, string> = {
      "ID đơn hàng": `77${index}`, "ID SKU": line.id, "ID sản phẩm": line.id, "Tên sản phẩm": line.id === "bad" ? name : "Ốp điện thoại", "Ngày đặt hàng": "05/03/2025 09:00:00",
      "Trạng thái quyết toán đơn hàng": line.status, "Hoa hồng tiêu chuẩn ước tính": "10000", "Số món bán ra": "1", "Số món đã hoàn tiền": line.refunded ? "1" : "0",
      "Tổng số tiền nhận được cuối cùng": line.status === "Đã quyết toán" && !line.refunded ? "10000" : "0",
    };
    return EXPECTED_HEADERS.map((header) => cells[header] ?? "");
  }), ...Array.from({ length: 20 }, (_, index) => {
    // One a day until yesterday: 8 normal orders at 10%, then 6 at 8%, and 6 shop-ads orders that always paid 5%.
    const ads = index >= 14;
    const day = new Date(Date.now() + 7 * 3_600_000 - (ads ? index - 13 : 14 - index) * 86_400_000).toISOString().slice(0, 10).split("-").reverse().join("/");
    const cells: Record<string, string> = {
      "ID đơn hàng": `78${index}`, "ID SKU": "cut", "ID sản phẩm": "cut", "Tên sản phẩm": "Quạt mini để bàn", "Ngày đặt hàng": `${day} 09:00:00`,
      "Trạng thái quyết toán đơn hàng": "Đang chờ", "Loại đơn hàng": ads ? "Quảng cáo cửa hàng" : "Đơn hàng thường", "GMV": "100000", "Hoa hồng tiêu chuẩn ước tính": ads ? "5000" : index < 8 ? "10000" : "8000", "Số món bán ra": "1",
    };
    return EXPECTED_HEADERS.map((header) => cells[header] ?? "");
  }), ...Array.from({ length: 14 }, (_, index) => {
    // The other way round, also until yesterday: 8 orders at 8%, then 6 at 10%.
    const day = new Date(Date.now() + 7 * 3_600_000 - (14 - index) * 86_400_000).toISOString().slice(0, 10).split("-").reverse().join("/");
    const cells: Record<string, string> = {
      "ID đơn hàng": `79${index}`, "ID SKU": "rise", "ID sản phẩm": "rise", "Tên sản phẩm": "Đèn ngủ cảm ứng", "Ngày đặt hàng": `${day} 09:00:00`,
      "Trạng thái quyết toán đơn hàng": "Đang chờ", "Loại đơn hàng": "Đơn hàng thường", "GMV": "100000", "Hoa hồng tiêu chuẩn ước tính": index < 8 ? "8000" : "10000", "Số món bán ra": "1",
    };
    return EXPECTED_HEADERS.map((header) => cells[header] ?? "");
  })].map((line) => line.map((value) => ({ value, type: String })));
  const buffer = Buffer.from(await (await writeXlsxFile(sheet).toBlob()).arrayBuffer());

  page = await signedIn(browser);
  await open("/imports/?account=TECH.DAILY");
  await page.getByLabel("Tệp Excel đã xuất từ TikTok").setInputFiles({ name: "affiliate_orders_e2e-refused.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
  const start = page.getByRole("button", { name: "Nhập dữ liệu", exact: true });
  await start.click();
  await expect(page.locator("#recent-imports").getByRole("article").first()).toContainText("affiliate_orders_e2e-refused.xlsx", { timeout: 150_000 });

  await open("/?start=2025-03-01&end=2025-03-31&account=TECH.DAILY");
  const found = page.getByText(`${name}: mất 24/30 dòng đã chốt`, { exact: false });
  await expect(found).toContainText("trong đó 4 dòng hoàn hết");
  await expect(found).toContainText("Còn 2 dòng đang chờ quyết toán");
  await page.getByRole("link", { name: "Xem các dòng đã chốt" }).click();
  await expect(page.getByRole("heading", { name: "30 đơn trong bộ lọc" })).toBeVisible();

  await open(`/?${sixtyDays()}&account=TECH.DAILY`);
  await expect(page.getByText("Quạt mini để bàn: từ 10,0% xuống 8,0%, tính trên 6 đơn từ ngày", { exact: false })).toContainText("(loại đơn: Đơn hàng thường)");
  await expect(page.getByRole("listitem").filter({ hasText: "Đèn ngủ cảm ứng: từ 8,0% lên 10,0%, tính trên 6 đơn từ ngày" })).toContainText("Tỷ lệ hoa hồng của một sản phẩm tăng");
  await page.getByRole("listitem").filter({ hasText: "Quạt mini để bàn" }).getByRole("link", { name: "Xem đơn của sản phẩm" }).click();
  await expect(page.getByRole("heading", { name: "20 đơn trong bộ lọc" })).toBeVisible();
});
