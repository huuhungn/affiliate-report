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
    'versionCode 3011000',
    'versionName "3.11.0"',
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
    'android:allowBackup="false"',
    'android:networkSecurityConfig="@xml/network_security_config"',
    "android.permission.REQUEST_INSTALL_PACKAGES",
    "androidx.core.content.FileProvider",
    'android:name=".HomeWidgetProvider"',
    "android.appwidget.action.APPWIDGET_UPDATE",
    # Sample reminders are inexact: the plugin's exact-alarm permission stays out of the APK.
    'android:name="android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove"',
    # The LIVE countdown's alarm: granted at install on Android 13+, never a trip to settings.
    'android:name="android.permission.USE_EXACT_ALARM"',
    'android:name=".LiveTimer"',
    'android:name=".WidgetConfigActivity"',
    'android:name="android.app.shortcuts"',
)
# One widget, one account: set when placed or later, never needed.
require(
    "android/native/app/src/main/res/xml/home_widget_info.xml",
    'android:configure="vn.io.huuhungn.affiliatereport.WidgetConfigActivity"',
    'android:widgetFeatures="reconfigurable|configuration_optional"',
)
require("android/native/app/capacitor.build.gradle", "implementation project(':capacitor-local-notifications')")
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
    # The export is served at https://localhost by Capacitor itself: no local server, no Python.
    'APP_ORIGIN = "https://localhost"',
    "setWebViewClient(",
    "public String runtimeInfo()",
    "public void updateWidget(String payload)",
    "public void updateLiveTimer(String payload)",
    # A widget tap or app shortcut: fixed actions, never a URL from the (exported) activity's intent.
    "public String takeOpenRequest()",
    "LegacyData.isUnmigrated(",
    # The page verifies the signed feed; the app checks the APK it downloads against it again.
    '"install-apk"',
    "ApkUpdate.isNewer(",
    "ApkUpdate.isAllowedApkUrl(",
    "ApkUpdate.matchesApkMetadata(",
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
# A new font size, theme or language reaches the widgets when the app is next in front, not half an hour later.
for hook in ("onResume", "onConfigurationChanged"):
    body = re.search(rf"public void {hook}\(.*?\n    }}\n", main_activity, re.S)
    if not body or "HomeWidgetProvider.redraw(" not in body.group(0):
        raise SystemExit(f"MainActivity.{hook} must redraw the home screen widgets")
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
# The v2.x database is opened read-only with a handler that never deletes it (the default one deletes corrupt files).
legacy = (ROOT / "android/native/app/src/main/java/vn/io/huuhungn/affiliatereport/LegacyData.java").read_text(encoding="utf-8")
calls = [call.split(")) {", 1)[0] for call in legacy.split("SQLiteDatabase.openDatabase(")[1:]]
if not calls or not all("OPEN_READONLY" in call and "KEEP_CORRUPT_FILE" in call for call in calls):
    raise SystemExit("LegacyData must open the old database read-only with KEEP_CORRUPT_FILE")
if "openDatabase(" not in legacy or "deleteDatabase" in legacy or ".delete()" in legacy:
    raise SystemExit("LegacyData must only read the old database")
bundled_index = ROOT / "android/native/app/src/main/assets/public/index.html"
if bundled_index.read_bytes() != (ROOT / "web/out/index.html").read_bytes():
    raise SystemExit("The APK's web bundle is stale; build web and run npx cap sync android")
for retired in ("android/native/app/src/main/python", "android/web-bootstrap", "requirements-android.txt"):
    if (ROOT / retired).exists():
        raise SystemExit(f"{retired} belongs to the retired Python runtime")
if "chaquopy" in (ROOT / "android/native/build.gradle").read_text(encoding="utf-8").lower() + (ROOT / "android/native/app/build.gradle").read_text(encoding="utf-8").lower():
    raise SystemExit("The Gradle build must not apply Chaquopy")
# Only the internal x86_64 flavor knows the synthetic feed; the published arm64 APK trusts the production keys alone.
gradle = (ROOT / "android/native/app/build.gradle").read_text(encoding="utf-8")
flavors = re.search(r"productFlavors \{(.*?)\n    \}\n", gradle, re.S)
arm64 = re.search(r"arm64 \{(.*?)\n        \}", flavors.group(1) if flavors else "", re.S)
ci = re.search(r"ci \{(.*?)\n        \}", flavors.group(1) if flavors else "", re.S)
if not arm64 or not ci or "CI_UPDATE" in arm64.group(1) or "CI_UPDATE_PUBLIC_KEY" not in ci.group(1):
    raise SystemExit("Only the ci flavor may carry the synthetic update feed")
for field in ("CI_UPDATE_HOST", "CI_UPDATE_RUNNER", "CI_UPDATE_PUBLIC_KEY"):
    if f'buildConfigField "String", "{field}", \'""\'' not in gradle.split("productFlavors", 1)[0]:
        raise SystemExit(f"defaultConfig must leave {field} empty")

print("Android scaffold contracts: OK")
