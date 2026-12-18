import { verifyAsync } from "@noble/ed25519";

/**
 * The Android app's update check. After 3.2 the APK has no local server, so the page reads the signed feed itself and
 * applies the same rules as `verify_update_manifest_bytes` in affiliate_report/updater.py before the app downloads
 * anything. The app checks the APK's size and SHA-256 again before Android's installer sees it, and Android only
 * installs an APK signed with the same key and a higher versionCode.
 */

/** TRUSTED_UPDATE_KEYS of affiliate_report/updater.py; tests/test_android_update_contract.py fails when they differ. */
export const TRUSTED_UPDATE_KEYS: Readonly<Record<string, string>> = {
  "tiktok-report-updates-2026-08": "hA5aOGFJdfDjtm9ME52d/2lBMlAPLao+bg5wlPM4Tm0=",
};

/** DEFAULT_UPDATE_FEED_URL, then FALLBACK_UPDATE_FEED_URLS of affiliate_report/updater.py, in that order. */
export const UPDATE_FEED_URLS: readonly string[] = [
  "https://raw.githubusercontent.com/huuhungn/affiliate-report/main/stable.json",
  "https://raw.githubusercontent.com/anhtahaylove/affiliate-report/main/stable.json",
  "https://raw.githubusercontent.com/anhtahaylove/tiktok-affiliate-report/main/stable.json",
];

/** The only host a release APK is downloaded from (release assets); MainActivity.java keeps the same list. */
export const APK_HOSTS: readonly string[] = ["github.com"];

const UPDATE_SCHEMA = "tiktok-affiliate-report.update.v1";
const UPDATE_APP_ID = "tiktok-affiliate-report";
const UPDATE_CHANNEL = "stable";
const UPDATE_BOOTSTRAP_PROTOCOL = 1;
const MAX_INSTALLER_BYTES = 250 * 1024 * 1024;
const MAX_ANDROID_APK_BYTES = 250 * 1024 * 1024;
const MAX_BOOTSTRAP_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_SIGNATURE_BYTES = 16 * 1024;
const FEED_TIMEOUT_MS = 15_000;
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;
const INSTALLER_RE = /^(?:TikTok)?AffiliateReportSetup-v(\d+\.\d+\.\d+)\.exe$/;
const ANDROID_APK_RE = /^AffiliateReport-v(\d+\.\d+\.\d+)-arm64\.apk$/;
const BOOTSTRAP_RE = /^(?:TikTok)?AffiliateUpdater-v(\d+\.\d+\.\d+)\.ps1$/;
const SHA256_RE = /^[0-9A-Fa-f]{64}$/;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export class UpdateError extends Error {}

export type AndroidApk = { name: string; url: string; size: number; sha256: string; version: string; min_sdk: number; abis: string[] };

export type UpdateManifest = {
  version: string;
  release_url: string;
  published_at: unknown;
  android?: AndroidApk;
};

export type AndroidUpdateCheck = {
  current_version: string;
  latest_version: string;
  available: boolean;
  release_url: string;
  published_at: string | null;
  apk: AndroidApk | null;
};

