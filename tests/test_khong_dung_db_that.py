"""Bằng chứng cho chốt chặn ở conftest.py.

Bỏ tests/conftest.py đi rồi chạy lại thì test này ĐỎ: không có DATABASE_URL thì server rơi về
DEFAULT_DATABASE_URL, tức data/affiliate_report.db — đúng database cũ người dùng đang giữ trên máy,
và thư mục của nó là nơi trình cập nhật ghi tệp.
"""

from __future__ import annotations

# Cố ý KHÔNG nhập hằng số từ conftest: test phải đỏ vì chốt chặn mất tác dụng, chứ không phải
# vì thiếu import.
from affiliate_report.legacy_data import legacy_database_path

REAL_DATABASE_PATH = "data/affiliate_report.db"


def test_duong_dan_mac_dinh_khong_tro_vao_database_that() -> None:
    assert REAL_DATABASE_PATH not in legacy_database_path().as_posix()
