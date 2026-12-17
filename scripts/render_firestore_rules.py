"""Render firestore.rules.deploy with the real email allowlist.

The committed firestore.rules carries only test hashes. The owner keeps the real addresses in the
gitignored firestore.allowlist.local.txt (one email per line, `#` starts a comment), runs

    python -m scripts.render_firestore_rules

and deploys with `firebase deploy --config firebase.deploy.json`, a gitignored copy of firebase.json that points
firestore.rules at the rendered firestore.rules.deploy (docs/FIREBASE-OWNER-SETUP.md).

Rules compare `hashing.sha256(email.lower()).toHexString()`, which is upper-case hex.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MARKER_RE = re.compile(r"^(\s*return \[).*(\]; // allowlist-hashes)$", re.MULTILINE)
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def email_hash(email: str) -> str:
    return hashlib.sha256(email.strip().lower().encode("utf-8")).hexdigest().upper()


def read_allowlist(text: str) -> list[str]:
    emails = []
    for number, line in enumerate(text.splitlines(), start=1):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        if not EMAIL_RE.match(line):
            # The number only: the line may hold a real address with a typo, and stderr lands in logs.
            raise ValueError(f"line {number} is not an email address")
        emails.append(line.lower())
    if not emails:
        raise ValueError("allowlist is empty")
    return sorted(set(emails))


def render(rules: str, emails: list[str]) -> str:
    if len(MARKER_RE.findall(rules)) != 1:
        raise ValueError("firestore.rules must contain exactly one allowlist-hashes line")
    hashes = ", ".join(f"'{email_hash(e)}'" for e in emails)
    return MARKER_RE.sub(lambda m: f"{m.group(1)}{hashes}{m.group(2)}", rules)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render firestore.rules.deploy with the real email allowlist.")
    parser.add_argument("--rules", type=Path, default=REPO / "firestore.rules")
    parser.add_argument("--allowlist", type=Path, default=REPO / "firestore.allowlist.local.txt")
    parser.add_argument("--out", type=Path, default=REPO / "firestore.rules.deploy")
    args = parser.parse_args(argv)
    try:
        emails = read_allowlist(args.allowlist.read_text(encoding="utf-8"))
        output = render(args.rules.read_text(encoding="utf-8"), emails)
    except (OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    tmp = args.out.with_name(args.out.name + ".tmp")
    tmp.write_text(output, encoding="utf-8", newline="\n")
    tmp.replace(args.out)
    config = json.loads((REPO / "firebase.json").read_text(encoding="utf-8"))
    config["firestore"]["rules"] = args.out.name
    (args.out.parent / "firebase.deploy.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {args.out.name} with {len(emails)} allowlisted hash(es)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
