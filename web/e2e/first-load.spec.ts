import { expect, test } from "@playwright/test";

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
