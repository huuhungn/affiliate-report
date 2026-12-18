"""Chặn bộ test chạm vào database thật.

legacy_data.py đặt DEFAULT_DATABASE_URL = "sqlite:///data/affiliate_report.db", đường dẫn
tương đối so với thư mục làm việc. Chạy pytest từ gốc repo mà không có DATABASE_URL thì server
đọc đúng database cũ của người dùng và ghi tệp cập nhật cạnh nó. Hồi còn chế độ lưu trên máy,
đã xảy ra thật: một migration DROP COLUMN chạy vào dữ liệu 5.508 dòng của người dùng.

Point the default at a temporary folder. A DATABASE_URL that CI sets elsewhere is kept.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

REAL_DATABASE_PATH = "data/affiliate_report.db"


def _huong_ra_ngoai_db_that() -> None:
    hien_tai = os.environ.get("DATABASE_URL", "")
    # Chưa đặt thì db.py rơi về database thật; đặt rồi mà vẫn trỏ vào nó thì cũng chặn.
    if hien_tai and REAL_DATABASE_PATH not in hien_tai:
        return
    thu_muc = Path(tempfile.mkdtemp(prefix="tiktok-test-"))
    os.environ["DATABASE_URL"] = f"sqlite:///{(thu_muc / 'test.db').as_posix()}"


_huong_ra_ngoai_db_that()
