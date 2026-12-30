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
  resolvePeriod,
  parsePeriodBound,
  DEFAULT_PERIOD_TZ,
} from "../index.js";

test("time: Ripple epoch converts accurately to UTC and ET", () => {
  // 2026-12-21T21:00:00.000Z = 1797886800 Unix = 851202000 Ripple
  const rippleTs = 1797886800 - RIPPLE_EPOCH_OFFSET;
  assert.equal(formatUtc(rippleTs), "2026-12-21T21:00:00.000Z");
  assert.equal(formatEt(rippleTs), "2026-12-21 16:00:00 EST");
  assert.equal(rippleTimeToDate(null), null);
});

test("period: date-only bounds are inclusive calendar days in America/New_York", () => {
  const december = resolvePeriod({ from: "2026-12-01", to: "2026-12-31" });
  assert.equal(december.tz, DEFAULT_PERIOD_TZ);
  assert.equal(december.from, "2026-12-01T05:00:00.000Z");
  assert.equal(december.to, "2027-01-01T04:59:59.999Z");

  const july = resolvePeriod({ from: "2026-07-15", to: "2026-07-15", tz: "America/New_York" });
  assert.equal(july.from, "2026-07-15T04:00:00.000Z");
  assert.equal(july.to, "2026-07-16T03:59:59.999Z");

  const january = resolvePeriod({ from: "2026-01-15", to: "2026-01-15", tz: "America/New_York" });
  assert.equal(january.from, "2026-01-15T05:00:00.000Z");
  assert.equal(january.to, "2026-01-16T04:59:59.999Z");
});

test("period: UTC timezone uses UTC midnight and inclusive end of day", () => {
  const period = resolvePeriod({ from: "2026-12-01", to: "2026-12-31", tz: "UTC" });
  assert.equal(period.from, "2026-12-01T00:00:00.000Z");
  assert.equal(period.to, "2026-12-31T23:59:59.999Z");
});

test("period: DST transition days stay aligned to America/New_York wall clocks", () => {
  const spring = resolvePeriod({ from: "2026-03-08", to: "2026-03-08" });
  assert.equal(spring.from, "2026-03-08T05:00:00.000Z");
  assert.equal(spring.to, "2026-03-09T03:59:59.999Z");

  const fall = resolvePeriod({ from: "2026-11-01", to: "2026-11-01" });
  assert.equal(fall.from, "2026-11-01T04:00:00.000Z");
  assert.equal(fall.to, "2026-11-02T04:59:59.999Z");
});

test("period: offset date-times are honored exactly", () => {
  const zulu = parsePeriodBound("2026-12-31T23:59:59Z", { bound: "to", tz: "America/New_York" });
  assert.equal(new Date(zulu).toISOString(), "2026-12-31T23:59:59.000Z");

  const eastern = parsePeriodBound("2026-12-31T23:59:59-05:00", { bound: "to", tz: "UTC" });
  assert.equal(new Date(eastern).toISOString(), "2027-01-01T04:59:59.000Z");
});

test("period: date-time without offset is interpreted in --tz, not the host zone", () => {
  const previousTz = process.env.TZ;
  process.env.TZ = "Pacific/Honolulu";
  try {
    const ny = parsePeriodBound("2026-12-31T23:59:59", { bound: "from", tz: "America/New_York" });
    const utc = parsePeriodBound("2026-12-31T23:59:59", { bound: "from", tz: "UTC" });
    assert.equal(new Date(ny).toISOString(), "2027-01-01T04:59:59.000Z");
    assert.equal(new Date(utc).toISOString(), "2026-12-31T23:59:59.000Z");
  } finally {
    if (previousTz === undefined) delete process.env.TZ;
    else process.env.TZ = previousTz;
  }
});

test("period: invalid input and from>to throw", () => {
  assert.throws(() => parsePeriodBound("12/31/2026x", { bound: "to" }), /Invalid to value/);
  assert.throws(() => parsePeriodBound("2026-02-31", { bound: "from" }), /Invalid from date/);
  assert.throws(() => resolvePeriod({ from: "2026-12-31", to: "2026-12-01" }), /--from is after --to/);
  assert.throws(() => resolvePeriod({ from: "2026-12-01", tz: "Not/AZone" }), /Invalid timezone/);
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
