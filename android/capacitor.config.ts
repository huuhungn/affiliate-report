import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "vn.io.huuhungn.affiliatereport",
  appName: "Affiliate Report",
  webDir: "web-bootstrap",
  android: {
    path: "native",
    backgroundColor: "#f6f7f4",
    // Firebase JS SDK 12 is compiled to ES2020 (optional chaining, nullish coalescing): Chrome 80 is the first WebView that parses it.
    minWebViewVersion: 80,
    webContentsDebuggingEnabled: false,
  },
  server: {
    allowNavigation: ["127.0.0.1"],
  },
};

export default config;
