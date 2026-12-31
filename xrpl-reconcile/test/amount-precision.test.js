import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizePaymentEntry,
  reconcilePayments,
  buildTransactionsCsv,
} from "../src/index.js";
import { parseCsv, parseAmount } from "../../shared/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

test("reconcile accepts XRPL scientific-notation delivered amounts", () => {
  const rec = reconcilePayments(
    [{
      direction: "incoming",
      tx_result: "tesSUCCESS",
      currency: "4641524D00000000000000000000000000000000",
      issuer: "rPrAEfVATUNDTJm9CUa8tYeD7oJrVdEGhU",
      delivered_amount: "1000000000000000e3",
      destination_tag: "7",
      tx_hash: "x",
      ledger_index: 1,
    }],
    [{
      invoice_id: "INV-1",
      expected_amount: "1000000000000000000",
      currency: "FARM",
      destination_tag: "7",
    }]
  );
  const row = rec.rows.find((r) => r.invoice_id === "INV-1");
  assert.equal(row.status, "exact_match");
  assert.equal(row.received_amount, "1000000000000000000");
  assert.equal(row.delta, "0");
});

test("reconcile keeps 12 decimal places and reports an 8.22e-10 underpay", () => {
  const exact = reconcilePayments(
    [{
      direction: "incoming",
      tx_result: "tesSUCCESS",
      currency: "USD",
      issuer: "rIssuer",
      delivered_amount: "433.035154300822",
      destination_tag: "7",
      tx_hash: "PAY12",
      ledger_index: 1,
    }],
    [{
      invoice_id: "INV-12",
      expected_amount: "433.035154300822",
      currency: "USD",
      destination_tag: "7",
    }]
  );
  assert.equal(exact.rows[0].status, "exact_match");
  assert.equal(exact.rows[0].received_amount, "433.035154300822");

  const short = reconcilePayments(
    [{
      direction: "incoming",
      tx_result: "tesSUCCESS",
      currency: "USD",
      issuer: "rIssuer",
      delivered_amount: "433.035154300",
      destination_tag: "7",
      tx_hash: "PAYSHORT",
      ledger_index: 1,
    }],
    [{
      invoice_id: "INV-12",
      expected_amount: "433.035154300822",
      currency: "USD",
      destination_tag: "7",
    }]
  );
  assert.equal(short.rows[0].status, "underpaid");
  assert.equal(short.rows[0].received_amount, "433.0351543");
  assert.equal(short.rows[0].delta, "-0.000000000822");
  assert.match(short.rows[0].notes, /short_by_0.000000000822_USD/);
});

test("invalid reconcile amounts name the transaction hash", () => {
  assert.throws(
    () => reconcilePayments(
      [{
        direction: "incoming",
        tx_result: "tesSUCCESS",
        currency: "USD",
        issuer: "rIssuer",
        delivered_amount: "not-a-number",
        destination_tag: "7",
        tx_hash: "BADHASH",
        ledger_index: 1,
      }],
      [{ invoice_id: "INV-1", expected_amount: "1", currency: "USD", destination_tag: "7" }]
    ),
    /Invalid decimal amount: not-a-number in transaction BADHASH/
  );
});

test("live Mainnet 12-dp Payment fixture exports the exact delivered_amount", async () => {
  const entry = await loadFixture("payment_iou_12dp.v2.json");
  const row = normalizePaymentEntry(entry, entry.tx_json.Destination);
  assert.equal(row.tx_hash, "8CCB4C68CE214B3E42B63899E8C113414736859E1C40836DE4AA117709F3600F");
  assert.equal(row.delivered_amount, "433.035154300822");
  const csv = parseCsv(buildTransactionsCsv([row]));
  assert.equal(csv[0].delivered_amount, "433.035154300822");

  // The live payment is a self-payment with no DestinationTag; tag it so invoice matching can run.
  const tagged = { ...row, destination_tag: "7", direction: "incoming", tx_result: "tesSUCCESS" };
  const taggedRec = reconcilePayments(
    [tagged],
    [{
      invoice_id: "INV-FARM",
      expected_amount: "433.035154300822",
      currency: tagged.currency,
      destination_tag: "7",
    }]
  );
  assert.equal(taggedRec.rows[0].received_amount, "433.035154300822");
  assert.equal(taggedRec.rows[0].status, "exact_match");
});

test("invalid exported IOU amounts name the transaction hash", async () => {
  const entry = await loadFixture("payment_iou_12dp.v2.json");
  const broken = structuredClone(entry);
  broken.meta.delivered_amount.value = "not-a-number";
  assert.throws(
    () => normalizePaymentEntry(broken, broken.tx_json.Destination),
    /Invalid decimal amount: not-a-number in transaction 8CCB4C68CE214B3E42B63899E8C113414736859E1C40836DE4AA117709F3600F/
  );
});

test("live Mainnet scientific DeliverMax fixture normalizes through parseAmount", async () => {
  const entry = await loadFixture("payment_sci_delivermax.v2.json");
  assert.equal(entry.tx_json.DeliverMax.value, "1000000000000000e3");
  assert.equal(parseAmount(entry.tx_json.DeliverMax).value, "1000000000000000000");
  const row = normalizePaymentEntry(entry, entry.tx_json.Destination);
  assert.equal(row.delivered_amount, "559911.601362");
  assert.doesNotMatch(row.delivered_amount, /e/i);
});

test("synthetic clawback delta stays exact across float-drift balances", async () => {
  const entry = await loadFixture("clawback_exact_delta.synthetic.json");
  assert.match(entry._fixture_note, /SYNTHETIC/);
  const holder = "rHolderExactDelta1111111111111111";
  const row = normalizePaymentEntry(entry, holder);
  assert.equal(row.receipt_type, "clawback");
  assert.equal(row.delivered_amount, "-0.2");
  assert.notEqual(row.delivered_amount, "-0.20000000000004547");
});

test("synthetic clawback delta parses scientific-notation RippleState balances", async () => {
  const entry = await loadFixture("clawback_sci_delta.synthetic.json");
  assert.match(entry._fixture_note, /SYNTHETIC/);
  const holder = "rHolderSciDelta111111111111111111";
  const row = normalizePaymentEntry(entry, holder);
  assert.equal(row.delivered_amount, "-0.1");
});

test("issuer-mismatch scientific amounts sum without crashing", () => {
  const rec = reconcilePayments(
    [{
      direction: "incoming",
      tx_result: "tesSUCCESS",
      currency: "RLUSD",
      issuer: "rWrongIssuer",
      delivered_amount: "1000000000000000e3",
      destination_tag: "9",
      tx_hash: "MISMATCH1",
      ledger_index: 1,
    }],
    [{
      invoice_id: "INV-RLUSD",
      expected_amount: "1",
      currency: "RLUSD",
      destination_tag: "9",
      issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
    }]
  );
  assert.equal(rec.rows[0].status, "issuer_mismatch");
  assert.equal(rec.rows[0].issuer_mismatch_amount, "1000000000000000000");
});
