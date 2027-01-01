"""Drive the Android app's WebView over Chrome DevTools and check what it serves and reports.

After 3.2 the APK has no local server: Capacitor serves the bundled Next.js export at https://localhost and the page asks
the app for its facts (`AffiliateReportAndroid.runtimeInfo()`). The CI builds are debuggable, so their WebView exposes
DevTools; the published APK does not. Needs `adb` on PATH and the websocket-client package.
"""

from __future__ import annotations

import argparse
import json
import re
import secrets
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ElementTree
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import websocket

PACKAGE = "vn.io.huuhungn.affiliatereport"
ORIGIN = "https://localhost"
# Next.js 16 needs Chrome 111 or newer. The API 24 emulator image ships an older system WebView, which only real devices
# update from the Play Store, so there the smoke checks the native side and the static files but not the rendered pages.
MIN_RENDER_CHROME = 111
DEVTOOLS_PORT = 9222
VIETNAM = timezone(timedelta(hours=7))
WIDGET_DUMP = "/sdcard/widget.xml"
MARKER_KEY = "affiliate-report-ci-marker"
ROUTES = (
    "/",
    "/analytics/",
    "/orders/",
    "/imports/",
    "/targets/",
    "/samples/",
    "/accounts/",
    "/settings/preferences/",
    "/settings/update/",
    "/login/",  # the cloud sign-in page ships in the APK
)


def _adb(*args: str) -> str:
    return subprocess.run(["adb", *args], check=True, capture_output=True, text=True).stdout.strip()


class Page:
    """One WebView page over the DevTools protocol."""

    def __init__(self, timeout: float = 120) -> None:
        deadline = time.monotonic() + timeout
        error = "not started"
        while time.monotonic() < deadline:
            try:
                self._attach()
                # The target can still be passing through a document with an opaque origin, where localStorage is denied.
                self.wait_for(f"location.origin === {json.dumps(ORIGIN)} && document.readyState === 'complete'", timeout=60)
                agent = self.evaluate("navigator.userAgent")
                match = re.search(r"Chrome/(\d+)", agent)
                self.chrome = int(match.group(1)) if match else 0
                print(f"WebView: {agent}", file=sys.stderr)
                return
            except Exception as exc:  # noqa: BLE001 - the app is still starting; keep the last reason for the log
                error = f"{type(exc).__name__}: {exc}"
                time.sleep(2)
        raise RuntimeError(f"The app's WebView did not open {ORIGIN}: {error}")

    def _attach(self) -> None:
        pid = _adb("shell", "pidof", PACKAGE).split()[0]
        _adb("forward", f"tcp:{DEVTOOLS_PORT}", f"localabstract:webview_devtools_remote_{pid}")
        with urllib.request.urlopen(f"http://127.0.0.1:{DEVTOOLS_PORT}/json", timeout=5) as response:
            targets = json.load(response)
        page = next(t for t in targets if t.get("type") == "page" and str(t.get("url", "")).startswith(ORIGIN))
        self.ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=60, suppress_origin=True)
        self.calls = 0

    def evaluate(self, expression: str, gesture: bool = False):
        self.calls += 1
        call = self.calls
        self.ws.send(json.dumps({
            "id": call,
            "method": "Runtime.evaluate",
            "params": {"expression": expression, "awaitPromise": True, "returnByValue": True, "userGesture": gesture},
        }))
        while True:
            message = json.loads(self.ws.recv())
            if message.get("id") == call:
                break
        if "error" in message:
            raise RuntimeError(f"DevTools error: {message['error']}")
        result = message["result"]
        if "exceptionDetails" in result:
            raise RuntimeError(f"Page error: {result['exceptionDetails'].get('exception', {}).get('description') or result['exceptionDetails']}")
        return result["result"].get("value")

    def wait_for(self, expression: str, timeout: float = 60):
        deadline = time.monotonic() + timeout
        last = None
        while time.monotonic() < deadline:
            try:
                last = self.evaluate(expression)
                if last:
                    return last
            except RuntimeError as exc:  # a navigation destroys the context the call ran in
                last = str(exc)
            except (websocket.WebSocketException, OSError) as exc:  # a rotation can drop the DevTools socket: attach again
                last = f"{type(exc).__name__}: {exc}"
                try:
                    self._attach()
                except Exception as again:  # noqa: BLE001 - the WebView is still coming back; retry until the deadline
                    last = f"{type(again).__name__}: {again}"
            time.sleep(1)
        raise RuntimeError(f"Timed out waiting for {expression!r} (last: {last!r})")

    def open(self, path: str) -> None:
        # The app's own first redirect (to the sign-in page) can cancel this navigation: ask again, not so often that it
        # cancels itself on a slow emulator.
        for timeout in (20, 20, 60):
            try:
                self.evaluate(f"location.assign({json.dumps(path)}), true")
                self.wait_for(f"location.pathname === {json.dumps(path)} && document.readyState === 'complete'", timeout)
                return
            except RuntimeError as exc:
                failure = exc
        raise failure

    def runtime(self) -> dict:
        return json.loads(self.evaluate("AffiliateReportAndroid.runtimeInfo()"))


