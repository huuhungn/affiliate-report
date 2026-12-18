import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// The one version source (scripts/sync_version.py copies it elsewhere); the bundle reports it in device heartbeats.
const appVersion = /APP_VERSION = "([^"]+)"/.exec(readFileSync(new URL("../affiliate_report/version.py", import.meta.url), "utf8"))?.[1] ?? "";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  // Always inlined ("0" unless the emulator CI variant sets it), so a release bundle drops the emulator branch of
  // src/lib/firebase-config.ts and carries no emulator host (web/src/lib/cloud/bundle.test.mjs checks web/out).
  env: { NEXT_PUBLIC_FIREBASE_EMULATOR: process.env.NEXT_PUBLIC_FIREBASE_EMULATOR === "1" ? "1" : "0", NEXT_PUBLIC_APP_VERSION: appVersion },
};

export default nextConfig;
