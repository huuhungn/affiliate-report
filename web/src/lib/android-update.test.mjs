import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { keygenAsync, signAsync } from "@noble/ed25519";

import { TRUSTED_UPDATE_KEYS, UpdateError, checkAndroidUpdate, compareVersions, latestRelease, verifyUpdateManifest } from "./android-update.ts";

const encode = (value) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const base64 = (bytes) => Buffer.from(bytes).toString("base64");
const SHA = "AB".repeat(32);
const RELEASES = "https://github.com/huuhungn/affiliate-report/releases";

function manifest(version, overrides = {}) {
  return {
    schema: "tiktok-affiliate-report.update.v1",
    app_id: "tiktok-affiliate-report",
    channel: "stable",
    version,
    release_url: `${RELEASES}/tag/v${version}`,
    published_at: "2026-12-18T06:40:42Z",
    installer: { name: `AffiliateReportSetup-v${version}.exe`, url: `${RELEASES}/download/v${version}/AffiliateReportSetup-v${version}.exe`, size: 10, sha256: SHA },
    bootstrap: { protocol: 1, version: "1.0.0", name: "TikTokAffiliateUpdater-v1.0.0.ps1", url: `${RELEASES}/download/v${version}/TikTokAffiliateUpdater-v1.0.0.ps1`, size: 10, sha256: SHA },
    android: { name: `AffiliateReport-v${version}-arm64.apk`, url: `${RELEASES}/download/v${version}/AffiliateReport-v${version}-arm64.apk`, size: 1234, sha256: SHA.toLowerCase(), min_sdk: 24, abis: ["arm64-v8a"] },
    ...overrides,
  };
}

const signer = await keygenAsync();
const keys = { "test-key": base64(signer.publicKey) };

async function signed(value, keyId = "test-key", secretKey = signer.secretKey) {
  const bytes = encode(value);
  return { bytes, signature: encode({ key_id: keyId, signature: base64(await signAsync(bytes, secretKey)) }) };
}

// A fetch that serves `files` (url -> bytes) and fails for anything else.
const serve = (files) => async (url) => (url in files ? new Response(files[url]) : new Response("missing", { status: 404 }));

async function feed(value, feedUrl = "https://feed.test/stable.json") {
  const { bytes, signature } = await signed(value);
  return { [feedUrl]: bytes, [`${feedUrl}.sig`]: signature };
}

const refuses = (promise, message) => assert.rejects(promise, (error) => error instanceof UpdateError && (!message || error.message === message));

test("the release feed in the repo verifies with the trusted key", async () => {
  const root = new URL("../../../", import.meta.url);
  const verified = await verifyUpdateManifest(readFileSync(new URL("stable.json", root)), readFileSync(new URL("stable.json.sig", root)), TRUSTED_UPDATE_KEYS);
  assert.match(verified.version, /^\d+\.\d+\.\d+$/);
  assert.equal(verified.android?.name, `AffiliateReport-v${verified.version}-arm64.apk`);
});

test("a newer signed release with an APK is offered, with the APK's facts upper-cased", async () => {
  const result = await checkAndroidUpdate("3.2.0", { feedUrls: ["https://feed.test/stable.json"], keys, fetcher: serve(await feed(manifest("3.2.1"))) });
  assert.equal(result.available, true);
  assert.equal(result.latest_version, "3.2.1");
  assert.equal(result.apk.sha256, SHA);
  assert.equal(result.apk.size, 1234);
});

test("the same or an older version is not offered (no downgrade)", async () => {
  for (const version of ["3.2.0", "3.1.9", "2.0.29"]) {
    const result = await checkAndroidUpdate("3.2.0", { feedUrls: ["https://feed.test/stable.json"], keys, fetcher: serve(await feed(manifest(version))) });
    assert.equal(result.available, false, version);
  }
});

test("a release without an APK is not offered", async () => {
  const result = await checkAndroidUpdate("3.2.0", { feedUrls: ["https://feed.test/stable.json"], keys, fetcher: serve(await feed(manifest("3.2.1", { android: undefined }))) });
  assert.equal(result.available, false);
  assert.equal(result.apk, null);
});

