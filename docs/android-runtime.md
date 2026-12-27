# Android runtime

Affiliate Report for Android is a cloud-only Capacitor 8.5 container with no local server and
no Python. Capacitor serves the bundled Next.js static export (`web/out`, copied to
`assets/public` by `npx cap sync android`) at the `https://localhost` origin. Business data lives
in Firestore under the signed-in account. `MainActivity` adds what the export cannot do alone:

- Routing: each route of the export is its own `index.html` (`trailingSlash: true`), so the
  WebView client serves `public/<route>/index.html`, or `404.html` with status 404, instead of
  Capacitor's single-page fallback to the root page.
- Facts the page needs without a sign-in: `AffiliateReportAndroid.runtimeInfo()` returns the app
  version and whether a v2.x database still waits to move. The web app reads it in place of the
  desktop server's `/api/v1/meta` (`web/src/lib/android-native.ts`).
- Google sign-in, saving an Excel file and installing a verified APK go through a message
  listener that answers only the app origin's main frame.
- The home screen widget: the page passes what it computed to `AffiliateReportAndroid.updateWidget`
  (`web/src/lib/home-widget.ts`; `""` clears it on sign-out). `HomeWidgetProvider` keeps that payload in
  private preferences and draws it; the day's label and the sample counts are worked out at each draw.
  A tap on the samples lines sends one fixed action to `MainActivity`, which holds it until a signed-in
  page takes it (`AffiliateReportAndroid.takeOpenRequest()`) and opens Samples; nothing else of an
  intent is read, and a recreated activity (unless it still waits for a sign-in) or a reopening from recents
  does not ask again. The app icon's shortcuts "Hàng mẫu" and "Nhập tệp" (`res/xml/shortcuts.xml`, Android 7.1+) use
  the same request. Android starts a static shortcut in a fresh task, so a running page loads again and
  a form not saved yet is lost.
  Each widget shows all accounts or one (`WidgetConfigActivity`, offered at placement where the launcher asks and on
  a long press from Android 12; placing needs no choice). The payload carries each account's name and figures, by the
  last day of its own orders, and each sample's account; a payload without them still draws. The choice is kept per
  widget id as the account code, which shows nowhere without a payload, so sign-out leaves it; `onDeleted` drops it.
  A chosen account that is removed or archived shows all accounts under the label "Tất cả tài khoản".
  The payload may also carry one printed line per scope: this month against the best month at the last day compared, by
  the Race page's own rules (`bestRace` in `web/src/lib/engine/race.ts`). It is left out when there is nothing to
  compare, when an account left out of the comparison earned in either month, or when missing days could turn the answer
  round. A file counts as covering its first to its last order day, so one whose first or last day has no order leaves
  days missing and can hide the line. A payload without it still draws, and an app without the line ignores it. The line
  may count pending orders only in part, unlike the month's amount above it; the widget's settings screen says so.
- The LIVE countdown: the page passes the running LIVE's counts to `AffiliateReportAndroid.updateLiveTimer`
  (`web/src/lib/sample-live.ts`; `""` ends it: LIVE ended or discarded, sign-out, ended session). `LiveTimer` posts an
  ongoing notification whose chronometer counts down to the moment the sample added last has had its 10 minutes, so
  every one in the bag has (a sample added later moves the time), and at that time one alert with the number still
  unpinned. It names no product. A tap opens Samples like the widget's samples lines. The notification permission is
  asked for only when a LIVE is started; refused, nothing changes on the page. A time that passed while no alarm was
  waiting (the app closed, the phone restarted) never alerts afterwards. A restart drops the notification and the alarm
  and nothing listens for the boot: opening the app before the time brings both back.

After 3.2 the app runs at `https://localhost` instead of the loopback server on port 8765. A WebView keeps
storage per origin, so people sign in once more after that update and the page downloads its
files again. Nothing they need is lost: their data is in Firestore.

## Data from v2.x

A phone that still holds v2.x local data in `files/data/affiliate_report.db` must install
v3.1.0 and move it to the cloud first. Newer versions open that database read-only
(`LegacyData.java`, the same rule as `affiliate_report/legacy_data.py`: any error counts as
unmigrated) and never modify, move or delete it; the page then tells the user not to uninstall
the app, because uninstalling deletes it. Updating from 3.2 or older removes only what the old
Python runtime left in `files/` (`chaquopy`, `web`, the loopback token); `files/data` stays.

## Updates

