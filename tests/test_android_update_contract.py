"""The Android app checks updates in its page (web/src/lib/android-update.ts) with the desktop updater's trust roots."""

import json
import re
from pathlib import Path
from urllib.parse import urlparse

from affiliate_report import updater

ROOT = Path(__file__).resolve().parents[1]
TS = (ROOT / "web/src/lib/android-update.ts").read_text(encoding="utf-8")
JAVA = (ROOT / "android/native/app/src/main/java/vn/io/huuhungn/affiliatereport/ApkUpdate.java").read_text(encoding="utf-8")


def _ts_block(name: str) -> str:
    match = re.search(rf"export const {name}\b[^=]*= ([\[{{].*?[\]}}]);", TS, re.S)
    assert match, name
    return match.group(1)


def test_the_page_trusts_exactly_the_desktop_update_keys():
    keys = dict(re.findall(r'"([^"]+)":\s*"([^"]+)"', _ts_block("TRUSTED_UPDATE_KEYS")))
    assert keys == updater.TRUSTED_UPDATE_KEYS


def test_the_page_reads_the_desktop_feeds_in_the_same_order():
    feeds = re.findall(r'"([^"]+)"', _ts_block("UPDATE_FEED_URLS"))
    assert feeds == [updater.DEFAULT_UPDATE_FEED_URL, *updater.FALLBACK_UPDATE_FEED_URLS]


def test_the_published_apk_host_is_the_one_the_page_and_the_app_allow():
    hosts = re.findall(r'"([^"]+)"', _ts_block("APK_HOSTS"))
    java_host = re.search(r'RELEASE_HOST = "([^"]+)"', JAVA)
    stable = json.loads((ROOT / "stable.json").read_text(encoding="utf-8"))
    assert java_host and hosts == [java_host.group(1)]
    assert urlparse(stable["android"]["url"]).hostname in hosts
    # The app installs only this repository's release asset of the offered version.
    release_path = re.search(r'RELEASE_PATH = "([^"]+)"', JAVA)
    android = stable["android"]
    assert release_path and urlparse(android["url"]).path == f"{release_path.group(1)}v{android['version']}/{android['name']}"
