import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "vn.io.huuhungn.affiliatereport",
  appName: "Affiliate Report",
  // The Next.js static export, served by Capacitor at https://localhost (MainActivity serves its per-route index.html).
  webDir: "../web/out",
  android: {
    path: "native",
    backgroundColor: "#f6f7f4",
    // Firebase JS SDK 12 is compiled to ES2020 (optional chaining, nullish coalescing): Chrome 80 is the first WebView that parses it.
    minWebViewVersion: 80,
    // Unset: on in the debuggable CI builds (their smoke drives the page over DevTools), off in the published APK.
  },
};

export default config;