def _assert_origin_and_routes(page: Page) -> None:
    # Right after a launch or restart the WebView can still be on about:blank (origin "null"): wait for the app page.
    try:
        page.wait_for(f"location.origin === {json.dumps(ORIGIN)} && document.readyState === 'complete'")
    except RuntimeError:
        raise RuntimeError(f"The app runs at {page.evaluate('location.origin')!r}, not {ORIGIN}") from None
    pages = page.wait_for(
        "Promise.all(" + json.dumps(list(ROUTES)) + ".map(async (route) => {"
        " const response = await fetch(route, { cache: 'no-store' });"
        " return [route, response.status, await response.text()]; }))"
    )
    for route, status, body in pages:
        if status != 200 or not body.lstrip().lower().startswith("<!doctype html"):
            raise RuntimeError(f"Static route {route} failed: HTTP {status}")
    # Each route is its own page of the export, not the root index.html of an SPA fallback.
    if len({body for _, _, body in pages}) != len(ROUTES):
        raise RuntimeError("Two routes served the same page: the per-route index.html is not used")
    # What a tap on a menu item loads. An export built on Windows writes these files under other names than Next.js
    # asks for, and a page whose data is missing can open blank.
    payloads = set()
    for route in ROUTES:
        payload = route + ".".join(["__next", *filter(None, route.split("/")), "__PAGE__.txt"])
        status, body = page.wait_for(
            f"fetch({json.dumps(payload)}, {{ cache: 'no-store' }}).then(async (response) => [response.status, await response.text()])"
        )
        if status != 200 or not body or body.lstrip().startswith("<"):
            raise RuntimeError(f"The page data {payload} failed: HTTP {status}")
        payloads.add(body)
    if len(payloads) != len(ROUTES):
        raise RuntimeError("Two routes served the same page data")
    for missing in ("/no-such-page/", "/api/v1/meta", "/auth/me", "/health"):
        status = page.wait_for(f"fetch({json.dumps(missing)}, {{ cache: 'no-store' }}).then((response) => response.status)")
        if status != 404:
            raise RuntimeError(f"{missing} answered HTTP {status}; the app has no server after 3.2, so it must be 404")


def _assert_update_page(page: Page, version: str, legacy: bool) -> None:
    """The update page works without a sign-in and shows the Android variant of the old-data notice when it applies."""
    page.open("/settings/update/")
    page.wait_for("document.querySelector('.android-update-page') !== null", timeout=90)
    shown = page.wait_for(
        "(() => { const text = document.querySelector('.android-update-page').innerText;"
        " return text.includes('Đang dùng') && text; })()"
    )
    if version not in shown:
        raise RuntimeError(f"The update page does not show version {version}: {shown!r}")
    if legacy:
        page.wait_for("document.body.innerText.includes('Đừng gỡ ứng dụng')", timeout=30)
    elif "Đừng gỡ ứng dụng" in page.evaluate("document.body.innerText"):
        raise RuntimeError("The old-data notice shows on a device without old data")


def _snapshot(page: Page) -> dict:
    info = page.runtime()
    return {
        "version": info.get("version"),
        "legacy_unmigrated": info.get("legacyUnmigrated"),
        "marker": page.evaluate(f"localStorage.getItem({json.dumps(MARKER_KEY)})"),
    }


