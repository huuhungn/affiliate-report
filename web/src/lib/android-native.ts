type AffiliateReportAndroidBridge = {
  /** The app's facts as JSON (APKs newer than 3.2, which have no local server): see AndroidRuntime. */
  runtimeInfo?: () => string;
  /** Opens the Android share sheet for a PNG given as base64 (APKs built after 2.5.0). */
  shareImage?: (pngBase64: string, filename: string) => void;
  /** Keeps what the home screen widget shows; "" clears it (APKs built after 3.5.0). */
  updateWidget?: (payload: string) => void;
  /** Keeps the running LIVE's countdown notification; "" ends it (APKs built after 3.7.0). */
  updateLiveTimer?: (payload: string) => void;
  /** The page a widget tap, notification or app shortcut asked for, once; "" is none (APKs built after 3.7.0). */
  takeOpenRequest?: () => string;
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

/**
 * What the Android app says about itself. `update` is set only by the internal CI build, which reads a synthetic signed
 * feed from the CI runner; a published APK never sets it.
 */
export type AndroidRuntime = {
  version: string;
  /** v2.x data is still in the app's storage and was never moved to the cloud (affiliate_report/legacy_data.py's rule). */
  legacyUnmigrated: boolean;
  update?: { feedUrl: string; keyId: string; publicKey: string; apkHost: string };
};

/** The Android app's facts, or null outside it (and in APKs of 3.2 and older, which still run their own server). */
export function androidRuntime(): AndroidRuntime | null {
  const info = typeof window === "undefined" ? undefined : window.AffiliateReportAndroid?.runtimeInfo;
  if (typeof info !== "function") return null;
  try {
    const value = JSON.parse(info.call(window.AffiliateReportAndroid)) as Partial<AndroidRuntime>;
    if (typeof value.version !== "string" || !value.version) return null;
    const update = value.update;
    return {
      version: value.version,
      // Anything but a plain "no" keeps the notice: v3.1 is the safe answer, as on the desktop.
      legacyUnmigrated: value.legacyUnmigrated !== false,
      ...(update && typeof update.feedUrl === "string" && typeof update.keyId === "string" && typeof update.publicKey === "string" && typeof update.apkHost === "string" ? { update } : {}),
    };
  } catch {
    return null;
  }
}

const androidBridge = () => (typeof window === "undefined" ? undefined : window.AffiliateReportAndroid);

/** The Android app's share sheet for images, or null outside the app (and in APKs without it). */
export function androidImageShare() {
  const bridge = androidBridge();
  const share = bridge?.shareImage;
  return typeof share === "function" ? (pngBase64: string, filename: string) => share.call(bridge, pngBase64, filename) : null;
}

/** The home screen widget's mailbox, or null outside the app (and in APKs without it). */
export function androidHomeWidget() {
  const bridge = androidBridge();
  const update = bridge?.updateWidget;
  return typeof update === "function" ? (payload: string) => update.call(bridge, payload) : null;
}

/** The LIVE countdown notification's mailbox, or null outside the app (and in APKs without it). */
export function androidLiveTimer() {
  const bridge = androidBridge();
  const update = bridge?.updateLiveTimer;
  return typeof update === "function" ? (payload: string) => update.call(bridge, payload) : null;
}

/** Asks the app for the page a tap outside it asked for, or null outside the app (and in APKs without it). */
export function androidOpenRequest() {
  const bridge = androidBridge();
  const take = bridge?.takeOpenRequest;
  return typeof take === "function" ? () => take.call(bridge) : null;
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

/** The APK a verified feed offers (lib/android-update.ts), as the app downloads and checks it again. */
export type AndroidApkRequest = { url: string; name: string; version: string; size: number; sha256: string };

/** A 250 MB APK over a slow connection: the app answers when the installer opens or the download fails. */
const INSTALL_TIMEOUT_MS = 15 * 60_000;

/**
 * Asks the app to download the APK, check its size and SHA-256 against the verified feed and open Android's installer.
 * Resolves once the installer is open, with what the app checked; rejects with the app's reason. Null outside the app.
 */
export function androidApkInstall() {
  const port = messagePort();
  if (!port) return null;
  return async (apk: AndroidApkRequest) => {
    const reply = await ask(port, { type: "install-apk", ...apk }, INSTALL_TIMEOUT_MS, "Android chưa xác nhận tải APK. Hãy thử lại hoặc mở trang phát hành.");
    if (reply.error !== undefined) throw new Error(typeof reply.error === "string" && reply.error ? reply.error : "Android không thể xác minh APK.");
    if (reply.sha256 !== apk.sha256.toUpperCase() || reply.size !== apk.size || reply.version !== apk.version) {
      throw new Error("APK được Android nhận không khớp gói đã xác minh.");
    }
  };
}

/** The part of @capacitor/local-notifications the page uses, as Capacitor injects it: the package is never imported. */
export type LocalNotificationsPlugin = {
  checkPermissions: () => Promise<{ display: string }>;
  checkExactNotificationSetting: () => Promise<{ exact_alarm: string }>;
  requestPermissions: () => Promise<{ display: string }>;
  createChannel: (channel: { id: string; name: string; importance: number }) => Promise<void>;
  getPending: () => Promise<{ notifications: Array<{ id: number; title?: string; body?: string; extra?: unknown }> }>;
  cancel: (options: { notifications: Array<{ id: number }> }) => Promise<void>;
  schedule: (options: { notifications: Array<Record<string, unknown>> }) => Promise<unknown>;
  getDeliveredNotifications: () => Promise<{ notifications: Array<{ id: number; tag?: string; title?: string; body?: string }> }>;
  removeDeliveredNotifications: (options: { notifications: Array<{ id: number; tag?: string }> }) => Promise<void>;
  addListener: (event: "localNotificationActionPerformed", listener: (event?: { notification?: { id?: number } }) => void) => { remove: () => unknown };
};

/** Phone notifications, or null outside the Android app. */
export function androidNotifications(): LocalNotificationsPlugin | null {
  if (!androidBridge()) return null;
  const { Capacitor } = window as { Capacitor?: { Plugins?: { LocalNotifications?: LocalNotificationsPlugin } } };
  return Capacitor?.Plugins?.LocalNotifications ?? null;
}
