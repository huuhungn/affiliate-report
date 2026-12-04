from pathlib import Path

from scripts.lock_requirements import COMMAND, DIGEST_PREFIX, LOCK, SOURCE, check, inputs_digest, main


def _write_inputs(root: Path, foo: str = "foo>=1,<2") -> None:
    # CRLF like a Windows checkout with core.autocrlf: the digest must not depend on it.
    (root / SOURCE).write_bytes(f"-r requirements.txt\r\n{foo}  # comment\r\n".encode())
    (root / "requirements.txt").write_text("bar>=2\n# a comment\n\n", encoding="utf-8")


def _write_lock(root: Path, body: str) -> None:
    (root / LOCK).write_text(f"{DIGEST_PREFIX}{inputs_digest(root)}\n# header\n{body}", encoding="utf-8")


GOOD_BODY = (
    "bar==2.1 \\\n    --hash=sha256:aa\n    # via -r requirements.txt\n"
    "foo==1.5 ; sys_platform == 'win32' \\\n    --hash=sha256:bb \\\n    --hash=sha256:cc\n"
)


def test_lock_that_matches_the_ranges_passes(tmp_path):
    _write_inputs(tmp_path)
    _write_lock(tmp_path, GOOD_BODY)
    assert check(tmp_path) == []
    assert main(["--check"], root=tmp_path) == 0


def test_range_bump_without_relock_fails_with_the_command_to_run(tmp_path, capsys):
    _write_inputs(tmp_path)
    _write_lock(tmp_path, GOOD_BODY)
    _write_inputs(tmp_path, foo="foo>=1.6,<2")  # what a Dependabot range bump does

    errors = check(tmp_path)
    assert any("changed since the lock was generated" in error for error in errors)
    assert any("foo==1.5 does not satisfy foo<2,>=1.6" in error for error in errors)
    assert main(["--check"], root=tmp_path) == 1
    assert COMMAND in capsys.readouterr().out


def test_comment_only_edit_still_counts_as_stale(tmp_path):
    _write_inputs(tmp_path)
    _write_lock(tmp_path, GOOD_BODY)
    (tmp_path / "requirements.txt").write_text("bar>=2\n# another comment\n", encoding="utf-8")
    assert check(tmp_path) == [f"{SOURCE} or its includes changed since the lock was generated"]


def test_missing_pin_and_missing_hash_fail(tmp_path):
    _write_inputs(tmp_path)
    _write_lock(tmp_path, "bar==2.1\n")
    errors = check(tmp_path)
    assert "bar==2.1 has no --hash" in errors
    assert "foo is in the ranges but not in the lock" in errors


def test_lock_without_digest_fails(tmp_path):
    _write_inputs(tmp_path)
    (tmp_path / LOCK).write_text(GOOD_BODY, encoding="utf-8")
    assert f"{LOCK} has no '{DIGEST_PREFIX.strip()}' line" in check(tmp_path)