def _check(page: Page, expected: dict) -> dict:
    _assert_origin_and_routes(page)
    snapshot = _snapshot(page)
    if snapshot != expected:
        raise RuntimeError(f"The app's state changed: expected {expected!r}, got {snapshot!r}")
    if page.chrome >= MIN_RENDER_CHROME:
        _assert_update_page(page, expected["version"], bool(expected["legacy_unmigrated"]))
    else:
        print(f"Skipping the rendered update page: WebView Chrome {page.chrome} < {MIN_RENDER_CHROME}", file=sys.stderr)
    return snapshot


def _install_update(page: Page, expect: str) -> dict:
    """Presses the update button and waits for the app's answer: the installer opened, or the refusal."""
    page.open("/settings/update/")
    page.wait_for(
        "[...document.querySelectorAll('.android-update-page button')].some((b) => b.innerText.includes('Tải và cài đặt'))",
        timeout=90,
    )
    page.evaluate(
        "[...document.querySelectorAll('.android-update-page button')].find((b) => b.innerText.includes('Tải và cài đặt')).click(), true"
    )
    outcome = page.wait_for(
        "(() => { const done = document.querySelector('.android-update-result, .android-update-error');"
        " return done && { ok: done.classList.contains('android-update-result'), text: done.innerText }; })()",
        timeout=600,
    )
    if expect == "installer" and not outcome["ok"]:
        raise RuntimeError(f"The verified update was not handed to the installer: {outcome['text']!r}")
    if expect == "refused" and outcome["ok"]:
        raise RuntimeError(f"An APK that does not match the signed feed reached the installer: {outcome['text']!r}")
    return outcome


