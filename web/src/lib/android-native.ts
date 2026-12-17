type AffiliateReportAndroidBridge = {
  download: (url: string, filename: string, mimeType: string) => void;
  /** Opens the Android share sheet for a PNG given as base64 (APKs built after 2.5.0). */
  shareImage?: (pngBase64: string, filename: string) => void;
  /** Asks Android where to save a file given as base64 (cloud-mode exports; APKs built for 3.0). */
  saveFile?: (base64: string, filename: string, mimeType: string) => void;
  /** Starts Android's Google account sheet; the answer comes back as the `affiliate-report-google-sign-in` event (3.0). */
  googleSignIn?: () => void;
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

const androidBridge = () => (typeof window === "undefined" ? undefined : window.AffiliateReportAndroid);

/** The Android app's share sheet for images, or null outside the app (and in APKs without it). */
export function androidImageShare() {
  const bridge = androidBridge();
  const share = bridge?.shareImage;
  return typeof share === "function" ? (pngBase64: string, filename: string) => share.call(bridge, pngBase64, filename) : null;
}

/** Must match SAVED_FILE_SOURCE in MainActivity.java: the app answers a save through the download events under this name. */
export const SAVED_FILE_SOURCE = "saved-file";
/** The picker waits for the user, so this is generous; it only frees the page when the app never answers. */
const SAVE_TIMEOUT_MS = 5 * 60_000;
const GOOGLE_TIMEOUT_MS = 5 * 60_000;

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** Resolves on the first event of `names` that `read` turns into a value; rejects on timeout or when starting throws. */
function nativeAnswer<T>(names: string[], timeoutMs: number, timeoutMessage: string, read: (event: Event) => T | undefined, start: () => void) {
  return new Promise<T>((resolve, reject) => {
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      for (const name of names) window.removeEventListener(name, settle);
    };
    const settle = (event: Event) => {
      let value: T | undefined;
      try {
        value = read(event);
      } catch (reason) {
        cleanup();
        reject(reason);
        return;
      }
      if (value === undefined) return;
      cleanup();
      resolve(value);
    };
    for (const name of names) window.addEventListener(name, settle);
    timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    try {
      start();
    } catch (reason) {
      cleanup();
      reject(reason);
    }
  });
}

/**
 * The Android app's "save as" for bytes built in the page (the cloud mode has no server to download from), or null
 * outside the app. Resolves once the file is written, rejects with the app's reason (a cancelled picker included).
 */
export function androidFileSave() {
  const bridge = androidBridge();
  const save = bridge?.saveFile;
  if (typeof save !== "function") return null;
  return (bytes: ArrayBuffer | Uint8Array, filename: string, mimeType: string) =>
    nativeAnswer<true>(
      ["affiliate-report-download-ready", "affiliate-report-download-error"],
      SAVE_TIMEOUT_MS,
      "Android chưa lưu được tệp. Hãy thử lại.",
      (event) => {
        const detail = (event as CustomEvent<{ source?: string; message?: string }>).detail;
        if (detail?.source !== SAVED_FILE_SOURCE) return undefined;
        if (event.type === "affiliate-report-download-error") throw new Error(detail.message || "Android không lưu được tệp.");
        return true;
      },
      () => save.call(bridge, toBase64(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)), filename, mimeType),
    ).then(() => undefined);
}

/** The codes the app puts in `error` of the Google sign-in event, as the Firebase codes the login page already words. */
const GOOGLE_ERRORS: Record<string, string> = {
  cancelled: "auth/popup-closed-by-user",
  "no-account": "auth/android-no-google-account",
};

const withCode = (message: string, code: string) => Object.assign(new Error(message), { code });

/**
 * Android's own Google account sheet, or null outside the app. Google's web popup does not work in a WebView, so the app
 * returns a Google ID token and the page signs in to Firebase with it (`signInWithCredential`).
 */
export function androidGoogleSignIn() {
  const bridge = androidBridge();
  const start = bridge?.googleSignIn;
  if (typeof start !== "function") return null;
  return () =>
    nativeAnswer<string>(
      ["affiliate-report-google-sign-in"],
      GOOGLE_TIMEOUT_MS,
      "Android chưa trả lời đăng nhập Google.",
      (event) => {
        const detail = (event as CustomEvent<{ idToken?: string; error?: string }>).detail;
        if (typeof detail?.idToken === "string" && detail.idToken) return detail.idToken;
        throw withCode("Google sign-in failed", GOOGLE_ERRORS[detail?.error ?? ""] ?? "auth/android-google-failed");
      },
      () => start.call(bridge),
    );
}
