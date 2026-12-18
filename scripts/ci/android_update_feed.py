"""Make the synthetic signed update feed that the Android emulator gates install from.

`keygen` writes a throwaway Ed25519 private key to a file and prints its public key, which the ci flavor bakes in
(AFFILIATE_REPORT_CI_UPDATE_KEY). `sign` signs a stable.json for the next patch version (N+1) with scripts.sign_update_feed, the same signer
as a release, whose APK is the given build renamed to the published name. The feed points at the ci flavor's
CI_UPDATE_HOST, which the app maps to the runner (adb reverse). The private key never leaves the job.
"""

from __future__ import annotations

import argparse
import base64
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from affiliate_report.version import APP_VERSION  # noqa: E402

major, minor, patch = (int(part) for part in APP_VERSION.split("."))
NEXT_VERSION = f"{major}.{minor}.{patch + 1}"
FEED_HOST = "https://update-feed.ci.invalid"
KEY_ID = "ci-synthetic"


def keygen(private_path: Path) -> None:
    key = Ed25519PrivateKey.generate()
    raw = key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    private_path.write_text(base64.b64encode(raw).decode("ascii"), encoding="ascii")
    public = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    print(base64.b64encode(public).decode("ascii"))


def sign(version: str, apk: Path, private_path: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    apk_name = f"AffiliateReport-v{version}-arm64.apk"
    shutil.copyfile(apk, out / apk_name)
    with tempfile.TemporaryDirectory() as scratch:
        # The feed schema needs a Windows installer; the Android gate never downloads it.
        installer = Path(scratch) / f"AffiliateReportSetup-v{version}.exe"
        installer.write_bytes(b"synthetic installer for the Android update gate\n")
        bootstrap = ROOT / "packaging/TikTokAffiliateUpdater-v1.0.0.ps1"
        env = {**os.environ, "UPDATE_SIGNING_KEY_B64": private_path.read_text(encoding="ascii").strip()}
        subprocess.run(
            [
                sys.executable, "-m", "scripts.sign_update_feed",
                "--version", version,
                "--installer", str(installer),
                "--bootstrap", str(bootstrap),
                "--asset-url", f"{FEED_HOST}/{installer.name}",
                "--bootstrap-url", f"{FEED_HOST}/{bootstrap.name}",
                "--android-apk", str(out / apk_name),
                "--android-url", f"{FEED_HOST}/{apk_name}",
                "--release-url", f"{FEED_HOST}/releases/v{version}",
                "--key-id", KEY_ID,
                "--output-dir", str(out),
            ],
            check=True,
            cwd=ROOT,
            env=env,
        )


def main() -> None:
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    keygen_parser = commands.add_parser("keygen")
    keygen_parser.add_argument("--private-key", type=Path, required=True)
    sign_parser = commands.add_parser("sign")
    sign_parser.add_argument("--apk", type=Path, required=True)
    sign_parser.add_argument("--private-key", type=Path, required=True)
    sign_parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "keygen":
        keygen(args.private_key)
    else:
        sign(NEXT_VERSION, args.apk, args.private_key, args.out)


if __name__ == "__main__":
    main()
