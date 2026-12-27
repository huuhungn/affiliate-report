import { expect, test } from "@playwright/test";

// Only the weight of the first paint (700) is preloaded: ten preloaded files (five weights, two subsets) held back the
// CSS and the app scripts on slow phones. Every weight must still belong to the one family that --font-app names.
test("first load preloads only the bold app font and keeps every weight in one family", async ({ page }) => {
  await page.goto("/login/");
  await expect(page.locator("h1")).toBeVisible();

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
    const appFamily = getComputedStyle(document.documentElement).getPropertyValue("--font-app").split(",")[0].replaceAll('"', "").trim();
    return {
      preloadWeights: preloads.map((url) => faces.find((face) => face.url === url)?.weight ?? "missing"),
      appFamily,
      weights: [...new Set(faces.filter((face) => face.family === appFamily).map((face) => face.weight))].sort(),
    };
  });

  // One file per subset, both of the first paint's weight.
  expect(font.preloadWeights.length).toBeGreaterThan(0);
  expect(font.preloadWeights.length).toBeLessThanOrEqual(2);
  expect(font.preloadWeights).toEqual(font.preloadWeights.map(() => "700"));
  expect(font.appFamily).toBe("Be Vietnam Pro");
  expect(font.weights).toEqual(["400", "500", "600", "700", "800"]);
});

// The script in app/layout.tsx skips its early requests on a page marked noindex. Next marks only the not-found page.
test("only the not-found page is noindex, and it starts no bootstrap request", async ({ page }) => {
  const noindex = page.locator('meta[name="robots"][content*="noindex"]');
  await page.goto("/");
  await expect(noindex).toHaveCount(0);
  // A signed-out reader is sent on a moment after the load; left in flight, that would cancel the next goto.
  await page.waitForURL("**/login/");

  const response = await page.goto("/no-such-page/");
  expect(response?.status()).toBe(404);
  await expect(noindex).not.toHaveCount(0);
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
});
