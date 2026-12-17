type AffiliateReportAndroidBridge = {
  download: (url: string, filename: string, mimeType: string) => void;
  /** Opens the Android share sheet for a PNG given as base64 (APKs built after 2.5.0). */
  shareImage?: (pngBase64: string, filename: string) => void;
};

/**
 * The app's message channel (WebViewCompat.addWebMessageListener, APKs built for 3.0). Unlike the JavaScript interface
 * above it exists only in frames of the app's own origin, and the app answers each request on it by id.
 */
type AndroidMessagePort = {
  postMessage: (message: string) => void;
  onmessage: ((event: { data: unknown }) => void) | null;
};

declare global {
  interface Window {
    AffiliateReportAndroid?: AffiliateReportAndroidBridge;
    AffiliateReportAndroidMessages?: AndroidMessagePort;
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

const messagePort = () => {
  const port = typeof window === "undefined" ? undefined : window.AffiliateReportAndroidMessages;
  return port && typeof port.postMessage === "function" ? port : null;
};

/** Mirrors MAX_SAVED_FILE_BYTES in MainActivity.java: the app refuses more, so the page says so before sending it. */
export const MAX_SAVED_FILE_BYTES = 25 * 1024 * 1024;
/** The picker waits for the user, so this is generous; it only frees the page when the app never answers. */
const REQUEST_TIMEOUT_MS = 5 * 60_000;

type Reply = { id?: unknown; error?: unknown; [key: string]: unknown };
const pending = new Map<string, (reply: Reply) => void>();
let requests = 0;

const onReply = (event: { data: unknown }) => {
  let reply: Reply;
  try {
    reply = JSON.parse(String(event.data));
  } catch {
    return;
  }
  if (typeof reply?.id === "string") pending.get(reply.id)?.(reply);
};

/** One request to the app and its answer, matched by id, so two requests in flight never see each other's reply. */
function ask(port: AndroidMessagePort, request: Record<string, unknown>, timeoutMs: number, timeoutMessage: string) {
  return new Promise<Reply>((resolve, reject) => {
    const id = `${Date.now().toString(36)}-${(requests += 1)}`;
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    pending.set(id, (reply) => {
      window.clearTimeout(timer);
      pending.delete(id);
      resolve(reply);
    });
    port.onmessage = onReply;
    try {
      port.postMessage(JSON.stringify({ ...request, id }));
    } catch (reason) {
      window.clearTimeout(timer);
      pending.delete(id);
      reject(reason);
    }
  });
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/**
 * The Android app's "save as" for bytes built in the page (the cloud mode has no server to download from), or null
 * outside the app. Resolves once the file is written, rejects with the app's reason (a cancelled picker included).
 */
export function androidFileSave() {
  const port = messagePort();
  if (!port) return null;
  return async (bytes: ArrayBuffer | Uint8Array, filename: string, mimeType: string) => {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (data.length > MAX_SAVED_FILE_BYTES) throw new Error("Tệp quá lớn để lưu trên Android.");
    const reply = await ask(port, { type: "save-file", base64: toBase64(data), filename, mimeType }, REQUEST_TIMEOUT_MS, "Android chưa lưu được tệp. Hãy thử lại.");
    if (reply.error !== undefined) throw new Error(typeof reply.error === "string" && reply.error ? reply.error : "Android không lưu được tệp.");
  };
}

/** The codes the app puts in `error` of a Google sign-in reply, as the Firebase codes the login page already words. */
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
  const port = messagePort();
  if (!port) return null;
  return async () => {
    const reply = await ask(port, { type: "google-sign-in" }, REQUEST_TIMEOUT_MS, "Android chưa trả lời đăng nhập Google.");
    if (typeof reply.idToken === "string" && reply.idToken) return reply.idToken;
    throw withCode("Google sign-in failed", GOOGLE_ERRORS[String(reply.error)] ?? "auth/android-google-failed");
  };
}
