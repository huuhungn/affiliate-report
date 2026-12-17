import assert from "node:assert/strict";
import test from "node:test";

import { SAVED_FILE_SOURCE, androidFileSave, androidGoogleSignIn, androidImageShare } from "./android-native.ts";

// A window that is an event target, with the app bridge attached when `bridge` is given.
function withWindow(bridge, run) {
  const target = new EventTarget();
  target.setTimeout = setTimeout;
  target.clearTimeout = clearTimeout;
  if (bridge) target.AffiliateReportAndroid = bridge;
  globalThis.window = target;
  const answer = (name, detail) => queueMicrotask(() => target.dispatchEvent(new CustomEvent(name, { detail })));
  return Promise.resolve(run(answer)).finally(() => delete globalThis.window);
}

test("outside the app there is no native save and no native Google sign-in: the page uses the browser paths", async () => {
  assert.equal(androidFileSave(), null);
  assert.equal(androidGoogleSignIn(), null);
  assert.equal(androidImageShare(), null);
  await withWindow(null, () => {
    assert.equal(androidFileSave(), null);
    assert.equal(androidGoogleSignIn(), null);
  });
});

test("an APK whose bridge predates the cloud mode exposes neither method", async () => {
  await withWindow({ download() {}, shareImage() {} }, () => {
    assert.equal(androidFileSave(), null);
    assert.equal(androidGoogleSignIn(), null);
  });
});

test("inside the app both are offered", async () => {
  await withWindow({ download() {}, saveFile() {}, googleSignIn() {} }, () => {
    assert.equal(typeof androidFileSave(), "function");
    assert.equal(typeof androidGoogleSignIn(), "function");
  });
});

test("saving hands base64 of the bytes to the app and resolves when the app says it wrote the file", async () => {
  const calls = [];
  let answer;
  const bridge = { saveFile: (...args) => (calls.push(args), answer("affiliate-report-download-ready", { source: SAVED_FILE_SOURCE, size: 5 })) };
  await withWindow(bridge, async (reply) => {
    answer = reply;
    await androidFileSave()(new Uint8Array([80, 75, 3, 4, 255]), "affiliate-orders.xlsx", "application/x");
  });
  assert.deepEqual(calls, [[Buffer.from([80, 75, 3, 4, 255]).toString("base64"), "affiliate-orders.xlsx", "application/x"]]);
});

test("saving takes an ArrayBuffer and encodes more than one chunk of bytes", async () => {
  const big = new Uint8Array(0x8000 * 2 + 3).map((_, at) => at % 251);
  let sent = "";
  let answer;
  const bridge = { saveFile: (base64) => ((sent = base64), answer("affiliate-report-download-ready", { source: SAVED_FILE_SOURCE })) };
  await withWindow(bridge, async (reply) => {
    answer = reply;
    await androidFileSave()(big.buffer, "a.xlsx", "x");
  });
  assert.equal(sent, Buffer.from(big).toString("base64"));
});

test("saving rejects with the app's reason, and ignores events about other files", async () => {
  let answer;
  const bridge = {
    saveFile: () => {
      answer("affiliate-report-download-ready", { source: "summary-image" }); // someone else's: must not settle this save
      answer("affiliate-report-download-error", { source: SAVED_FILE_SOURCE, message: "Đã hủy chọn nơi lưu." });
    },
  };
  await withWindow(bridge, async (reply) => {
    answer = reply;
    await assert.rejects(androidFileSave()(new Uint8Array(1), "a.xlsx", "x"), { message: "Đã hủy chọn nơi lưu." });
  });
});

test("saving rejects when the bridge throws, and leaves no listener behind", async () => {
  let listeners = 0;
  await withWindow({ saveFile: () => { throw new Error("bridge gone"); } }, async () => {
    const add = window.addEventListener.bind(window);
    window.addEventListener = (...args) => (listeners++, add(...args));
    const remove = window.removeEventListener.bind(window);
    window.removeEventListener = (...args) => (listeners--, remove(...args));
    await assert.rejects(androidFileSave()(new Uint8Array(1), "a.xlsx", "x"), { message: "bridge gone" });
  });
  assert.equal(listeners, 0);
});

test("Google sign-in resolves with the ID token the app returns", async () => {
  let answer;
  const bridge = { googleSignIn: () => answer("affiliate-report-google-sign-in", { idToken: "token-1" }) };
  await withWindow(bridge, async (reply) => {
    answer = reply;
    assert.equal(await androidGoogleSignIn()(), "token-1");
  });
});

test("Google sign-in failures become the Firebase codes the login page words", async () => {
  for (const [error, code] of [["cancelled", "auth/popup-closed-by-user"], ["no-account", "auth/android-no-google-account"], ["failed", "auth/android-google-failed"], [undefined, "auth/android-google-failed"]]) {
    let answer;
    const bridge = { googleSignIn: () => answer("affiliate-report-google-sign-in", { error }) };
    await withWindow(bridge, async (reply) => {
      answer = reply;
      await assert.rejects(androidGoogleSignIn()(), { code });
    });
  }
});
