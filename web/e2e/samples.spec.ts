import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { findClippedElements } from "./clipping";
import { resolve } from "node:path";

// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
// The browser clock is pinned in Vietnam time so day groups and colors do not depend on the CI zone.
const NOW = new Date("2026-12-16T10:00:00+07:00");
const at = (value: string) => new Date(`${value}+07:00`).toISOString();

test.use({ timezoneId: "Asia/Ho_Chi_Minh" });

async function csrf(page: Page) {
  return (await page.context().cookies()).find((cookie) => cookie.name === "csrf_token")?.value ?? "";
}

async function seed(page: Page, ACCOUNT: string) {
  await page.clock.install({ time: NOW });
  await page.goto("/samples/");
  const headers = { "X-CSRF-Token": await csrf(page) };
  const account = await page.request.post("/api/v1/accounts", { data: { code: ACCOUNT, display_name: ACCOUNT }, headers });
  expect([201, 409]).toContain(account.status());
  for (const [names, deadline] of [
    [["Son kem lì quá hạn"], "2026-12-15T23:59:00"],
    [["Serum vitamin C", "Kem chống nắng nâng tông có tên rất dài để kiểm tra xuống dòng trên điện thoại nhỏ"], "2026-12-18T23:59:00"],
    [["Mặt nạ ngủ"], "2026-12-20T23:59:00"],
    [["Tẩy trang"], "2026-12-30T23:59:00"],
  ] as const) {
    const created = await page.request.post("/api/v1/samples", { data: { account: ACCOUNT, product_names: names, deadline_at: at(deadline) }, headers });
    expect(created.status()).toBe(201);
  }
  await page.reload();
  await page.getByRole("main").getByLabel("Tài khoản", { exact: true }).selectOption(ACCOUNT);
}

const row = (page: Page, name: string) => page.locator("li", { hasText: name });

test("samples group by deadline day, turn red at 3 days and amber at 5, and recount as the clock moves", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, `SAMPLE_A_${RUN}`);

  await expect(page.getByRole("heading", { name: "Quá hạn" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Thứ Sáu · 18\/12/ })).toBeVisible();
  await expect(row(page, "Son kem lì quá hạn")).toHaveAttribute("data-urgency", "overdue");
  await expect(row(page, "Son kem lì quá hạn")).toContainText(/Quá hạn 10 giờ \d+ phút/);
  await expect(row(page, "Serum vitamin C")).toHaveAttribute("data-urgency", "urgent");
  await expect(row(page, "Serum vitamin C")).toContainText("Còn 2 ngày 13 giờ");
  await expect(row(page, "Mặt nạ ngủ")).toHaveAttribute("data-urgency", "soon");
  await expect(row(page, "Mặt nạ ngủ")).toContainText("Còn 4–5 ngày");
  await expect(row(page, "Tẩy trang")).toHaveAttribute("data-urgency", "later");
  await expect(page.getByRole("button", { name: /Còn ≤ 3 ngày\s*2/ })).toBeVisible();
  // 5 open, 2 of them due by Friday 18/12 after 1 overdue: 3 in 3 days -> 1 a day; 1 overdue today -> 1.
  await expect(page.getByText("1 video/ngày")).toBeVisible();

  // Two days later, without reloading: the amber one is now within 3 days.
  await page.clock.fastForward("48:00:00");
  await expect(row(page, "Mặt nạ ngủ")).toHaveAttribute("data-urgency", "urgent");
  await expect(row(page, "Serum vitamin C")).toContainText(/Còn 13 giờ 5\d phút/);
  await expect(page.getByRole("heading", { name: /Hôm nay · 18\/12/ })).toBeVisible();

  await page.getByRole("button", { name: /^Quá hạn\s*1$/ }).click();
  await expect(row(page, "Son kem lì quá hạn")).toBeVisible();
  await expect(row(page, "Tẩy trang")).toHaveCount(0);
  await page.getByRole("button", { name: /^Chưa đăng/ }).click();
});

