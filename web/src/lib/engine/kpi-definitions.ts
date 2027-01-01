// Plain-language "how calculated" text for the KPIs the dashboard and analytics show, ported from the retired Python
// kpi_definitions.py. reports.test.mjs compares it with the frozen golden `kpi_help` that code wrote.
import { COMMISSION_EST_FIELDS } from "./parser.ts";

const ORDER_DATE = "Ngày đặt hàng";
const STATUS = "Trạng thái quyết toán đơn hàng";
const COMMISSION_COLUMNS = [...COMMISSION_EST_FIELDS, STATUS, ORDER_DATE];
const COMMISSION_SUM =
  "Cộng 5 cột hoa hồng ước tính của mỗi dòng (hoa hồng tiêu chuẩn, hoa hồng quảng cáo cửa hàng, " +
  "thưởng, thưởng của đối tác liên kết và phần chia doanh thu)";

export interface KpiDefinition {
  label: string;
  definition: string;
  formula: string;
  source: "summary" | "target";
  source_columns: readonly string[];
}

export const KPI_DEFINITIONS: Readonly<Record<string, KpiDefinition>> = {
  actual_commission: {
    label: "Hoa hồng thực tế",
    definition: "Hoa hồng bạn dự kiến nhận từ các đơn đặt trong khoảng ngày đang xem, đã bỏ đơn không đủ điều kiện hoặc đã hủy.",
    formula: `${COMMISSION_SUM}, rồi cộng mọi dòng trừ dòng có trạng thái Không đủ điều kiện hoặc Đã hủy.`,
    source: "summary",
    source_columns: COMMISSION_COLUMNS,
  },
  actual_gmv: {
    label: "GMV thực tế",
    definition: "Doanh số bán hàng của các đơn trong khoảng ngày đang xem, không tính đơn không đủ điều kiện hoặc đã hủy.",
    formula: "Cộng cột GMV của mọi dòng, trừ dòng có trạng thái Không đủ điều kiện hoặc Đã hủy.",
    source: "summary",
    source_columns: ["GMV", STATUS, ORDER_DATE],
  },
  orders: {
    label: "Đơn hàng",
    definition: "Số đơn trong khoảng ngày đang xem, tính cả đơn đang chờ và đơn không đủ điều kiện.",
    formula: "Đếm số ID đơn hàng khác nhau của từng tài khoản. Một đơn có nhiều sản phẩm vẫn là 1 đơn.",
    source: "summary",
    source_columns: ["ID đơn hàng", ORDER_DATE],
  },
  final_received: {
    label: "Đã nhận cuối cùng",
    definition: "Số tiền cuối cùng TikTok ghi cho các đơn trong khoảng ngày đang xem. TikTok trừ thuế và tiền hoàn trước khi trả, nên số này thường thấp hơn hoa hồng thực tế.",
    formula: "Cộng cột Tổng số tiền nhận được cuối cùng của mọi dòng, ở mọi trạng thái. Ô để trống tính là 0.",
    source: "summary",
    source_columns: ["Tổng số tiền nhận được cuối cùng", ORDER_DATE],
  },
  effective_commission_rate: {
    label: "Tỷ lệ hoa hồng",
    definition: "Cứ 100 đ GMV thực tế thì mang về bao nhiêu đ hoa hồng thực tế.",
    formula: "Hoa hồng thực tế chia cho GMV thực tế. Chưa có GMV thực tế thì để trống.",
    source: "summary",
    source_columns: [...COMMISSION_EST_FIELDS, "GMV", STATUS, ORDER_DATE],
  },
  projected_month_end: {
    label: "Dự báo cuối tháng",
    definition:
      "Hoa hồng thực tế sẽ đạt tới cuối khoảng ngày đang xem nếu giữ nhịp trung bình từ đầu khoảng đến nay. Chỉ có khi khoảng ngày nằm trong tháng hiện tại và không lọc theo trạng thái.",
    formula:
      "Hoa hồng thực tế chia cho số ngày đã qua trong phạm vi (tính tới hôm nay, hoặc tới ngày cuối nếu phạm vi kết thúc sớm hơn), nhân với số ngày trong phạm vi, rồi làm tròn.",
    source: "target",
    source_columns: COMMISSION_COLUMNS,
  },
  remaining: {
    label: "Còn thiếu",
    definition:
      "Hoa hồng thực tế còn phải có thêm để chạm mục tiêu tháng. Chỉ có khi khoảng ngày nằm trong một tháng, tháng đó đã có mục tiêu và không lọc theo trạng thái.",
    formula:
      "Mục tiêu tháng trừ hoa hồng thực tế; đã vượt mục tiêu thì Còn thiếu là 0. Mục tiêu tháng là mục tiêu mỗi ngày nhân với số ngày trong phạm vi.",
    source: "target",
    source_columns: COMMISSION_COLUMNS,
  },
  required_per_remaining_day: {
    label: "Cần đạt mỗi ngày",
    definition:
      "Hoa hồng thực tế cần có mỗi ngày từ mai để kịp mục tiêu tháng. Chỉ có khi xem tháng hiện tại, còn ít nhất một ngày sau hôm nay và không lọc theo trạng thái.",
    formula: "Còn thiếu chia cho số ngày còn lại sau hôm nay đến cuối phạm vi, rồi làm tròn.",
    source: "target",
    source_columns: COMMISSION_COLUMNS,
  },
};

/** The `kpi_definitions` of the meta the pages read (cloud/api.ts loadMeta): label, definition and formula only. */
export const KPI_HELP: Readonly<Record<string, Pick<KpiDefinition, "label" | "definition" | "formula">>> = Object.fromEntries(
  Object.entries(KPI_DEFINITIONS).map(([key, { label, definition, formula }]) => [key, { label, definition, formula }]),
);

/** The app's own wording where it counts differently from the Python endpoint (see targetSnapshot): today is a day left. */
export const APP_KPI_HELP: typeof KPI_HELP = {
  ...KPI_HELP,
  projected_month_end: {
    ...KPI_HELP.projected_month_end,
    definition:
      "Hoa hồng thực tế sẽ đạt tới cuối khoảng ngày đang xem nếu giữ nhịp trung bình của các ngày đã trọn, hoặc nhịp tính cả hôm nay nếu cao hơn. Chỉ có khi khoảng ngày nằm trong tháng hiện tại, đã qua ít nhất một ngày trọn và không lọc theo trạng thái.",
    formula: "Hoa hồng của các ngày trước hôm nay chia cho số ngày đó (hoặc toàn bộ số đã kiếm chia cho số ngày tính cả hôm nay, nếu cách này cao hơn), nhân với số ngày trong phạm vi, rồi làm tròn. Không bao giờ thấp hơn số đã kiếm được.",
  },
  required_per_remaining_day: {
    ...KPI_HELP.required_per_remaining_day,
    definition: "Hoa hồng thực tế cần có mỗi ngày, tính cả hôm nay, để kịp mục tiêu tháng. Chỉ có khi xem tháng hiện tại và không lọc theo trạng thái.",
    formula: "Còn thiếu (theo số liệu đã nhập) chia cho số ngày còn lại, tính cả hôm nay, rồi làm tròn.",
  },
};
