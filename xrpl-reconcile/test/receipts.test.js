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
  RLUSD_MAINNET_ISSUER,
} from "../src/index.js";
import { parseCsv } from "../../shared/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

test("TRANSACTION_COLUMNS include receipt_type and parent_batch_id", () => {
  assert.ok(TRANSACTION_COLUMNS.includes("receipt_type"));
  assert.ok(TRANSACTION_COLUMNS.includes("parent_batch_id"));
});

test("unwrapTxEntry accepts meta, metaData, and API v2 tx_json shapes", async () => {
  const v1 = await loadFixture("checkcash.v1.json");
  const v2 = await loadFixture("checkcash.v2.json");
  const expanded = await loadFixture("checkcash.ledger_expanded.json");
  const accountTx = await loadFixture("checkcash.account_tx.json");

  const fromV1 = unwrapTxEntry(v1);
  assert.equal(fromV1.tx.TransactionType, "CheckCash");
  assert.equal(fromV1.meta.TransactionResult, "tesSUCCESS");

  const fromV2 = unwrapTxEntry(v2);
  assert.equal(fromV2.tx.TransactionType, "CheckCash");
  assert.equal(fromV2.hash, v2.hash);

  const fromExpanded = unwrapTxEntry(expanded);
  assert.equal(fromExpanded.tx.TransactionType, "CheckCash");
  assert.equal(fromExpanded.meta.TransactionResult, "tesSUCCESS");
  assert.ok(expanded.metaData);
  assert.equal(expanded.meta, undefined);

  const fromAccountTx = unwrapTxEntry(accountTx.transactions[0]);
  assert.equal(fromAccountTx.tx.TransactionType, "CheckCash");
  assert.equal(fromAccountTx.meta.delivered_amount.value, "0.392185");
});

test("CheckCash fixture uses delivered_amount and DeletedNode Check fields", async () => {
  const entry = await loadFixture("checkcash.v1.json");
  const casher = "rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ";
  const row = normalizePaymentEntry(entry, casher);
  assert.equal(row.receipt_type, "CheckCash");
  assert.equal(row.direction, "incoming");
  assert.equal(row.counterparty, "rCijtXtg83VB3ZduxPjY6thfyKLUrttaq");
  assert.equal(row.currency, "RLUSD");
  assert.equal(row.issuer, RLUSD_MAINNET_ISSUER);
  assert.equal(row.delivered_amount, "0.392185");
  assert.equal(row.invoice_id, "30A6DC4F7F58AFC203B32EC564CD58F49ABC122F0C2EDCB7ACD1807DACE30018");
  assert.equal(row.account, casher);
  assert.equal(row.tx_hash, "057021B8E9C2C8FE07FCB501B2C350CFE0CC38E0F8A46101DB011DAB3CB98E63");

  const senderRow = normalizePaymentEntry(entry, "rCijtXtg83VB3ZduxPjY6thfyKLUrttaq");
  assert.equal(senderRow.direction, "outgoing");
  assert.equal(senderRow.counterparty, casher);
});

test("CheckCash API v2 and expanded ledger metaData normalize to the same receipt", async () => {
  const v2 = await loadFixture("checkcash.v2.json");
  const expanded = await loadFixture("checkcash.ledger_expanded.json");
  const casher = "rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ";
  const a = normalizePaymentEntry(v2, casher);
  const b = normalizePaymentEntry(expanded, casher);
  assert.equal(a.delivered_amount, "0.392185");
  assert.equal(b.delivered_amount, "0.392185");
  assert.equal(a.invoice_id, b.invoice_id);
  assert.equal(a.issuer, RLUSD_MAINNET_ISSUER);
});

test("Mainnet RLUSD CheckCash keeps issuer enforcement", async () => {
  const entry = await loadFixture("checkcash.v1.json");
  const row = normalizePaymentEntry(entry, "rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ");
  const invoices = [
    {
      invoice_id: "INV-CHECK",
      customer: "Casher",
      expected_amount: "0.392185",
      currency: "RLUSD",
      invoice_hash: row.invoice_id,
    },
  ];
  const ok = reconcilePayments([row], invoices, { network: "mainnet" });
  assert.equal(ok.rows[0].status, "exact_match");
  assert.equal(ok.rows[0].expected_issuer, RLUSD_MAINNET_ISSUER);

  const wrong = { ...row, issuer: "rWrongIssuer111111111111111111111" };
  const bad = reconcilePayments([wrong], invoices, { network: "mainnet" });
  assert.equal(bad.rows[0].status, "issuer_mismatch");
  assert.equal(bad.rows[0].received_amount, "0");
});

test("EscrowFinish fixture reads Amount from DeletedNode Escrow, not balance delta", async () => {
  const entry = await loadFixture("escrow_finish.v1.json");
  const destination = "r9hFuXX863MW6bUqtwcuR93DiNWaELwrFA";
  const row = normalizePaymentEntry(entry, destination);
  assert.equal(row.receipt_type, "EscrowFinish");
  assert.equal(row.direction, "incoming");
  assert.equal(row.counterparty, "rKAmWHpuP35UGJtjrLRSWj19RiC2DTRCuf");
  assert.equal(row.currency, "XRP");
  assert.equal(row.delivered_amount, "25");
  assert.equal(row.tx_hash, "13F86D09B858AFAE0B9B62B1ACEF40E6DFCE4541C2FCA4757F3C9B5E711B3D8A");
  // Recipient submitted the finish and paid a 350-drop fee, so the balance
  // delta is 24.999650 XRP. The receipt must stay at the escrow Amount.
  assert.notEqual(row.delivered_amount, "24.99965");
  assert.equal(entry.meta.delivered_amount, undefined);

  const v2 = await loadFixture("escrow_finish.v2.json");
  const v2Row = normalizePaymentEntry(v2, destination);
  assert.equal(v2Row.delivered_amount, "25");
  assert.equal(v2Row.receipt_type, "EscrowFinish");
});

