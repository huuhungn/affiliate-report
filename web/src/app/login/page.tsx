"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Field, TextInput } from "@/components/ui-system";
import { legacyApi, loginUrl } from "@/lib/api";
import { setDataMode } from "@/lib/data-source";

// Firebase loads on demand: the static export and the legacy mode never start the SDK.
const load = () => Promise.all([import("@/lib/cloud/app"), import("@/lib/cloud/auth"), import("@/lib/cloud/api")]);

type View =
  | { kind: "loading" }
  | { kind: "form" }
  | { kind: "unverified"; email: string }
  | { kind: "denied"; email: string }
  | { kind: "offline" };
type Tab = "signin" | "signup" | "reset";

const CACHE_MESSAGE = "Dữ liệu đã lưu trên máy chưa xoá hết vì còn tab khác của ứng dụng đang mở. Hãy đóng các tab khác rồi tải lại trang này.";

const TITLES: Record<Tab, string> = { signin: "Đăng nhập", signup: "Tạo tài khoản", reset: "Đặt lại mật khẩu" };

export default function LoginPage() {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [tab, setTab] = useState<Tab>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [localData, setLocalData] = useState(false);

  async function route(state: import("@/lib/cloud/auth").AuthState) {
    const [{ openCloud }, auth, api] = await load();
    if (state.status === "signed-out") return setView({ kind: "form" });
    if (state.status === "unverified") return setView({ kind: "unverified", email: state.user.email ?? "" });
    if (state.status === "loading") return;
    const access = await auth.checkAccess(openCloud(), state.user.uid);
    if (access === "denied") return setView({ kind: "denied", email: state.user.email ?? "" });
    if (access === "offline") return setView({ kind: "offline" });
    // Data of this machine that has not moved to the cloud yet is offered first; nothing is switched until it is moved or skipped.
    const legacy = await legacyApi.meta().catch(() => null);
    if (legacy?.capabilities.legacy_export && !legacy.capabilities.legacy_frozen) return router.replace("/settings/cloud/");
    setDataMode("cloud");
    api.resetSession();
    router.replace("/");
  }

  useEffect(() => {
    let stop = () => {};
    let active = true;
    void load().then(async ([{ openCloud }, auth]) => {
      // A sign-out another tab blocked left the old cache behind; say so until it can be wiped.
      if (!(await auth.retryCacheClear())) setError(CACHE_MESSAGE);
      // An update from v2 opens here first: say that the data of this machine is safe and moves after the sign-in.
      const legacy = await legacyApi.meta().catch(() => null);
      // A shared web deployment signs in with its own OIDC provider, not Firebase (removed in v3.1).
      if (legacy?.capabilities.auth_mode === "oidc") {
        setDataMode("legacy");
        return window.location.replace(loginUrl());
      }
      if (active) setLocalData(Boolean(legacy?.capabilities.legacy_export && !legacy.capabilities.legacy_frozen));
      if (!active) return;
      stop = auth.watchAuth(openCloud(), (state) => void route(state));
    });
    return () => {
      active = false;
      stop();
    };
    // route only reads module imports, setters and the router, which do not change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setInfo("");
    try {
      await action();
    } catch (reason) {
      const [, auth] = await load();
      setError(auth.authMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const [{ openCloud }, auth] = await load();
      const cloud = openCloud();
      if (tab === "signin") await auth.signIn(cloud, email.trim(), password);
      else if (tab === "signup") {
        await auth.signUp(cloud, email.trim(), password);
        setInfo("Đã gửi email xác minh. Hãy bấm liên kết trong thư rồi quay lại đây.");
      } else {
        await auth.resetPassword(cloud, email.trim());
        setInfo("Nếu email này có tài khoản, thư đặt lại mật khẩu đã được gửi.");
      }
    });
  };

  const google = () =>
    void run(async () => {
      const [{ openCloud }, auth] = await load();
      const result = await auth.signInWithGoogle(openCloud());
      if (result.kind === "needs-password") {
        setTab("signin");
        setEmail(result.email);
        setInfo("Email này đã có tài khoản dùng mật khẩu. Hãy đăng nhập bằng mật khẩu một lần để liên kết với Google.");
      }
    });

  async function leave() {
    const [{ openCloud }, auth] = await load();
    const result = await auth.signOutCloud(openCloud(), null, { force: true });
    if (result.cacheCleared) window.location.reload();
    else setError(CACHE_MESSAGE);
  }

  const backToLocal = () => {
    setDataMode("legacy");
    router.replace("/");
  };

  return (
    <main className="auth-shell">
      <section className="auth-card panel" aria-labelledby="login-title">
        <div className="brand-badge">AFF</div>
        <h1 id="login-title">Affiliate Report</h1>
        {view.kind === "loading" ? <p role="status">Đang kiểm tra phiên đăng nhập…</p> : null}

        {view.kind === "form" ? (
          <form onSubmit={submit} noValidate>
            <h2>{TITLES[tab]}</h2>
            {localData ? (
              <Alert tone="info" title="Dữ liệu trên máy này vẫn còn nguyên">
                Từ bản này, dữ liệu được lưu trên đám mây để máy tính và điện thoại dùng chung. Sau khi đăng nhập, ứng dụng hướng dẫn chuyển dữ liệu cũ lên và đối chiếu số liệu trước khi dùng.
              </Alert>
            ) : null}
            <Field label="Email">
              {(field) => <TextInput {...field} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />}
            </Field>
            {tab !== "reset" ? (
              <Field label="Mật khẩu" hint={tab === "signup" ? "Ít nhất 10 ký tự." : undefined}>
                {(field) => (
                  <TextInput {...field} type="password" autoComplete={tab === "signup" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
                )}
              </Field>
            ) : null}
            {error ? <Alert tone="danger" title={error} /> : null}
            {info ? <Alert tone="success" title={info} /> : null}
            <Button type="submit" tone="primary" loading={busy}>{TITLES[tab]}</Button>
            {tab !== "reset" ? <Button type="button" onClick={google} disabled={busy}>Đăng nhập bằng Google</Button> : null}
            <p>
              {tab === "signin" ? (
                <>
                  <Button type="button" tone="quiet" onClick={() => setTab("signup")}>Tạo tài khoản mới</Button>
                  <Button type="button" tone="quiet" onClick={() => setTab("reset")}>Quên mật khẩu</Button>
                </>
              ) : (
                <Button type="button" tone="quiet" onClick={() => setTab("signin")}>Quay lại đăng nhập</Button>
              )}
            </p>
          </form>
        ) : null}

        {view.kind === "unverified" ? (
          <div>
            <Alert tone="warning" title="Email chưa được xác minh">
              Mở thư Firebase gửi tới {view.email} và bấm liên kết xác minh, sau đó bấm nút bên dưới.
            </Alert>
            {error ? <Alert tone="danger" title={error} /> : null}
            {info ? <Alert tone="success" title={info} /> : null}
            <Button
              tone="primary"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  const [{ openCloud }, auth] = await load();
                  await route(await auth.refreshVerification(openCloud()));
                })
              }
            >
              Tôi đã xác minh
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const [{ openCloud }, auth] = await load();
                  await auth.resendVerification(openCloud().auth.currentUser!);
                  setInfo("Đã gửi lại email xác minh.");
                })
              }
            >
              Gửi lại email
            </Button>
            <Button tone="quiet" onClick={() => void leave()}>Dùng email khác</Button>
          </div>
        ) : null}

        {view.kind === "denied" ? (
          <div>
            <Alert tone="danger" title="Email chưa được cấp quyền">
              {view.email} chưa nằm trong danh sách được dùng dữ liệu đám mây. Hãy nhờ chủ ứng dụng thêm email này.
            </Alert>
            {error ? <Alert tone="warning" title={error} /> : null}
            <Button tone="primary" onClick={backToLocal}>Dùng chế độ lưu trên máy</Button>
            <Button onClick={() => void leave()}>Đăng xuất</Button>
          </div>
        ) : null}

        {view.kind === "offline" ? (
          <Alert tone="warning" title="Không kết nối được máy chủ">
            Lần đăng nhập đầu tiên cần Internet. Hãy kiểm tra mạng rồi tải lại trang.
          </Alert>
        ) : null}

        <p className="hint">
          <Button type="button" tone="quiet" size="sm" onClick={backToLocal}>Dùng chế độ lưu trên máy</Button>
        </p>
      </section>
    </main>
  );
}