The update page checks the signed feed itself (`web/src/lib/android-update.ts`): it reads
`stable.json` and `stable.json.sig` from the same feeds as the desktop updater, verifies the
Ed25519 signature with `@noble/ed25519` against the same trusted keys
(`tests/test_android_update_contract.py` fails when they differ), and applies the desktop
verifier's rules: newer version only, the expected APK name, size and SHA-256, an HTTPS URL on
`github.com`. When the user installs, the app checks name and version again, accepts only this repository's
release asset of that version (`/huuhungn/affiliate-report/releases/download/v<version>/`),
downloads it over HTTPS to `cache/updates`, and hands it to the system package installer only if
its size and SHA-256 match the signed feed and the file is a package of this app. Android itself still requires the same signing key and a
higher `versionCode`, and the user confirms the installation.

## Supported build variants

- `arm64Release`: production APK, `arm64-v8a`, requires the four signing environment
  variables below and fails before Gradle configuration if any is missing.
- `ciRelease`: signed, debuggable `x86_64` fixture used only by the exact-SHA synthetic upgrade
  gate; it is never published as a release asset.
- `ciDebug`: emulator APK, `x86_64`, signed with the normal Android debug key.

Only the `ci` flavor knows a synthetic feed: `AFFILIATE_REPORT_CI_UPDATE_KEY` is the public key
of a throwaway key the CI job makes and signs that feed with (`scripts/ci/android_update_feed.py`).
The emulator smokes serve it from the runner; the `arm64` flavor trusts only the production keys.

Release signing variables:

```text
ANDROID_KEYSTORE_PATH
ANDROID_KEYSTORE_PASSWORD
ANDROID_KEY_ALIAS
ANDROID_KEY_PASSWORD
```

Build on a machine with JDK 21 and Android SDK 36:

```powershell
pwsh -File scripts/ci/build_android_candidate.ps1 -Variant ciDebug
pwsh -File scripts/ci/build_android_candidate.ps1 -Variant arm64Release
```

The production artifact is written to
`artifacts/android/AffiliateReport-v3.10.0-arm64.apk`. The build script never creates or
falls back to a signing key.

## Storage and lifecycle

- The manifest requests `INTERNET` and `REQUEST_INSTALL_PACKAGES`. `@capacitor/local-notifications` adds
  `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED` and `WAKE_LOCK`; its `SCHEDULE_EXACT_ALARM` is removed on
  purpose, because the sample reminder is one inexact alarm a morning (`web/src/lib/reminders.ts`, at most 14
  days ahead, rebuilt when the app opens or the samples change). Its cleanup leaves notifications tagged
  `live-timer` alone. The opt-in weekly recap is one more inexact alarm at Sunday 20:00 Vietnam time, rewritten while
  the app is open, under the ids `800000000` and `800000001` in turn so that the next one never takes the shown one off;
  a tap on it opens the recap on the Race page.
- The LIVE alert uses `USE_EXACT_ALARM` (granted at install from Android 13; Google Play would restrict it, the app is
  sideloaded), so nobody is sent to settings. Android 7-11 need no permission for an exact alarm. Android 12 has
  neither, so its alert is inexact and may ring minutes late.
- Cleartext traffic is denied; only the `ci` flavor may reach the runner at `127.0.0.1`.
- HTML file inputs use Android's system document picker; Excel files are saved with
  `ACTION_CREATE_DOCUMENT` to the URI the user picks.
- A verified APK is exposed only through a read-only `FileProvider` URI under `cache/updates`.
- The widget refreshes every 30 minutes (`updatePeriodMillis`), with no alarm, service or network of its
  own, and again each time the app is resumed or its configuration changes, so a new font size, theme or language
  does not wait for that. Its text follows the system font size only as far as the 110dp box holds; with a larger font a widget
  lower than 130dp drops the product's name so that the amounts, the counts and the deadline stay whole. A widget of
  one account spends a 14dp line on its name, drops the product's name below 145dp and there scales no line past 1.1.
  The race line takes a 14dp line too and shows only where it pushes nothing out: from 130dp (145dp with the account's
  name), 15dp more with a larger font, or at the normal font size on a lower widget of all accounts with no sample left.
- The `widget` phase of the emulator smoke reads the widget from a preview activity only the `ci` flavor has,
  which reports cut lines, at font scales 1.0, 1.3 and 2.0, taps it (warm and cold start), sets a real widget id to
  one account on the settings screen and uploads light, dark, large-font and account screenshots. The `live` phase
  posts the LIVE countdown through the bridge, waits for its alert in `dumpsys notification` and clears it.
- Android Back closes the page's topmost open layer first (`web/src/lib/android-back.ts`), then navigates WebView history, then
  backgrounds the app at the root. A page that gives no answer in 5 seconds sends the app to the background.

## Official references

- [Capacitor Android](https://capacitorjs.com/docs/android)
- [Capacitor app lifecycle and Back behavior](https://capacitorjs.com/docs/apis/app)
- [Android Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files)
