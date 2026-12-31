#!/usr/bin/env bash
set -Eeuo pipefail

api_level="${1:?Android API level is required}"
apk="$GITHUB_WORKSPACE/candidate/AffiliateReport-v3.11.0-x86_64-debug.apk"
feed="$GITHUB_WORKSPACE/candidate/update-feed"
state="$RUNNER_TEMP/android-${api_level}-state.json"
smoke() { python scripts/ci/android_runtime_smoke.py --state "$state" "$@"; }

source scripts/ci/android_smoke_lib.sh
trap dump_diagnostics ERR  # set -E makes it fire inside functions such as smoke too
trap stop_feed EXIT

adb install -r "$apk"
start_app
smoke --phase seed
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
sleep 2
smoke --phase persist
restart_app
smoke --phase persist
smoke --phase back
smoke --phase reminder
smoke --phase share
smoke --phase shortcuts
# The LIVE countdown notification through the real bridge method: posted, rung on time, cleared.
smoke --phase live --shots "$GITHUB_WORKSPACE/artifacts/widget"
# The home screen widget, with its light and dark screenshots; needs the bridge only, so API 24 runs it too.
smoke --phase widget --shots "$GITHUB_WORKSPACE/artifacts/widget"

# A v2.x database left in the app's files: detected, the notice shows, and the file is never changed.
adb shell am force-stop "$PACKAGE"
legacy_sha="$(plant_legacy_db)"
start_app
smoke --phase persist --legacy yes
test "$(legacy_db_sha)" = "$legacy_sha"
adb shell am force-stop "$PACKAGE"
freeze_legacy_db
start_app
smoke --phase persist --legacy no
test "$(legacy_db_sha)" = "$legacy_sha"
# A corrupt old database counts as data to move, and stays exactly as it was.
adb shell am force-stop "$PACKAGE"
unfreeze_legacy_db
legacy_sha="$(plant_legacy_db corrupt)"
start_app
smoke --phase persist --legacy yes
test "$(legacy_db_sha)" = "$legacy_sha"
adb shell am force-stop "$PACKAGE"
freeze_legacy_db
start_app
smoke --phase persist --legacy no

# The page checks the signed synthetic feed; the app downloads the APK, checks it again and opens the installer.
# It needs the rendered page, which the API 24 image's old system WebView cannot run (see MIN_RENDER_CHROME).
if [ "$(smoke --phase can-render)" = yes ]; then
allow_package_installs
serve_feed "$feed"
restart_app
smoke --phase install-update
feed_sha="$(sha256sum "$feed"/AffiliateReport-v*-arm64.apk | cut -d' ' -f1)"
update_sha="$(downloaded_update_sha)"
echo "Update APK: feed $feed_sha, device $update_sha"
test "$update_sha" = "$feed_sha"
# The same signed feed, but the server hands out other bytes: the app must refuse them.
tampered="$RUNNER_TEMP/tampered-feed"
rm -rf "$tampered"
cp -r "$feed" "$tampered"
printf 'x' >> "$tampered"/AffiliateReport-v*-arm64.apk
serve_feed "$tampered"
restart_app
smoke --phase refuse-update
stop_feed
else
  echo "Skipping the update install gates: this WebView cannot render the app"
fi

adb shell pm clear "$PACKAGE"
start_app
# A wiped app starts again with the same fresh state and no old data.
smoke --phase seed
adb shell pidof "$PACKAGE"