export function parseVersion(value: string): [number, number, number] {
  const match = VERSION_RE.exec(value.trim());
  if (!match) throw new UpdateError(`Phiên bản không hợp lệ: ${value}.`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(left: string, right: string) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  return 0;
}

function strictBase64(value: string, message: string) {
  if (!BASE64_RE.test(value)) throw new UpdateError(message);
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function requireHttpsUrl(value: string, message: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UpdateError(message);
  }
  if (url.protocol !== "https:" || !url.host || url.username || url.password) throw new UpdateError(message);
  return value;
}

const fileName = (url: string) => new URL(url).pathname.split("/").pop() ?? "";
const text = (value: unknown) => String(value || "");
const isSize = (value: unknown, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= max;

function validateManifest(value: unknown): UpdateManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new UpdateError("Update manifest không đúng schema.");
  const manifest = value as Record<string, unknown>;
  if (manifest.schema !== UPDATE_SCHEMA) throw new UpdateError("Update manifest không đúng schema.");
  if (manifest.app_id !== UPDATE_APP_ID) throw new UpdateError("Update manifest không đúng app_id.");
  if (manifest.channel !== UPDATE_CHANNEL) throw new UpdateError("Update manifest không đúng channel.");
  const version = text(manifest.version);
  parseVersion(version);
  const releaseUrl = requireHttpsUrl(text(manifest.release_url), "Release URL không hợp lệ.");

  const installer = manifest.installer;
  if (!installer || typeof installer !== "object" || Array.isArray(installer)) throw new UpdateError("Update manifest thiếu installer.");
  const setup = installer as Record<string, unknown>;
  const name = text(setup.name);
  if (INSTALLER_RE.exec(name)?.[1] !== version) throw new UpdateError("Tên installer trong update manifest không hợp lệ.");
  if (!isSize(setup.size, MAX_INSTALLER_BYTES)) throw new UpdateError("Kích thước installer trong update manifest không hợp lệ.");
  if (!SHA256_RE.test(text(setup.sha256))) throw new UpdateError("SHA-256 installer trong update manifest không hợp lệ.");
  const installerUrl = requireHttpsUrl(text(setup.url), "Installer URL trong update manifest không hợp lệ.");
  if (fileName(installerUrl) !== name) throw new UpdateError("Installer URL không khớp tên file trong update manifest.");

  const bootstrap = manifest.bootstrap;
  if (bootstrap !== undefined && bootstrap !== null) {
    if (typeof bootstrap !== "object" || Array.isArray(bootstrap)) throw new UpdateError("Updater bootstrap trong update manifest không hợp lệ.");
    const helper = bootstrap as Record<string, unknown>;
    if (helper.protocol !== UPDATE_BOOTSTRAP_PROTOCOL) throw new UpdateError("Updater bootstrap dùng protocol không được hỗ trợ.");
    const helperVersion = text(helper.version);
    const helperName = text(helper.name);
    try {
      parseVersion(helperVersion);
    } catch {
      throw new UpdateError("Tên hoặc phiên bản updater bootstrap không hợp lệ.");
    }
    if (BOOTSTRAP_RE.exec(helperName)?.[1] !== helperVersion) throw new UpdateError("Tên hoặc phiên bản updater bootstrap không hợp lệ.");
    if (!isSize(helper.size, MAX_BOOTSTRAP_BYTES)) throw new UpdateError("Kích thước updater bootstrap không hợp lệ.");
    if (!SHA256_RE.test(text(helper.sha256))) throw new UpdateError("SHA-256 updater bootstrap không hợp lệ.");
    const helperUrl = requireHttpsUrl(text(helper.url), "Updater bootstrap URL không hợp lệ.");
    if (fileName(helperUrl) !== helperName) throw new UpdateError("Updater bootstrap URL không khớp tên file.");
  }

  const result: UpdateManifest = { version, release_url: releaseUrl, published_at: manifest.published_at };
  const android = manifest.android;
  if (android !== undefined && android !== null) {
    if (typeof android !== "object" || Array.isArray(android)) throw new UpdateError("Gói Android trong update manifest không hợp lệ.");
    const apk = android as Record<string, unknown>;
    const apkName = text(apk.name);
    if (ANDROID_APK_RE.exec(apkName)?.[1] !== version) throw new UpdateError("Tên APK trong update manifest không hợp lệ.");
    if (!isSize(apk.size, MAX_ANDROID_APK_BYTES)) throw new UpdateError("Kích thước APK trong update manifest không hợp lệ.");
    const apkSha256 = text(apk.sha256).toUpperCase();
    if (!SHA256_RE.test(apkSha256)) throw new UpdateError("SHA-256 APK trong update manifest không hợp lệ.");
    const apkUrl = requireHttpsUrl(text(apk.url), "APK URL trong update manifest không hợp lệ.");
    if (fileName(apkUrl) !== apkName) throw new UpdateError("APK URL không khớp tên file trong update manifest.");
    const minSdk = apk.min_sdk;
    if (typeof minSdk !== "number" || !Number.isInteger(minSdk) || minSdk < 24) throw new UpdateError("Android min SDK trong update manifest không hợp lệ.");
    const abis = apk.abis;
    if (!Array.isArray(abis) || abis.length !== 1 || abis[0] !== "arm64-v8a") throw new UpdateError("Danh sách ABI Android trong update manifest không hợp lệ.");
    result.android = { name: apkName, url: apkUrl, size: apk.size, sha256: apkSha256, version, min_sdk: minSdk, abis: ["arm64-v8a"] };
  }
  return result;
}

/** verify_update_manifest_bytes of updater.py: the signature first, then every field of the signed manifest. */
export async function verifyUpdateManifest(manifestBytes: Uint8Array, signatureBytes: Uint8Array, keys: Readonly<Record<string, string>> = TRUSTED_UPDATE_KEYS) {
  let signature: { key_id: string; signature: string };
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(signatureBytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    const fields = value as Record<string, unknown>;
    signature = { key_id: text(fields.key_id), signature: text(fields.signature) };
  } catch {
    throw new UpdateError("Chữ ký update không hợp lệ.");
  }
  const publicKey = Object.prototype.hasOwnProperty.call(keys, signature.key_id) ? keys[signature.key_id] : undefined;
  if (!publicKey) throw new UpdateError("Update manifest dùng key_id không được tin cậy.");
  let valid = false;
  try {
    const key = strictBase64(publicKey, "Chữ ký update manifest không hợp lệ.");
    const signed = strictBase64(signature.signature, "Chữ ký update manifest không hợp lệ.");
    // zip215: false is RFC 8032's strict check, the one the cryptography package does on the desktop.
    valid = key.length === 32 && signed.length === 64 && (await verifyAsync(signed, manifestBytes, key, { zip215: false }));
  } catch {
    valid = false;
  }
  if (!valid) throw new UpdateError("Chữ ký update manifest không hợp lệ.");
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
  } catch {
    throw new UpdateError("Update manifest không hợp lệ.");
  }
  return validateManifest(manifest);
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function readUrl(fetcher: Fetch, url: string, maxBytes: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetcher(url, { cache: "no-store", credentials: "omit", signal: controller.signal });
    } catch {
      throw new UpdateError("Không thể kết nối nguồn cập nhật.");
    }
    if (!response.ok) throw new UpdateError(`Nguồn cập nhật trả về HTTP ${response.status}.`);
    const declared = Number(response.headers.get("content-length"));
    if (declared > maxBytes) throw new UpdateError("Nguồn cập nhật trả về dữ liệu quá lớn.");
    const body = new Uint8Array(await response.arrayBuffer());
    if (body.length > maxBytes) throw new UpdateError("Nguồn cập nhật trả về dữ liệu quá lớn.");
    return body;
  } finally {
    clearTimeout(timer);
  }
}