test("a tampered manifest, a forged signature or an untrusted key is refused", async () => {
  const { bytes, signature } = await signed(manifest("3.2.1"));
  const tampered = encode(JSON.stringify(manifest("3.2.1")).replace(SHA.toLowerCase(), "cd".repeat(32)));
  await refuses(verifyUpdateManifest(tampered, signature, keys), "Chữ ký update manifest không hợp lệ.");
  const other = await keygenAsync();
  await refuses(verifyUpdateManifest(bytes, (await signed(manifest("3.2.1"), "test-key", other.secretKey)).signature, keys), "Chữ ký update manifest không hợp lệ.");
  await refuses(verifyUpdateManifest(bytes, (await signed(manifest("3.2.1"), "unknown")).signature, keys), "Update manifest dùng key_id không được tin cậy.");
  await refuses(verifyUpdateManifest(bytes, encode({ key_id: "toString", signature: "" }), keys), "Update manifest dùng key_id không được tin cậy.");
  await refuses(verifyUpdateManifest(bytes, encode("not json{"), keys), "Chữ ký update không hợp lệ.");
  await refuses(verifyUpdateManifest(bytes, encode({ key_id: "test-key", signature: "@@@@" }), keys), "Chữ ký update manifest không hợp lệ.");
  // The production key does not trust a test signature.
  await refuses(verifyUpdateManifest(bytes, signature), "Update manifest dùng key_id không được tin cậy.");
});

test("signed but invalid manifests are refused like the desktop verifier refuses them", async () => {
  const cases = [
    [{ schema: "other" }, "Update manifest không đúng schema."],
    [{ app_id: "other" }, "Update manifest không đúng app_id."],
    [{ channel: "beta" }, "Update manifest không đúng channel."],
    [{ release_url: "http://github.com/x" }, "Release URL không hợp lệ."],
    [{ installer: undefined }, "Update manifest thiếu installer."],
    [{ bootstrap: { protocol: 2 } }, "Updater bootstrap dùng protocol không được hỗ trợ."],
  ];
  const apk = manifest("3.2.1").android;
  const apkCases = [
    [{ name: "AffiliateReport-v3.2.2-arm64.apk" }, "Tên APK trong update manifest không hợp lệ."],
    [{ size: 0 }, "Kích thước APK trong update manifest không hợp lệ."],
    [{ size: 250 * 1024 * 1024 + 1 }, "Kích thước APK trong update manifest không hợp lệ."],
    [{ size: "1234" }, "Kích thước APK trong update manifest không hợp lệ."],
    [{ sha256: "xyz" }, "SHA-256 APK trong update manifest không hợp lệ."],
    [{ url: apk.url.replace("https:", "http:") }, "APK URL trong update manifest không hợp lệ."],
    [{ url: apk.url.replace("https://", "https://user:pass@") }, "APK URL trong update manifest không hợp lệ."],
    [{ url: apk.url.replace("arm64.apk", "arm64.apk.exe") }, "APK URL không khớp tên file trong update manifest."],
    [{ min_sdk: 23 }, "Android min SDK trong update manifest không hợp lệ."],
    [{ abis: ["x86_64"] }, "Danh sách ABI Android trong update manifest không hợp lệ."],
  ];
  for (const [change, message] of [...cases, ...apkCases.map(([change, message]) => [{ android: { ...apk, ...change } }, message])]) {
    const { bytes, signature } = await signed(manifest("3.2.1", change));
    await refuses(verifyUpdateManifest(bytes, signature, keys), message);
  }
});

test("an APK hosted outside the release host is refused", async () => {
  const value = manifest("3.2.1");
  value.android.url = "https://evil.test/AffiliateReport-v3.2.1-arm64.apk";
  await refuses(checkAndroidUpdate("3.2.0", { feedUrls: ["https://feed.test/stable.json"], keys, fetcher: serve(await feed(value)) }), "APK URL trong update manifest không thuộc nguồn phát hành.");
});

test("a failing feed address falls back to the next one, and every failure is reported", async () => {
  const files = { "https://broken.test/stable.json": encode("{}"), "https://broken.test/stable.json.sig": encode({ key_id: "test-key", signature: "" }), ...(await feed(manifest("3.2.1"), "https://next.test/stable.json")) };
  const release = await latestRelease({ feedUrls: ["https://down.test/stable.json", "https://broken.test/stable.json", "https://next.test/stable.json"], keys, fetcher: serve(files) });
  assert.equal(release.version, "3.2.1");
  await refuses(latestRelease({ feedUrls: ["http://next.test/stable.json"], keys, fetcher: serve(files) }), "Nguồn cập nhật không hợp lệ.");
  await refuses(latestRelease({ feedUrls: ["https://down.test/stable.json"], keys, fetcher: serve(files) }), "Nguồn cập nhật trả về HTTP 404.");
  await refuses(latestRelease({ feedUrls: ["https://big.test/stable.json"], keys, fetcher: async () => new Response(new Uint8Array(1024 * 1024 + 1)) }), "Nguồn cập nhật trả về dữ liệu quá lớn.");
});

test("versions compare by number, not by text", () => {
  assert.equal(compareVersions("3.10.0", "3.9.9"), 1);
  assert.equal(compareVersions("v3.2.0", "3.2.0"), 0);
  assert.throws(() => compareVersions("3.2", "3.2.0"), UpdateError);
});
