"""The Android readiness signal must belong to our server, not another loopback listener."""

import subprocess
import sys
from pathlib import Path


def test_occupied_port_never_reports_runtime_ready(tmp_path):
    runtime = Path(__file__).resolve().parents[1] / "android/native/app/src/main/python/android_runtime.py"
    script = r"""
import importlib.util
import socket
import sys
import types
from pathlib import Path
from fastapi import FastAPI

runtime_path, root = sys.argv[1:]
root = Path(root)
(root / 'web').mkdir()
# Exercise the real Uvicorn startup without opening a business database.
api = types.ModuleType('affiliate_report.api')
api.app = FastAPI()
sys.modules['affiliate_report.api'] = api
spec = importlib.util.spec_from_file_location('android_runtime', runtime_path)
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
with socket.socket() as occupied:
    occupied.bind(('127.0.0.1', 0))
    occupied.listen()
    port = occupied.getsockname()[1]
    runtime.start(str(root), str(root / 'cache'), str(root / 'web'), 'x' * 64, port)
    runtime._thread.join(timeout=10)
    assert not runtime._thread.is_alive(), 'The failed bind must finish startup'
    assert not runtime.is_running(), 'Another server must not satisfy Android readiness'
"""
    result = subprocess.run(
        [sys.executable, "-c", script, str(runtime), str(tmp_path)],
        capture_output=True, text=True, timeout=25,
    )
    assert result.returncode == 0, result.stderr
