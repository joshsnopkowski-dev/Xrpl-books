import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizePaymentEntry,
  unwrapTxEntry,
  exportAccountPayments,
  reconcilePayments,
  buildTransactionsCsv,
  buildProofOfPaymentMarkdown,
} from "../src/index.js";
import { parseCsv } from "../../shared/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");
const DESTINATION = "rf1BiGeXwwQoi8Z2ueFYTEXSwuJYfV2Jpn";
const SENDER = "rf2c74F1Z2BrvL1dV7WMHYo6Jyaw446Fre";
const TX_HASH = "1AF19BF9717DA0B05A3BFC5007873E7743BA54C0311CCCCC60776AAEAC5C4635";
const FAILED_SENDER = "r4utgvKrC9F3AZjy6uFBW9jNieXQ6HYnnT";
const FAILED_DEST = "rPW7aWy8BuyNPHapx9Dh5Ufq6xBd6B8Bzt";
const FAILED_HASH = "07EBEEFFA2971BF18713378C5DD3BBC0F72EBB82CE5D503FE9CCDBDE7392644A";

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

function fakeExportClient(entries) {
  return {
    async getAllAccountTx() {
      return entries;
    },
    async getAllAccountLines() {
      return { lines: [] };
    },
    async getAllAccountObjects() {
      return { account_objects: [] };
    },
    async request() {
      return {};
    },
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("unwrapTxEntry accepts AccountDelete API v1, v2, and account_tx shapes", async () => {
  const v1 = await loadFixture("accountdelete.v1.json");
  const v2 = await loadFixture("accountdelete.v2.json");
  const accountTx = await loadFixture("accountdelete.account_tx.json");

  const fromV1 = unwrapTxEntry(v1);
  assert.equal(fromV1.tx.TransactionType, "AccountDelete");
  assert.equal(fromV1.meta.TransactionResult, "tesSUCCESS");
  assert.equal(fromV1.meta.delivered_amount, "12665795");
  assert.equal(fromV1.hash, TX_HASH);

  const fromV2 = unwrapTxEntry(v2);
  assert.equal(fromV2.tx.TransactionType, "AccountDelete");
  assert.equal(fromV2.hash, TX_HASH);
  assert.equal(fromV2.tx.DestinationTag, 111100);

  const fromAccountTx = unwrapTxEntry(accountTx.transactions[0]);
  assert.equal(fromAccountTx.tx.TransactionType, "AccountDelete");
  assert.equal(fromAccountTx.meta.delivered_amount, "12665795");
});

test("incoming AccountDelete receipt uses delivered_amount, DestinationTag, and the 2 XRP fee", async () => {
  const entry = await loadFixture("accountdelete.v1.json");
  const row = normalizePaymentEntry(entry, DESTINATION);
  assert.equal(row.receipt_type, "account_delete");
  assert.equal(row.direction, "incoming");
  assert.equal(row.counterparty, SENDER);
  assert.equal(row.account, DESTINATION);
  assert.equal(row.currency, "XRP");
  assert.equal(row.issuer, "");
  assert.equal(row.delivered_amount, "12.665795");
  assert.equal(row.fee_xrp, "2");
  assert.equal(row.destination_tag, "111100");
  assert.equal(row.source_tag, "");
  assert.equal(row.tx_result, "tesSUCCESS");
  assert.equal(row.tx_hash, TX_HASH);
  assert.equal(row.ledger_index, 75728627);
  assert.equal(row.timestamp_utc, "2022-11-13T15:26:51.000Z");
  assert.equal(row.parent_batch_id, "");

  const csv = parseCsv(buildTransactionsCsv([row]));
  assert.equal(csv[0].receipt_type, "account_delete");
  assert.equal(csv[0].delivered_amount, "12.665795");
  assert.equal(csv[0].destination_tag, "111100");
  assert.equal(csv[0].fee_xrp, "2");
});

test("outgoing AccountDelete sweep on the deleted account names Destination and the large fee", async () => {
  const entry = await loadFixture("accountdelete.v1.json");
  const row = normalizePaymentEntry(entry, SENDER);
  assert.equal(row.receipt_type, "account_delete");
  assert.equal(row.direction, "outgoing");
  assert.equal(row.counterparty, DESTINATION);
  assert.equal(row.delivered_amount, "12.665795");
  assert.equal(row.fee_xrp, "2");
  assert.equal(row.destination_tag, "111100");
});

test("AccountDelete API v1 and v2 fixtures normalize to the same receipt", async () => {
  const v1 = await loadFixture("accountdelete.v1.json");
  const v2 = await loadFixture("accountdelete.v2.json");
  const accountTx = await loadFixture("accountdelete.account_tx.json");
  const a = normalizePaymentEntry(v1, DESTINATION);
  const b = normalizePaymentEntry(v2, DESTINATION);
  const c = normalizePaymentEntry(accountTx.transactions[0], DESTINATION);
  for (const row of [a, b, c]) {
    assert.equal(row.receipt_type, "account_delete");
    assert.equal(row.delivered_amount, "12.665795");
    assert.equal(row.destination_tag, "111100");
    assert.equal(row.fee_xrp, "2");
    assert.equal(row.tx_hash, TX_HASH);
    assert.equal(row.direction, "incoming");
  }
});

test("AccountDelete delivered_amount unavailable is flagged like a Payment", async () => {
  const entry = clone(await loadFixture("accountdelete.v1.json"));
  entry.meta.delivered_amount = "unavailable";
  entry.meta.DeliveredAmount = "unavailable";
  const row = normalizePaymentEntry(entry, DESTINATION);
  assert.equal(row.delivered_amount, "UNAVAILABLE");
  assert.equal(row.delivered_unavailable, true);
  assert.equal(row.currency, "XRP");
});

test("AccountDelete falls back to the destination AccountRoot Balance increase when delivered_amount is absent", async () => {
  const entry = clone(await loadFixture("accountdelete.v1.json"));
  delete entry.meta.delivered_amount;
  delete entry.meta.DeliveredAmount;
  const row = normalizePaymentEntry(entry, DESTINATION);
  // Destination Balance 1026818191 -> 1039483986 drops = 12.665795 XRP.
  // Deleted AccountRoot Balance fell by 14.665795 XRP, which includes the 2 XRP fee.
  assert.equal(row.delivered_amount, "12.665795");
  assert.notEqual(row.delivered_amount, "14.665795");
});

test("AccountDelete falls back to deleted AccountRoot previous Balance minus Fee when destination delta is missing", async () => {
  const entry = clone(await loadFixture("accountdelete.v1.json"));
  delete entry.meta.delivered_amount;
  delete entry.meta.DeliveredAmount;
  entry.meta.AffectedNodes = entry.meta.AffectedNodes.filter((wrapper) => {
    const node = wrapper.ModifiedNode || wrapper.CreatedNode || wrapper.DeletedNode;
    return !(node?.LedgerEntryType === "AccountRoot" && (node.FinalFields || node.NewFields || {}).Account === DESTINATION);
  });
  const row = normalizePaymentEntry(entry, DESTINATION);
  // Previous deleted Balance 14665795 drops minus Fee 2000000 drops = 12.665795 XRP.
  assert.equal(row.delivered_amount, "12.665795");
});

test("exportAccountPayments keeps the November 2022 AccountDelete in the ET month and drops it from December", async () => {
  const accountTx = await loadFixture("accountdelete.account_tx.json");
  const client = fakeExportClient(accountTx.transactions);

  const november = await exportAccountPayments({
    account: DESTINATION,
    from: "2022-11-01",
    to: "2022-11-30",
    tz: "America/New_York",
    client,
    annotateFreeze: false,
  });
  assert.equal(november.length, 1);
  assert.equal(november[0].tx_hash, TX_HASH);
  assert.equal(november[0].receipt_type, "account_delete");
  assert.equal(november[0].delivered_amount, "12.665795");

  const december = await exportAccountPayments({
    account: DESTINATION,
    from: "2022-12-01",
    to: "2022-12-31",
    tz: "America/New_York",
    client,
    annotateFreeze: false,
  });
  assert.equal(december.length, 0);
});

test("incoming AccountDelete matches an XRP invoice by destination tag and never a non-XRP invoice", async () => {
  const entry = await loadFixture("accountdelete.v1.json");
  const row = normalizePaymentEntry(entry, DESTINATION);

  const xrp = reconcilePayments(
    [row],
    [{
      invoice_id: "INV-SWEEP",
      customer: "Deleted account",
      expected_amount: "12.665795",
      currency: "XRP",
      destination_tag: "111100",
    }],
    { network: "mainnet" }
  );
  assert.equal(xrp.rows[0].status, "exact_match");
  assert.equal(xrp.rows[0].received_amount, "12.665795");
  assert.equal(xrp.rows[0].tx_hashes, TX_HASH);
  assert.equal(xrp.totals.incoming_success_payments, 1);

  const md = buildProofOfPaymentMarkdown({
    account: DESTINATION,
    network: "mainnet",
    reconciliation: xrp,
  });
  assert.match(md, /account_delete/);
  assert.match(md, /1AF19BF9717D/);
  assert.match(md, /exact_match/);

  const rlusd = reconcilePayments(
    [row],
    [{
      invoice_id: "INV-RLUSD",
      customer: "Deleted account",
      expected_amount: "12.665795",
      currency: "RLUSD",
      destination_tag: "111100",
    }],
    { network: "mainnet" }
  );
  assert.equal(rlusd.counts.missing, 1);
  assert.equal(rlusd.counts.unmatched_payment, 1);
  assert.equal(rlusd.rows.find((r) => r.invoice_id === "INV-RLUSD").received_amount, "0");
  assert.match(rlusd.rows.find((r) => r.record_type === "unmatched_payment").notes, /currency_mismatch/);
});

test("failed AccountDelete is exported with delivered 0 only when includeFailed is true", async () => {
  const entry = await loadFixture("accountdelete_failed.v1.json");
  const incoming = normalizePaymentEntry(entry, FAILED_DEST);
  assert.equal(incoming.receipt_type, "account_delete");
  assert.equal(incoming.direction, "incoming");
  assert.equal(incoming.counterparty, FAILED_SENDER);
  assert.equal(incoming.tx_result, "tecHAS_OBLIGATIONS");
  assert.equal(incoming.delivered_amount, "0");
  assert.equal(incoming.currency, "XRP");
  assert.equal(incoming.fee_xrp, "0.2");
  assert.equal(incoming.tx_hash, FAILED_HASH);

  const outgoing = normalizePaymentEntry(entry, FAILED_SENDER);
  assert.equal(outgoing.direction, "outgoing");
  assert.equal(outgoing.counterparty, FAILED_DEST);
  assert.equal(outgoing.delivered_amount, "0");

  const client = fakeExportClient([entry]);
  const included = await exportAccountPayments({
    account: FAILED_DEST,
    client,
    annotateFreeze: false,
    includeFailed: true,
  });
  assert.equal(included.length, 1);
  assert.equal(included[0].tx_result, "tecHAS_OBLIGATIONS");
  assert.equal(included[0].delivered_amount, "0");

  const excluded = await exportAccountPayments({
    account: FAILED_DEST,
    client,
    annotateFreeze: false,
    includeFailed: false,
  });
  assert.equal(excluded.length, 0);

  const rec = reconcilePayments(
    included,
    [{
      invoice_id: "INV-FAIL",
      customer: "X",
      expected_amount: "1",
      currency: "XRP",
      destination_tag: "",
    }],
    { network: "mainnet" }
  );
  assert.equal(rec.totals.incoming_success_payments, 0);
  assert.equal(rec.counts.missing, 1);
});
