import os

# Development entry point: the Next.js dev server on port 3000 calls this API cross-origin. Packaged apps are same-origin.
os.environ.setdefault("API_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")

from affiliate_report.auth import is_loopback_host
from affiliate_report.api import app

if __name__ == "__main__":
    import uvicorn

    host = os.getenv("API_HOST", "127.0.0.1").strip()
    if not is_loopback_host(host):
        raise RuntimeError("API chỉ được bind loopback: bản triển khai dùng chung đã bị gỡ ở v3.1.")
    uvicorn.run(app, host=host, port=int(os.getenv("API_PORT", "8000")))
