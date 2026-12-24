import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  RLUSD_MAINNET_ISSUER,
  normalizeCurrency,
  reconcilePayments,
  computeInvoiceHash,
  RECONCILIATION_COLUMNS,
  RECONCILIATION_NUMERIC_COLUMNS,
  buildReconciliationCsv,
  buildProofOfPaymentMarkdown,
  writeReconciliationBundle,
} from "../src/index.js";
import { RLUSD_CURRENCY_HEX } from "../../shared/index.js";

const TESTNET_RLUSD_ISSUER = "r3N2JXdX1se8TeRrrmyjUrYHLwjHTrSp2W";
const WRONG_ISSUER = "rWrongIssuer111111111111111111111";
const USD_ISSUER = "rUsdIssuer11111111111111111111111";

function incoming(overrides) {
  return {
    tx_hash: "HASH",
    ledger_index: 1,
    direction: "incoming",
    tx_result: "tesSUCCESS",
    delivered_amount: "10",
    destination_tag: "",
    invoice_id: "",
    counterparty: "rPayer",
    issuer: "",
    ...overrides,
  };
}

test("exports official Ripple Mainnet RLUSD issuer and currency normalizer", () => {
  assert.equal(RLUSD_MAINNET_ISSUER, "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
  assert.equal(normalizeCurrency("RLUSD"), "RLUSD");
  assert.equal(normalizeCurrency("rlusd"), "RLUSD");
  assert.equal(normalizeCurrency(RLUSD_CURRENCY_HEX), "RLUSD");
  assert.equal(normalizeCurrency(RLUSD_CURRENCY_HEX.toLowerCase()), "RLUSD");
  assert.equal(normalizeCurrency("XRP"), "XRP");
  assert.equal(normalizeCurrency("USD"), "USD");
});

test("RECONCILIATION_COLUMNS expose issuer matching fields", () => {
  for (const col of [
    "expected_issuer",
    "issuer",
    "issuer_mismatch_count",
    "issuer_mismatch_amount",
    "issuer_mismatch_tx_hashes",
  ]) {
    assert.ok(RECONCILIATION_COLUMNS.includes(col), "missing column " + col);
  }
  assert.ok(RECONCILIATION_NUMERIC_COLUMNS.has("issuer_mismatch_count"));
  assert.ok(RECONCILIATION_NUMERIC_COLUMNS.has("issuer_mismatch_amount"));
});

test("Mainnet RLUSD ASCII exact match with official Ripple issuer", () => {
  const invoices = [
    { invoice_id: "INV-RLUSD-ASCII", customer: "Acme", expected_amount: "25", currency: "RLUSD", destination_tag: "3001" },
  ];
  const payments = [
    incoming({
      tx_hash: "RLUSDASCII1",
      currency: "RLUSD",
      issuer: RLUSD_MAINNET_ISSUER,
      delivered_amount: "25",
      destination_tag: "3001",
    }),
  ];

  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const row = rec.rows.find((r) => r.invoice_id === "INV-RLUSD-ASCII");
  assert.equal(row.status, "exact_match");
  assert.equal(row.received_amount, "25");
  assert.equal(row.expected_issuer, RLUSD_MAINNET_ISSUER);
  assert.equal(row.issuer, RLUSD_MAINNET_ISSUER);
  assert.equal(row.issuer_mismatch_count, 0);
  assert.equal(row.issuer_mismatch_amount, "0");
  assert.equal(row.issuer_mismatch_tx_hashes, "");
  assert.equal(rec.counts.exact_match, 1);
  assert.equal(rec.counts.issuer_mismatch, 0);
  assert.equal(rec.totals.issuer_mismatch_payments, 0);
});

test("Mainnet RLUSD 40-hex invoice and payment currency exact match with official issuer", () => {
  const invoices = [
    {
      invoice_id: "INV-RLUSD-HEX",
      customer: "Beacon",
      expected_amount: "40.5",
      currency: RLUSD_CURRENCY_HEX,
      destination_tag: "3002",
    },
  ];
  const payments = [
    incoming({
      tx_hash: "RLUSDHEX1",
      currency: RLUSD_CURRENCY_HEX,
      issuer: RLUSD_MAINNET_ISSUER,
      delivered_amount: "40.5",
      destination_tag: "3002",
    }),
  ];

  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const row = rec.rows.find((r) => r.invoice_id === "INV-RLUSD-HEX");
  assert.equal(row.currency, "RLUSD");
  assert.equal(row.status, "exact_match");
  assert.equal(row.received_amount, "40.5");
  assert.equal(row.expected_issuer, RLUSD_MAINNET_ISSUER);
  assert.equal(row.issuer, RLUSD_MAINNET_ISSUER);
});

test("Mainnet RLUSD ASCII invoice matches 40-hex payment currency with official issuer", () => {
  const invoices = [
    { invoice_id: "INV-MIXED", customer: "Crest", expected_amount: "15", currency: "RLUSD", invoice_hash: computeInvoiceHash("INV-MIXED") },
  ];
  const payments = [
    incoming({
      tx_hash: "RLUSDMIX1",
      currency: RLUSD_CURRENCY_HEX,
      issuer: RLUSD_MAINNET_ISSUER,
      delivered_amount: "15",
      invoice_id: computeInvoiceHash("INV-MIXED"),
    }),
  ];

  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const row = rec.rows.find((r) => r.invoice_id === "INV-MIXED");
  assert.equal(row.status, "exact_match");
  assert.equal(row.received_amount, "15");
});

test("Mainnet RLUSD wrong issuer is excluded from received_amount and marked issuer_mismatch", () => {
  const invoices = [
    { invoice_id: "INV-WRONG", customer: "Delta", expected_amount: "12.75", currency: "RLUSD", destination_tag: "3004" },
  ];
  const payments = [
    incoming({
      tx_hash: "WRONGISS1",
      currency: "RLUSD",
      issuer: WRONG_ISSUER,
      delivered_amount: "12.75",
      destination_tag: "3004",
    }),
  ];

  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const row = rec.rows.find((r) => r.invoice_id === "INV-WRONG");
  assert.equal(row.status, "issuer_mismatch");
  assert.equal(row.received_amount, "0");
  assert.equal(row.delta, "-12.75");
  assert.equal(row.payment_count, 0);
  assert.equal(row.expected_issuer, RLUSD_MAINNET_ISSUER);
  assert.equal(row.issuer, WRONG_ISSUER);
  assert.equal(row.issuer_mismatch_count, 1);
  assert.equal(row.issuer_mismatch_amount, "12.75");
  assert.equal(row.issuer_mismatch_tx_hashes, "WRONGISS1");
  assert.equal(row.issuer_mismatch_payments.length, 1);
  assert.equal(rec.counts.issuer_mismatch, 1);
  assert.equal(rec.totals.issuer_mismatch, 1);
  assert.equal(rec.totals.issuer_mismatch_payments, 1);
  assert.match(row.notes, /issuer_mismatch/);
});

test("Mainnet RLUSD missing issuer is excluded from received_amount and marked issuer_mismatch", () => {
  const invoices = [
    { invoice_id: "INV-NOISS", customer: "Echo", expected_amount: "8", currency: RLUSD_CURRENCY_HEX, destination_tag: "3005" },
  ];
  const payments = [
    incoming({
      tx_hash: "NOISS1",
      currency: "RLUSD",
      issuer: "",
      delivered_amount: "8",
      destination_tag: "3005",
    }),
  ];

  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const row = rec.rows.find((r) => r.invoice_id === "INV-NOISS");
  assert.equal(row.status, "issuer_mismatch");
  assert.equal(row.received_amount, "0");
  assert.equal(row.issuer_mismatch_count, 1);
  assert.equal(row.issuer_mismatch_amount, "8");
  assert.equal(row.issuer_mismatch_tx_hashes, "NOISS1");
  assert.match(row.notes, /missing/);
});

test("Mainnet RLUSD valid payment plus wrong-issuer payment keeps valid amount and records mismatch warning", () => {
  const invoices = [
    { invoice_id: "INV-MIXPAY", customer: "Foxtrot", expected_amount: "20", currency: "RLUSD", destination_tag: "3006" },
  ];
  const payments = [
    incoming({
      tx_hash: "VALID1",
      currency: "RLUSD",
      issuer: RLUSD_MAINNET_ISSUER,
      delivered_amount: "20",
      destination_tag: "3006",
    }),
    incoming({
      tx_hash: "BAD1",
      currency: "RLUSD",
      issuer: WRONG_ISSUER,
      delivered_amount: "20",
      destination_tag: "3006",
    }),
  ];

  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const row = rec.rows.find((r) => r.invoice_id === "INV-MIXPAY");
  assert.equal(row.status, "exact_match");
  assert.equal(row.received_amount, "20");
  assert.equal(row.payment_count, 1);
  assert.equal(row.tx_hashes, "VALID1");
  assert.equal(row.issuer, RLUSD_MAINNET_ISSUER);
  assert.equal(row.issuer_mismatch_count, 1);
  assert.equal(row.issuer_mismatch_amount, "20");
  assert.equal(row.issuer_mismatch_tx_hashes, "BAD1");
  assert.match(row.notes, /issuer_mismatch_warning/);
  assert.equal(rec.counts.exact_match, 1);
  assert.equal(rec.counts.issuer_mismatch, 0);
  assert.equal(rec.totals.issuer_mismatch_payments, 1);
});

test("Testnet RLUSD is not checked against the Mainnet issuer", () => {
  const invoices = [
    { invoice_id: "INV-TESTNET", customer: "Gulf", expected_amount: "25", currency: "RLUSD", destination_tag: "4001" },
  ];
  const payments = [
    incoming({
      tx_hash: "TESTNET1",
      currency: "RLUSD",
      issuer: TESTNET_RLUSD_ISSUER,
      delivered_amount: "25",
      destination_tag: "4001",
    }),
  ];

  const recDefault = reconcilePayments(payments, invoices);
  const recTestnet = reconcilePayments(payments, invoices, { network: "testnet" });
  for (const rec of [recDefault, recTestnet]) {
    const row = rec.rows.find((r) => r.invoice_id === "INV-TESTNET");
    assert.equal(row.status, "exact_match");
    assert.equal(row.received_amount, "25");
    assert.equal(row.expected_issuer, "");
    assert.equal(row.issuer, TESTNET_RLUSD_ISSUER);
    assert.equal(row.issuer_mismatch_count, 0);
    assert.equal(rec.counts.issuer_mismatch, 0);
  }
});

test("explicit invoice issuer is enforced on any network and overrides Mainnet RLUSD default", () => {
  const invoices = [
    {
      invoice_id: "INV-EXPLICIT-RLUSD",
      customer: "Harbor",
      expected_amount: "10",
      currency: "RLUSD",
      destination_tag: "5001",
      issuer: TESTNET_RLUSD_ISSUER,
    },
  ];
  const matching = [
    incoming({
      tx_hash: "EXPLICITOK",
      currency: "RLUSD",
      issuer: TESTNET_RLUSD_ISSUER,
      delivered_amount: "10",
      destination_tag: "5001",
    }),
  ];
  const officialButOverridden = [
    incoming({
      tx_hash: "EXPLICITBAD",
      currency: "RLUSD",
      issuer: RLUSD_MAINNET_ISSUER,
      delivered_amount: "10",
      destination_tag: "5001",
    }),
  ];

  const okMainnet = reconcilePayments(matching, invoices, { network: "mainnet" });
  const okRow = okMainnet.rows.find((r) => r.invoice_id === "INV-EXPLICIT-RLUSD");
  assert.equal(okRow.status, "exact_match");
  assert.equal(okRow.expected_issuer, TESTNET_RLUSD_ISSUER);
  assert.equal(okRow.received_amount, "10");

  const badMainnet = reconcilePayments(officialButOverridden, invoices, { network: "mainnet" });
  const badRow = badMainnet.rows.find((r) => r.invoice_id === "INV-EXPLICIT-RLUSD");
  assert.equal(badRow.status, "issuer_mismatch");
  assert.equal(badRow.received_amount, "0");
  assert.equal(badRow.expected_issuer, TESTNET_RLUSD_ISSUER);
  assert.equal(badRow.issuer_mismatch_count, 1);

  const badTestnet = reconcilePayments(officialButOverridden, invoices, { network: "testnet" });
  const badTestnetRow = badTestnet.rows.find((r) => r.invoice_id === "INV-EXPLICIT-RLUSD");
  assert.equal(badTestnetRow.status, "issuer_mismatch");
  assert.equal(badTestnetRow.received_amount, "0");
});

test("explicit invoice issuer is enforced for non-RLUSD IOUs such as USD", () => {
  const invoices = [
    {
      invoice_id: "INV-USD",
      customer: "Ion",
      expected_amount: "50",
      currency: "USD",
      destination_tag: "6001",
      issuer: USD_ISSUER,
    },
  ];
  const good = [
    incoming({
      tx_hash: "USDOK",
      currency: "USD",
      issuer: USD_ISSUER,
      delivered_amount: "50",
      destination_tag: "6001",
    }),
  ];
  const bad = [
    incoming({
      tx_hash: "USDBAD",
      currency: "USD",
      issuer: WRONG_ISSUER,
      delivered_amount: "50",
      destination_tag: "6001",
    }),
  ];

  const ok = reconcilePayments(good, invoices, { network: "testnet" });
  assert.equal(ok.rows[0].status, "exact_match");
  assert.equal(ok.rows[0].expected_issuer, USD_ISSUER);
  assert.equal(ok.rows[0].received_amount, "50");

  const mismatch = reconcilePayments(bad, invoices, { network: "mainnet" });
  assert.equal(mismatch.rows[0].status, "issuer_mismatch");
  assert.equal(mismatch.rows[0].received_amount, "0");
  assert.equal(mismatch.rows[0].issuer_mismatch_tx_hashes, "USDBAD");
});

test("Mainnet XRP and non-RLUSD currencies without explicit issuer are unaffected", () => {
  const invoices = [
    { invoice_id: "INV-XRP", customer: "Jade", expected_amount: "3", currency: "XRP", destination_tag: "7001" },
    { invoice_id: "INV-USD-OPEN", customer: "Kite", expected_amount: "9", currency: "USD", destination_tag: "7002" },
  ];
  const payments = [
    incoming({
      tx_hash: "XRP1",
      currency: "XRP",
      issuer: "",
      delivered_amount: "3",
      destination_tag: "7001",
    }),
    incoming({
      tx_hash: "USD1",
      currency: "USD",
      issuer: WRONG_ISSUER,
      delivered_amount: "9",
      destination_tag: "7002",
    }),
  ];

  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const xrp = rec.rows.find((r) => r.invoice_id === "INV-XRP");
  const usd = rec.rows.find((r) => r.invoice_id === "INV-USD-OPEN");
  assert.equal(xrp.status, "exact_match");
  assert.equal(xrp.expected_issuer, "");
  assert.equal(xrp.received_amount, "3");
  assert.equal(usd.status, "exact_match");
  assert.equal(usd.expected_issuer, "");
  assert.equal(usd.received_amount, "9");
  assert.equal(rec.counts.issuer_mismatch, 0);
  assert.equal(rec.totals.issuer_mismatch_payments, 0);
});

test("proof-of-payment markdown and CSV surface issuer mismatch details", async () => {
  const invoices = [
    { invoice_id: "INV-REPORT", customer: "Lumen", expected_amount: "11", currency: "RLUSD", destination_tag: "8001" },
  ];
  const payments = [
    incoming({
      tx_hash: "REPORTBADHASH1",
      ledger_index: 42,
      currency: "RLUSD",
      issuer: WRONG_ISSUER,
      delivered_amount: "11",
      destination_tag: "8001",
    }),
  ];
  const rec = reconcilePayments(payments, invoices, { network: "mainnet" });
  const csv = buildReconciliationCsv(rec.rows);
  assert.match(csv, /expected_issuer/);
  assert.match(csv, /issuer_mismatch_count/);
  assert.match(csv, /REPORTBADHASH1/);
  assert.match(csv, new RegExp(RLUSD_MAINNET_ISSUER));

  const md = buildProofOfPaymentMarkdown({
    account: "rMerchant",
    network: "mainnet",
    reconciliation: rec,
  });
  assert.match(md, /Issuer mismatch/);
  assert.match(md, /issuer_mismatch/);
  assert.match(md, new RegExp(RLUSD_MAINNET_ISSUER));
  assert.match(md, /REPORTBADHASH/);
  assert.match(md, /Expected Issuer/);

  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "xrpl-issuer-"));
  const { summaryJson } = await writeReconciliationBundle({
    outDir,
    account: "rMerchant",
    network: "mainnet",
    payments,
    reconciliation: rec,
  });
  const written = JSON.parse(await fs.readFile(path.join(outDir, "summary.json"), "utf8"));
  assert.equal(written.counts.issuer_mismatch, 1);
  assert.equal(written.totals.issuer_mismatch_payments, 1);
  assert.equal(written.rows[0].expected_issuer, RLUSD_MAINNET_ISSUER);
  assert.equal(written.rows[0].issuer_mismatch_count, 1);
  assert.equal(written.rows[0].issuer_mismatch_payments[0].tx_hash, "REPORTBADHASH1");
  assert.equal(written.rows[0].issuer_mismatch_payments[0].issuer, WRONG_ISSUER);
  assert.equal(summaryJson.rows[0].status, "issuer_mismatch");
  await fs.rm(outDir, { recursive: true, force: true });
});
