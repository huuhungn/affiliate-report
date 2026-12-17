// Which backend answers api.ts: the legacy HTTP server on this machine, or the user's Firestore data. The choice lives
// in localStorage so it survives reloads; the login page sets it. Zero-dependency (runs under `node --test`).
export type DataMode = "legacy" | "cloud";

export const DATA_MODE_KEY = "ar.dataSource";

export function dataMode(): DataMode {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(DATA_MODE_KEY) === "cloud" ? "cloud" : "legacy";
  } catch {
    return "legacy"; // storage blocked: the HTTP server still works
  }
}

export const isCloud = () => dataMode() === "cloud";

export function setDataMode(mode: DataMode) {
  if (mode === "cloud") localStorage.setItem(DATA_MODE_KEY, "cloud");
  else localStorage.removeItem(DATA_MODE_KEY);
}

export const CLOUD_ONLY_MESSAGE = "Chế độ đám mây đang bật: tính năng này chỉ dùng được ở chế độ lưu trên máy. Điện thoại nhập thẳng vào đám mây nên không cần ghép đôi hay gói đồng bộ.";