test("opening the board asks for the sample list once, shared with the nav badge", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "GET" && new URL(request.url()).pathname === "/api/v1/samples") asked.push(request.url());
  });
  await page.goto("/samples/");
  await expect(page.getByRole("heading", { name: "Hàng mẫu cần lên video" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(asked).toHaveLength(1);
});

test("the priority panel names the most urgent sample and ranks accounts by risk", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ACCOUNT = `SAMPLE_P_${RUN}`;
  await seed(page, ACCOUNT);

  const focus = page.getByRole("region", { name: /video cần đăng gấp/ });
  await expect(focus).toHaveAttribute("data-tone", "overdue");
  await expect(focus.getByRole("heading", { level: 3 })).toHaveText("3 video cần đăng gấp");
  await expect(focus).toContainText("1 quá hạn");
  await expect(focus).toContainText("Son kem lì quá hạn");
  const accountButton = focus.getByRole("button", { name: new RegExp(ACCOUNT) });
  await expect(accountButton).toContainText("1 quá hạn · 2 còn ≤ 3 ngày · 1 còn 4–5 ngày");
  await expect(accountButton).toHaveAttribute("aria-pressed", "true");
  // 5 open samples, none posted, one overdue: TikTok may block new sample requests, so the account is flagged.
  await expect(accountButton).toContainText("Có thể bị khoá xin mẫu");
  await expect(focus.getByRole("note")).toContainText(ACCOUNT);
  await expect(focus.getByRole("note")).toContainText("Đăng bù trong 28 ngày sau hạn");
  await expect(row(page, "Son kem lì quá hạn")).toContainText(/Còn 27 ngày \d+ giờ để đăng bù/);
  await expect(page.getByRole("link", { name: /^Hàng mẫu.*, \d+ cần đăng gấp$/ }).first()).toBeVisible();
  // The account button toggles the account filter.
  await accountButton.click();
  await expect(page.getByRole("main").getByLabel("Tài khoản", { exact: true })).toHaveValue("");
  await accountButton.click();
  await expect(accountButton).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("main").getByLabel("Tài khoản", { exact: true })).toHaveValue(ACCOUNT);
});

