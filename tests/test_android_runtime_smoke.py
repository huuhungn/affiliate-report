from __future__ import annotations

import importlib
import sys
from types import ModuleType

import pytest


@pytest.fixture
def smoke(monkeypatch):
    # websocket-client is installed only in the emulator jobs.
    monkeypatch.setitem(sys.modules, "websocket", ModuleType("websocket"))
    return importlib.import_module("scripts.ci.android_runtime_smoke")


DIALOG = (
    '<hierarchy><node text="Messenger has stopped" resource-id="android:id/alertTitle" />'
    '<node text="Close app" resource-id="android:id/{button}" bounds="[0,100][200,300]" /></hierarchy>'
)


def _screen(smoke, monkeypatch, xml: str, window: str) -> list[tuple[str, ...]]:
    sent: list[tuple[str, ...]] = []

    def adb(*args: str) -> str:
        sent.append(args)
        if args[:2] == ("exec-out", "cat"):
            return xml
        if args[1] == "dumpsys":
            return f"  Window #3 Window{{1a2b u0 {window}}}:"
        return ""

    monkeypatch.setattr(smoke, "_adb", adb)
    smoke._dump()
    return [args[1:] for args in sent if args[1] == "input"]


@pytest.mark.parametrize("title", ["Application Error", "Application Not Responding"])
def test_another_apps_crash_dialog_is_closed(smoke, monkeypatch, title):
    sent = _screen(smoke, monkeypatch, DIALOG.format(button="aerr_close"), f"{title}: com.android.messaging")
    assert sent == [("input", "tap", "100", "200")]


def test_a_crash_dialog_without_a_close_button_is_cancelled_with_back(smoke, monkeypatch):
    sent = _screen(smoke, monkeypatch, DIALOG.format(button="aerr_restart"), "Application Error: com.android.messaging")
    assert sent == [("input", "keyevent", "4")]


@pytest.mark.parametrize("process", ["", ":widget"])
def test_our_own_crash_dialog_fails_at_once(smoke, monkeypatch, process):
    with pytest.raises(RuntimeError, match="The app crashed or stopped responding"):
        _screen(smoke, monkeypatch, DIALOG.format(button="aerr_close"), f"Application Error: {smoke.PACKAGE}{process}")


def test_a_dialog_android_does_not_name_is_left_on_screen(smoke, monkeypatch):
    assert _screen(smoke, monkeypatch, DIALOG.format(button="aerr_close"), "StatusBar") == []


def test_an_ordinary_screen_asks_nothing_more(smoke, monkeypatch):
    assert _screen(smoke, monkeypatch, '<hierarchy><node text="ok" /></hierarchy>', "Application Error: x") == []
