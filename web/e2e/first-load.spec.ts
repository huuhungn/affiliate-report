import { expect, test, type Page, type Route } from "@playwright/test";

// Only the weight of the first paint (700) is preloaded: ten preloaded files (five weights, two subsets) shared
// the link with the render-blocking CSS and held back the app scripts on slow phones. The other weights load on
// use, and every weight must still belong to the one "Be Vietnam Pro" family that --font-app names.
test("first load preloads only the bold app font and keeps every weight in one family", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Tổng quan hiệu suất" })).toBeVisible();

  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    const faces = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]
      .filter((rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule)
      .map((rule) => ({
        family: rule.style.getPropertyValue("font-family").replaceAll('"', "").trim(),
        weight: rule.style.getPropertyValue("font-weight").trim(),
        url: new URL(rule.style.getPropertyValue("src").match(/url\("?([^")]+)"?\)/)?.[1] ?? "", sheet.href ?? location.href).pathname,
      })));
    const preloads = [...document.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="font"]')].map((link) => new URL(link.href).pathname);
    // The first family that --font-app names is the one every weight must belong to.
    const appFamily = getComputedStyle(document.documentElement).getPropertyValue("--font-app").split(",")[0].replaceAll('"', "").trim();
    return {
      preloads,
      preloadWeights: preloads.map((url) => faces.find((face) => face.url === url)?.weight ?? "missing"),
      appFamily,
      weights: [...new Set(faces.filter((face) => face.family === appFamily).map((face) => face.weight))].sort(),
      headingFont: getComputedStyle(document.querySelector("h1")!).fontFamily,
    };
  });

  expect(font.preloads.length).toBeGreaterThan(0);
  expect(font.preloads.length).toBeLessThanOrEqual(2);
  expect(font.preloadWeights).toEqual(font.preloads.map(() => "700"));
  expect(font.appFamily).toBe("Be Vietnam Pro");
  expect(font.weights).toEqual(["400", "500", "600", "700", "800"]);
  expect(font.headingFont).toContain("Be Vietnam Pro");
});

const BOOTSTRAP_PATHS = ["/auth/me", "/api/v1/meta", "/api/v1/ui/preferences"];

// Counts each bootstrap path; "accept" collects their Accept headers, which must match request() in lib/api.ts.
function countBootstrapRequests(page: Page) {
  const counts = new Map(BOOTSTRAP_PATHS.map((path) => [path, 0]));
  const accept = new Set<string | undefined>();
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (!counts.has(path)) return;
    counts.set(path, counts.get(path)! + 1);
    accept.add(request.headers().accept);
  });
  return Object.assign(counts, { accept });
}

// Holds the app scripts until the three early requests went out, as on a slow link, so the app never asks first.
async function loadWithScriptsHeld(page: Page, counts: Map<string, number>) {
  let releaseScripts = () => {};
  const scriptsHeld = new Promise<void>((resolve) => { releaseScripts = resolve; });
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    await scriptsHeld;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect.poll(() => [...counts.values()]).toEqual([1, 1, 1]);
  releaseScripts();
}

// The session, meta and preferences GETs start from the HTML at the first paint while the app scripts download,
// and the app takes those responses instead of asking again after hydration.
test("first load starts each bootstrap request once, before the app scripts arrive", async ({ page }) => {
  const counts = countBootstrapRequests(page);
  await loadWithScriptsHeld(page, counts);

  await expect(page.getByRole("heading", { name: "Tổng quan hiệu suất" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(Object.fromEntries(counts)).toEqual({ "/auth/me": 1, "/api/v1/meta": 1, "/api/v1/ui/preferences": 1 });
  expect([...counts.accept]).toEqual(["application/json"]);

  // A later page asks the server again instead of reusing a response from the page load.
  await page.locator('.sidebar nav a[href="/orders/"]').click();
  await expect(page).toHaveURL(/\/orders\/$/);
  await expect.poll(() => Object.fromEntries(counts)).toEqual({ "/auth/me": 2, "/api/v1/meta": 2, "/api/v1/ui/preferences": 2 });
});

// A failed early request (expired session, server error, dropped connection) is not handed to the app: the app
// asks again itself, so a transient failure while the page loads does not leave it on an error card.
test("page still renders when the early bootstrap requests fail", async ({ page }) => {
  const counts = countBootstrapRequests(page);
  const failFirst = (fail: (route: Route) => Promise<void>) => {
    let failed = false;
    return async (route: Route) => {
      if (failed) return route.continue();
      failed = true;
      return fail(route);
    };
  };
  await page.route("**/auth/me", failFirst((route) => route.fulfill({ status: 401, json: { detail: "Authentication required" } })));
  await page.route("**/api/v1/meta", failFirst((route) => route.fulfill({ status: 500, json: { detail: "Server error" } })));
  await page.route("**/api/v1/ui/preferences", failFirst((route) => route.abort("connectionreset")));

  await loadWithScriptsHeld(page, counts);
  await expect(page.getByRole("heading", { name: "Tổng quan hiệu suất" })).toBeVisible();
  await expect(page.locator(".sidebar-brand")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(Object.fromEntries(counts)).toEqual({ "/auth/me": 2, "/api/v1/meta": 2, "/api/v1/ui/preferences": 2 });
});

// The page for an unknown address never runs the app, so the three early requests would go unused there.
test("not-found page starts no bootstrap request", async ({ page }) => {
  const counts = countBootstrapRequests(page);
  const response = await page.goto("/no-such-page/");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
  // The layout script starts the requests from its first-contentful-paint callback, which runs before this one.
  const started = await page.evaluate(() => new Promise<string[]>((resolve) => {
    const observer = new PerformanceObserver((list) => {
      if (!list.getEntriesByName("first-contentful-paint").length) return;
      observer.disconnect();
      resolve(Object.keys((window as { __bootstrapRequests?: object }).__bootstrapRequests ?? {}));
    });
    observer.observe({ type: "paint", buffered: true });
  }));
  expect(started).toEqual([]);
  await page.waitForLoadState("networkidle");
  expect(Object.fromEntries(counts)).toEqual({ "/auth/me": 0, "/api/v1/meta": 0, "/api/v1/ui/preferences": 0 });
});

// While the dashboard body, the update banner and the saved views were lazy, each mounted showing its fallback in the
// shell's commit, and React commits a reveal no sooner than 300 ms after a fallback last appeared or disappeared. The
// body and its data requests waited 300 ms behind the shell, or 600 ms when the banner revealed first. A regression
// shows about 290 ms (React commits at once when under 10 ms remain), so the limit stays well below that.
test("home starts the dashboard requests with the shell", async ({ page }) => {
  const account = `REVEAL${Date.now().toString(36).toUpperCase()}`;
  await page.goto("/accounts/");
  await page.getByLabel("Mã tài khoản").fill(account);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText(`Đã tạo tài khoản ${account}.`)).toBeVisible();

  await page.addInitScript(() => {
    // The daily report link renders with the shell, in the same commit as the dashboard body's loading state.
    new MutationObserver((_, observer) => {
      if (!document.querySelector('a[download="affiliate-daily-report.xlsx"]')) return;
      (window as { __shellAt?: number }).__shellAt = performance.now();
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  let gap: number | null = null;
  await expect.poll(async () => {
    gap = await page.evaluate(() => {
      const overview = performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/api/v1/overview");
      const shellAt = (window as { __shellAt?: number }).__shellAt;
      return overview && shellAt !== undefined ? Math.round(overview.startTime - shellAt) : null;
    });
    return gap;
  }, { message: "the shell and the /api/v1/overview request", timeout: 15_000 }).not.toBeNull();
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(250);
});
