import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { findClippedElements } from "./clipping";

const FIXTURES = resolve(__dirname, "..", "..", "tests", "fixtures");
// Unique per run: every spec shares one e2e database.
const RUN = Date.now().toString(36).toUpperCase();
const ACCOUNT = `UNDOID_${RUN}`;
const FIRST = `affiliate_orders_undo_${RUN}_a.xlsx`;
const SECOND = `affiliate_orders_undo_${RUN}_b.xlsx`;
const STALE = "Lần nhập này đã thay đổi kể từ lúc xem trước nên chưa hoàn tác gì. Hãy xem lại lịch sử nhập rồi thử lại.";
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

async function importFile(page: Page, fixture: string, name: string) {
  const response = await page.request.post("/api/v1/imports", {
    multipart: {
      account: ACCOUNT,
      file: { name, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: readFileSync(resolve(FIXTURES, fixture)) },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).batch_id as number;
}

test("an undo confirmed after another tab replaced the import under the same id removes nothing", async ({ page }) => {
  expect((await page.request.post("/api/v1/accounts", { data: { code: ACCOUNT, display_name: ACCOUNT } })).ok()).toBe(true);
  const batchId = await importFile(page, "affiliate_orders_e2e-sample.xlsx", FIRST);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/imports/");
  await page.locator(".import-item").filter({ hasText: FIRST }).getByRole("button", { name: "Hoàn tác lần nhập này" }).click();
  const dialog = page.locator("dialog.confirm-dialog[open]");
  await expect(dialog).toContainText(FIRST);

  // Meanwhile another tab undoes it and imports another file for the same account, which SQLite gives
  // the same id. If another spec's import took the id first, the confirmation is sent to the new one's.
  const preview = await (await page.request.get(`/api/v1/imports/${batchId}/undo-preview`)).json();
  const undone = await page.request.delete(`/api/v1/imports/${batchId}`, { data: { confirmation: preview.confirmation, identity: preview.identity } });
  expect(undone.ok()).toBe(true);
  const replacement = await importFile(page, "affiliate_orders_e2e-ids.xlsx", SECOND);
  if (replacement !== batchId) {
    await page.route(`**/api/v1/imports/${batchId}`, (route) => route.continue({ url: route.request().url().replace(/\d+$/, String(replacement)) }));
  }

  await dialog.getByLabel(/Nhập chính xác/).fill(await dialog.locator("label strong").innerText());
  await dialog.getByRole("button", { name: "Hoàn tác lần nhập" }).click();

  await expect(page.locator(".upload-result")).toHaveText(STALE);
  await expect(page.locator("dialog.confirm-dialog[open]")).toHaveCount(0);
  // The history refreshes: the previewed file is gone and the other tab's import is listed and still on record.
  await expect(page.locator(".import-item").filter({ hasText: FIRST })).toHaveCount(0);
  await expect(page.locator(".import-item").filter({ hasText: SECOND })).toHaveCount(1);
  const kept = await page.request.get(`/api/v1/imports/${replacement}/undo-preview`);
  expect(kept.ok()).toBe(true);
  expect((await kept.json()).filename).toBe(SECOND);
  await expect(page.locator("body")).not.toBeFocused();

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expect.poll(() => findClippedElements(page), { message: `${viewport.width}px` }).toEqual([]);
  }
});
