from __future__ import annotations

from io import BytesIO

import pandas as pd
import pytest

from affiliate_report.parser import EXPECTED_HEADERS, is_valid_export_filename, normalize_row, normalize_status, parse_date, parse_int, read_xlsx


def raw_row(**overrides):
    row = {h: "/" for h in EXPECTED_HEADERS}
    row.update({
        "ID đơn hàng": "1234567890123456789",
        "ID SKU": "9876543210987654321",
        "Tên sản phẩm": "Áo thun",
        "Trạng thái quyết toán đơn hàng": "Không đủ điều kiện",
        "GMV": "234.900",
        "Số món bán ra": "2",
        "Số món đã hoàn tiền": "1",
        "Tên cửa hàng": "Shop A",
        "Tổng số tiền nhận được cuối cùng": "9.000",
        "Hoa hồng tiêu chuẩn ước tính": "1.000",
        "Hoa hồng Quảng cáo cửa hàng ước tính": "2.000",
        "Thưởng ước tính": "3.000",
        "Thưởng ước tính của đối tác liên kết": "4.000",
        "Ước tính phần chia doanh thu": "5.000",
        "Ngày đặt hàng": "12/03/2026 09:10:11",
    })
    row.update(overrides)
    return row


def test_parse_money_date_status_and_long_ids():
    row = normalize_row(raw_row(), "CHIISTORE")

    assert row["ID đơn hàng"] == "1234567890123456789"
    assert row["ID SKU"] == "9876543210987654321"
    assert parse_int("234.900") == 234900
    assert parse_date("12/03/2026 09:10:11").year == 2026
    assert row["GMV"] == 234900
    assert row["estimated_commission"] == 15000
    assert row["units_sold"] == 2
    assert row["units_refunded"] == 1
    assert row["final_received"] == 9000
    assert row["shop_name"] == "Shop A"
    assert row["status"] == "ineligible"
    assert row["Ngày quyết toán hoa hồng"] is None


def test_read_xlsx_requires_exact_47_headers():
    buf = BytesIO()
    pd.DataFrame([raw_row()]).to_excel(buf, index=False)
    buf.seek(0)

    rows = read_xlsx(buf, "EMLINHNOIY")

    assert len(rows) == 1
    assert rows[0]["account"] == "EMLINHNOIY"

    bad = BytesIO()
    pd.DataFrame([{"ID đơn hàng": "1"}]).to_excel(bad, index=False)
    bad.seek(0)
    with pytest.raises(ValueError, match="cột bắt buộc"):
        read_xlsx(bad, "EMLINHNOIY")


def test_read_xlsx_rejects_bad_rows_without_losing_the_file():
    buf = BytesIO()
    pd.DataFrame([
        raw_row(),
        raw_row(**{"Ngày đặt hàng": "32/13/2026 99:99:99"}),
        raw_row(**{"ID SKU": "/"}),
    ]).to_excel(buf, index=False)
    buf.seek(0)

    rows = read_xlsx(buf, "CHIISTORE")

    good = [row for row in rows if not row.get("_rejected")]
    bad = [row["_rejected"] for row in rows if row.get("_rejected")]
    assert len(good) == 1
    assert good[0]["_row_number"] == 2
    assert [item["row_number"] for item in bad] == [3, 4]
    assert "Ngày đặt hàng" in bad[0]["reason"]
    assert "ID SKU" in bad[1]["reason"]


def test_read_xlsx_accepts_reordered_and_extra_columns():
    source = raw_row()
    shuffled = {header: source[header] for header in reversed(EXPECTED_HEADERS)}
    shuffled["Cột TikTok mới thêm"] = "x"
    buf = BytesIO()
    pd.DataFrame([shuffled]).to_excel(buf, index=False)
    buf.seek(0)

    with pytest.warns(UserWarning, match="cột lạ"):
        rows = read_xlsx(buf, "CHIISTORE")

    assert len(rows) == 1
    assert rows[0]["ID SKU"] == "9876543210987654321"
    assert rows[0]["estimated_commission"] == 15000
    assert rows[0]["_raw"]["Cột TikTok mới thêm"] == "x"


NEW_PIT_HEADER = "Ước tính thuế thu nhập cá nhân - do nhà sáng tạo chi trả (người bán nộp thay)"


def test_read_xlsx_accepts_late_2026_export_with_renamed_pit_column():
    # TikTok export from 2026-12: "PIT ước tính" renamed and a new "Bài xoay vòng" column added.
    source = raw_row(**{"PIT ước tính": "1.234"})
    renamed = {(NEW_PIT_HEADER if header == "PIT ước tính" else header): value for header, value in source.items()}
    renamed["Bài xoay vòng"] = "/"
    buf = BytesIO()
    pd.DataFrame([renamed]).to_excel(buf, index=False)
    buf.seek(0)

    with pytest.warns(UserWarning, match="cột lạ"):
        rows = read_xlsx(buf, "CHIISTORE")

    assert len(rows) == 1 and not rows[0].get("_rejected")
    assert rows[0]["PIT ước tính"] == 1234
    # Same row in the old 47-column layout must hash identically, or re-importing an overlapping
    # export would create a spurious new version for every unchanged order line.
    assert rows[0]["normalized_hash"] == normalize_row(source, "CHIISTORE")["normalized_hash"]


