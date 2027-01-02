import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizePaymentEntry,
  unwrapTxEntry,
  reconcilePayments,
  buildTransactionsCsv,
  TRANSACTION_COLUMNS,
} from "../src/index.js";
import { parseCsv, subtractDecimal, formatDecimal } from "../../shared/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

test("TRANSACTION_COLUMNS append source-side fields after the original column list", () => {
  assert.deepEqual(TRANSACTION_COLUMNS.slice(-4), [
    "source_currency",
    "source_issuer",
    "source_amount",
    "source_amount_method",
  ]);
  assert.equal(TRANSACTION_COLUMNS[TRANSACTION_COLUMNS.indexOf("delivered_amount") + 1], "fee_xrp");
});

test("real Mainnet cross-currency Payment reports XRP spent, not only delivered XRPL", async () => {
  const entry = await loadFixture("payment_cross_xrp_xrpl.v1.json");
  assert.equal(entry.hash, "AA1A9C9B2081286D1A0C2612C4DF49066405BCBF779AD880710B1A543A4EFC7B");
  assert.equal(entry.ledger_index, 109406615);
  assert.equal(entry.validated, true);
  assert.equal(entry.meta.TransactionResult, "tesSUCCESS");
  assert.equal(entry.SendMax, "48");
  assert.equal(entry.Fee, "12");
  assert.equal(entry.meta.delivered_amount.value, "0.00005");

  const sender = "r9DW7jqMXqa32TaTujSxdxcpwnPgJayG8V";
  const row = normalizePaymentEntry(entry, sender);
  assert.equal(row.direction, "outgoing");
  assert.equal(row.currency, "XRPL");
  assert.equal(row.issuer, "rXrpGJyb1hNETtPGghHwXRxb7uw3mYVU3");
  assert.equal(row.delivered_amount, "0.00005");
  assert.equal(row.fee_xrp, "0.000012");
  assert.equal(row.source_currency, "XRP");
  assert.equal(row.source_issuer, "");
  assert.equal(row.source_amount, "0.000048");
  assert.equal(row.source_amount_method, "metadata_balance_delta");
  assert.notEqual(row.source_amount, row.delivered_amount);

  const csv = parseCsv(buildTransactionsCsv([row]));
  assert.equal(csv[0].source_amount, "0.000048");
  assert.equal(csv[0].delivered_amount, "0.00005");
});

test("real Mainnet cross-currency Payment API v2 tx_json shape matches v1 source fields", async () => {
  const v1 = await loadFixture("payment_cross_xrp_xrpl.v1.json");
  const v2 = await loadFixture("payment_cross_xrp_xrpl.v2.json");
  const sender = "r9DW7jqMXqa32TaTujSxdxcpwnPgJayG8V";
  const fromV2 = unwrapTxEntry(v2);
  assert.equal(fromV2.tx.TransactionType, "Payment");
  assert.equal(fromV2.tx.SendMax, "48");
  const a = normalizePaymentEntry(v1, sender);
  const b = normalizePaymentEntry(v2, sender);
  assert.equal(b.source_amount, a.source_amount);
  assert.equal(b.source_currency, "XRP");
  assert.equal(b.delivered_amount, "0.00005");
  assert.equal(b.source_amount_method, "metadata_balance_delta");
});

test("incoming cross-currency row leaves source fields blank", async () => {
  const entry = await loadFixture("payment_cross_xrp_xrpl.v1.json");
  const row = normalizePaymentEntry(entry, "rGz1sPmwvkaRyZido3CQB3ziVd9dwQ4Y6x");
  assert.equal(row.direction, "incoming");
  assert.equal(row.delivered_amount, "0.00005");
  assert.equal(row.source_currency, "");
  assert.equal(row.source_issuer, "");
  assert.equal(row.source_amount, "");
  assert.equal(row.source_amount_method, "");
});

test("plain XRP direct payment has source_amount equal to delivered_amount", async () => {
  const entry = await loadFixture("payment_day8.v1.json");
  const sender = "rXFzdhk7VCBSSVTorbzu6azyWeqkhpTeX";
  const row = normalizePaymentEntry(entry, sender);
  assert.equal(row.direction, "outgoing");
  assert.equal(row.currency, "XRP");
  assert.equal(row.delivered_amount, "203.87");
  assert.equal(row.source_currency, "XRP");
  assert.equal(row.source_amount, "203.87");
  assert.equal(row.source_amount_method, "same_as_delivered");
  assert.equal(row.fee_xrp, "0.000012");
});

