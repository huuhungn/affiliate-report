"""Plain-language "how calculated" text for the KPIs the dashboard and analytics show.

Keyed by the analytics response field; `source` names the block that carries it (`summary` or
`target`). tests/test_kpi_definitions.py pins every entry to the value the report engine computes,
so change the text and the formula together.
"""

from __future__ import annotations

from .parser import COMMISSION_EST_FIELDS

ORDER_DATE = "Ngày đặt hàng"
STATUS = "Trạng thái quyết toán đơn hàng"
COMMISSION_COLUMNS = [*COMMISSION_EST_FIELDS, STATUS, ORDER_DATE]
COMMISSION_SUM = (
    "Cộng 5 cột hoa hồng ước tính của mỗi dòng (hoa hồng tiêu chuẩn, hoa hồng quảng cáo cửa hàng, "
    "thưởng, thưởng của đối tác liên kết và phần chia doanh thu)"
)

KPI_DEFINITIONS: dict[str, dict[str, object]] = {
    "actual_commission": {
        "label": "Hoa hồng thực tế",
        "definition": "Hoa hồng bạn dự kiến nhận từ các đơn đặt trong khoảng ngày đang xem, đã bỏ đơn không đủ điều kiện hoặc đã hủy.",
        "formula": f"{COMMISSION_SUM}, rồi cộng mọi dòng trừ dòng có trạng thái Không đủ điều kiện hoặc Đã hủy.",
        "source": "summary",
        "source_columns": COMMISSION_COLUMNS,
    },
    "actual_gmv": {
        "label": "GMV thực tế",
        "definition": "Doanh số bán hàng của các đơn trong khoảng ngày đang xem, không tính đơn không đủ điều kiện hoặc đã hủy.",
        "formula": "Cộng cột GMV của mọi dòng, trừ dòng có trạng thái Không đủ điều kiện hoặc Đã hủy.",
        "source": "summary",
        "source_columns": ["GMV", STATUS, ORDER_DATE],
    },
    "orders": {
        "label": "Đơn hàng",
        "definition": "Số đơn trong khoảng ngày đang xem, tính cả đơn đang chờ và đơn không đủ điều kiện.",
        "formula": "Đếm số ID đơn hàng khác nhau của từng tài khoản. Một đơn có nhiều sản phẩm vẫn là 1 đơn.",
        "source": "summary",
        "source_columns": ["ID đơn hàng", ORDER_DATE],
    },
    "final_received": {
        "label": "Đã nhận cuối cùng",
        "definition": "Số tiền cuối cùng TikTok ghi cho các đơn trong khoảng ngày đang xem. Dòng Chênh là số này trừ hoa hồng thực tế.",
        "formula": "Cộng cột Tổng số tiền nhận được cuối cùng của mọi dòng, ở mọi trạng thái. Ô để trống tính là 0.",
        "source": "summary",
        "source_columns": ["Tổng số tiền nhận được cuối cùng", ORDER_DATE],
    },
    "effective_commission_rate": {
        "label": "Tỷ lệ hoa hồng",
        "definition": "Cứ 100 đ GMV thực tế thì mang về bao nhiêu đ hoa hồng thực tế.",
        "formula": "Hoa hồng thực tế chia cho GMV thực tế. Chưa có GMV thực tế thì để trống.",
        "source": "summary",
        "source_columns": [*COMMISSION_EST_FIELDS, "GMV", STATUS, ORDER_DATE],
    },
    "projected_month_end": {
        "label": "Dự báo cuối tháng",
        "definition": "Hoa hồng thực tế sẽ đạt tới cuối khoảng ngày đang xem nếu giữ nhịp trung bình từ đầu khoảng đến nay. Chỉ có khi khoảng ngày nằm trong tháng hiện tại và không lọc theo trạng thái.",
        "formula": "Hoa hồng thực tế chia cho số ngày đã qua trong phạm vi (tính tới hôm nay, hoặc tới ngày cuối nếu phạm vi kết thúc sớm hơn), nhân với số ngày trong phạm vi, rồi làm tròn.",
        "source": "target",
        "source_columns": COMMISSION_COLUMNS,
    },
    "remaining": {
        "label": "Còn thiếu",
        "definition": "Hoa hồng thực tế còn phải có thêm để chạm mục tiêu tháng. Chỉ có khi khoảng ngày nằm trong một tháng, tháng đó đã có mục tiêu và không lọc theo trạng thái.",
        "formula": "Mục tiêu tháng trừ hoa hồng thực tế; đã vượt mục tiêu thì Còn thiếu là 0. Mục tiêu tháng là mục tiêu mỗi ngày nhân với số ngày trong phạm vi.",
        "source": "target",
        "source_columns": COMMISSION_COLUMNS,
    },
    "required_per_remaining_day": {
        "label": "Cần đạt mỗi ngày",
        "definition": "Hoa hồng thực tế cần có mỗi ngày từ mai để kịp mục tiêu tháng. Chỉ có khi xem tháng hiện tại, còn ít nhất một ngày sau hôm nay và không lọc theo trạng thái.",
        "formula": "Còn thiếu chia cho số ngày còn lại sau hôm nay đến cuối phạm vi, rồi làm tròn.",
        "source": "target",
        "source_columns": COMMISSION_COLUMNS,
    },
}

# What /api/v1/meta serves: the web shows only these fields; source and source_columns stay server-side for the tests.
KPI_HELP = {key: {field: item[field] for field in ("label", "definition", "formula")} for key, item in KPI_DEFINITIONS.items()}
