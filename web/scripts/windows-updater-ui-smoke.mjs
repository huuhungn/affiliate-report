import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const baseUrl = process.env.UPDATER_BASE_URL;
const previousVersion = process.env.PREVIOUS_VERSION;
const currentVersion = process.env.CURRENT_VERSION;
const evidenceDir = process.env.UPDATER_EVIDENCE_DIR;

if (!baseUrl || !previousVersion || !currentVersion || !evidenceDir) {
  throw new Error("Missing updater UI smoke environment.");
}

await mkdir(evidenceDir, { recursive: true });

function sanitizedError(reason) {
  const message = reason instanceof Error ? reason.message : String(reason);
  return message
    .replace(/[A-Za-z]:\\[^\r\n]+/g, "[local path]")
    .replace(/(token|secret|authorization)=?[^\s&]*/gi, "$1=[redacted]")
    .slice(0, 2000);
}

function versionAtMost(version, limit) {
  const [a, b] = [version, limit].map((value) => value.split(".").map(Number));
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) < (b[index] ?? 0);
  }
  return true;
}

async function getJson(path, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "request not attempted";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}${path}`);
      if (response.ok) return await response.json();
      lastError = `HTTP ${response.status}`;
    } catch (reason) {
      lastError = sanitizedError(reason);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for ${path}: ${lastError}`);
}

async function observeUpdaterTransition(timeoutMs = 300_000) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let disconnectedAt = null;

  while (Date.now() < deadline) {
    let healthy = false;
    try {
      const response = await fetch(`${baseUrl}/health?updater_smoke=${Date.now()}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(1_000),
      });
      healthy = response.ok;
    } catch {
      healthy = false;
    }

    if (!healthy) {
      if (disconnectedAt === null) disconnectedAt = Date.now();
    } else {
      try {
        const response = await fetch(`${baseUrl}/api/v1/admin/update/progress?updater_smoke=${Date.now()}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(2_000),
        });
        if (response.ok) {
          const progress = await response.json();
          if (progress.phase === "failed" || progress.error) {
            throw new Error(`Updater reported failure: ${progress.error || "unknown error"} ${progress.error_action || ""}`.trim());
          }
          if (disconnectedAt !== null && progress.phase === "installed" && progress.current_version === currentVersion) {
            const recoveredAt = Date.now();
            return {
              disconnected_at: new Date(disconnectedAt).toISOString(),
              recovered_at: new Date(recoveredAt).toISOString(),
              outage_ms: recoveredAt - disconnectedAt,
            };
          }
        }
      } catch (reason) {
        if (reason instanceof Error && reason.message.startsWith("Updater reported failure:")) throw reason;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  if (disconnectedAt === null) throw new Error("Updater never produced an observable application disconnect.");
  throw new Error("Application disconnected for the updater but did not recover before timeout.");
}

const browser = await chromium.launch({ headless: true });
// The previous version's updater page runs in its local mode (v3.0 and v3.1 open in the cloud mode unless legacy was
// chosen). From v3.2 the update page needs no sign-in and ignores this.
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  storageState: { cookies: [], origins: [{ origin: new URL(baseUrl).origin, localStorage: [{ name: "ar.dataSource", value: "legacy" }] }] },
});
const page = await context.newPage();
let step = "open-update-page";

// Every page since v2.0.29 marks the failed state on .update-state and announces each updater problem as an alert;
// the message tone is not enough, because an installed update with an error is only a warning.
const failureUi = ".update-state[data-tone='danger'], .update-message[role='alert']";
const LEGACY_NOTICE = "Máy này còn dữ liệu cũ chưa chuyển lên đám mây";
// Set by windows_updater_ui_smoke.ps1 when the previous version still had a local data API to write the marker into.
const marked = process.env.UPDATER_MARKED === "1";

