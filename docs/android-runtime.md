# Android local runtime

Affiliate Report for Android is a cloud-only Capacitor 8.5 container. Chaquopy 17 starts
CPython 3.12 and the shared FastAPI app on `127.0.0.1:8765`. The packaged Next.js export is
copied into a versioned internal directory and served by FastAPI, so the UI and the local
`/api` calls (meta, APK update) stay same-origin. Business data lives in Firestore under the
signed-in account; the local server reads and writes none of it.

A phone that still holds v2.x local data in internal app storage must install v3.1.0 and move
it to the cloud first. Newer versions open that database read-only to report
`legacy_unmigrated` and never modify, move or delete it; uninstalling the app still deletes it.

## Supported build variants

- `arm64Release`: production APK, `arm64-v8a`, requires the four signing environment
  variables below and fails before Gradle configuration if any is missing.
- `ciRelease`: signed `x86_64` fixture used only by the exact-SHA synthetic upgrade gate;
  it is never published as a release asset.
- `ciDebug`: emulator APK, `x86_64`, signed with the normal Android debug key.

Release signing variables:

```text
ANDROID_KEYSTORE_PATH
ANDROID_KEYSTORE_PASSWORD
ANDROID_KEY_ALIAS
ANDROID_KEY_PASSWORD
```

Build on a machine with JDK 21, Android SDK 36 and Python 3.12:

```powershell
pwsh -File scripts/ci/build_android_candidate.ps1 -Variant ciDebug
pwsh -File scripts/ci/build_android_candidate.ps1 -Variant arm64Release
```

The production artifact is written to
`artifacts/android/AffiliateReport-v3.2.0-arm64.apk`. The build script never creates or
falls back to a signing key.

## Storage and lifecycle

- The manifest requests only `INTERNET`, for the in-process loopback server.
- Cleartext traffic is denied except for `127.0.0.1`/`localhost`.
- HTML file inputs use Android's system document picker; downloads from the trusted
  loopback origin open `ACTION_CREATE_DOCUMENT` and are streamed to the selected URI.
- A verified APK served by the trusted loopback API is copied only to `cache/updates`,
  exposed through a read-only `FileProvider` URI and handed to Android's system package
  installer. Android still requires the user to allow this source and confirm installation.
- Android Back navigates WebView history, then backgrounds the app at the root.
- The Python runtime starts once per process from `Application.onCreate`, so Activity
  recreation does not create a second server.

## Android dependency boundary

Chaquopy's CPython 3.12 repository currently provides `cryptography 42.0.8`, so
`requirements-android.txt` pins that version. Pydantic-core does not provide an Android wheel;
Android therefore uses Pydantic 1.10; the server's request models use only the API both
versions share. Desktop-only packages (`pystray` and `uvicorn[standard]`) and the data stack retired in
v3.2 (pandas, openpyxl, SQLAlchemy) are intentionally excluded.

## Official references

- [Chaquopy version matrix](https://chaquo.com/chaquopy/doc/current/versions.html)
- [Chaquopy Gradle and Python configuration](https://chaquo.com/chaquopy/doc/current/android.html)
- [Capacitor Android](https://capacitorjs.com/docs/android)
- [Capacitor app lifecycle and Back behavior](https://capacitorjs.com/docs/apis/app)
- [Android Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files)
