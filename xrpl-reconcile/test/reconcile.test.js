import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { parseCsv } from "../../shared/index.js";
import {
  exportAccountPayments,
  reconcilePayments,
  computeInvoiceHash,
  buildTransactionsCsv,
  buildReconciliationCsv,
  buildProofOfPaymentMarkdown,
} from "../src/index.js";

const SAMPLE_DIR = path.resolve(import.meta.dirname, "../sample-output");
const MERCHANT_TESTNET = "rEXa6j7EfSLCdD4b55ZcK9m2dDH1kaDHMW";

test("unit: reconcilePayments handles exact, underpaid, overpaid, missing, unmatched, duplicate, and currency mismatch", () => {
  const invoices = [
    { invoice_id: "INV-1", customer: "A", expected_amount: "10", currency: "XRP", destination_tag: "101", due_date: "2026-12-31" },
    { invoice_id: "INV-2", customer: "B", expected_amount: "20", currency: "RLUSD", destination_tag: "102", due_date: "2026-12-31" },
    { invoice_id: "INV-3", customer: "C", expected_amount: "5", currency: "XRP", destination_tag: "103", due_date: "2026-12-31" },
    { invoice_id: "INV-4", customer: "D", expected_amount: "8", currency: "XRP", destination_tag: "104", due_date: "2026-12-31" },
    { invoice_id: "INV-5", customer: "E", expected_amount: "12", currency: "XRP", destination_tag: "", invoice_hash: computeInvoiceHash("INV-5"), due_date: "2026-12-31" },
  ];

  const payments = [
    // Duplicate exact payments on INV-1 -> overpaid + duplicate_payment_warning
    { tx_hash: "H1", ledger_index: 1, direction: "incoming", tx_result: "tesSUCCESS", currency: "XRP", delivered_amount: "10", destination_tag: "101", invoice_id: "", counterparty: "rA" },
    { tx_hash: "H2", ledger_index: 2, direction: "incoming", tx_result: "tesSUCCESS", currency: "XRP", delivered_amount: "10", destination_tag: "101", invoice_id: "", counterparty: "rA" },
    // Underpaid RLUSD on INV-2
    { tx_hash: "H3", ledger_index: 3, direction: "incoming", tx_result: "tesSUCCESS", currency: "RLUSD", delivered_amount: "15.5", destination_tag: "102", invoice_id: "", counterparty: "rB" },
    // Currency mismatch on INV-3 (RLUSD sent to XRP invoice) -> unmatched_payment
    { tx_hash: "H4", ledger_index: 4, direction: "incoming", tx_result: "tesSUCCESS", currency: "RLUSD", delivered_amount: "5", destination_tag: "103", invoice_id: "", counterparty: "rC" },
    // Exact match via InvoiceID on INV-5
    { tx_hash: "H5", ledger_index: 5, direction: "incoming", tx_result: "tesSUCCESS", currency: "XRP", delivered_amount: "12", destination_tag: "", invoice_id: computeInvoiceHash("INV-5"), counterparty: "rE" },
    // Unmatched (no tag, no InvoiceID)
    { tx_hash: "H6", ledger_index: 6, direction: "incoming", tx_result: "tesSUCCESS", currency: "XRP", delivered_amount: "1", destination_tag: "", invoice_id: "", counterparty: "rZ" },
    // Outgoing ignored by invoice matcher
    { tx_hash: "H7", ledger_index: 7, direction: "outgoing", tx_result: "tesSUCCESS", currency: "XRP", delivered_amount: "2", destination_tag: "", invoice_id: "", counterparty: "rOut" },
  ];

  const rec = reconcilePayments(payments, invoices);
  assert.equal(rec.counts.exact_match, 1);
  assert.equal(rec.counts.underpaid, 1);
  assert.equal(rec.counts.overpaid, 1);
  assert.equal(rec.counts.missing, 2); // INV-3 (currency mismatch) & INV-4 (unpaid)
  assert.equal(rec.counts.unmatched_payment, 2); // H4 & H6

  const inv1 = rec.rows.find((r) => r.invoice_id === "INV-1");
  assert.equal(inv1.status, "overpaid");
  assert.match(inv1.notes, /duplicate_payment_warning/);

  const inv2 = rec.rows.find((r) => r.invoice_id === "INV-2");
  assert.equal(inv2.delta, "-4.5");
});

test("unit: CSV round-trip and Markdown proof-of-payment generation", () => {
  const payments = [
    {
      tx_hash: "ABC1234567890",
      ledger_index: 12345,
      timestamp_utc: "2026-12-21T21:00:00.000Z",
      timestamp_et: "2026-12-21 16:00:00 EST",
      direction: "incoming",
      account: "rMerchant",
      counterparty: "rBuyer",
      currency: "RLUSD",
      issuer: "rIssuer",
      delivered_amount: "25.5",
      fee_xrp: "0.000012",
      tx_result: "tesSUCCESS",
      destination_tag: "1001",
      source_tag: "8801",
      invoice_id: "",
      memo_utf8: "=FORMULA_TEST",
      memo_hex: "data=3D464F524D554C415F54455354",
    },
  ];
  const csv = buildTransactionsCsv(payments);
  const parsed = parseCsv(csv);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].memo_utf8, "'=FORMULA_TEST"); // formula-injection neutralized
  assert.equal(parsed[0].delivered_amount, "25.5");

  const rec = reconcilePayments(payments, [
    { invoice_id: "INV-X", customer: "Test", expected_amount: "25.5", currency: "RLUSD", destination_tag: "1001", due_date: "2026-12-31" },
  ]);
  const recCsv = buildReconciliationCsv(rec.rows);
  assert.equal(parseCsv(recCsv).length, 1);
  const md = buildProofOfPaymentMarkdown({ account: "rMerchant", network: "testnet", reconciliation: rec });
  assert.match(md, /ABC123456789/);
  assert.match(md, /exact_match/);
});

test("live testnet: export and reconcile 20+ real XRPL Testnet payments", async () => {
  const invoicesCsv = await fs.readFile(path.join(SAMPLE_DIR, "invoices.csv"), "utf8");
  const invoices = parseCsv(invoicesCsv);
  const payments = await exportAccountPayments({ account: MERCHANT_TESTNET, network: "testnet" });

  assert.ok(payments.length >= 23, "Expected >= 23 real Testnet payments, got " + payments.length);
  // Check RLUSD decoded properly
  const rlusdPayments = payments.filter((p) => p.currency === "RLUSD");
  assert.equal(rlusdPayments.length, 5, "Expected 5 RLUSD payments (4 exact + 1 underpaid)");
  // Check binary memo preserved in hex and tagged <binary:...> in utf8
  const binMemo = payments.find((p) => p.memo_hex.includes("DEADBEEF0102FF"));
  assert.ok(binMemo, "Expected binary hex memo payment");
  assert.match(binMemo.memo_utf8, /<binary:0xDEADBEEF0102FF>/);
  // Check outgoing payment
  const outgoing = payments.filter((p) => p.direction === "outgoing");
  assert.equal(outgoing.length, 1);

  const rec = reconcilePayments(payments, invoices);
  assert.equal(rec.counts.exact_match, 16);
  assert.equal(rec.counts.underpaid, 2);
  assert.equal(rec.counts.overpaid, 1);
  assert.equal(rec.counts.missing, 1);
  assert.ok(rec.counts.unmatched_payment >= 2);
});
