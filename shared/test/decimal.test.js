import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  parseDecimal,
  formatDecimal,
  normalizeDecimalString,
  addDecimal,
  subtractDecimal,
  compareDecimal,
  absDecimal,
  decimalIsPositive,
  parseAmount,
} from "../index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "../../xrpl-reconcile/test/fixtures");

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

test("decimal: XRPL scientific notation parses to exact plain strings", () => {
  assert.equal(normalizeDecimalString("1000000000000000e3"), "1000000000000000000");
  assert.equal(normalizeDecimalString("1000000000000000e15"), "1000000000000000000000000000000");
  assert.equal(normalizeDecimalString("1000000000000000e-1"), "100000000000000");
  assert.equal(normalizeDecimalString("-1234567890123456e-30"), "-0.000000000000001234567890123456");
  assert.equal(normalizeDecimalString("1e-7"), "0.0000001");
  assert.equal(normalizeDecimalString("1e+21"), "1000000000000000000000");
  assert.equal(normalizeDecimalString("1E-7"), "0.0000001");
});

test("decimal: 12-16 significant digit values round-trip without truncation", () => {
  assert.equal(normalizeDecimalString("433.035154300822"), "433.035154300822");
  assert.equal(normalizeDecimalString("1.234567890123456"), "1.234567890123456");
  assert.equal(normalizeDecimalString("9.876543210987654e-12"), "0.000000000009876543210987654");
  const formatted = formatDecimal(parseDecimal("433.035154300822"));
  assert.equal(formatted, "433.035154300822");
  assert.doesNotMatch(formatted, /e/i);
  assert.equal(normalizeDecimalString("10.5000"), "10.5");
  assert.equal(normalizeDecimalString("-0.000"), "0");
});

test("decimal: add, subtract, and compare stay exact", () => {
  assert.equal(formatDecimal(addDecimal("433.035154300822", "0.000000000822")), "433.035154301644");
  assert.equal(formatDecimal(subtractDecimal("433.035154300822", "433.035154300")), "0.000000000822");
  assert.equal(compareDecimal("433.035154300", "433.035154300822"), -1);
  assert.equal(compareDecimal("1000000000000000e3", "1000000000000000000"), 0);
  assert.equal(formatDecimal(absDecimal("-1000.1")), "1000.1");
  assert.equal(formatDecimal(subtractDecimal("-1000.1", "-999.9")), "-0.2");
  assert.equal(decimalIsPositive("1000000000000000e-1"), true);
  assert.equal(decimalIsPositive("-1e-7"), false);
  assert.equal(decimalIsPositive("0e3"), false);
});

test("decimal: invalid amount strings throw", () => {
  assert.throws(() => parseDecimal("not-a-number"), /Invalid decimal amount/);
  assert.throws(() => parseDecimal("1e"), /Invalid decimal amount/);
  assert.throws(() => parseDecimal(""), /Invalid decimal amount/);
  assert.throws(() => parseDecimal("NaN"), /Invalid decimal amount/);
});

test("decimal: live Mainnet fixtures normalize scientific IOU amounts", async () => {
  const large = await loadFixture("payment_sci_delivermax.v2.json");
  const twelve = await loadFixture("payment_iou_12dp.v2.json");
  const trust = await loadFixture("trustset_limit_sci.v2.json");

  assert.equal(large.tx_json.DeliverMax.value, "1000000000000000e3");
  assert.equal(normalizeDecimalString(large.tx_json.DeliverMax.value), "1000000000000000000");
  assert.equal(parseAmount(large.tx_json.DeliverMax).value, "1000000000000000000");

  assert.equal(twelve.tx_json.DeliverMax.value, "1000000000000000e15");
  assert.equal(parseAmount(twelve.tx_json.DeliverMax).value, "1000000000000000000000000000000");
  assert.equal(twelve.meta.delivered_amount.value, "433.035154300822");
  assert.equal(parseAmount(twelve.meta.delivered_amount).value, "433.035154300822");

  assert.equal(trust.tx_json.LimitAmount.value, "1000000000000000e-1");
  assert.equal(parseAmount(trust.tx_json.LimitAmount).value, "100000000000000");
});
