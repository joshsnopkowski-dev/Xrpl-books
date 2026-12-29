import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizePaymentEntry,
  reconcilePayments,
  annotateFreezeState,
  TRANSACTION_COLUMNS,
} from "../src/index.js";
import {
  issuerCapabilities,
  trustLineFreezeState,
  rippleStateFreezeState,
} from "../../shared/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

test("TRANSACTION_COLUMNS include freeze and clawback fields", () => {
  for (const col of ["frozen", "freeze_type", "clawback_enabled"]) {
    assert.ok(TRANSACTION_COLUMNS.includes(col), "missing " + col);
  }
});

test("live Mainnet USDC Clawback is a negative holder adjustment", async () => {
  const entry = await loadFixture("clawback_usdc.v1.json");
  const holder = "raRUXZwixMyUF6a5j9m7CS5jk3NBVpZwDM";
  const row = normalizePaymentEntry(entry, holder);
  assert.equal(row.receipt_type, "clawback");
  assert.equal(row.direction, "outgoing");
  assert.equal(row.counterparty, "rMKoqwSwjSYoqZCFnWUStvPkLSn6giPWXE");
  assert.equal(row.issuer, "rMKoqwSwjSYoqZCFnWUStvPkLSn6giPWXE");
  assert.equal(row.currency, "USDC");
  assert.equal(row.delivered_amount, "-10");
  assert.equal(row.tx_hash, "4908DAE654876863B214D8E1A21BA7661EA20222497920A367F22F5060EB140E");
});

test("live Mainnet MPT Clawback uses Holder and a negative amount", async () => {
  const entry = await loadFixture("clawback_mpt.v1.json");
  const holder = "rDvuE3MJoh7FtiWvF3qTYCgFQmtXkiuVE2";
  const row = normalizePaymentEntry(entry, holder);
  assert.equal(row.receipt_type, "clawback");
  assert.equal(row.direction, "outgoing");
  assert.equal(row.issuer, "rwA8orrVtNPuBykRvQdDJzRDQbe7CuxCiR");
  assert.match(row.currency, /^MPT:064E27366D15D1F5614B4D4E3183F835BCD62E7F6FD9FFD8$/);
  assert.equal(row.delivered_amount, "-19193857934990");
});

test("synthetic AMMClawback fixture follows the documented metadata shape", async () => {
  const entry = await loadFixture("ammclawback.synthetic.json");
  assert.match(entry._fixture_note, /SYNTHETIC/);
  assert.match(entry._fixture_note, /xrpl.org/);
  const row = normalizePaymentEntry(entry, "rHolderAMMClawback111111111111111");
  assert.equal(row.receipt_type, "clawback");
  assert.equal(row.delivered_amount, "-25");
  assert.equal(row.currency, "USD");
});

test("clawback nets against a matched invoice and keeps the original payment row", () => {
  const payments = [
    {
      tx_hash: "PAY1",
      ledger_index: 10,
      direction: "incoming",
      tx_result: "tesSUCCESS",
      currency: "USDC",
      issuer: "rIssuer",
      delivered_amount: "10",
      destination_tag: "42",
      invoice_id: "",
      receipt_type: "Payment",
    },
    {
      tx_hash: "CLAW1",
      ledger_index: 11,
      direction: "outgoing",
      tx_result: "tesSUCCESS",
      currency: "USDC",
      issuer: "rIssuer",
      delivered_amount: "-10",
      receipt_type: "clawback",
    },
  ];
  const rec = reconcilePayments(payments, [
    { invoice_id: "INV-CLAW", customer: "Holder", expected_amount: "10", currency: "USDC", destination_tag: "42", issuer: "rIssuer" },
  ]);
  const row = rec.rows.find((r) => r.invoice_id === "INV-CLAW");
  assert.equal(row.status, "clawed_back");
  assert.notEqual(row.status, "exact_match");
  assert.equal(row.received_amount, "0");
  assert.equal(row.tx_hashes, "PAY1");
  assert.equal(row.payments[0].tx_hash, "PAY1");
  assert.equal(row.clawback_tx_hashes, "CLAW1");
  assert.equal(rec.counts.clawed_back, 1);
  assert.equal(rec.counts.exact_match, 0);
});

test("live Mainnet RLUSD issuer flags and deep-freeze line decode correctly", async () => {
  const info = await loadFixture("rlusd_issuer_account_info.json");
  const lines = await loadFixture("rlusd_frozen_holder_lines.json");
  const caps = issuerCapabilities(info);
  assert.equal(caps.clawback_enabled, true);
  assert.equal(caps.global_freeze, false);
  const state = trustLineFreezeState(lines.lines[0], caps);
  assert.equal(state.frozen, true);
  assert.match(state.freeze_type, /deep_freeze/);
  assert.equal(state.clawback_enabled, true);
});

test("annotateFreezeState stamps frozen RLUSD rows from live fixtures", async () => {
  const info = await loadFixture("rlusd_issuer_account_info.json");
  const lines = await loadFixture("rlusd_frozen_holder_lines.json");
  const client = {
    async request(method) {
      if (method === "account_info") return info;
      throw new Error("unexpected " + method);
    },
    async getAllAccountLines() {
      return lines;
    },
    async getAllAccountObjects() {
      return { account_objects: [] };
    },
  };
  const rows = [
    {
      currency: "RLUSD",
      currency_raw: "524C555344000000000000000000000000000000",
      issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
    },
  ];
  const annotated = await annotateFreezeState({
    account: "rnXyVQzgxZe7TR1EPzTkGj2jxH4LMJYh66",
    rows,
    client,
  });
  assert.equal(annotated.rows[0].frozen, "true");
  assert.match(annotated.rows[0].freeze_type, /deep_freeze/);
  assert.equal(annotated.rows[0].clawback_enabled, "true");
  assert.ok(annotated.freeze_warnings.some((w) => w.kind === "frozen_trust_line"));
});

test("RippleState deep-freeze flags from the live RLUSD object are recognized", async () => {
  const state = JSON.parse(
    await fs.readFile(
      path.resolve(import.meta.dirname, "../../xrpl-compliance-export/test/fixtures/rlusd_deep_freeze_state.json"),
      "utf8"
    )
  );
  const freeze = rippleStateFreezeState(state, "rnXyVQzgxZe7TR1EPzTkGj2jxH4LMJYh66", {
    clawback_enabled: true,
    global_freeze: false,
  });
  assert.equal(freeze.frozen, true);
  assert.match(freeze.freeze_type, /lsfHighFreeze/);
  assert.match(freeze.freeze_type, /lsfHighDeepFreeze/);
});
