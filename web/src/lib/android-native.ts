type AffiliateReportAndroidBridge = {
  download: (url: string, filename: string, mimeType: string) => void;
  /** Opens the Android share sheet for a PNG given as base64 (APKs built after 2.5.0). */
  shareImage?: (pngBase64: string, filename: string) => void;
};

declare global {
  interface Window {
    AffiliateReportAndroid?: AffiliateReportAndroidBridge;
  }
}

export function requestAndroidNativeDownload(url: string, filename: string, mimeType: string) {
  const bridge = window.AffiliateReportAndroid;
  if (!bridge || typeof bridge.download !== "function") {
    throw new Error("Ứng dụng Android chưa sẵn sàng nhận tệp. Hãy đóng và mở lại ứng dụng.");
  }
  bridge.download(url, filename, mimeType);
}

/** The Android app's share sheet for images, or null outside the app (and in APKs without it). */
export function androidImageShare() {
  const bridge = typeof window === "undefined" ? undefined : window.AffiliateReportAndroid;
  const share = bridge?.shareImage;
  return typeof share === "function" ? (pngBase64: string, filename: string) => share.call(bridge, pngBase64, filename) : null;
}
