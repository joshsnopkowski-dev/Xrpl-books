import test from "node:test";
import assert from "node:assert/strict";
import {
  RIPPLE_EPOCH_OFFSET,
  rippleTimeToDate,
  formatUtc,
  formatEt,
  utf8ToHex,
  decodeHexUtf8,
  decodeMemos,
  dropsToXrpString,
  xrpToDropsString,
  decodeCurrencyCode,
  encodeCurrencyCode,
  extractDeliveredAmount,
  RLUSD_CURRENCY_HEX,
  toCsv,
  parseCsv,
  sanitizeCsvCell,
} from "../index.js";

test("time: Ripple epoch converts accurately to UTC and ET", () => {
  // 2026-12-21T21:00:00.000Z = 1797886800 Unix = 851202000 Ripple
  const rippleTs = 1797886800 - RIPPLE_EPOCH_OFFSET;
  assert.equal(formatUtc(rippleTs), "2026-12-21T21:00:00.000Z");
  assert.equal(formatEt(rippleTs), "2026-12-21 16:00:00 EST");
  assert.equal(rippleTimeToDate(null), null);
});

test("hex: UTF-8 and binary memo decoding", () => {
  const hex = utf8ToHex("Invoice #1042");
  const dec = decodeHexUtf8(hex);
  assert.equal(dec.isValidUtf8, true);
  assert.equal(dec.utf8, "Invoice #1042");

  const bin = decodeHexUtf8("FFFE0001");
  assert.equal(bin.isValidUtf8, false);
  assert.equal(bin.hex, "FFFE0001");

  const memos = decodeMemos([
    { Memo: { MemoType: utf8ToHex("invoice"), MemoData: utf8ToHex("INV-001") } },
    { Memo: { MemoData: "DEADBEEF" } },
  ]);
  assert.equal(memos.memo_utf8, "[invoice] INV-001 | <binary:0xDEADBEEF>");
  assert.match(memos.memo_hex, /data=DEADBEEF/);
});

test("currency: drops, RLUSD hex code, and strict delivered_amount", () => {
  assert.equal(dropsToXrpString("1000000"), "1");
  assert.equal(dropsToXrpString("1250500"), "1.2505");
  assert.equal(dropsToXrpString("10"), "0.00001");
  assert.equal(xrpToDropsString("2.5"), "2500000");

  assert.equal(decodeCurrencyCode(RLUSD_CURRENCY_HEX), "RLUSD");
  assert.equal(encodeCurrencyCode("RLUSD"), RLUSD_CURRENCY_HEX);
  assert.equal(decodeCurrencyCode("USD"), "USD");

  // Partial payment must use meta.delivered_amount, never raw tx.Amount
  const partial = extractDeliveredAmount(
    { Flags: 0x00020000, Amount: "100000000" },
    { TransactionResult: "tesSUCCESS", delivered_amount: "2500000" }
  );
  assert.equal(partial.value, "2.5");
  assert.equal(partial.currency, "XRP");

  // Partial payment missing delivered_amount must flag unavailable
  const partialMissing = extractDeliveredAmount(
    { Flags: 0x00020000, Amount: "100000000" },
    { TransactionResult: "tesSUCCESS" }
  );
  assert.equal(partialMissing.unavailable, true);
});

test("csv: formula injection protection & round-trip parsing", () => {
  assert.equal(sanitizeCsvCell("=SUM(A1:A5)"), "'=SUM(A1:A5)");
  assert.equal(sanitizeCsvCell("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  assert.equal(sanitizeCsvCell("@HYPERLINK"), "'@HYPERLINK");
  assert.equal(sanitizeCsvCell("-12.50", { isNumeric: true }), "-12.50");
  assert.equal(sanitizeCsvCell("-cmd|calc"), "'-cmd|calc");

  const rows = [
    { id: "INV-1", note: '=1+1, "quoted"', amount: "10.50" },
    { id: "INV-2", note: "normal", amount: "-2.25" },
  ];
  const csv = toCsv(rows, ["id", "note", "amount"], { numericColumns: new Set(["amount"]) });
  const parsed = parseCsv(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].note, "'=1+1, \"quoted\"");
  assert.equal(parsed[1].amount, "-2.25");
});
