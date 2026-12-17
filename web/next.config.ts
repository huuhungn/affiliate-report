import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  // Always inlined ("0" unless the emulator CI variant sets it), so a release bundle drops the emulator branch of
  // src/lib/firebase-config.ts and carries no emulator host (web/src/lib/cloud/bundle.test.mjs checks web/out).
  env: { NEXT_PUBLIC_FIREBASE_EMULATOR: process.env.NEXT_PUBLIC_FIREBASE_EMULATOR === "1" ? "1" : "0" },
};

export default nextConfig;
