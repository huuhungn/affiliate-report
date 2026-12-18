import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SAVED_FILE_BYTES, androidApkInstall, androidFileSave, androidGoogleSignIn, androidImageShare, androidRuntime } from "./android-native.ts";
import { androidServerMeta } from "./api.ts";

// A window holding the app's message port. `answer(request)` plays the app: it returns the replies to post back
// (in order, asynchronously), or nothing.
function withApp(answer, run) {
  const sent = [];
  const port = {
    onmessage: null,
    postMessage(text) {
      const request = JSON.parse(text);
      sent.push(request);
      const replies = answer ? answer(request) : [];
      queueMicrotask(() => replies?.forEach((reply) => port.onmessage?.({ data: JSON.stringify(reply) })));
    },
  };
  globalThis.window = { AffiliateReportAndroid: {}, AffiliateReportAndroidMessages: answer === null ? undefined : port, setTimeout, clearTimeout };
  return Promise.resolve(run(sent, port)).finally(() => delete globalThis.window);
}

test("outside the app, and in an APK without the message channel, there is no native save or Google sign-in", async () => {
  assert.equal(androidFileSave(), null);
  assert.equal(androidGoogleSignIn(), null);
  assert.equal(androidImageShare(), null);
  await withApp(null, () => {
    assert.equal(androidFileSave(), null);
    assert.equal(androidGoogleSignIn(), null);
  });
});

test("inside the app both are offered", async () => {
  await withApp(() => [], () => {
    assert.equal(typeof androidFileSave(), "function");
    assert.equal(typeof androidGoogleSignIn(), "function");
  });
});

test("saving posts base64 of the bytes with an id and resolves on the reply to that id", async () => {
  await withApp((request) => [{ id: request.id, saved: true, size: 5 }], async (sent) => {
    await androidFileSave()(new Uint8Array([80, 75, 3, 4, 255]), "affiliate-orders.xlsx", "application/x");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, "save-file");
    assert.equal(sent[0].base64, Buffer.from([80, 75, 3, 4, 255]).toString("base64"));
    assert.equal(sent[0].filename, "affiliate-orders.xlsx");
    assert.equal(sent[0].mimeType, "application/x");
    assert.match(sent[0].id, /^[a-z0-9]+-\d+$/);
  });
});

test("saving takes an ArrayBuffer and encodes more than one chunk of bytes", async () => {
  const big = new Uint8Array(0x8000 * 2 + 3).map((_, at) => at % 251);
  await withApp((request) => [{ id: request.id, saved: true }], async (sent) => {
    await androidFileSave()(big.buffer, "a.xlsx", "x");
    assert.equal(sent[0].base64, Buffer.from(big).toString("base64"));
  });
});

test("saving rejects with the app's reason", async () => {
  await withApp((request) => [{ id: request.id, error: "Đã hủy chọn nơi lưu." }], async () => {
    await assert.rejects(androidFileSave()(new Uint8Array(1), "a.xlsx", "x"), { message: "Đã hủy chọn nơi lưu." });
  });
});

test("saving refuses a file over the app's limit without sending it", async () => {
  await withApp(() => [], async (sent) => {
    await assert.rejects(androidFileSave()(new Uint8Array(MAX_SAVED_FILE_BYTES + 1), "a.xlsx", "x"), /quá lớn/);
    assert.equal(sent.length, 0);
  });
});

test("two requests in flight each get their own reply, whatever the order, and strangers' replies are ignored", async () => {
  const requests = [];
  await withApp(
    (request) => {
      requests.push(request);
      // answer only once both are in: the second first, with a reply for an unknown id in between
      return requests.length < 2 ? [] : [{ id: requests[1].id, saved: true }, { id: "someone-else-9", error: "stray" }, { id: requests[0].id, error: "first failed" }];
    },
    async () => {
      const save = androidFileSave();
      const first = save(new Uint8Array([1]), "one.xlsx", "x");
      const second = save(new Uint8Array([2]), "two.xlsx", "x");
      await second; // resolves: its reply said saved
      await assert.rejects(first, { message: "first failed" });
    },
  );
});

test("a rejecting bridge rejects the request and a malformed reply is ignored", async () => {
  await withApp(() => [], async (sent, port) => {
    port.postMessage = () => {
      throw new Error("bridge gone");
    };
    await assert.rejects(androidFileSave()(new Uint8Array(1), "a.xlsx", "x"), { message: "bridge gone" });
    port.onmessage({ data: "not json" });
    port.onmessage({ data: "null" });
  });
});