test("real Mainnet same-currency IOU TransferRate debit exceeds delivered_amount", async () => {
  const entry = await loadFixture("payment_iou_transferrate.v1.json");
  assert.equal(entry.hash, "82F29B6857059F8E245337B48A431D6ABC77DAE21DD803B4651A30AA22B8B805");
  assert.equal(entry.validated, true);
  assert.equal(entry.meta.TransactionResult, "tesSUCCESS");
  assert.equal(entry.SendMax.currency, "BTC");
  assert.equal(entry.meta.delivered_amount.currency, "BTC");
  assert.equal(entry.SendMax.issuer, "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B");

  const sender = "r9DW7jqMXqa32TaTujSxdxcpwnPgJayG8V";
  const line = entry.meta.AffectedNodes
    .map((wrap) => wrap.ModifiedNode)
    .find((node) => node?.LedgerEntryType === "RippleState"
      && (node.FinalFields.HighLimit.issuer === sender || node.FinalFields.LowLimit.issuer === sender)
      && (node.FinalFields.HighLimit.issuer === entry.SendMax.issuer || node.FinalFields.LowLimit.issuer === entry.SendMax.issuer));
  assert.ok(line, "sender Bitstamp BTC RippleState");
  const senderIsLow = line.FinalFields.LowLimit.issuer === sender;
  const prev = line.PreviousFields.Balance.value;
  const next = line.FinalFields.Balance.value;
  const prevHold = senderIsLow ? prev : (prev.startsWith("-") ? prev.slice(1) : "-" + prev);
  const nextHold = senderIsLow ? next : (next.startsWith("-") ? next.slice(1) : "-" + next);
  const expectedDebit = formatDecimal(subtractDecimal(prevHold, nextHold));

  const row = normalizePaymentEntry(entry, sender);
  assert.equal(row.direction, "outgoing");
  assert.equal(row.currency, "BTC");
  assert.equal(row.issuer, "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B");
  assert.equal(row.delivered_amount, "0.0000000300945400947992");
  assert.equal(row.source_currency, "BTC");
  assert.equal(row.source_issuer, "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B");
  assert.equal(row.source_amount, expectedDebit);
  assert.equal(row.source_amount, "0.000000030139681905");
  assert.equal(row.source_amount_method, "metadata_balance_delta");
  assert.notEqual(row.source_amount, row.delivered_amount);
  assert.equal(row.fee_xrp, "0.000012");
});

test("failed tec outgoing Payment reports source_amount 0", async () => {
  const entry = await loadFixture("payment_failed_tec.v1.json");
  assert.equal(entry.hash, "5C0CA231B0652C1DAD46DA13BE5DF7D9DBD9632203AABC7182ADE5FD1A09141B");
  assert.equal(entry.meta.TransactionResult, "tecNO_DST_INSUF_XRP");
  const row = normalizePaymentEntry(entry, "rfTmyTVwLkKLgGc4Yx3FVYmVpjPXaAq2Cy");
  assert.equal(row.direction, "outgoing");
  assert.equal(row.delivered_amount, "0");
  assert.equal(row.source_amount, "0");
  assert.equal(row.fee_xrp, "0.000012");
  assert.equal(row.tx_result, "tecNO_DST_INSUF_XRP");
});

test("invoice matching still keys on delivered_amount for incoming rows", async () => {
  const entry = await loadFixture("payment_cross_xrp_xrpl.v1.json");
  const incoming = normalizePaymentEntry(entry, "rGz1sPmwvkaRyZido3CQB3ziVd9dwQ4Y6x");
  const tagged = { ...incoming, destination_tag: "42" };
  const rec = reconcilePayments(
    [tagged],
    [{ invoice_id: "INV-XRPL", expected_amount: "0.00005", currency: "XRPL", destination_tag: "42", issuer: "rXrpGJyb1hNETtPGghHwXRxb7uw3mYVU3" }]
  );
  assert.equal(rec.rows[0].status, "exact_match");
  assert.equal(rec.rows[0].received_amount, "0.00005");
});

test("summary counts outgoing rows where source differs from delivered", async () => {
  const cross = normalizePaymentEntry(await loadFixture("payment_cross_xrp_xrpl.v1.json"), "r9DW7jqMXqa32TaTujSxdxcpwnPgJayG8V");
  const plain = normalizePaymentEntry(await loadFixture("payment_day8.v1.json"), "rXFzdhk7VCBSSVTorbzu6azyWeqkhpTeX");
  const fee = normalizePaymentEntry(await loadFixture("payment_iou_transferrate.v1.json"), "r9DW7jqMXqa32TaTujSxdxcpwnPgJayG8V");
  const rec = reconcilePayments([cross, plain, fee], []);
  assert.equal(rec.totals.outgoing_payments, 3);
  assert.equal(rec.totals.cross_currency_or_fee_outgoing, 2);
});