RENAMED_TAX_HEADERS = {
    "ISR ước tính": "Ước tính thuế thu nhập cá nhân - do nhà sáng tạo chi trả (TikTok Shop nộp thay)",
    "IVA ước tính": "Ước tính VAT - do nhà sáng tạo chi trả (TikTok Shop nộp thay)",
    "Thuế - ISR": "Thuế thu nhập cá nhân - do nhà sáng tạo chi trả (TikTok Shop nộp thay)",
    "Thuế - IVA": "VAT - do nhà sáng tạo chi trả (TikTok Shop nộp thay)",
    "PIT ước tính": NEW_PIT_HEADER,
}


def test_read_xlsx_accepts_mid_december_2026_export_with_renamed_tax_columns():
    # Export from 2026-12-17: four ISR/IVA tax columns renamed, which rejected the whole file.
    source = raw_row(**{"ISR ước tính": "-465", "IVA ước tính": "-465"})
    renamed = {RENAMED_TAX_HEADERS.get(header, header): value for header, value in source.items()}
    renamed["Bài xoay vòng"] = "/"
    buf = BytesIO()
    pd.DataFrame([renamed]).to_excel(buf, index=False)
    buf.seek(0)

    with pytest.warns(UserWarning, match="cột lạ"):
        rows = read_xlsx(buf, "CHIISTORE")

    assert len(rows) == 1 and not rows[0].get("_rejected")
    assert rows[0]["ISR ước tính"] == -465 and rows[0]["IVA ước tính"] == -465
    assert rows[0]["normalized_hash"] == normalize_row(source, "CHIISTORE")["normalized_hash"]


def test_read_xlsx_reads_a_missing_tax_column_as_empty():
    source = raw_row()
    del source["Thuế - IVA"]
    buf = BytesIO()
    pd.DataFrame([source]).to_excel(buf, index=False)
    buf.seek(0)

    with pytest.warns(UserWarning, match="cột thuế"):
        rows = read_xlsx(buf, "CHIISTORE")

    assert len(rows) == 1 and not rows[0].get("_rejected")
    assert rows[0]["Thuế - IVA"] is None


def test_tiktok_pending_status_variants():
    assert normalize_status("AwaitingPayment") == "pending"
    assert normalize_status("Chờ xử lý") == "pending"
    assert normalize_status("Chờ thanh toán") == "pending"


def test_final_received_keeps_missing_distinct_from_zero():
    row = normalize_row(raw_row(**{"Tổng số tiền nhận được cuối cùng": "/"}), "CHIISTORE")

    assert row["final_received"] is None


def test_is_valid_export_filename_requires_affiliate_orders_prefix():
    assert is_valid_export_filename("affiliate_orders_7674048855708600085.xlsx")
    assert is_valid_export_filename("AFFILIATE_ORDERS_1.XLSX"), "TikTok/hệ điều hành có thể viết hoa tên tệp"
    assert is_valid_export_filename(
        "6f48a125-ec07-4ed6-b354-d0d1350e4f0b_affiliate_orders_7714141746334648084.xlsx"
    ), "TikTok export from 2026-12 prefixes the name with a UUID"
    assert not is_valid_export_filename("6f48a125_affiliate_orders_1.xlsx"), "only a full UUID prefix is allowed"
    assert not is_valid_export_filename("orders.xlsx")
    assert not is_valid_export_filename("affiliate_orders.csv")
    assert not is_valid_export_filename("bao-cao-affiliate_orders.xlsx"), "phải bắt đầu bằng tiền tố, không chỉ chứa nó"
    assert not is_valid_export_filename("")


def test_read_xlsx_rejects_excessive_row_count(monkeypatch):
    class OversizedSheet:
        def __len__(self):
            return 50_001

    monkeypatch.setattr("affiliate_report.parser.pd.read_excel", lambda *args, **kwargs: OversizedSheet())

    with pytest.raises(ValueError, match="50,000"):
        read_xlsx(BytesIO(), "CHIISTORE")


def test_parser_import_loads_openpyxl_before_any_request():
    # pandas imports openpyxl lazily inside read_excel; two uploads arriving together right after
    # start-up then raced on that first import and one failed with "partially initialized module
    # 'openpyxl'". Loading it with the parser (main thread, start-up) removes the lazy import.
    import subprocess
    import sys

    probe = "import sys, affiliate_report.parser; print('openpyxl' in sys.modules)"
    result = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == "True"


def test_read_xlsx_keeps_the_canonical_tax_column_when_the_renamed_one_is_also_present():
    source = raw_row(**{"ISR ước tính": "-465"})
    source[RENAMED_TAX_HEADERS["ISR ước tính"]] = "-999"
    buf = BytesIO()
    pd.DataFrame([source]).to_excel(buf, index=False)
    buf.seek(0)

    with pytest.warns(UserWarning, match="cột lạ"):
        rows = read_xlsx(buf, "CHIISTORE")

    assert len(rows) == 1 and rows[0]["ISR ước tính"] == -465