def _assert_reminder(page: Page) -> dict:
    """The phone really shows a reminder scheduled the way the page does it: inexact, own channel, own icon."""
    if int(_adb("shell", "getprop", "ro.build.version.sdk")) >= 33:
        _adb("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    if "SCHEDULE_EXACT_ALARM" in _adb("shell", "dumpsys", "package", PACKAGE):
        raise RuntimeError("The app asks for exact alarms; the daily reminder is inexact")
    if page.chrome < MIN_RENDER_CHROME:
        # Capacitor cannot inject its plugins there, and the app cannot render there either.
        print(f"Skipping the reminder: WebView Chrome {page.chrome} < {MIN_RENDER_CHROME}", file=sys.stderr)
        return {"reminder": "skipped"}
    title = f"ci-reminder-{secrets.token_hex(4)}"
    body = f"{'A sentence longer than the one line Android gives a closed notification. ' * 2}{title}-end"
    page.wait_for("Boolean(window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.LocalNotifications)")
    pending = page.evaluate(
        "(async (title, body) => { const plugin = Capacitor.Plugins.LocalNotifications;"
        " await plugin.createChannel({ id: 'sample-deadlines', name: 'CI', importance: 3 });"
        " await plugin.schedule({ notifications: [{ id: 20000, title, body, largeBody: body, channelId: 'sample-deadlines',"
        " smallIcon: 'ic_stat_sample', isExactNotification: false,"
        " schedule: { at: new Date(Date.now() + 15000).toISOString(), allowWhileIdle: true } }] });"
        f" return (await plugin.getPending()).notifications.length; }})({json.dumps(title)}, {json.dumps(body)})"
    )
    if pending != 1:
        raise RuntimeError(f"Expected one scheduled reminder, found {pending!r}")
    deadline = time.monotonic() + 240  # an inexact alarm may be late by most of its delay, more on a slow emulator
    while time.monotonic() < deadline:
        shown = _adb("shell", "dumpsys", "notification", "--noredact")
        if title in shown:
            if not any("android.bigText" in line and f"{title}-end" in line for line in shown.splitlines()):
                raise RuntimeError("The expanded reminder does not hold its whole sentence")
            return {"reminder": "shown"}
        time.sleep(3)
    raise RuntimeError("The scheduled reminder never reached the notification shade")


def _assert_share(page: Page) -> dict:
    """An image drawn in the page, as the summary and the month recap are, opens Android's own share sheet."""
    outcome = page.evaluate(
        "new Promise((resolve) => {"
        " window.addEventListener('affiliate-report-download-ready', () => resolve('ready'), { once: true });"
        " window.addEventListener('affiliate-report-download-error', (event) => resolve(JSON.stringify(event.detail)), { once: true });"
        " setTimeout(() => resolve('no answer'), 30000);"
        " const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1920;"
        " canvas.getContext('2d').fillRect(0, 0, 1080, 1920);"
        " AffiliateReportAndroid.shareImage(canvas.toDataURL('image/png').split(',')[1], 'ci-recap.png'); })"
    )
    if outcome != "ready":
        raise RuntimeError(f"The app did not share the image: {outcome}")
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        activities = _adb("shell", "dumpsys", "activity", "activities")
        if any("ResumedActivity" in line and "ChooserActivity" in line for line in activities.splitlines()):
            return {"share": "sheet opened"}
        time.sleep(2)
    raise RuntimeError("Android's share sheet never came to the front")


def _foreign_crash(windows: str) -> bool:
    """Whether another app's crash or "isn't responding" dialog is up; raises for our own.

    Android names those windows after the process, whatever the app's label and the language.
    """
    crashed = re.findall(r"Application (?:Error|Not Responding): ([\w.:]+)", windows)
    for process in crashed:
        if process.split(":")[0] == PACKAGE:
            raise RuntimeError(f"The app crashed or stopped responding: Android shows its error dialog for {process}")
    return bool(crashed)


def _dump() -> list[ElementTree.Element]:
    """The nodes of what is on screen; raises while Android cannot say.

    Every wait on the screen reads it here, so here another app's crash dialog is closed for the next look: the API 24
    emulator's own apps crash at times, and their dialog covers ours until it is closed.
    """
    _adb("shell", "rm", "-f", WIDGET_DUMP)
    _adb("shell", "uiautomator", "dump", WIDGET_DUMP)  # exits 0 even when it fails, then the file is missing
    nodes = list(ElementTree.fromstring(_adb("exec-out", "cat", WIDGET_DUMP)).iter("node"))
    dialog = any(node.get("resource-id", "").startswith("android:id/aerr_") for node in nodes)
    if dialog and _foreign_crash(_adb("shell", "dumpsys", "window", "windows")):
        close = next((node for node in nodes if node.get("resource-id") == "android:id/aerr_close"), None)
        if close is None:  # a first crash offers to open the app again instead; Back cancels the dialog
            _adb("shell", "input", "keyevent", "4")
        else:
            _tap(close)
    return nodes


def _tap(node: ElementTree.Element) -> None:
    left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    _adb("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))


def _show_widget(scale: str = "1.0", widget: int = 0) -> dict[str, list[ElementTree.Element]]:
    """Opens the CI preview of the widget afresh and returns the text views of its three sizes, none of them cut."""
    deadline = time.monotonic() + 60
    seen = "no dump"
    while time.monotonic() < deadline:
        try:
            # Again in every round: a new font scale reaches the app a moment after the setting changes.
            _adb("shell", "am", "start", "-W", "--activity-clear-task", "-n", f"{PACKAGE}/.WidgetPreviewActivity", "--ei", "widget", str(widget))
            nodes = _dump()
            seen = str([node.get("text") for node in nodes if node.get("text")])
            report = next((n.get("text") for n in nodes if n.get("text", "").startswith(f"font {scale} cut:")), None)
            cells = {
                cell.get("content-desc"): [node for node in cell.iter("node") if node.get("text")]
                for cell in nodes
                if cell.get("content-desc") in ("widget-4x2", "widget-narrow", "widget-tall")
            }
            if report and len(cells) == 3:
                if report != f"font {scale} cut: none":
                    raise RuntimeError(f"The widget cuts text: {report}")
                return cells
        except subprocess.CalledProcessError as error:
            # Android 7 refuses a start now and then while the app before is still closing; the next round asks again.
            seen = f"{error} {error.stdout or ''} {error.stderr or ''}"
        except ElementTree.ParseError:
            pass
        time.sleep(2)
    raise RuntimeError(f"The widget preview did not show at font scale {scale}: {seen[:2000]}")


def _expect_widget(expected: list[str], scale: str = "1.0", tall: list[str] | None = None, widget: int = 0) -> None:
    """`tall` is what the taller size shows when it holds more than the others."""
    cells = _show_widget(scale, widget)
    for name, nodes in cells.items():
        texts = [node.get("text") for node in nodes]
        wanted = tall if tall and name == "widget-tall" else expected
        if texts != wanted:
            raise RuntimeError(f"{name} shows {texts!r}, expected {wanted!r}")


def _tap_widget(text: str) -> None:
    """Taps a line of the 4x2 preview, which sends the widget's own PendingIntent as a launcher would."""
    _tap(next(node for node in _show_widget()["widget-4x2"] if node.get("text") == text))
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        activities = _adb("shell", "dumpsys", "activity", "activities")
        if any("ResumedActivity" in line and f"{PACKAGE}/.MainActivity" in line for line in activities.splitlines()):
            return
        time.sleep(1)
    raise RuntimeError(f"Tapping {text!r} on the widget did not open the app")


@contextmanager
def _font_scale():
    """Yields a setter of the system font size and always puts the old one back."""
    old = _adb("shell", "settings", "get", "system", "font_scale")

    def put(scale: str) -> None:
        _adb("shell", "settings", "put", "system", "font_scale", scale)

    try:
        yield put
    finally:
        put("1.0" if old == "null" else old)
        if old == "null":
            _adb("shell", "settings", "delete", "system", "font_scale")


def _send_widget(payload: str, method: str = "updateWidget") -> None:
    """Brings the app to the front, on the signed-out login page, and sends from there.

    A new font size recreates the activity some time after the setting changes, and the new page would clear what the old
    one was just sent: force-stop the app after changing it.
    """
    _adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
    page = Page()
    if page.chrome >= MIN_RENDER_CHROME:
        # The signed-out app clears the widget while it loads; the login page is where that is over.
        if page.evaluate("location.pathname") != "/login/":
            page.open("/login/")
        page.wait_for("location.pathname === '/login/' && document.readyState === 'complete'")
    page.evaluate(f"AffiliateReportAndroid.{method}({json.dumps(payload)}), true")


def _live_notifications(wanted: str, timeout: float = 60) -> None:
    """Waits until the app's posted LIVE notifications hold `wanted`, or, for "", until none is left."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        dump = _adb("shell", "dumpsys", "notification", "--noredact")
        posted = any("NotificationRecord(" in line and f"pkg={PACKAGE}" in line and "tag=live-timer" in line for line in dump.splitlines())
        if (posted and wanted in dump) if wanted else not posted:
            return
        time.sleep(2)
    raise RuntimeError(f"The LIVE notifications never showed {wanted!r}" if wanted else "The LIVE notification stayed")


def _assert_live_timer(shots: Path) -> dict:
    """A started LIVE posts the countdown, its alarm rings on time and ending it takes both away."""
    sdk = int(_adb("shell", "getprop", "ro.build.version.sdk"))
    if sdk >= 33:
        _adb("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    at = (int(_adb("shell", "date", "+%s")) + 40) * 1000
    _send_widget(json.dumps({"at": at, "minutes": 10, "samples": 3, "unpinned": 2}), "updateLiveTimer")
    _live_notifications("3 mẫu trong giỏ · 2 chưa ghim", 30)
    shots.mkdir(parents=True, exist_ok=True)
    _adb("shell", "cmd", "statusbar", "expand-notifications")
    _screenshot(shots / f"live-countdown-api{sdk}.png")
    _adb("shell", "cmd", "statusbar", "collapse")
    _live_notifications("Còn 2/3 mẫu chưa ghim.", 120)  # exact on both images, so well inside this
    _send_widget("", "updateLiveTimer")
    _live_notifications("")
    return {"live_timer": "counted down and rang"}


def _assert_widget_tap(payload: str, sample_line: str, amount_line: str) -> dict:
    """
    Where a tap on the widget lands. CI has nobody signed in, so this proves the native half and that the login page stays
    first: only the samples lines leave a request for the page, once, with MainActivity running ("warm") and closed
    ("cold"; the preview has already started the process), and a recreated activity does not repeat it. Going on to
    /samples/ after sign-in is the web's half (web/e2e/pages.spec.ts).
    """
    def take(page: Page) -> str:
        return page.wait_for("[AffiliateReportAndroid.takeOpenRequest()]")[0]

    _adb("shell", "am", "force-stop", PACKAGE)
    for start in ("warm", "cold"):
        for line, asks in ((amount_line, False), (sample_line, True)):
            _send_widget(payload)
            if start == "cold":
                _adb("shell", "am", "force-stop", PACKAGE)
            _tap_widget(line)
            page = Page()
            if page.chrome >= MIN_RENDER_CHROME:
                # Signed out, the login page still comes first, after a cold start included.
                page.wait_for("location.pathname === '/login/' && document.readyState === 'complete'")
            if take(page) != ("samples" if asks else "") or take(page):
                raise RuntimeError(f"A {start} tap on {line!r} left the wrong request for the page")
    # The activity still holds the intent of the last tap; a new font size recreates it, which must not ask again.
    page.evaluate("window.ciBeforeRecreation = true")
    with _font_scale() as put:
        put("1.15")
        deadline = time.monotonic() + 120
        while True:
            try:  # a fresh socket each time: the recreation destroys the WebView the old one points at
                page = Page()
                if not page.evaluate("Boolean(window.ciBeforeRecreation)"):
                    break
            except Exception as exc:  # noqa: BLE001 - the old WebView is going away
                print(f"Waiting for the recreated activity: {exc}", file=sys.stderr)
            if time.monotonic() > deadline:
                raise RuntimeError("A new font size did not recreate the activity")
            time.sleep(2)
        if take(page):
            raise RuntimeError("A recreated activity asked for the samples again")
    _adb("shell", "am", "force-stop", PACKAGE)  # the restored size recreates the activity; start afresh instead
    return {"widget_tap": "checked"}


def _wait_for_text(wanted, start: tuple[str, ...]) -> list[ElementTree.Element]:
    """Runs `start` until a text `wanted` accepts is on screen, and returns the screen's nodes."""
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        _adb("shell", "am", "start", "-W", *start)
        try:
            nodes = _dump()
            if any(wanted(node.get("text", "")) for node in nodes):
                return nodes
        except (subprocess.CalledProcessError, ElementTree.ParseError):
            pass
        time.sleep(2)
    raise RuntimeError(f"The screen of {start!r} did not show")


def _assert_widget_account(payload: dict, shots: Path, sdk: int) -> None:
    """A real widget id set to one account on the settings screen; then that account disappears."""
    _adb("shell", "appwidget", "grantbind", "--package", PACKAGE, "--user", "0")
    name = "Shop Mẹ Bé Hà Nội"
    account = {"code": "CIA", "name": name, "day": "2026-01-05", "dayAmount": "765.432 ₫", "monthAmount": "8.765.432 ₫", "race": "05/01: hơn T12/25 765.000 ₫"}
    own = {**payload["samples"][1], "account": "CIA"}
    with_account = {**payload, "samples": [payload["samples"][0], own], "accounts": [account]}
    _send_widget(json.dumps(with_account))
    nodes = _wait_for_text(lambda text: text.startswith("widget "), ("--activity-clear-task", "-n", f"{PACKAGE}/.WidgetPreviewActivity", "--ez", "bind", "true"))
    widget = int(next(node.get("text") for node in nodes if node.get("text", "").startswith("widget ")).split()[1])
    row = f"{name} — CIA"
    settings = ("--activity-clear-task", "-a", "android.appwidget.action.APPWIDGET_CONFIGURE", "-n", f"{PACKAGE}/.WidgetConfigActivity", "--ei", "appWidgetId", str(widget))
    nodes = _wait_for_text(lambda text: text == row, settings)
    _screenshot(shots / f"widget-api{sdk}-settings.png")
    _tap(next(node for node in nodes if node.get("text") == row))
    shown = [name, "Ngày 05/01", account["dayAmount"], "Tháng 1", account["monthAmount"], "0 mẫu quá hạn · 1 còn ≤ 3 ngày",
             "Hạn " + datetime.fromtimestamp(own["at"] / 1000, VIETNAM).strftime("%H:%M · %d/%m")]
    _expect_widget(shown, widget=widget)
    _screenshot(shots / f"widget-api{sdk}-account.png")
    with _font_scale() as put:
        for scale in ("1.3", "2.0"):
            put(scale)
            _adb("shell", "am", "force-stop", PACKAGE)
            _expect_widget(shown, scale, widget=widget)
            _screenshot(shots / f"widget-api{sdk}-account-font-{scale}.png")
    _adb("shell", "am", "force-stop", PACKAGE)
    _send_widget(json.dumps({**payload, "accounts": [], "samples": []}))
    # All accounts again, named: the line waits for a widget tall enough.
    _expect_widget(["Tất cả tài khoản", "Hôm nay", payload["dayAmount"], f"Tháng {int(payload['day'][5:7])}", payload["monthAmount"], "Không còn mẫu nào phải trả"], widget=widget)


def _assert_shortcuts() -> dict:
    """Android knows both app shortcuts, and the intent of each leaves its own request for the page."""
    if int(_adb("shell", "getprop", "ro.build.version.sdk")) < 25:
        return {"shortcuts": "none before Android 7.1"}
    dump = _adb("shell", "dumpsys", "shortcut")
    for page, action in (("samples", "OPEN_SAMPLES"), ("imports", "OPEN_IMPORTS")):
        if f"id={page}," not in dump:
            raise RuntimeError(f"Android does not know the {page} shortcut")
        # From a cold start, as the launcher starts a static shortcut: in a task of its own.
        _adb("shell", "am", "force-stop", PACKAGE)
        _adb("shell", "am", "start", "-W", "--activity-clear-task", "-a", f"{PACKAGE}.{action}", "-n", f"{PACKAGE}/.MainActivity")
        view = Page()
        if view.chrome >= MIN_RENDER_CHROME:
            view.wait_for("location.pathname === '/login/' && document.readyState === 'complete'")
        asked = view.wait_for("[AffiliateReportAndroid.takeOpenRequest()]")[0]
        if asked != page:
            raise RuntimeError(f"The {page} shortcut left {asked!r} for the page")
    return {"shortcuts": "checked"}


def _screenshot(path: Path) -> None:
    time.sleep(2)  # the dump can see the window before its first frame is on screen
    path.write_bytes(subprocess.run(["adb", "exec-out", "screencap", "-p"], check=True, capture_output=True).stdout)


def _assert_widget(page: Page, shots: Path) -> dict:
    """The home screen widget, fed through the real bridge method and drawn from the provider's own RemoteViews."""
    if f"{PACKAGE}/{PACKAGE}.HomeWidgetProvider" not in _adb("shell", "dumpsys", "appwidget"):
        raise RuntimeError("Android does not know the widget provider")

    def send(payload: str) -> None:
        page.evaluate(f"AffiliateReportAndroid.updateWidget({json.dumps(payload)}), true")

    now = datetime.fromtimestamp(int(_adb("shell", "date", "+%s")), VIETNAM)
    day_ms = 86_400_000

    def sample(name: str, after: timedelta) -> dict:
        at = int((now + after).timestamp() * 1000)
        return {"name": name, "at": at, "until": at + 28 * day_ms}

    late = sample("ci-widget-nearest", timedelta(hours=-1))
    payload = {
        "day": now.strftime("%Y-%m-%d"), "dayAmount": "1.234.567 ₫", "monthAmount": "89.012.345 ₫", "redDays": 3,
        # The longest the page prints: another year's month and a nine-digit gap.
        "race": "24/12: còn cách T10/25 123.456.000 ₫",
        "samples": [late, sample("ci-widget-soon", timedelta(days=1)), sample("ci-widget-later", timedelta(days=10))],
    }
    deadline = "Hạn " + datetime.fromtimestamp(late["at"] / 1000, VIETNAM).strftime("%H:%M · %d/%m")
    shown = [
        "Hôm nay", payload["dayAmount"], f"Tháng {now.month}", payload["monthAmount"],
        "1 mẫu quá hạn · 1 còn ≤ 3 ngày", late["name"], deadline,
    ]
    # Beside open samples only the tall size at the normal font size has room for the race.
    tall = [*shown[:4], payload["race"], *shown[4:]]
    send(json.dumps(payload))
    send("{not a payload")  # keeps the previous one, which has no accounts, as one kept by an older version

    shots.mkdir(parents=True, exist_ok=True)
    sdk = int(_adb("shell", "getprop", "ro.build.version.sdk"))
    if sdk >= 29:
        night = _adb("shell", "cmd", "uimode", "night").rsplit(":", 1)[-1].strip()
        try:
            for mode, name in (("no", "light"), ("yes", "dark")):
                _adb("shell", "cmd", "uimode", "night", mode)
                _expect_widget(shown, tall=tall)
                _screenshot(shots / f"widget-api{sdk}-{name}.png")
        finally:
            _adb("shell", "cmd", "uimode", "night", night)
    else:
        _expect_widget(shown, tall=tall)
        _screenshot(shots / f"widget-api{sdk}-light.png")

    send(json.dumps({**payload, "day": "2026-01-05", "samples": []}))
    _expect_widget(["Ngày 05/01", payload["dayAmount"], "Tháng 1", payload["monthAmount"], payload["race"], "Không còn mẫu nào phải trả"])
    # A very large system font: the amounts, the counts and the deadline stay whole, and a low widget drops the name.
    large = [text for text in shown if text != late["name"]]
    with _font_scale() as put:
        for scale in ("1.3", "2.0"):
            put(scale)
            _adb("shell", "am", "force-stop", PACKAGE)
            _send_widget(json.dumps(payload))
            _expect_widget(large, scale, shown)
            _screenshot(shots / f"widget-api{sdk}-font-{scale}.png")
        _send_widget(json.dumps({**payload, "samples": []}))
        _expect_widget([*shown[:4], "Không còn mẫu nào phải trả"], "2.0")
        _send_widget("")
        _expect_widget(["Mở ứng dụng để xem số liệu"], "2.0")
    _assert_widget_account(payload, shots, sdk)
    result = _assert_widget_tap(json.dumps(payload), deadline, payload["dayAmount"])
    _send_widget("")
    _expect_widget(["Mở ứng dụng để xem số liệu"])
    return {"widget": "drawn", **result}


def _assert_back(page: Page) -> dict:
    """Android's Back closes an open dialog and stays on the route; the next one goes back."""
    if page.chrome < MIN_RENDER_CHROME:
        print(f"Skipping Back: WebView Chrome {page.chrome} < {MIN_RENDER_CHROME}", file=sys.stderr)
        return {"back": "skipped"}
    page.wait_for("typeof window.affiliateReportBack === 'function'")
    start = page.evaluate("location.href")
    # The signed-out page has no layer of its own, so one is put there, on a history entry to go back from. Chrome skips an
    # entry that was added without a touch, hence the gesture.
    page.evaluate(
        "history.pushState(history.state, '', '#back'),"
        " document.body.appendChild(document.createElement('dialog')).showModal(), true",
        gesture=True,
    )
    _adb("shell", "input", "keyevent", "KEYCODE_BACK")
    page.wait_for("!document.querySelector('dialog[open]') && location.hash === '#back'")
    _adb("shell", "input", "keyevent", "KEYCODE_BACK")
    page.wait_for(f"location.href === {json.dumps(start)}")
    return {"back": "dialog closed, then went back"}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=("seed", "persist", "install-update", "refuse-update", "can-render", "reminder", "share", "widget", "live", "shortcuts", "back"), required=True)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--expected-version", default="3.12.0")
    parser.add_argument("--shots", type=Path, default=Path("widget-shots"), help="where the widget screenshots go")
    parser.add_argument("--legacy", choices=("yes", "no"), default="no", help="whether a v2.x database waits to move")
    args = parser.parse_args()
    page = Page()
    if args.phase == "can-render":
        print("yes" if page.chrome >= MIN_RENDER_CHROME else "no")
        return
    legacy = args.legacy == "yes"
    if args.phase == "seed":
        marker = secrets.token_hex(16)
        page.wait_for(f"(localStorage.setItem({json.dumps(MARKER_KEY)}, {json.dumps(marker)}), true)")
        result = _check(page, {"version": args.expected_version, "legacy_unmigrated": legacy, "marker": marker})
        args.state.write_text(json.dumps(result), encoding="utf-8")
    elif args.phase == "persist":
        seeded = json.loads(args.state.read_text(encoding="utf-8"))
        result = _check(page, {**seeded, "version": args.expected_version, "legacy_unmigrated": legacy})
    elif args.phase == "reminder":
        result = _assert_reminder(page)
    elif args.phase == "back":
        result = _assert_back(page)
    elif args.phase == "share":
        result = _assert_share(page)
    elif args.phase == "widget":
        result = _assert_widget(page, args.shots)
    elif args.phase == "shortcuts":
        result = _assert_shortcuts()
    elif args.phase == "live":
        result = _assert_live_timer(args.shots)
    else:
        result = _install_update(page, "installer" if args.phase == "install-update" else "refused")
    print(json.dumps({"phase": args.phase, **result}, ensure_ascii=False, sort_keys=True))


if __name__ == "__main__":
    main()
