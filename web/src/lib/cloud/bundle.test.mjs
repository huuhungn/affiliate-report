// A release has no emulator in it: the config module and, when web/out exists, the exported bundle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const CONFIG = new URL("../firebase-config.ts", import.meta.url).href;
const OUT = fileURLToPath(new URL("../../../out", import.meta.url));

const configWith = (flag) =>
  JSON.parse(
    execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "-e", `import(${JSON.stringify(CONFIG)}).then((m) => console.log(JSON.stringify({ emulator: m.FIREBASE_EMULATOR, hosts: m.emulatorHosts, project: m.firebaseConfig.projectId })))`], {
      env: { ...process.env, NEXT_PUBLIC_FIREBASE_EMULATOR: flag },
      encoding: "utf8",
    }),
  );

test("without the flag the config is the real project and has no emulator host", () => {
  for (const flag of ["", "0", "true"]) assert.deepEqual(configWith(flag), { emulator: false, hosts: null, project: "affiliate-report-app" });
});

test("with the flag the config points at the local emulators and a demo project", () => {
  assert.deepEqual(configWith("1"), { emulator: true, hosts: { auth: "http://127.0.0.1:9099", firestoreHost: "127.0.0.1", firestorePort: 8088 }, project: "demo-affiliate-report" });
});

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(js|html|json|map)$/.test(name) ? [path] : [];
  });
}

test("the exported release bundle carries no emulator host or demo project", { skip: !existsSync(OUT) && "no web/out: run `pnpm build` first" }, () => {
  const found = files(OUT).filter((file) => /demo-affiliate-report|127\.0\.0\.1:9099/.test(readFileSync(file, "utf8")));
  assert.deepEqual(found, [], "an emulator build is in web/out; rebuild without NEXT_PUBLIC_FIREBASE_EMULATOR");
});