test("EscrowCreate fixtures are not receipts", async () => {
  const day7 = await loadFixture("escrow_create_day7.v1.json");
  const day8 = await loadFixture("escrow_create_day8.v1.json");
  const token = await loadFixture("escrow_create_token.v1.json");
  assert.equal(normalizePaymentEntry(day7, "r9hFuXX863MW6bUqtwcuR93DiNWaELwrFA"), null);
  assert.equal(normalizePaymentEntry(day8, "r9hFuXX863MW6bUqtwcuR93DiNWaELwrFA"), null);
  assert.equal(normalizePaymentEntry(token, "rM6TawNJDJdob89JknBBgGPspB9nmZ9A8A"), null);
});

test("EscrowCancel fixture is a refund to the original sender and is not invoice income", async () => {
  const entry = await loadFixture("escrow_cancel.v1.json");
  const sender = "rH7PGgte7HR8wphctXeS2yQw7BRGSVSwEd";
  const row = normalizePaymentEntry(entry, sender);
  assert.equal(row.receipt_type, "EscrowCancel");
  assert.equal(row.direction, "incoming");
  assert.equal(row.delivered_amount, "10.582");
  assert.equal(row.counterparty, "rDn6xnm76HRgYwSrguTaTdVdardmveZ8Aj");

  const rec = reconcilePayments(
    [row],
    [{ invoice_id: "INV-REFUND", customer: "X", expected_amount: "10.582", currency: "XRP", destination_tag: "" }],
    { network: "mainnet" }
  );
  assert.equal(rec.counts.missing, 1);
  assert.equal(rec.totals.incoming_success_payments, 0);
});

test("IOU EscrowCancel fixture keeps DestinationTag and token amount from DeletedNode Escrow", async () => {
  const entry = await loadFixture("escrow_cancel_iou.v1.json");
  const sender = "rHXgaJLpjDe4jsAiF8atNrRfS6eYrjPYPB";
  const row = normalizePaymentEntry(entry, sender);
  assert.equal(row.receipt_type, "EscrowCancel");
  assert.equal(row.delivered_amount, "4661");
  assert.equal(row.destination_tag, "1465212013");
  assert.equal(row.issuer, "rBZ68iWChEKoUmLe49k5hsQ9fXVhocVFVU");
});

test("PaymentChannelClaim receipt is the increase in channel Balance", async () => {
  const entry = await loadFixture("paychan_claim_1xrp.v1.json");
  const destination = "rLggTEwmTe3eJgyQbCSk4wQazow2TeKrtR";
  const row = normalizePaymentEntry(entry, destination);
  assert.equal(row.receipt_type, "PaymentChannelClaim");
  assert.equal(row.direction, "incoming");
  assert.equal(row.counterparty, "r4qUkRkAREXZ1ZYvdKchiREgcjEs9B3EAb");
  assert.equal(row.currency, "XRP");
  // Claim Amount is cumulative (1 XRP). Channel Balance rose 400731 -> 402861 drops.
  assert.equal(row.delivered_amount, "0.00213");
  assert.notEqual(row.delivered_amount, "1");
});

test("close-only PaymentChannelClaim is not a receipt", async () => {
  const entry = await loadFixture("paychan_claim_close.v1.json");
  const row = normalizePaymentEntry(entry, "rNSiXfmyuEiBULqUKBQTGgbyUR64n4oUPd");
  assert.equal(row, null);
});

test("Batch inner Payment exports parent_batch_id and delivered_amount", async () => {
  const v1 = await loadFixture("batch_inner_payment.v1.json");
  const v2 = await loadFixture("batch_inner_payment.v2.json");
  const account = "rDe5fgq3Zu7YWKpxwb395BFzxYdkXDWhsm";
  const row = normalizePaymentEntry(v1, account);
  assert.equal(row.receipt_type, "Payment");
  assert.equal(row.parent_batch_id, "9B1933B4DB44E5AAC5D6EBEDAC7D4800A495A8E4E1E2297C405682C67B371E88");
  assert.equal(row.delivered_amount, "76426.1916966");
  assert.equal(row.fee_xrp, "0");
  const v2Row = normalizePaymentEntry(v2, account);
  assert.equal(v2Row.parent_batch_id, row.parent_batch_id);
  assert.equal(v2Row.delivered_amount, "76426.1916966");
});

test("Payment fixture still uses delivered_amount and new export columns", async () => {
  const entry = await loadFixture("payment_day8.v1.json");
  const row = normalizePaymentEntry(entry, "rBA7oBScBPccjDcmGhkmCY82v2ZeLa2K2f");
  assert.equal(row.receipt_type, "Payment");
  assert.equal(row.delivered_amount, "203.87");
  assert.equal(row.destination_tag, "58666396");
  assert.equal(row.parent_batch_id, "");
  const csv = buildTransactionsCsv([row]);
  const parsed = parseCsv(csv);
  assert.equal(parsed[0].receipt_type, "Payment");
  assert.equal(parsed[0].parent_batch_id, "");
});
