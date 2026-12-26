import assert from "node:assert/strict";
import test from "node:test";

import { HEAT_STEPS, WEEKDAYS, bestOrderHour, heatLevel, hourRange, moneyInUnit, moneyUnit, peakCells } from "./order-hours.ts";

test("weekdays run Monday first like the API", () => {
  assert.equal(WEEKDAYS.length, 7);
  assert.equal(WEEKDAYS[0], "Thứ Hai");
  assert.equal(WEEKDAYS[6], "Chủ Nhật");
});

test("zero and negative values stay off the scale; the maximum is the top step", () => {
  assert.equal(heatLevel(0, 10), 0);
  assert.equal(heatLevel(-5, 10), 0);
  assert.equal(heatLevel(3, 0), 0);
  assert.equal(heatLevel(1, 400), 1);
  assert.equal(heatLevel(10, 10), HEAT_STEPS);
  assert.equal(heatLevel(5, 10), 3);
});

test("an hour range names the whole hour", () => {
  assert.equal(hourRange(0), "00:00–00:59");
  assert.equal(hourRange(20), "20:00–20:59");
});

test("peaks are every cell tied at the highest positive value", () => {
  const cells = [
    { weekday: 0, hour: 20, orders: 3, actual_commission: 10 },
    { weekday: 1, hour: 9, orders: 1, actual_commission: 40 },
    { weekday: 2, hour: 21, orders: 3, actual_commission: 0 },
  ];
  assert.deepEqual(peakCells(cells, "orders").map((cell) => cell.weekday), [0, 2]);
  assert.deepEqual(peakCells(cells, "actual_commission").map((cell) => cell.weekday), [1]);
  assert.deepEqual(peakCells([{ orders: 0, actual_commission: -1 }], "actual_commission"), []);
});

test("the grid shows money in one unit: thousands, or millions from 10 million", () => {
  assert.deepEqual(moneyUnit([0, 587_174, -20_000]), { divisor: 1_000, label: "nghìn ₫" });
  assert.deepEqual(moneyUnit([9_999_999]), { divisor: 1_000, label: "nghìn ₫" });
  assert.deepEqual(moneyUnit([1_000, -12_000_000]), { divisor: 1_000_000, label: "triệu ₫" });
  assert.equal(moneyInUnit(587_174, 1_000), "587");
  assert.equal(moneyInUnit(8_500, 1_000), "8,5");
  assert.equal(moneyInUnit(0, 1_000), "0");
  assert.equal(moneyInUnit(12_345_678, 1_000_000), "12");
  assert.equal(moneyInUnit(-2_500, 1_000), "-2,5");
  // A small non-zero amount in a coloured cell must not read as 0 (or -0) once the unit is millions.
  assert.equal(moneyInUnit(40_000, 1_000_000), "<0,1");
  assert.equal(moneyInUnit(-20_000, 1_000_000), ">-0,1");
  assert.equal(moneyInUnit(60_000, 1_000_000), "0,1");
});

test("the best hour adds the whole week up, the earliest on a tie, and is silent without orders", () => {
  const cell = (hour, orders) => ({ hour, orders });
  assert.deepEqual(bestOrderHour([cell(20, 2), cell(9, 3), cell(20, 2), cell(21, 4)]), { hour: 20, orders: 4, total: 11 });
  assert.equal(bestOrderHour([cell(0, 0), cell(23, 0)]), null);
  assert.equal(bestOrderHour([]), null);
});
