import { defineConfig } from "@playwright/test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(__dirname, "..");
const port = Number(process.env.E2E_PORT ?? 8123);
const venvPython = join(repoRoot, ".venv", "Scripts", "python.exe");
const python = process.env.E2E_PYTHON ?? (existsSync(venvPython) ? venvPython : "python");
// Database tạm mỗi lần chạy: kịch bản kiểm cả trạng thái rỗng sau khi hoàn tác.
const dataDir = mkdtempSync(join(tmpdir(), "tiktok-affiliate-e2e-"));

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    // These specs drive the local server; the cloud mode (the default since v3.0) is covered by the emulator suites.
    storageState: { cookies: [], origins: [{ origin: `http://127.0.0.1:${port}`, localStorage: [{ name: "ar.dataSource", value: "legacy" }] }] },
  },
  webServer: {
    // Playwright's request client (route.fetch, page.request) reuses idle connections with no timeout of its own, so a
    // reuse right as uvicorn drops one after its 5 s keep-alive fails with "socket hang up" or "read ECONNRESET".
    // 3600 s outlasts any run, so the server never drops one. Plain uvicorn because run_api.py has no keep-alive
    // option; its loopback guard adds nothing with --host 127.0.0.1.
    command: `"${python}" -m uvicorn affiliate_report.api:app --host 127.0.0.1 --port ${port} --timeout-keep-alive 3600`,
    cwd: repoRoot,
    url: `http://127.0.0.1:${port}/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      AUTH_MODE: "local",
      DATABASE_URL: `sqlite:///${join(dataDir, "e2e.db").replace(/\\/g, "/")}`,
      WEB_STATIC_DIR: join(repoRoot, "web", "out"),
    },
  },
});
