from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def require_valid_android_resources() -> None:
    resource_root = ROOT / "android/native/app/src/main/res"
    for resource in sorted(resource_root.rglob("*.xml")):
        try:
            ET.parse(resource)
        except ET.ParseError as exc:
            relative = resource.relative_to(ROOT)
            raise SystemExit(f"{relative}: invalid Android resource XML: {exc}") from exc


def require(path: str, *needles: str) -> None:
    text = (ROOT / path).read_text(encoding="utf-8")
    missing = [needle for needle in needles if needle not in text]
    if missing:
        raise SystemExit(f"{path}: missing contract(s): {missing}")


require(
    "android/native/app/build.gradle",
    'applicationId "vn.io.huuhungn.affiliatereport"',
    "minSdkVersion rootProject.ext.minSdkVersion",
    'versionCode 2009001',
    'versionName "2.9.1"',
    "version = '3.12'",
    "abiFilters 'arm64-v8a'",
    "abiFilters 'x86_64'",
    "Release signing is fail-closed",
    "storeType 'PKCS12'",
)
require(
    "android/native/variables.gradle",
    "minSdkVersion = 24",
    "compileSdkVersion = 36",
    "targetSdkVersion = 36",
)
require(
    "android/native/app/src/main/AndroidManifest.xml",
    'android:name=".AffiliateReportApplication"',
    'android:allowBackup="false"',
    'android:networkSecurityConfig="@xml/network_security_config"',
    "android.permission.REQUEST_INSTALL_PACKAGES",
    "androidx.core.content.FileProvider",
)
require(
    "android/native/app/src/main/res/xml/file_paths.xml",
    '<cache-path name="verified_updates" path="updates/"',
    '<cache-path name="shared_images" path="shared/"',
)
require(
    "android/native/app/src/main/java/vn/io/huuhungn/affiliatereport/MainActivity.java",
    "ACTION_CREATE_DOCUMENT",
    "ACTION_MANAGE_UNKNOWN_APP_SOURCES",
    "FLAG_GRANT_READ_URI_PERMISSION",
    "isTrustedLoopbackUrl(source)",
    'addJavascriptInterface(',
    '"AffiliateReportAndroid"',
    "public void shareImage(String pngBase64, String filename)",
    # The cloud mode's Google sign-in and xlsx save use a message listener scoped to the app origin and main frame,
    # not the JavaScript interface that every frame can call.
    "WebViewCompat.addWebMessageListener(",
    "isTrustedBridgeCaller(origin, isMainFrame)",
    "GetSignInWithGoogleOption",
    ".setNonce(nonce)",
    "tokenCarriesNonce(idToken, nonce)",
    # The dashboard waits for this before it says the share sheet is open.
    'dispatchDownloadEvent("affiliate-report-download-ready", SHARED_IMAGE_SOURCE, 0, null)',
)
main_activity = (ROOT / "android/native/app/src/main/java/vn/io/huuhungn/affiliatereport/MainActivity.java").read_text(encoding="utf-8")
on_create = re.search(r"public void onCreate\(.*?\n    }\n", main_activity, re.S)
# Shared images older than a day go when the app starts, not only at the next share.
if not on_create or "pruneSharedImages(" not in on_create.group(0):
    raise SystemExit("MainActivity.onCreate must prune expired shared images")
share_image = re.search(r"private void handleShareImage\(.*?\n    }\n", main_activity, re.S)
# Queued behind an APK download, a share would outlast the page's wait and open after it gave up.
if not share_image or "shareExecutor.execute(" not in share_image.group(0) or "shareExecutor.execute(() -> pruneSharedImages(" not in on_create.group(0):
    raise SystemExit("MainActivity must write and prune shared images on shareExecutor, not behind downloads")
# The Google sign-in needs the Credential Manager libraries and google-services.json (its web client becomes
# R.string.default_web_client_id); Firebase JS SDK 12 needs a WebView that parses ES2020 (Chrome 80).
require(
    "android/native/app/build.gradle",
    "androidx.webkit:webkit:",
    "androidx.credentials:credentials:",
    "androidx.credentials:credentials-play-services-auth:",
    "com.google.android.libraries.identity.googleid:googleid:",
)
google_services = json.loads((ROOT / "android/native/app/google-services.json").read_text(encoding="utf-8"))
if google_services["client"][0]["client_info"]["android_client_info"]["package_name"] != "vn.io.huuhungn.affiliatereport":
    raise SystemExit("google-services.json is for another package name")
if not any(client.get("client_type") == 3 for client in google_services["client"][0]["oauth_client"]):
    raise SystemExit("google-services.json has no web OAuth client (type 3): Google sign-in would have no server client ID")
min_webview = re.search(r"minWebViewVersion:\s*(\d+)", (ROOT / "android/capacitor.config.ts").read_text(encoding="utf-8"))
if not min_webview or int(min_webview.group(1)) < 80:
    raise SystemExit("android/capacitor.config.ts: minWebViewVersion must be at least 80 (Firebase JS SDK 12 is ES2020)")
if re.search(r"@JavascriptInterface\s+public void (saveFile|googleSignIn)\(", main_activity):
    raise SystemExit("saveFile and googleSignIn must stay off the JavaScript interface (it reaches every frame)")
require_valid_android_resources()
native_bootstrap = (ROOT / "android/native/app/src/main/assets/public/index.html").read_text(encoding="utf-8")
for forbidden in ("fetch(`${appUrl}health`", "location.replace(appUrl)"):
    if forbidden in native_bootstrap:
        raise SystemExit(f"Generated Android bootstrap still contains unsafe self-navigation: {forbidden}")
if native_bootstrap != (ROOT / "android/web-bootstrap/index.html").read_text(encoding="utf-8"):
    raise SystemExit("Generated Android bootstrap is stale; run pnpm --dir android sync")
require(
    "android/native/app/src/main/python/android_runtime.py",
    '"APP_PLATFORM": "android"',
    '"AUTH_MODE": "local"',
    '"127.0.0.1"',
    '"DATABASE_URL"',
    '"WEB_STATIC_DIR"',
)
requirements = (ROOT / "requirements-android.txt").read_text(encoding="utf-8")
for forbidden in ("pystray", "psycopg", "authlib", "uvicorn[standard]"):
    if re.search(rf"(?im)^\s*{re.escape(forbidden)}", requirements):
        raise SystemExit(f"requirements-android.txt must not include desktop-only dependency {forbidden}")
for required in ("pandas==2.1.3", "cryptography==42.0.8", "pydantic==1.10.24"):
    if required not in requirements:
        raise SystemExit(f"requirements-android.txt missing Android-compatible pin {required}")

print("Android scaffold contracts: OK")
