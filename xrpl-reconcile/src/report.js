// MIT License — Module 1: CSV, JSON, and Markdown proof-of-payment report generators

import fs from "node:fs/promises";
import path from "node:path";
import { toCsv, EXPLORER_TX_BASE, formatUtc, formatEt } from "../../shared/index.js";
import { TRANSACTION_COLUMNS, TRANSACTION_NUMERIC_COLUMNS } from "./exporter.js";
import { RECONCILIATION_COLUMNS, RECONCILIATION_NUMERIC_COLUMNS } from "./matcher.js";

export function buildTransactionsCsv(payments) {
  return toCsv(payments, TRANSACTION_COLUMNS, {
    numericColumns: TRANSACTION_NUMERIC_COLUMNS,
  });
}

export function buildReconciliationCsv(reconciliationRows) {
  return toCsv(reconciliationRows, RECONCILIATION_COLUMNS, {
    numericColumns: RECONCILIATION_NUMERIC_COLUMNS,
  });
}

export function buildProofOfPaymentMarkdown({ account, network, reconciliation, generatedAt = new Date() }) {
  const explorerBase = EXPLORER_TX_BASE[network] || EXPLORER_TX_BASE.testnet;
  const BT = String.fromCharCode(96);
  const lines = [
    "# XRPL Proof-of-Payment & Reconciliation Summary",
    "",
    "- **Account:** " + BT + account + BT,
    "- **Network:** " + BT + network + BT,
    "- **Generated (UTC):** " + formatUtc(generatedAt),
    "- **Generated (ET):** " + formatEt(generatedAt),
    "",
    "## Summary Counts",
    "",
    "| Metric | Count |",
    "|---|---:|",
    "| Total payments exported | " + reconciliation.totals.total_payments_exported + " |",
    "| Incoming successful payments | " + reconciliation.totals.incoming_success_payments + " |",
    "| Outgoing payments | " + reconciliation.totals.outgoing_payments + " |",
    "| Cross-currency or transfer-fee outgoing | " + (reconciliation.totals.cross_currency_or_fee_outgoing || 0) + " |",
    "| Invoices evaluated | " + reconciliation.totals.total_invoices + " |",
    "| Exact match | " + reconciliation.counts.exact_match + " |",
    "| Underpaid | " + reconciliation.counts.underpaid + " |",
    "| Overpaid | " + reconciliation.counts.overpaid + " |",
    "| Missing (unpaid) | " + reconciliation.counts.missing + " |",
    "| Issuer mismatch | " + (reconciliation.counts.issuer_mismatch || 0) + " |",
    "| Clawed back | " + (reconciliation.counts.clawed_back || 0) + " |",
    "| Unmatched incoming payments | " + reconciliation.counts.unmatched_payment + " |",
    "| Issuer mismatch payments | " + (reconciliation.totals.issuer_mismatch_payments || 0) + " |",
    "",
    "## Reconciliation Details & Proof of Payment",
    "",
    "| Status | Invoice ID | Customer | Currency | Expected | Received | Delta | Tag | Issuer | Expected Issuer | Issuer Mismatch | Proof of Payment (Tx Hash & Ledger) | Notes |",
    "|---|---|---|---|---:|---:|---:|---|---|---|---|---|---|",
  ];

  for (const row of reconciliation.rows) {
    const proofLinks = (row.payments || [])
      .map((p) => {
        const receiptType = p.receipt_type || "Payment";
        return "[" + BT + p.tx_hash.slice(0, 12) + "..." + BT + "](" + explorerBase + p.tx_hash + ") (L" + p.ledger_index + ", " + receiptType + ")";
      })
      .join("<br>");
    const mismatchPayments = row.issuer_mismatch_payments || [];
    const mismatchLinks = mismatchPayments
      .map((p) => "[" + BT + String(p.tx_hash || "").slice(0, 12) + "..." + BT + "](" + explorerBase + p.tx_hash + ") (L" + p.ledger_index + ", issuer " + (p.issuer || "missing") + ")")
      .join("<br>");
    const mismatchSummary = mismatchPayments.length
      ? mismatchPayments.length + " payment(s), amount " + (row.issuer_mismatch_amount || "0") + (mismatchLinks ? "<br>" + mismatchLinks : "")
      : "-";
    lines.push(
      "| **" + row.status + "** | " + (row.invoice_id || "-") + " | " + (row.customer || "-") + " | " + row.currency + " | " + row.expected_amount + " | " + row.received_amount + " | " + row.delta + " | " + (row.destination_tag || "-") + " | " + (row.issuer || "-") + " | " + (row.expected_issuer || "-") + " | " + mismatchSummary + " | " + (proofLinks || "-") + " | " + (row.notes || "-") + " |"
    );
  }

  lines.push("");
  return lines.join("\n");
}

