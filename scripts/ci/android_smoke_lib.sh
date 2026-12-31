# Shared steps of the Android emulator smokes; sourced, not run.
PACKAGE=vn.io.huuhungn.affiliatereport
LEGACY_DB=files/data/affiliate_report.db
FEED_PORT=8766

dump_diagnostics() {
  status=$?
  set +e
  echo "::group::Android runtime diagnostics"
  adb logcat -d -t 500 -s AffiliateReport:V AndroidRuntime:E Capacitor:V chromium:V 2>/dev/null || true
  test -f "$RUNNER_TEMP/feed-server.log" && tail -n 50 "$RUNNER_TEMP/feed-server.log"
  echo "::endgroup::"
  exit "$status"
}

start_app() {
  adb shell am start -W -n "$PACKAGE/.MainActivity"
}

restart_app() {
  adb shell am force-stop "$PACKAGE"
  start_app
}

# The v2.x app kept its SQLite database in files/data. Since 3.2 it is only read, never changed or removed.
# With "corrupt", the file is a database header followed by garbage: Android's default handler would delete it.
plant_legacy_db() {
  local db="$RUNNER_TEMP/legacy-affiliate-report.db"
  rm -f "$db"
  python - "$db" "${1:-}" <<'PY'
import os, sqlite3, sys
if sys.argv[2] == "corrupt":
    with open(sys.argv[1], "wb") as file:
        file.write(b"SQLite format 3\x00" + os.urandom(8192))
else:
    with sqlite3.connect(sys.argv[1]) as db:
        db.execute("CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
        db.execute("INSERT INTO accounts (name) VALUES ('legacy-shop')")
PY
  adb push "$db" /data/local/tmp/legacy-affiliate-report.db >/dev/null
  adb shell "cat /data/local/tmp/legacy-affiliate-report.db | run-as $PACKAGE sh -c 'mkdir -p files/data && cat > $LEGACY_DB'"
  adb shell rm /data/local/tmp/legacy-affiliate-report.db
  sha256sum "$db" | cut -d' ' -f1
}

freeze_legacy_db() {
  adb shell "run-as $PACKAGE sh -c 'echo {} > files/data/legacy-frozen.json'"
}

unfreeze_legacy_db() {
  adb shell "run-as $PACKAGE rm -f files/data/legacy-frozen.json"
}

legacy_db_sha() {
  adb exec-out run-as "$PACKAGE" cat "$LEGACY_DB" | sha256sum | cut -d' ' -f1
}

# Serves a signed feed directory at the ci flavor's CI_UPDATE_HOST (the app maps it to this port).
serve_feed() {
  local dir="$1"
  stop_feed
  python -m http.server "$FEED_PORT" --bind 127.0.0.1 --directory "$dir" >"$RUNNER_TEMP/feed-server.log" 2>&1 &
  FEED_SERVER_PID=$!
  adb reverse "tcp:$FEED_PORT" "tcp:$FEED_PORT"
  for _ in $(seq 1 20); do
    curl -fsS "http://127.0.0.1:$FEED_PORT/stable.json" >/dev/null && return 0
    sleep 0.5
  done
  return 1
}

stop_feed() {
  if [[ -n "${FEED_SERVER_PID:-}" ]]; then
    kill "$FEED_SERVER_PID" 2>/dev/null || true
    wait "$FEED_SERVER_PID" 2>/dev/null || true
    FEED_SERVER_PID=""
  fi
}

allow_package_installs() {
  # API 26+ asks per app; API 24 has only the global setting, and the installer opens either way.
  adb shell appops set "$PACKAGE" REQUEST_INSTALL_PACKAGES allow 2>/dev/null || true
}

# Hashed on the device: exec-out reports no error when it breaks off, so a cut stream of megabytes reads as another file.
downloaded_update_sha() {
  adb shell run-as "$PACKAGE" sha256sum cache/updates/AffiliateReport-update.apk | cut -d' ' -f1
}
