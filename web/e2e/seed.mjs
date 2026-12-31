// Fills the Firebase emulator with made-up shops: `node e2e/seed.mjs empty|one|many [scale]`. Never touches a real project.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import writeXlsxFile from "write-excel-file/universal-single-thread";
import { client, mod, resetEmulators, stop } from "../cloud-tests/harness.mjs";

const { createAccount, createSamples, updateSample, saveTarget } = mod.commands;
const scenario = process.argv[2] ?? "many";
const scale = Number(process.argv[3] ?? 1); // orders per day; the e2e specs use a small one
const DAY = 86_400_000;
const HOUR = 3_600_000;
const now = Date.now();

// mulberry32: the same shops on every run.
let state = 20261224;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];

const PRODUCTS = [
  ["Áo thun cotton form rộng nam nữ unisex cổ tròn", 129_000], ["Son kem lì lâu trôi 24h màu đỏ gạch", 189_000],
  ["Tai nghe bluetooth chống ồn pin 40 giờ", 459_000], ["Bình giữ nhiệt inox 304 dung tích 1 lít kèm ống hút và dây đeo, tặng cọ rửa", 249_000],
  ["Kem chống nắng SPF50+", 315_000], ["Nồi chiên không dầu 6L", 1_290_000], ["Sách tô màu cho bé", 59_000], ["Đèn ngủ cảm ứng", 99_000],
];
const SHOPS = ["Cotton House", "Beauty Lab VN", "Tech Zone Official", "Nhà Xinh"];
const vn = (ms) => new Date(ms + 7 * HOUR).toISOString();
const vnDate = (ms) => { const s = vn(ms); return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 19)}`; };

// Counted from 06:00 Vietnam time of today, not from now: the hours the videos were posted at decide which part of the day
// the pages call the best, and from 10:00 to 20:00 the drifting hours left none.
const morning = Date.parse(`${vn(now).slice(0, 10)}T06:00:00+07:00`);
// Like TikTok's: 19 digits whose upper 32 bits are the posting time in Unix seconds.
const CONTENT = [["Video", 130.2], ["Video", 60.1], ["Video", 44.4], ["Video", 31.3], ["Video", 19.6], ["Video", 11.2], ["Video", 5.5], ["Video", 1.9], ["LIVE", 120], ["LIVE", 24.2], ["Tiệm", 400], ["Tiệm", 390]]
  .map(([kind, age]) => ({ kind, posted: morning - Math.round(age * 24) * HOUR }));
const contentId = (prefix, index) => String((BigInt(Math.floor(CONTENT[index].posted / 1000)) << 32n) | (BigInt(prefix) * 100n + BigInt(index)));
function contentFor(prefix, placed) {
  const kind = pick(["Video", "Video", "Video", "LIVE", "Tiệm"]);
  const live = CONTENT.flatMap((content, index) => (content.kind === kind && content.posted <= placed ? [index] : []));
  return { "Loại nội dung": kind, "Id nội dung": contentId(prefix, pick(live)) };
}

/**
 * 24 old videos posted at fixed Vietnam hours with one order each: the evening ones earned about three times the morning
 * ones, so what the Samples page says about posting times does not depend on the hour of the run. Over 60 days ago, before
 * every range the specs count.
 */
function postedByHour(prefix) {
  return Array.from({ length: 24 }, (_, n) => {
    const evening = n % 2 === 0;
    const posted = Date.parse(`${vn(now - (64 + n) * DAY).slice(0, 10)}T${evening ? "19" : "08"}:30:00+07:00`);
    const gmv = (evening ? 900_000 : 300_000) + n * 10_000;
    const commission = String(gmv / 10);
    return {
      "ID đơn hàng": `${prefix}9${String(n).padStart(11, "0")}`, "ID SKU": "172900000000004", "Tên sản phẩm": PRODUCTS[4][0], "ID sản phẩm": "173000000000004",
      "Giá": String(gmv), "Số món bán ra": "1", "Số món đã hoàn tiền": "0", "Tên cửa hàng": SHOPS[0], "Mã cửa hàng": "749500000000", "Đơn vị tiền tệ": "VND", "Loại đơn hàng": "Đơn hàng thường",
      "Trạng thái quyết toán đơn hàng": "Đã quyết toán", "Gián tiếp": "Không", "Loại hoa hồng": "Hoa hồng tiêu chuẩn",
      "Loại nội dung": "Video", "Id nội dung": String((BigInt(posted / 1000) << 32n) | (BigInt(prefix) * 100n + BigInt(50 + n))),
      "Tiêu chuẩn": "10", "GMV": String(gmv), "Cơ sở hoa hồng ước tính": String(gmv), "Hoa hồng tiêu chuẩn ước tính": commission,
      "Cơ sở hoa hồng thực tế": String(gmv), "Hoa hồng tiêu chuẩn": commission, "Tổng số tiền nhận được cuối cùng": String(gmv * 0.09),
      "Ngày đặt hàng": vnDate(posted + 2 * HOUR), "Ngày quyết toán hoa hồng": vnDate(posted + 15 * DAY),
    };
  });
}

/** A LIVE 3 days ago whose first order is of the night light: inside the days of its open sample (from 76 hours ago). */
function soldLive(prefix) {
  const placed = now - 3 * DAY;
  return {
    ...postedByHour(prefix)[0],
    "ID đơn hàng": `${prefix}8${"0".repeat(11)}`, "ID SKU": "172900000000007", "Tên sản phẩm": PRODUCTS[7][0], "ID sản phẩm": "173000000000007",
    "Trạng thái quyết toán đơn hàng": "Đang chờ", "Loại nội dung": "LIVE", "Id nội dung": String((BigInt(Math.floor((placed - HOUR) / 1000)) << 32n) | (BigInt(prefix) * 100n + 90n)),
    "Cơ sở hoa hồng thực tế": "0", "Hoa hồng tiêu chuẩn": "0", "Tổng số tiền nhận được cuối cùng": "0", "Ngày đặt hàng": vnDate(placed), "Ngày quyết toán hoa hồng": "",
  };
}

/** An order of a returned sample's own product under its video, so the Samples page can name the shop. */
function soldSample(prefix) {
  return {
    ...postedByHour(prefix)[0],
    "ID đơn hàng": `${prefix}7${"0".repeat(11)}`, "ID SKU": "172900000000008", "Tên sản phẩm": "Tai nghe bluetooth chống ồn", "ID sản phẩm": "173000000000008",
    "Tên cửa hàng": SHOPS[2], "Mã cửa hàng": "749500000002", "Id nội dung": contentId(prefix, 1),
    "Ngày đặt hàng": vnDate(CONTENT[1].posted + 2 * HOUR), "Ngày quyết toán hoa hồng": vnDate(CONTENT[1].posted + 15 * DAY),
  };
}

async function workbook(prefix, days, perDay, extra = []) {
  const rows = [...extra];
  for (let day = days; day >= 0; day--) {
    const growth = 1 + (days - day) / days;
    const count = Math.round(perDay * growth * (0.4 + random()));
    for (let i = 0; i < count; i++) {
      // Today's orders stay in today: just after midnight on the 1st, the new month would have none.
      const placed = Math.max(now - day * DAY - Math.floor(random() * 14) * HOUR, day ? 0 : Date.parse(`${vn(now).slice(0, 10)}T00:00:00+07:00`));
      if (placed > now) continue;
      const [name, price] = pick(PRODUCTS);
      const quantity = random() > 0.85 ? 2 : 1;
      const gmv = price * quantity;
      const roll = random();
      const status = day > 21 ? (roll > 0.15 ? "Đã quyết toán" : "Không đủ điều kiện") : roll > 0.92 ? "Không đủ điều kiện" : "Đang chờ";
      const rate = pick([8, 10, 12, 15]);
      const commission = Math.round((gmv * rate) / 100);
      const paid = status === "Đã quyết toán" ? commission : 0;
      const product = PRODUCTS.findIndex((p) => p[0] === name);
      rows.push({
        "ID đơn hàng": `${prefix}${String(rows.length).padStart(12, "0")}`, "ID SKU": `17290000000000${product}`, "Tên sản phẩm": name, "ID sản phẩm": `17300000000000${product}`,
        "Giá": String(price), "Số món bán ra": String(quantity), "Số món đã hoàn tiền": status === "Không đủ điều kiện" ? String(quantity) : "0",
        "Tên cửa hàng": SHOPS[product % 4], "Mã cửa hàng": `74950000000${product % 4}`, "Đơn vị tiền tệ": "VND", "Loại đơn hàng": "Đơn hàng thường",
        "Trạng thái quyết toán đơn hàng": status, "Gián tiếp": "Không", "Loại hoa hồng": "Hoa hồng tiêu chuẩn",
        ...contentFor(prefix, placed),
        "Tiêu chuẩn": String(rate), "GMV": String(gmv), "Cơ sở hoa hồng ước tính": String(gmv), "Hoa hồng tiêu chuẩn ước tính": String(commission),
        "Cơ sở hoa hồng thực tế": String(paid ? gmv : 0), "Hoa hồng tiêu chuẩn": String(paid), "Tổng số tiền nhận được cuối cùng": String(Math.round(paid * 0.9)),
        "Ngày đặt hàng": vnDate(placed), "Ngày quyết toán hoa hồng": paid ? vnDate(placed + 15 * DAY) : "",
      });
    }
  }
  const headers = mod.parser.EXPECTED_HEADERS;
  const sheet = [headers.map((value) => ({ value })), ...rows.map((row) => headers.map((name) => ({ value: row[name] ?? "", type: String })))];
  return new Uint8Array(await (await writeXlsxFile(sheet).toBlob()).arrayBuffer());
}

// The committed rules let one email in. "second" adds another to the running emulator for the two-user browser test and
// keeps the first user's data; every other run puts the committed rules back.
const SECOND = "second@example.test";
const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
const widened = rules.replace("return ['", `return ['${createHash("sha256").update(SECOND).digest("hex").toUpperCase()}', '`);
const uploaded = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${process.env.GCLOUD_PROJECT}:securityRules`, {
  method: "PUT",
  body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content: scenario === "second" ? widened : rules }] } }),
});
if (!uploaded.ok) throw new Error(`rules upload failed: ${uploaded.status} ${await uploaded.text()}`);

if (scenario === "second") {
  const other = await client("second", SECOND);
  await createAccount(other.store, { code: "SHOP.KHAC", display_name: "Shop người khác", display_order: 1 });
  await createSamples(other.store, other.ids, { account: "SHOP.KHAC", product_names: ["Mẫu của người thứ hai"], deadline_at: new Date(now + 5 * DAY).toISOString() });
  await stop(other);
  console.log("seeded", scenario);
  process.exit(0);
}

await resetEmulators();
const c = await client("seed");
await c.store.ready;
if (scenario !== "empty") {
  const accounts = [["SARAH.REIGN", "Sarah Reign", 14], ["MEVABE.REVIEW", "Mẹ và Bé Review Đồ Gia Dụng Thông Minh", 5], ["TECH.DAILY", "Tech Daily", 2], ["KENH.MOI", "Kênh mới", 0]].slice(0, scenario === "one" ? 1 : 4);
  const month = vn(now).slice(0, 7);
  for (const [index, [code, display_name, perDay]] of accounts.entries()) {
    await createAccount(c.store, { code, display_name, display_order: index + 1 });
    if (!perDay) continue;
    const bytes = await workbook(String(576 + index), 95, perDay * scale, index === 1 ? [...postedByHour(String(576 + index)), soldLive(String(576 + index))] : index === 0 ? [soldSample(String(576 + index))] : []);
    const outcome = await mod.importer.importFile(c.store, { account: code, filename: `affiliate_orders_7${index}20261224.xlsx`, bytes, device: { deviceId: "seed", label: "Seed" } });
    console.log(code, outcome.batchId);
    if (index < 2) await saveTarget(c.store, code, month, index ? 300_000 : 1_000_000);
    if (!index) await saveTarget(c.store, code, new Date(Date.parse(`${month}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7), 1_500_000);
    const at = (hours) => new Date(now + hours * HOUR).toISOString();
    const tasks = await createSamples(c.store, c.ids, { account: code, product_names: ["Kem chống nắng SPF50+", "Tai nghe bluetooth chống ồn"], deadline_at: at(index ? 40 : -30), note: "Quay cảnh mở hộp" });
    await createSamples(c.store, c.ids, { account: code, product_names: ["Nồi chiên không dầu 6L"], deadline_at: at(100) });
    await createSamples(c.store, c.ids, { account: code, product_names: ["Đèn ngủ cảm ứng", "Sách tô màu cho bé"], deadline_at: at(260) });
    await updateSample(c.store, c.ids, tasks[1].id, { status: "posted", video_url: `https://www.tiktok.com/@shop/video/${contentId(String(576 + index), 1)}` });
  }
}
await stop(c);
console.log("seeded", scenario);
process.exit(0);
