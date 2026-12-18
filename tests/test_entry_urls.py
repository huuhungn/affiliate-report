"""Entry URLs that do not go through a Next.js link must not depend on a redirect.

The web app is a static export with trailingSlash: true, so a page URL needs an empty path, a path ending in "/"
or a file extension. Anything else costs a redirect, and a service worker cache entry that redirects fails.
"""

from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import urlsplit

import desktop_launcher

ROOT = Path(__file__).resolve().parents[1]


def _needs_no_redirect(url: str) -> bool:
    path = urlsplit(url).path
    return path == "" or path.endswith("/") or "." in path.rsplit("/", 1)[-1]


def test_the_rule_rejects_a_page_path_without_its_slash():
    assert not _needs_no_redirect("http://127.0.0.1:8765/analytics")
    assert _needs_no_redirect("http://127.0.0.1:8765") and _needs_no_redirect("/offline.html")


def test_the_launcher_opens_the_app_root(tmp_path, monkeypatch):
    state = tmp_path / "instance.json"
    desktop_launcher._write_instance_state(state, f"http://{desktop_launcher.HOST}:43120")
    opened: list[str] = []

    class Response:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    monkeypatch.setattr(desktop_launcher, "urlopen", lambda *_args, **_kwargs: Response())
    monkeypatch.setattr(desktop_launcher.webbrowser, "open", lambda url, new=0: opened.append(url))

    assert desktop_launcher._open_existing_instance(state) is True
    url = desktop_launcher._read_instance_url(state)
    assert url
    desktop_launcher._open_browser_when_ready(url)
    assert len(opened) == 2
    assert all(_needs_no_redirect(url) for url in opened), opened


def test_service_worker_precaches_and_falls_back_to_urls_without_redirects():
    source = (ROOT / "web" / "public" / "sw.js").read_text(encoding="utf-8")
    shell = re.search(r"const APP_SHELL = \[(.*?)\];", source, re.S)
    assert shell
    urls = re.findall(r'"([^"]+)"', shell.group(1))
    fallbacks = re.findall(r'caches\.match\("([^"]+)"\)', source)
    assert "/" in urls and fallbacks
    assert [url for url in urls + fallbacks if not _needs_no_redirect(url)] == []


def test_android_shell_starts_at_the_app_root():
    source = (ROOT / "android" / "native" / "app" / "src" / "main" / "java" / "vn" / "io" / "huuhungn"
              / "affiliatereport" / "MainActivity.java").read_text(encoding="utf-8")
    # Capacitor opens its own origin at "/", the export's root index.html; no server.url sends it elsewhere.
    origin = re.search(r'APP_ORIGIN = "([^"]+)"', source)
    assert origin and origin.group(1) == "https://localhost" and _needs_no_redirect(origin.group(1) + "/")
    config = (ROOT / "android" / "capacitor.config.ts").read_text(encoding="utf-8")
    assert "url:" not in config and 'webDir: "../web/out"' in config


def test_local_urls_in_the_docs_need_no_redirect():
    pattern = re.compile(r"http://(?:127\.0\.0\.1|localhost):[^\s`'\")\]]+")
    found = {
        # A trailing "…" stands for any page in prose, as in "http://127.0.0.1:<port>/…".
        f"{path.relative_to(ROOT)}: {url.rstrip('.,;:…')}"
        for path in [ROOT / "README.md", *sorted((ROOT / "docs").glob("**/*.md"))]
        for url in pattern.findall(path.read_text(encoding="utf-8"))
    }
    assert found
    assert [entry for entry in sorted(found) if not _needs_no_redirect(entry.split(": ", 1)[1])] == []
