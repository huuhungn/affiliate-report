import json
from pathlib import Path

import pytest

from scripts import render_firestore_rules as r

REPO = Path(__file__).resolve().parent.parent


def test_committed_rules_hold_only_the_test_owner_hash():
    rules = (REPO / "firestore.rules").read_text(encoding="utf-8")
    assert r.MARKER_RE.search(rules).group(0).count("'") == 2
    assert r.email_hash("owner@example.test") in rules


def test_render_replaces_the_marker_line_with_upper_case_hashes(tmp_path):
    allow = tmp_path / "allow.txt"
    allow.write_text("# owner\nA@Example.com\n\nb@example.com  # phone\na@example.com\n", encoding="utf-8")
    out = tmp_path / "firestore.rules.deploy"
    assert r.main(["--allowlist", str(allow), "--out", str(out)]) == 0
    text = out.read_text(encoding="utf-8")
    assert r.email_hash("a@example.com") in text and r.email_hash("b@example.com") in text
    # Upper-case hex of sha256(b"a@example.com"); the rules compare against this form.
    assert r.email_hash("A@Example.com") == "08168CD80DFD534AB0F10AF10F1303FE00AF2D43AB5C1432360D137F8197E17A"
    assert r.email_hash("owner@example.test") not in text
    assert "allowlist-hashes" in text
    config = json.loads((tmp_path / "firebase.deploy.json").read_text(encoding="utf-8"))
    assert config["firestore"]["rules"] == "firestore.rules.deploy"


@pytest.mark.parametrize("content", ["", "# only a comment\n", "not-an-email\n"])
def test_render_refuses_bad_allowlists(tmp_path, content):
    allow = tmp_path / "allow.txt"
    allow.write_text(content, encoding="utf-8")
    out = tmp_path / "out"
    assert r.main(["--allowlist", str(allow), "--out", str(out)]) == 1
    assert not out.exists()


def test_bad_allowlist_line_is_reported_by_number_only(tmp_path, capsys):
    allow = tmp_path / "allow.txt"
    allow.write_text("a@example.com\nsecret-typo.example.com\n", encoding="utf-8")
    assert r.main(["--allowlist", str(allow), "--out", str(tmp_path / "out")]) == 1
    err = capsys.readouterr().err
    assert "line 2" in err and "secret-typo" not in err
