// Sign-in for the cloud mode: email + password and Google, with the states the login page has to tell apart.
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getIdToken,
  linkWithCredential,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type AuthCredential,
  type User,
} from "firebase/auth";
import { getDocFromServer, waitForPendingWrites } from "firebase/firestore";
import { androidGoogleSignIn } from "../android-native.ts";
import { clearHomeWidget } from "../home-widget.ts";
import { syncLiveTimer } from "../sample-live.ts";
import { cancelReminders } from "../reminders.ts";
import { closeCloud, openCloud, type Cloud } from "./app.ts";
import type { KeyValue } from "./outbox.ts";
import { refsFor } from "./refs.ts";
import { DENIED_MESSAGE, browserStorage, clearLocalFor, type CloudStore } from "./store.ts";

export type AuthState =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "unverified"; user: User }
  | { status: "ready"; user: User };

const describe = (user: User | null): AuthState => (!user ? { status: "signed-out" } : user.emailVerified ? { status: "ready", user } : { status: "unverified", user });

export function watchAuth(cloud: Cloud, onChange: (state: AuthState) => void): () => void {
  return onAuthStateChanged(cloud.auth, (user) => onChange(describe(user)));
}

/** The user Firebase restored from IndexedDB, or null; waits for the first answer. */
export async function currentUser(cloud: Cloud): Promise<AuthState> {
  await cloud.auth.authStateReady();
  return describe(cloud.auth.currentUser);
}

export const MIN_PASSWORD = 10;

const MESSAGES: Record<string, string> = {
  "auth/invalid-email": "Email không hợp lệ.",
  "auth/missing-password": "Hãy nhập mật khẩu.",
  "auth/weak-password": `Mật khẩu cần ít nhất ${MIN_PASSWORD} ký tự.`,
  "auth/email-already-in-use": "Không tạo được tài khoản với email này. Nếu bạn đã có tài khoản, hãy đăng nhập hoặc đặt lại mật khẩu.",
  "auth/invalid-credential": "Email hoặc mật khẩu không đúng.",
  "auth/wrong-password": "Email hoặc mật khẩu không đúng.",
  "auth/user-not-found": "Email hoặc mật khẩu không đúng.",
  "auth/too-many-requests": "Thử quá nhiều lần. Hãy đợi một lúc rồi thử lại.",
  "auth/network-request-failed": "Không kết nối được mạng. Hãy kiểm tra Internet rồi thử lại.",
  "auth/popup-closed-by-user": "Cửa sổ đăng nhập Google đã đóng trước khi hoàn tất.",
  "auth/cancelled-popup-request": "Cửa sổ đăng nhập Google đã đóng trước khi hoàn tất.",
  "auth/android-no-google-account": "Máy này chưa có tài khoản Google nào để đăng nhập. Hãy thêm tài khoản Google trong Cài đặt của Android, hoặc dùng email và mật khẩu.",
  "auth/android-google-failed": "Không đăng nhập được bằng Google trên máy này. Hãy thử lại, hoặc dùng email và mật khẩu.",
  "auth/popup-blocked": "Trình duyệt đã chặn cửa sổ đăng nhập Google. Hãy cho phép cửa sổ bật lên rồi thử lại.",
  "auth/unauthorized-domain": "Địa chỉ này chưa được phép đăng nhập Google. Hãy nhờ chủ ứng dụng thêm vào danh sách tên miền.",
  "auth/user-disabled": "Tài khoản này đã bị khoá.",
  "auth/requires-recent-login": "Hãy đăng nhập lại rồi thực hiện lại thao tác này.",
};

export const authMessage = (error: unknown): string => MESSAGES[(error as { code?: string })?.code ?? ""] ?? "Không đăng nhập được. Hãy thử lại sau.";

export async function signUp(cloud: Cloud, email: string, password: string): Promise<User> {
  if (password.length < MIN_PASSWORD) throw Object.assign(new Error("weak password"), { code: "auth/weak-password" });
  const { user } = await createUserWithEmailAndPassword(cloud.auth, email, password);
  await sendEmailVerification(user);
  return user;
}

// A Google sign-in that hit an existing password account waits here until that account signs in and links it.
let pendingGoogle: { email: string; credential: AuthCredential } | null = null;

export async function signIn(cloud: Cloud, email: string, password: string): Promise<User> {
  const { user } = await signInWithEmailAndPassword(cloud.auth, email, password);
  if (pendingGoogle && pendingGoogle.email.toLowerCase() === (user.email ?? "").toLowerCase()) {
    const { credential } = pendingGoogle;
    pendingGoogle = null;
    await linkWithCredential(user, credential).catch(() => undefined); // signing in worked; linking can be retried from Google
  }
  return user;
}