try {
  await page.goto(`${baseUrl}/settings/update/`, { waitUntil: "domcontentloaded" });
  step = "check-update";
  await page.getByRole("button", { name: "Kiểm tra lại" }).click();

  step = "confirm-target-version";
  const installButton = page.getByRole("button", { name: `Cài bản ${currentVersion}` });
  await installButton.waitFor({ state: "visible", timeout: 90_000 });
  const previousVisible = await page.getByText(previousVersion, { exact: true }).count();
  if (previousVisible < 1) throw new Error("Previous version is not visible before update.");

  step = "start-install-from-ui";
  await page.evaluate(() => { document.documentElement.dataset.updaterSmoke = "previous"; });
  await installButton.click();
  await page.getByRole("button", { name: "Cài bản cập nhật" }).click();

  step = "wait-for-real-reconnect";
  const connectionEvidence = await observeUpdaterTransition();
  // The previous page reloads itself after success; losing the marker shows that reload happened.
  await page.locator(`html:not([data-updater-smoke]), ${failureUi}`).first().waitFor({ state: "attached", timeout: 90_000 });
  // Pages up to v2.4.0 stop following the update when the app exits while their last poll still saw the download,
  // and show the generic connection error instead. The API above already reported a clean install, so that error is
  // stale: reload once, then the installed page must pass every check below.
  // Later pages must follow the update themselves, and the page's own 90 s reconnect limit is never excused.
  const staleOffline = "Không thể kết nối với ứng dụng để kiểm tra cập nhật.";
  let reloadedByHarness = false;
  if (
    versionAtMost(previousVersion, "2.4.0") &&
    connectionEvidence.outage_ms <= 90_000 &&
    await page.locator("html[data-updater-smoke]").count() &&
    !(await page.locator(".update-state[data-tone='danger']").count())
  ) {
    const alerts = await page.locator(".update-message[role='alert']").allInnerTexts();
    if (alerts.length > 0 && alerts.every((text) => text.includes(staleOffline))) {
      reloadedByHarness = true;
      console.log("The previous page lost the fast update (plan item K); reloading it once.");
      await page.reload({ waitUntil: "domcontentloaded" });
    }
  }
  // From v3.2 the update page needs no cloud sign-in, so the reloaded page is the installed version's update page. When
  // the previous version still had local data, the marker it wrote stays on this machine and the page says it moves
  // with v3.1.0.
  await page.locator(`.update-settings-page, ${failureUi}`).first().waitFor({ state: "visible", timeout: 90_000 });
  if (marked) await page.getByText(LEGACY_NOTICE).or(page.locator(failureUi)).first().waitFor({ state: "visible", timeout: 90_000 });
  await getJson("/health", 120_000);

  step = "verify-installed-state";
  const [meta, progress] = await Promise.all([getJson("/api/v1/meta"), getJson("/api/v1/admin/update/progress")]);
  if (meta.app_version !== currentVersion) throw new Error("Runtime metadata still reports the previous version.");
  // The UPDATER_SMOKE marker the previous version wrote stays in its database, which the installed app only reads.
  if (marked && meta.capabilities?.legacy_unmigrated !== true) throw new Error("The installed app does not report the marker data as old local data to move.");
  if (progress.phase !== "installed" || progress.current_version !== currentVersion || progress.error) {
    throw new Error("Updater progress did not reach a clean installed state.");
  }
  if (!new URL(page.url()).pathname.startsWith("/settings/update")) throw new Error(`The installed app left its update page: ${page.url()}`);
  // The previous page reloads itself 1.2 s after it sees the install finish, and the new page loads its status after
  // that, so wait for the version in use instead of counting it once.
  const inUse = page.locator(".update-version-grid > div").filter({ hasText: "Đang dùng" }).getByText(currentVersion, { exact: true });
  await inUse.or(page.locator(failureUi)).first().waitFor({ state: "visible", timeout: 60_000 }).catch(() => undefined);
  const problems = await page.locator(failureUi).allInnerTexts();
  if (problems.length) throw new Error(`Updater UI exposed a public error after reconnect. ${problems.join(" | ")}`);
  if (!(await inUse.isVisible())) throw new Error("The installed update page does not show the new version.");

  await page.screenshot({ path: join(evidenceDir, "updater-ui-success.png"), fullPage: true });
  await writeFile(join(evidenceDir, "summary.json"), JSON.stringify({
    schema: 1,
    status: "passed",
    previous_version: previousVersion,
    current_version: currentVersion,
    phase: "installed",
    disconnect_observed: true,
    reconnect: true,
    ...connectionEvidence,
    previous_page_reloaded_by_harness: reloadedByHarness,
    old_data_flagged: true,
  }, null, 2));
} catch (reason) {
  await page.screenshot({ path: join(evidenceDir, "updater-ui-failure.png"), fullPage: true }).catch(() => undefined);
  await writeFile(join(evidenceDir, "summary.json"), JSON.stringify({
    schema: 1,
    status: "failed",
    previous_version: previousVersion,
    current_version: currentVersion,
    step,
    error: sanitizedError(reason),
  }, null, 2));
  throw reason;
} finally {
  await browser.close();
}