test("Google sign-in resolves with the ID token of the reply to its own request", async () => {
  await withApp((request) => [{ id: request.id, idToken: "token-1" }], async (sent) => {
    assert.equal(await androidGoogleSignIn()(), "token-1");
    assert.equal(sent[0].type, "google-sign-in");
  });
});

test("Google sign-in failures become the Firebase codes the login page words", async () => {
  for (const [error, code] of [["cancelled", "auth/popup-closed-by-user"], ["no-account", "auth/android-no-google-account"], ["failed", "auth/android-google-failed"], ["busy", "auth/android-google-failed"], [undefined, "auth/android-google-failed"]]) {
    await withApp((request) => [{ id: request.id, error }], async () => {
      await assert.rejects(androidGoogleSignIn()(), { code });
    });
  }
});

const APK = { url: "https://github.com/huuhungn/affiliate-report/releases/download/v3.2.1/AffiliateReport-v3.2.1-arm64.apk", name: "AffiliateReport-v3.2.1-arm64.apk", version: "3.2.1", size: 1234, sha256: "ab".repeat(32) };

function withRuntime(info, run) {
  globalThis.window = { AffiliateReportAndroid: { runtimeInfo: () => info } };
  try {
    return run();
  } finally {
    delete globalThis.window;
  }
}

test("the app's runtime facts come from runtimeInfo, and a broken or missing answer means no app", () => {
  assert.deepEqual(withRuntime(JSON.stringify({ version: "3.3.0", legacyUnmigrated: false }), androidRuntime), { version: "3.3.0", legacyUnmigrated: false });
  assert.equal(withRuntime("not json", androidRuntime), null);
  assert.equal(withRuntime(JSON.stringify({ legacyUnmigrated: false }), androidRuntime), null);
  globalThis.window = { AffiliateReportAndroid: {} };
  assert.equal(androidRuntime(), null);
  delete globalThis.window;
  assert.equal(androidRuntime(), null);
});

test("anything but a plain no keeps the old-data notice, and only a complete CI feed is taken", () => {
  assert.equal(withRuntime(JSON.stringify({ version: "3.3.0" }), androidRuntime).legacyUnmigrated, true);
  assert.equal(withRuntime(JSON.stringify({ version: "3.3.0", legacyUnmigrated: "false" }), androidRuntime).legacyUnmigrated, true);
  const update = { feedUrl: "https://update-feed.ci.invalid/stable.json", keyId: "ci", publicKey: "AAAA", apkHost: "update-feed.ci.invalid" };
  assert.deepEqual(withRuntime(JSON.stringify({ version: "3.3.0", legacyUnmigrated: false, update }), androidRuntime).update, update);
  assert.equal(withRuntime(JSON.stringify({ version: "3.3.0", legacyUnmigrated: false, update: { feedUrl: "x" } }), androidRuntime).update, undefined);
});

test("the Android meta says android, the app version and the legacy flag, with the Windows updater off", () => {
  const meta = androidServerMeta({ version: "3.3.0", legacyUnmigrated: true });
  assert.equal(meta.runtime_platform, "android");
  assert.equal(meta.app_version, "3.3.0");
  assert.equal(meta.capabilities.legacy_unmigrated, true);
  assert.equal(meta.capabilities.android_update.available, true);
  assert.equal(meta.capabilities.update_check.available, false);
  assert.equal(meta.capabilities.update_install.available, false);
});

test("an APK install sends the verified facts and resolves only when the app checked the same APK", async () => {
  await withApp((request) => [{ id: request.id, installer: true, version: request.version, size: request.size, sha256: request.sha256.toUpperCase() }], async (sent) => {
    await androidApkInstall()(APK);
    assert.equal(sent[0].type, "install-apk");
    assert.deepEqual({ url: sent[0].url, name: sent[0].name, version: sent[0].version, size: sent[0].size, sha256: sent[0].sha256 }, APK);
  });
  await withApp((request) => [{ id: request.id, installer: true, version: request.version, size: request.size + 1, sha256: request.sha256.toUpperCase() }], async () => {
    await assert.rejects(androidApkInstall()(APK), /không khớp gói đã xác minh/);
  });
  await withApp((request) => [{ id: request.id, error: "APK không khớp thông tin xác minh" }], async () => {
    await assert.rejects(androidApkInstall()(APK), /APK không khớp thông tin xác minh/);
  });
  await withApp(null, async () => assert.equal(androidApkInstall(), null));
});
