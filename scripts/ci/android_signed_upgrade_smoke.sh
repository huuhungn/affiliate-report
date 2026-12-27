#!/usr/bin/env bash
set -Eeuo pipefail

current="$GITHUB_WORKSPACE/candidate/AffiliateReport-v3.10.0-x86_64-release.apk"
target="$GITHUB_WORKSPACE/candidate/AffiliateReport-v3.10.1-x86_64-release.apk"
feed="$GITHUB_WORKSPACE/candidate/update-feed"
state="$RUNNER_TEMP/android-signed-upgrade-state.json"

source scripts/ci/android_smoke_lib.sh
trap dump_diagnostics ERR  # set -E makes it fire inside functions such as smoke too
trap stop_feed EXIT

adb install "$current"
start_app
# A device that still holds unmigrated v2.x data: the update must leave that file exactly as it was.
adb shell am force-stop "$PACKAGE"
legacy_sha="$(plant_legacy_db)"
start_app
python scripts/ci/android_runtime_smoke.py --phase seed --state "$state" --expected-version 3.10.0 --legacy yes

# N+1 through the app's own path: the page verifies the signed feed, the app downloads the APK and checks its size and
# SHA-256 before the package installer opens. The system installer's buttons are not automated, and a release build
# cannot be read with run-as, so adb installs the N+1 whose SHA-256 the signed feed announced (the one the app checked).
allow_package_installs
serve_feed "$feed"
restart_app
python scripts/ci/android_runtime_smoke.py --phase install-update --state "$state"
stop_feed
feed_sha="$(python -c 'import json, sys; print(json.load(open(sys.argv[1]))["android"]["sha256"].lower())' "$feed/stable.json")"
test "$feed_sha" = "$(sha256sum "$target" | cut -d' ' -f1)"
adb install -r "$target"

restart_app
python scripts/ci/android_runtime_smoke.py --phase persist --state "$state" --expected-version 3.10.1 --legacy yes
test "$(legacy_db_sha)" = "$legacy_sha"
adb shell dumpsys package "$PACKAGE" | grep -q 'versionCode=3010001'