test("adding a pasted list, posting, extending and deleting update the board", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ACCOUNT = `SAMPLE_B_${RUN}`;
  await seed(page, ACCOUNT);

  await page.getByRole("button", { name: "Thêm hàng mẫu" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm hàng mẫu" });
  await dialog.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
  await dialog.getByLabel("Tên sản phẩm").fill("Dầu gội\n\n  Sữa tắm  \n");
  await expect(dialog.getByRole("button", { name: /ngày/ }).filter({ hasText: "+7" })).toHaveCount(0);
  // No date is chosen for you: saving first asks for one.
  await dialog.getByRole("button", { name: "Thêm 2 sản phẩm" }).click();
  await expect(dialog.getByText("Chọn ngày trên lịch và giờ hạn chót.")).toBeVisible();
  // The calendar shows days that already have samples due and colors the red and amber windows.
  await expect(dialog.getByRole("button", { name: /^Thứ Sáu, 18\/12\/2026, đã có \d+ hàng mẫu đến hạn$/ })).toHaveAttribute("data-tint", "urgent");
  await expect(dialog.getByRole("button", { name: /^Thứ Hai, 21\/12\/2026/ })).toHaveAttribute("data-tint", "soon");
  // Keyboard: from today (16/12) one week down lands on 23/12.
  await dialog.getByRole("button", { name: /^Thứ Tư, 16\/12\/2026, hôm nay/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("button", { name: /^Thứ Tư, 23\/12\/2026/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: /^Thứ Tư, 23\/12\/2026/ })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByText("23:59 · Thứ Tư, 23/12/2026")).toBeVisible();
  await expect(dialog.getByText("Còn 7 ngày 13 giờ")).toBeVisible();
  await dialog.getByRole("button", { name: "Thêm 2 sản phẩm" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Đã thêm 2 hàng mẫu." })).toBeVisible();
  await expect(row(page, "Sữa tắm")).toHaveAttribute("data-urgency", "later");

  // Marking posted asks when the video went up (default now) and measures the deadline and 3-day keep from it.
  await row(page, "Son kem lì quá hạn").getByRole("button", { name: "Đánh dấu đã đăng Son kem lì quá hạn" }).click();
  const post = page.getByRole("dialog", { name: "Đánh dấu đã đăng" });
  await expect(post.getByText("10:00 · Thứ Tư, 16/12/2026")).toBeVisible();
  await expect(post.getByRole("button", { name: /^Thứ Năm, 17\/12\/2026/ })).toBeDisabled();
  // Keyboard focus stops at today instead of landing on a disabled future day.
  await post.getByRole("button", { name: /^Thứ Tư, 16\/12\/2026, hôm nay/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(post.getByRole("button", { name: /^Thứ Tư, 16\/12\/2026, hôm nay/ })).toBeFocused();
  await expect(post.getByRole("button", { name: /^Thứ Tư, 16\/12\/2026, hôm nay/ })).toHaveAttribute("tabindex", "0");
  await expect(post.getByRole("button", { name: "Tháng sau" })).toBeDisabled();
  await post.getByLabel("Giờ", { exact: true }).selectOption("09");
  await expect(post.getByText("Trễ hạn 9 giờ 1 phút")).toBeVisible();
  await post.getByLabel("Link video").fill("javascript:alert(1)");
  await post.getByRole("button", { name: "Lưu giờ đăng" }).click();
  await expect(post.getByRole("alert")).toHaveText("Link video phải bắt đầu bằng https://.");
  await post.getByLabel("Link video").fill("https://www.tiktok.com/@kenh/video/1");
  await post.getByRole("button", { name: "Lưu giờ đăng" }).click();
  await expect(post).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Son kem lì quá hạn: đã đăng. Giữ video đến 09:00 · 19/12." })).toBeVisible();
  const keeping = page.getByRole("region", { name: /Đang giữ video 3 ngày/ });
  const kept = keeping.locator("li", { hasText: "Son kem lì quá hạn" });
  await expect(kept).toContainText("Trễ 9 giờ 1 phút");
  await expect(kept.getByRole("progressbar", { name: "Giữ video 3 ngày" })).toHaveAttribute("aria-valuetext", /^Ngày 1\/3, còn 2 ngày 2[23] giờ$/);
  await expect(kept.getByRole("link", { name: "Mở video" })).toHaveAttribute("href", "https://www.tiktok.com/@kenh/video/1");

  await row(page, "Serum vitamin C").getByRole("button", { name: "Đánh dấu đã đăng Serum vitamin C" }).click();
  await page.getByRole("dialog", { name: "Đánh dấu đã đăng" }).getByRole("button", { name: "Lưu giờ đăng" }).click();
  await expect(keeping.locator("li", { hasText: "Serum vitamin C" })).toContainText("Đúng hạn");

  // Undo from the posting dialog.
  await keeping.getByRole("button", { name: "Sửa giờ đăng của Serum vitamin C" }).click();
  await page.getByRole("dialog", { name: "Sửa giờ đăng" }).getByRole("button", { name: "Chuyển về chưa đăng" }).click();
  await expect(row(page, "Serum vitamin C")).toHaveAttribute("data-urgency", "urgent");

  await row(page, "Mặt nạ ngủ").getByRole("button", { name: "Sửa Mặt nạ ngủ" }).click();
  const edit = page.getByRole("dialog", { name: "Sửa hàng mẫu" });
  await edit.getByRole("button", { name: "Gia hạn +7 ngày" }).click();
  await expect(edit.getByText("23:59 · Chủ Nhật, 27/12/2026")).toBeVisible();
  await expect(edit.getByRole("button", { name: /^Chủ Nhật, 27\/12\/2026/ })).toHaveAttribute("aria-pressed", "true");
  await edit.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(row(page, "Mặt nạ ngủ")).toContainText("Đã gia hạn");
  await expect(row(page, "Mặt nạ ngủ")).toHaveAttribute("data-urgency", "later");

  await row(page, "Dầu gội").getByRole("button", { name: "Sửa Dầu gội" }).click();
  await page.getByRole("button", { name: "Xoá", exact: true }).click();
  await page.getByRole("button", { name: "Bấm lần nữa để xoá" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Đã xoá Dầu gội." })).toBeVisible();
  await expect(row(page, "Dầu gội")).toHaveCount(0);

  // The Ctrl+K action also works while this page is open, and closing the dialog drops ?new=1.
  await page.getByRole("button", { name: "Tìm nhanh", exact: true }).click();
  await page.getByRole("dialog", { name: "Đi đến nhanh" }).getByRole("link", { name: /Thêm hàng mẫu/ }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Huỷ" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/samples\/?$/);

  // Three days after posting the keep window is over and the sample moves to the finished list.
  await page.clock.fastForward(72 * 3_600_000);
  const finished = page.locator("details", { hasText: "Đã hoàn tất (1)" });
  await finished.locator("summary").click();
  await expect(finished.locator("li", { hasText: "Son kem lì quá hạn" })).toContainText("Đã giữ đủ 3 ngày");
});

test("the board and its dialogs fit every width without clipping, and axe passes in light and dark", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, `SAMPLE_C_${RUN}`);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => findClippedElements(page), { message: `board @${viewport.width}` }).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `no page scroll @${viewport.width}`).toBeLessThanOrEqual(1);
    const heights = await page.locator("main li[data-urgency] button, main [aria-pressed]").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(0);
    for (const height of heights) expect(height, `button touch height @${viewport.width}`).toBeGreaterThanOrEqual(42);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Thêm hàng mẫu" }).click();
  await expect.poll(() => findClippedElements(page), { message: "add dialog @390" }).toEqual([]);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole("button", { name: /^Đánh dấu đã đăng/ }).first().click();
  await expect.poll(() => findClippedElements(page), { message: "posting dialog @320" }).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no page scroll with the posting dialog @320").toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");

  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const results = await new AxeBuilder({ page }).include("main").analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`), theme).toEqual([]);
  }
});

test("the dashboard puts overdue samples of the scoped account first and links to the board", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ACCOUNT = `SAMPLE_D_${RUN}`;
  await page.goto("/imports/");
  const headers = { "X-CSRF-Token": await csrf(page) };
  expect((await page.request.post("/api/v1/accounts", { data: { code: ACCOUNT, display_name: ACCOUNT }, headers })).status()).toBe(201);
  await page.reload();
  await page.getByLabel("Tài khoản TikTok").selectOption(ACCOUNT);
  await page.getByLabel("File Excel đã xuất từ TikTok").setInputFiles(resolve(__dirname, "..", "..", "tests", "fixtures", "affiliate_orders_e2e-sample.xlsx"));
  await page.getByRole("button", { name: "Nhập dữ liệu" }).click();
  await expect(page.locator(".import-result")).toHaveAttribute("data-outcome", "imported");
  const created = await page.request.post("/api/v1/samples", { data: { account: ACCOUNT, product_names: ["Son quá hạn"], deadline_at: new Date(Date.now() - 86_400_000).toISOString() }, headers });
  expect(created.status()).toBe(201);
  // Another account's overdue sample: the board opened from the alert must leave it out.
  const OTHER = `SAMPLE_E_${RUN}`;
  expect((await page.request.post("/api/v1/accounts", { data: { code: OTHER, display_name: OTHER }, headers })).status()).toBe(201);
  const other = await page.request.post("/api/v1/samples", { data: { account: OTHER, product_names: ["Kem của account khác"], deadline_at: new Date(Date.now() - 86_400_000).toISOString() }, headers });
  expect(other.status()).toBe(201);

  await page.goto(`/?start=2026-03-01&end=2026-03-31&account=${ACCOUNT}`);
  const alerts = page.locator("[data-widget-id='action_alerts']");
  await expect(alerts).toContainText("1 video hàng mẫu cần đăng gấp");
  await expect(alerts).toContainText("Son quá hạn");
  await alerts.getByRole("link", { name: "Mở Hàng mẫu" }).click();
  // The dashboard is scoped to one account, so the board opens filtered to it.
  await expect(page).toHaveURL(new RegExp(`/samples/?\\?account=${ACCOUNT}$`));
  await expect(page.getByRole("main").getByLabel("Tài khoản", { exact: true })).toHaveValue(ACCOUNT);
  await expect(page.getByLabel("Quá hạn1 sản phẩm").getByText("Son quá hạn")).toBeVisible();
  await expect(page.getByText("Kem của account khác")).toHaveCount(0);
});