/** _latest_release_with_fallback of updater.py: the first feed address that serves a valid signed manifest wins. */
export async function latestRelease({ feedUrls = UPDATE_FEED_URLS, keys = TRUSTED_UPDATE_KEYS, fetcher = fetch as Fetch } = {}) {
  let failure: unknown = new UpdateError("Không đọc được nguồn cập nhật.");
  for (const feedUrl of feedUrls) {
    try {
      requireHttpsUrl(feedUrl, "Nguồn cập nhật không hợp lệ.");
      const signatureUrl = new URL(`${fileName(feedUrl)}.sig`, feedUrl).toString();
      const manifest = await readUrl(fetcher, feedUrl, MAX_MANIFEST_BYTES);
      return await verifyUpdateManifest(manifest, await readUrl(fetcher, signatureUrl, MAX_SIGNATURE_BYTES), keys);
    } catch (reason) {
      failure = reason;
    }
  }
  throw failure;
}

/**
 * check_for_android_update of updater.py: a newer signed release with an APK is offered; anything else (an older or
 * equal version, no APK, an APK hosted elsewhere) is not.
 */
export async function checkAndroidUpdate(currentVersion: string, options: { feedUrls?: readonly string[]; keys?: Readonly<Record<string, string>>; apkHosts?: readonly string[]; fetcher?: Fetch } = {}): Promise<AndroidUpdateCheck> {
  const manifest = await latestRelease(options);
  const apk = manifest.android ?? null;
  if (apk && !(options.apkHosts ?? APK_HOSTS).includes(new URL(apk.url).host)) throw new UpdateError("APK URL trong update manifest không thuộc nguồn phát hành.");
  return {
    current_version: currentVersion,
    latest_version: parseVersion(manifest.version).join("."),
    available: compareVersions(manifest.version, currentVersion) > 0 && apk !== null,
    release_url: manifest.release_url,
    published_at: typeof manifest.published_at === "string" ? manifest.published_at : null,
    apk,
  };
}