export type GoogleResult = { kind: "signed-in"; user: User } | { kind: "needs-password"; email: string };

/**
 * Google sign-in: Android's own account sheet inside the app (the web popup does not work in a WebView), the popup
 * elsewhere. The same email already used with a password asks for that password once, then links Google to it.
 * `nativeIdToken` is a parameter so tests can stand in for the app.
 */
export async function signInWithGoogle(cloud: Cloud, nativeIdToken: (() => Promise<string>) | null = androidGoogleSignIn()): Promise<GoogleResult> {
  let credential: AuthCredential | null = null;
  try {
    if (nativeIdToken) {
      credential = GoogleAuthProvider.credential(await nativeIdToken());
      const { user } = await signInWithCredential(cloud.auth, credential);
      return { kind: "signed-in", user };
    }
    const { user } = await signInWithPopup(cloud.auth, new GoogleAuthProvider());
    return { kind: "signed-in", user };
  } catch (error) {
    if ((error as { code?: string }).code !== "auth/account-exists-with-different-credential") throw error;
    const email = (error as { customData?: { email?: string } }).customData?.email ?? "";
    credential ??= GoogleAuthProvider.credentialFromError(error as never);
    if (credential) pendingGoogle = { email, credential };
    return { kind: "needs-password", email };
  }
}

export const resetPassword = (cloud: Cloud, email: string) => sendPasswordResetEmail(cloud.auth, email);

export const resendVerification = (user: User) => sendEmailVerification(user);

/** After the user clicked the link in the email: refreshes the user and the token, whose `email_verified` claim the rules read. */
export async function refreshVerification(cloud: Cloud): Promise<AuthState> {
  const user = cloud.auth.currentUser;
  if (!user) return { status: "signed-out" };
  await reload(user);
  await getIdToken(user, true);
  return describe(cloud.auth.currentUser);
}

/** "ok" when the rules let this user in, "denied" when the email is not on the allowlist, "offline" when nothing answered. */
export async function checkAccess(cloud: Cloud, uid: string): Promise<"ok" | "denied" | "offline"> {
  try {
    await getDocFromServer(refsFor(cloud.db, uid).index);
    return "ok";
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "permission-denied") return "denied";
    return "offline";
  }
}

export { DENIED_MESSAGE };

export interface SignOutResult {
  signedOut: boolean;
  /** Sample edits still waiting for the server; with `signedOut` false and 0 here, the SDK itself holds unsent writes. */
  pending: number;
  /** False when the local cache could not be wiped (another tab holds it); the next start retries. */
  cacheCleared: boolean;
}

const CLEAR_PENDING_KEY = "ar.cloud.clearCache";

/** True when an earlier sign-out left the SDK cache behind (another tab held it). */
export const cacheClearPending = (storage: KeyValue = browserStorage()) => storage.getItem(CLEAR_PENDING_KEY) === "1";

/** Retries the wipe a sign-out could not finish; call it before opening Firestore of a new session. */
export async function retryCacheClear(storage: KeyValue = browserStorage()): Promise<boolean> {
  if (!cacheClearPending(storage) || typeof indexedDB === "undefined") return true;
  const cleared = await closeCloud(openCloud()); // terminate + clear, then drop the app so the next openCloud starts clean
  if (cleared) storage.removeItem(CLEAR_PENDING_KEY);
  return cleared;
}

/**
 * Waits for the writes the server has not taken yet, then signs out and wipes this device's cache. When the wait times
 * out with writes unflushed (sample or settings, whatever the outbox says), nothing is signed out unless `force` is set,
 * so the caller can warn first. The per-user localStorage keys go even when no store was started.
 */
export async function signOutCloud(cloud: Cloud, store: CloudStore | null, options: { timeoutMs?: number; force?: boolean; storage?: KeyValue } = {}): Promise<SignOutResult> {
  const { timeoutMs = 8000, force = false, storage = browserStorage() } = options;
  const flushed = await Promise.race([waitForPendingWrites(cloud.db).then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs))]).catch(() => false);
  const pending = store?.outbox.pending().length ?? 0;
  if (!flushed && !force) return { signedOut: false, pending, cacheCleared: true };
  const uid = cloud.auth.currentUser?.uid ?? store?.uid;
  store?.dispose();
  await cancelReminders();
  clearHomeWidget();
  syncLiveTimer(null);
  if (uid) clearLocalFor(storage, uid);
  await signOut(cloud.auth);
  const cacheCleared = await closeCloud(cloud);
  if (!cacheCleared) storage.setItem(CLEAR_PENDING_KEY, "1");
  return { signedOut: true, pending: flushed ? 0 : pending, cacheCleared };
}
