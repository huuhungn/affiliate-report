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
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type AuthCredential,
  type User,
} from "firebase/auth";
import { getDocFromServer, waitForPendingWrites } from "firebase/firestore";
import { closeCloud, type Cloud } from "./app.ts";
import { refsFor } from "./refs.ts";
import { DENIED_MESSAGE, type CloudStore } from "./store.ts";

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

const MESSAGES: Record<string, string> = {
  "auth/invalid-email": "Email không hợp lệ.",
  "auth/missing-password": "Hãy nhập mật khẩu.",
  "auth/weak-password": "Mật khẩu cần ít nhất 6 ký tự.",
  "auth/email-already-in-use": "Email này đã có tài khoản. Hãy đăng nhập, hoặc đặt lại mật khẩu nếu bạn quên.",
  "auth/invalid-credential": "Email hoặc mật khẩu không đúng.",
  "auth/wrong-password": "Email hoặc mật khẩu không đúng.",
  "auth/user-not-found": "Email hoặc mật khẩu không đúng.",
  "auth/too-many-requests": "Thử quá nhiều lần. Hãy đợi một lúc rồi thử lại.",
  "auth/network-request-failed": "Không kết nối được mạng. Hãy kiểm tra Internet rồi thử lại.",
  "auth/popup-closed-by-user": "Cửa sổ đăng nhập Google đã đóng trước khi hoàn tất.",
  "auth/cancelled-popup-request": "Cửa sổ đăng nhập Google đã đóng trước khi hoàn tất.",
  "auth/popup-blocked": "Trình duyệt đã chặn cửa sổ đăng nhập Google. Hãy cho phép cửa sổ bật lên rồi thử lại.",
  "auth/unauthorized-domain": "Địa chỉ này chưa được phép đăng nhập Google. Hãy nhờ chủ ứng dụng thêm vào danh sách tên miền.",
  "auth/user-disabled": "Tài khoản này đã bị khoá.",
  "auth/requires-recent-login": "Hãy đăng nhập lại rồi thực hiện lại thao tác này.",
};

export const authMessage = (error: unknown): string => MESSAGES[(error as { code?: string })?.code ?? ""] ?? "Không đăng nhập được. Hãy thử lại sau.";

export async function signUp(cloud: Cloud, email: string, password: string): Promise<User> {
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

/** Google popup. The same email already used with a password asks for that password once, then links Google to it. */
export async function signInWithGoogle(cloud: Cloud): Promise<GoogleResult> {
  try {
    const { user } = await signInWithPopup(cloud.auth, new GoogleAuthProvider());
    return { kind: "signed-in", user };
  } catch (error) {
    if ((error as { code?: string }).code !== "auth/account-exists-with-different-credential") throw error;
    const email = (error as { customData?: { email?: string } }).customData?.email ?? "";
    const credential = GoogleAuthProvider.credentialFromError(error as never);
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
  /** Writes still waiting for the server when the wait ran out (nothing was signed out). */
  pending: number;
}

/**
 * Waits for the writes the server has not taken yet, then signs out and wipes this device's cache. When the wait times
 * out with writes pending, nothing is signed out unless `force` is set, so the caller can warn first.
 */
export async function signOutCloud(cloud: Cloud, store: CloudStore | null, options: { timeoutMs?: number; force?: boolean } = {}): Promise<SignOutResult> {
  const { timeoutMs = 8000, force = false } = options;
  const flushed = await Promise.race([waitForPendingWrites(cloud.db).then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs))]).catch(() => false);
  const pending = store?.outbox.pending().length ?? 0;
  if (!flushed && pending && !force) return { signedOut: false, pending };
  store?.dispose();
  store?.clearLocal();
  await signOut(cloud.auth);
  await closeCloud(cloud);
  return { signedOut: true, pending: flushed ? 0 : pending };
}
