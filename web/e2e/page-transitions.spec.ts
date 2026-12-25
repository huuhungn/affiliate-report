import { expect, test, type Page } from "@playwright/test";

// Run after NEXT_PUBLIC_FIREBASE_EMULATOR=1 pnpm build: NEXT_PUBLIC_FIREBASE_EMULATOR=1 pnpm test:e2e:cloud.
test.skip(process.env.NEXT_PUBLIC_FIREBASE_EMULATOR !== "1", "Requires the local Firebase emulator build.");
test.describe.configure({ mode: "serial" });

const EMAIL = "owner@example.test";
const PASSWORD = "correct-horse-1"; // same as cloud-tests/harness.mjs, so both specs can share one emulator run
const AUTH = "http://127.0.0.1:9099";

async function signIn(page: Page) {
  // Fail closed: this suite must never authenticate against the production project.
  await page.route(/https:\/\/.*(?:googleapis\.com|firebaseapp\.com|githubusercontent\.com)/, (route) => route.abort());
  await page.addInitScript(() => {
    const starts: string[] = [];
    Object.defineProperty(window, "__pageEntries", { value: starts });
    document.addEventListener("animationstart", (event) => {
      if (event.target instanceof Element && event.target.classList.contains("workspace-frame")) starts.push(event.animationName);
    });
  });
  await page.goto("/login/");
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(EMAIL);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page.locator(".workspace-frame")).toBeVisible();
}

const entries = (page: Page) => page.evaluate(() => (window as unknown as { __pageEntries: string[] }).__pageEntries.length);
const settled = (page: Page) => expect.poll(() => page.locator(".workspace-frame").evaluate((node) => node.getAnimations().length)).toBe(0);

async function navigate(page: Page, name: string, path: string) {
  await page.locator(".sidebar").getByRole("link", { name }).click();
  await expect(page).toHaveURL(new RegExp(`${path}/?$`));
  await expect(page.locator(".workspace-frame")).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  const account = { data: { email: EMAIL, password: PASSWORD, returnSecureToken: true } };
  let response = await request.post(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, account);
  // A restarted worker finds the account it already made.
  if (!response.ok() && (await response.text()).includes("EMAIL_EXISTS")) {
    response = await request.post(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, account);
  }
  expect(response.ok()).toBe(true);
  const { localId } = await response.json();
  const verified = await request.post(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key`, {
    headers: { authorization: "Bearer owner" },
    data: { localId, emailVerified: true },
  });
  expect(verified.ok()).toBe(true);
});

test("page entry fades once; query and theme changes and focus keep the shell intact", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page);
  await navigate(page, "Đơn hàng", "/orders");
  await settled(page);
  const count = await entries(page);
  expect(count).toBeGreaterThanOrEqual(2);
  const frame = page.locator(".workspace-frame");
  const css = await frame.evaluate((node) => {
    const style = getComputedStyle(node);
    return { name: style.animationName, duration: style.animationDuration, fill: style.animationFillMode, token: getComputedStyle(document.documentElement).getPropertyValue("--motion-normal").trim() };
  });
  expect(css.name).toContain("page-enter");
  expect(css.fill).toBe("none");
  const ms = (value: string) => Number.parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
  expect(ms(css.duration)).toBe(ms(css.token));
  await frame.evaluate((node) => node.setAttribute("data-same-shell", "yes"));
  const previousMonth = page.getByRole("button", { name: "Tháng trước", exact: true });
  await previousMonth.click();
  await expect(page).toHaveURL(/month=/);
  await expect(previousMonth).toHaveAttribute("aria-pressed", "true");
  await settled(page);
  await expect(frame).toHaveAttribute("data-same-shell", "yes");
  expect(await entries(page)).toBe(count);

  // Theme updates are an ordinary data-backed rerender, not a new page.
  await navigate(page, "Giao diện", "/settings/preferences");
  await settled(page);
  const beforeTheme = await entries(page);
  await frame.evaluate((node) => node.setAttribute("data-same-shell", "yes"));
  await page.getByRole("radio", { name: /^Tối/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText("Tự động lưu", { exact: true })).toBeVisible();
  await settled(page);
  await expect(frame).toHaveAttribute("data-same-shell", "yes");
  expect(await entries(page)).toBe(beforeTheme);

  // Native history and keyboard activation still use Next's navigation and focus behavior.
  await page.goBack();
  await expect(page).toHaveURL(/\/orders\//);
  await settled(page);
  expect(await entries(page)).toBeGreaterThan(beforeTheme);
  const target = page.locator(".sidebar").getByRole("link", { name: /^Mục tiêu/ });
  await target.focus();
  await target.press("Enter");
  await expect(page).toHaveURL(/\/targets\//);
  await expect(page.locator("#main-content")).toBeVisible();
  await page.locator('a[href="#main-content"]').focus();
  await page.locator('a[href="#main-content"]').press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  expect(errors).toEqual([]);
});

test("signing out in another tab takes an open page to the login page", async ({ page, context }) => {
  await signIn(page);
  const other = await context.newPage();
  await other.goto("/orders/");
  await expect(other.locator(".workspace-frame")).toBeVisible();
  await page.locator(".sidebar").getByRole("button", { name: "Đăng xuất", exact: true }).click();
  await expect(page).toHaveURL(/\/login\//);
  await expect(other).toHaveURL(/\/login\//);
  await expect(other.locator(".workspace-frame")).toHaveCount(0);
});

for (const mode of ["reduced", "motion-allowed"] as const) {
  test(`${mode}: navigation remains usable and logout clears the shell`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: mode === "reduced" ? "reduce" : "no-preference" });
    await signIn(page);
    await navigate(page, "Đơn hàng", "/orders");
    await settled(page);
    const style = await page.locator(".workspace-frame").evaluate((node) => ({ opacity: getComputedStyle(node).opacity, animation: getComputedStyle(node).animationName }));
    expect(style.opacity).toBe("1");
    if (mode === "reduced") {
      expect(style.animation).toBe("none");
      expect(await entries(page)).toBe(0);
    } else {
      expect(style.animation).toContain("page-enter");
    }
    await page.locator(".sidebar").getByRole("button", { name: "Đăng xuất", exact: true }).click();
    await expect(page).toHaveURL(/\/login\//);
    await expect(page.locator(".workspace-frame")).toHaveCount(0);
    await expect(page.locator(".sidebar")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Email", exact: true })).toBeVisible();
  });
}