export async function writeReconciliationBundle({
  outDir,
  account,
  network,
  payments,
  reconciliation,
  freezeWarnings = [],
  period = payments?.period || null,
  historyTruncated = Boolean(payments?.history_truncated),
  historyTruncatedMessage = payments?.history_truncated_message || "",
}) {
  await fs.mkdir(outDir, { recursive: true });
  const generatedAt = new Date();
  const txCsv = buildTransactionsCsv(payments);
  const recCsv = buildReconciliationCsv(reconciliation.rows);
  const proofMd = buildProofOfPaymentMarkdown({ account, network, reconciliation, generatedAt });
  const summaryJson = {
    account,
    network,
    generated_at_utc: formatUtc(generatedAt),
    generated_at_et: formatEt(generatedAt),
    counts: reconciliation.counts,
    totals: reconciliation.totals,
    freeze_warnings: freezeWarnings.length ? freezeWarnings : (payments.freeze_warnings || []),
    period: period || payments.period || null,
    history_truncated: historyTruncated,
    history_truncated_message: historyTruncated ? historyTruncatedMessage : "",
    rows: reconciliation.rows.map(({ payments: pList, issuer_mismatch_payments: mismatchList, clawbacks: clawbackList, ...rest }) => ({
      ...rest,
      matched_payments: (pList || []).map((p) => ({
        tx_hash: p.tx_hash,
        ledger_index: p.ledger_index,
        timestamp_utc: p.timestamp_utc,
        timestamp_et: p.timestamp_et,
        delivered_amount: p.delivered_amount,
        currency: p.currency,
        issuer: p.issuer,
        destination_tag: p.destination_tag,
        source_tag: p.source_tag,
        invoice_id: p.invoice_id,
        receipt_type: p.receipt_type || "Payment",
        parent_batch_id: p.parent_batch_id || "",
        memo_utf8: p.memo_utf8,
      })),
      issuer_mismatch_payments: (mismatchList || []).map((p) => ({
        tx_hash: p.tx_hash,
        ledger_index: p.ledger_index,
        timestamp_utc: p.timestamp_utc,
        timestamp_et: p.timestamp_et,
        delivered_amount: p.delivered_amount,
        currency: p.currency,
        issuer: p.issuer || "",
        destination_tag: p.destination_tag,
        source_tag: p.source_tag,
        invoice_id: p.invoice_id,
        receipt_type: p.receipt_type || "Payment",
        parent_batch_id: p.parent_batch_id || "",
        memo_utf8: p.memo_utf8,
        reason: "issuer_mismatch",
      })),
      clawbacks: (clawbackList || []).map((c) => ({
        tx_hash: c.tx_hash,
        ledger_index: c.ledger_index,
        delivered_amount: c.delivered_amount,
        currency: c.currency,
        issuer: c.issuer,
        receipt_type: "clawback",
      })),
    })),
  };

  const files = {
    transactionsCsv: path.join(outDir, "transactions.csv"),
    reconciliationCsv: path.join(outDir, "reconciliation.csv"),
    proofMd: path.join(outDir, "proof-of-payment.md"),
    summaryJson: path.join(outDir, "summary.json"),
    freezeWarningsJson: path.join(outDir, "freeze-warnings.json"),
  };

  await Promise.all([
    fs.writeFile(files.transactionsCsv, txCsv, "utf8"),
    fs.writeFile(files.reconciliationCsv, recCsv, "utf8"),
    fs.writeFile(files.proofMd, proofMd, "utf8"),
    fs.writeFile(files.summaryJson, JSON.stringify(summaryJson, null, 2) + "\n", "utf8"),
    fs.writeFile(files.freezeWarningsJson, JSON.stringify(summaryJson.freeze_warnings, null, 2) + "\n", "utf8"),
  ]);

  return { files, summaryJson };
}
