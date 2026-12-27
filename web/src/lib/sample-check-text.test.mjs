import assert from "node:assert/strict";
import test from "node:test";
import { formatDay, formatMoney, percent } from "./format.ts";
import { verdictText } from "./sample-check-text.ts";

const base = { name: "Đèn ngủ", verdict: "unclear", orders: 0, commission: 0, decided: 0, lost: 0, unknown: 0, usual_lost: null, last_order: null, empty_samples: 0 };
const text = (check) => verdictText({ ...base, ...check }, "2026-12-27");

test("refused names both counts and the usual share", () => {
  assert.equal(text({ verdict: "refused", lost: 5, decided: 8, usual_lost: 0.05 }), `Cân nhắc: 5/8 dòng đơn đã có kết quả bị huỷ hoặc hoàn, mức chung ${percent(0.05)}.`);
});

test("nothing says what was seen of the name", () => {
  const nothing = (extra) => text({ verdict: "nothing", empty_samples: 2, ...extra });
  const start = "2 mẫu đã trả từ 30 ngày trước trở lên, ";
  assert.equal(nothing({}), `${start}chưa thấy đơn nào.`);
  assert.equal(nothing({ lost: 4 }), `${start}mới chỉ thấy đơn bị huỷ hoặc hoàn.`);
  assert.equal(nothing({ unknown: 1 }), `${start}mới chỉ thấy đơn chưa rõ trạng thái.`);
  assert.equal(nothing({ lost: 4, unknown: 1 }), `${start}mới chỉ thấy đơn bị huỷ, hoàn hoặc chưa rõ trạng thái.`);
});

test("sells gives the year of a last order only when it is not this year's", () => {
  const sells = (last_order) => text({ verdict: "sells", orders: 3, commission: 1500, last_order });
  const start = `Từng bán 3 đơn, hoa hồng ${formatMoney(1500)}`;
  assert.equal(sells("2026-03-09"), `${start}, đơn gần nhất 09/03.`);
  assert.equal(sells("2025-12-31"), `${start}, đơn gần nhất ${formatDay("2025-12-31")}.`);
  assert.match(formatDay("2025-12-31"), /2025/);
  assert.equal(sells(null), `${start}.`);
});

test("unclear: accepted orders, else only lost lines, else only unknown ones, else none", () => {
  assert.equal(text({ orders: 2, lost: 1 }), "Mới có 2 đơn, chưa đủ để kết luận.");
  assert.equal(text({ lost: 4, unknown: 1 }), "Tên này có 4 dòng đơn đã có kết quả, tất cả đều bị huỷ hoặc hoàn.");
  assert.equal(text({ unknown: 3 }), "Có 3 dòng đơn chưa rõ trạng thái, chưa đủ để kết luận.");
  assert.equal(text({}), "Chưa có đơn nào trùng tên trong tệp đã nhập.");
});
