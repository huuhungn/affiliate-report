"""Keep requirements-api.lock.txt, the hashed lock every Windows build installs, in step with the ranges.

requirements-api.txt (with requirements.txt) holds the ranges people edit and Dependabot bumps.
The lock pins every package, transitive ones included, with hashes, so the installer that ships
contains exactly the versions CI tested.

    python -m scripts.lock_requirements                          # after editing requirements*.txt
    python -m scripts.lock_requirements --upgrade-package fastapi # extra arguments go to uv
    python -m scripts.lock_requirements --check                  # CI: exit 1 when the lock is stale

Regenerating needs uv and keeps every pin the ranges still allow (uv prefers the versions already
in the output file). --check is offline: it compares a digest of the inputs and checks that every
range is pinned, inside the range, with hashes.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).resolve().parent.parent
SOURCE = "requirements-api.txt"
LOCK = "requirements-api.lock.txt"
COMMAND = "python -m scripts.lock_requirements"
DIGEST_PREFIX = "# inputs-sha256: "
# Universal, so the same pins serve the Windows build and the Linux CI jobs; every workflow sets
# up Python 3.12. Changing these arguments changes the digest and so asks for a relock.
UV_ARGS = (
    "pip", "compile", SOURCE, "--universal", "--python-version", "3.12", "--generate-hashes",
    # pystray asks for Pillow but does not use it on Windows; installs from the lock run with --no-deps.
    "--no-emit-package", "pillow",
    "--output-file", LOCK, "--custom-compile-command", COMMAND,
)
PIN = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?==([^\s;\\]+)")
INCLUDE = re.compile(r"^(?:-r|--requirement)(?:\s*=\s*|\s*)(\S+)$")


def _lines(root: Path, name: str) -> list[str]:
    """Non-empty lines without comments: what uv resolves from, so comment edits need no relock."""
    text = (root / name).read_text(encoding="utf-8-sig")
    return [line for line in (re.sub(r"(^|\s)#.*", "", raw).strip() for raw in text.splitlines()) if line]


def _sources(root: Path, name: str = SOURCE) -> list[str]:
    """The source file and every file it pulls in with -r, in order."""
    names = [name]
    for line in _lines(root, name):
        include = INCLUDE.match(line)
        if include:
            names += [included for included in _sources(root, include.group(1)) if included not in names]
        elif line.startswith("-"):
            # Fail closed: an option this script does not follow (-c, --index-url) could change
            # the resolution without changing the digest.
            raise SystemExit(f"{name}: {line!r} is not supported by {COMMAND}; only -r includes are")
    return names


def inputs_digest(root: Path) -> str:
    digest = hashlib.sha256("\0".join(UV_ARGS).encode())
    for name in _sources(root):
        digest.update("\0".join(["", name, *_lines(root, name)]).encode())
    return digest.hexdigest()


def _ranges(root: Path) -> list[Requirement]:
    return [Requirement(line) for name in _sources(root) for line in _lines(root, name) if not line.startswith("-")]


def _pins(lock_text: str) -> dict[str, list[tuple[str, str, bool]]]:
    """canonical name -> [(name==version, version, has_hash)], one per pin line (forks repeat)."""
    pins: dict[str, list[tuple[str, str, bool]]] = {}
    for entry in re.sub(r"\\\r?\n", " ", lock_text).splitlines():
        match = PIN.match(entry.strip())
        if match:
            name, version = match.groups()
            pin = (f"{name}=={version}", version, "--hash=sha256:" in entry)
            pins.setdefault(canonicalize_name(name), []).append(pin)
    return pins


def check(root: Path) -> list[str]:
    if not (root / LOCK).is_file():
        return [f"{LOCK} is missing"]
    lock = (root / LOCK).read_text(encoding="utf-8")
    errors = []
    recorded = re.search(rf"^{re.escape(DIGEST_PREFIX)}([0-9a-f]{{64}})\s*$", lock, re.MULTILINE)
    if not recorded:
        errors.append(f"{LOCK} has no '{DIGEST_PREFIX.strip()}' line")
    elif recorded.group(1) != inputs_digest(root):
        errors.append(f"{SOURCE} or its includes changed since the lock was generated")
    pins = _pins(lock)
    for requirement in _ranges(root):
        entries = pins.get(canonicalize_name(requirement.name))
        if not entries:
            errors.append(f"{requirement.name} is in the ranges but not in the lock")
        for pin, version, _ in entries or ():
            if not requirement.specifier.contains(version, prereleases=True):
                errors.append(f"{pin} does not satisfy {requirement.name}{requirement.specifier}")
    errors += [f"{pin} has no --hash" for entries in pins.values() for pin, _, hashed in entries if not hashed]
    return errors


def lock(root: Path, extra: list[str]) -> int:
    uv = shutil.which("uv")
    if not uv:
        print("uv is required to regenerate the lock: https://docs.astral.sh/uv/", file=sys.stderr)
        return 1
    result = subprocess.run([uv, *UV_ARGS, "--quiet", *extra], cwd=root, check=False)
    if result.returncode:
        return result.returncode
    path = root / LOCK
    text = f"{DIGEST_PREFIX}{inputs_digest(root)}\n{path.read_text(encoding='utf-8')}"
    path.write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote {LOCK}. Commit it together with the requirements*.txt change.")
    return 0


def main(argv: list[str] | None = None, root: Path = ROOT) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="only report a stale lock, exit 1 if it is")
    args, extra = parser.parse_known_args(argv)
    if args.check and extra:
        parser.error(f"--check takes no other arguments: {' '.join(extra)}")
    if not args.check:
        return lock(root, extra)
    errors = check(root)
    if not errors:
        print(f"{LOCK} matches {SOURCE}.")
        return 0
    print(f"{LOCK} is stale:")
    for error in errors:
        print(f"  - {error}")
    print(f"Run `{COMMAND}` (needs uv) and commit {LOCK} with the range change.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
