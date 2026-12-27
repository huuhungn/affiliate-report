// What the add-samples dialog says of one pasted product.
import type { SampleCheck } from "./engine/sample-check.ts";
import { formatDay, formatMoney, integer, percent } from "./format.ts";
import { parseDayKey, shortDate } from "./samples.ts";

/** `today` is a day key: a last order of an earlier year is printed with its year. */
export function verdictText(check: SampleCheck, today: string): string {
  const count = (value: number) => integer.format(value);
  if (check.verdict === "refused") return `Cân nhắc: ${count(check.lost)}/${count(check.decided)} dòng đơn đã có kết quả bị huỷ hoặc hoàn, mức chung ${percent(check.usual_lost)}.`;
  if (check.verdict === "nothing") {
    const seen = check.lost && check.unknown ? "mới chỉ thấy đơn bị huỷ, hoàn hoặc chưa rõ trạng thái"
      : check.lost ? "mới chỉ thấy đơn bị huỷ hoặc hoàn"
      : check.unknown ? "mới chỉ thấy đơn chưa rõ trạng thái" : "chưa thấy đơn nào";
    return `${count(check.empty_samples)} mẫu đã trả từ 30 ngày trước trở lên, ${seen}.`;
  }
  if (check.verdict === "sells") {
    const last = check.last_order;
    const when = last ? `, đơn gần nhất ${last.slice(0, 4) === today.slice(0, 4) ? shortDate(parseDayKey(last)!) : formatDay(last)}` : "";
    return `Từng bán ${count(check.orders)} đơn, hoa hồng ${formatMoney(check.commission)}${when}.`;
  }
  if (check.orders) return `Mới có ${count(check.orders)} đơn, chưa đủ để kết luận.`;
  if (check.lost) return `Tên này có ${count(check.lost)} dòng đơn đã có kết quả, tất cả đều bị huỷ hoặc hoàn.`;
  if (check.unknown) return `Có ${count(check.unknown)} dòng đơn chưa rõ trạng thái, chưa đủ để kết luận.`;
  return "Chưa có đơn nào trùng tên trong tệp đã nhập.";
}
