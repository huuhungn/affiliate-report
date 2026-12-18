// Which backend answers api.ts: the user's Firestore data (the default since v3.0), or the legacy HTTP server on this
// machine. The choice lives in localStorage so it survives reloads; the login page sets it. Zero-dependency (runs under
// `node --test`).
export type DataMode = "legacy" | "cloud";

export const DATA_MODE_KEY = "ar.dataSource";

export function dataMode(): DataMode {
  try {
    if (typeof localStorage === "undefined") return "legacy"; // no browser storage (tests, prerender): nothing to sign in with
    return localStorage.getItem(DATA_MODE_KEY) === "legacy" ? "legacy" : "cloud";
  } catch {
    return "legacy"; // storage blocked: the HTTP server still works
  }
}

export const isCloud = () => dataMode() === "cloud";

/** Older builds read any value but "cloud" as legacy, so the explicit "legacy" also keeps them on the local server. */
export function setDataMode(mode: DataMode) {
  localStorage.setItem(DATA_MODE_KEY, mode);
}

export const CLOUD_ONLY_MESSAGE = "Chế độ đám mây đang bật: tính năng này chỉ dùng được ở chế độ lưu trên máy. Điện thoại nhập thẳng vào đám mây nên không cần ghép đôi hay gói đồng bộ.";
