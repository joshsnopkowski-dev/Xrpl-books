// MIT License — Module 1: Invoice-to-XRPL payment reconciliation engine

import crypto from "node:crypto";
import {
  decodeCurrencyCode,
  parseDecimal,
  formatDecimal,
  addDecimal,
  subtractDecimal,
  compareDecimal,
  absDecimal,
} from "../../shared/index.js";

const ZERO = parseDecimal("0");

/** Official Ripple RLUSD issuer on XRPL Mainnet. */
export const RLUSD_MAINNET_ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

function amountDecimal(val, txHash) {
  try {
    return parseDecimal(val ?? "0");
  } catch {
    const suffix = txHash ? " in transaction " + txHash : "";
    throw new Error("Invalid decimal amount: " + val + suffix);
  }
}

/**
 * Normalize an XRPL currency code so ASCII "RLUSD" and the 40-char hex
 * form "524C555344000000000000000000000000000000" both become "RLUSD".
 */
export function normalizeCurrency(code) {
  const decoded = decodeCurrencyCode(String(code ?? "").trim());
  return decoded ? decoded.toUpperCase() : "";
}

function normalizeIssuer(value) {
  return String(value ?? "").trim();
}

function uniqueIssuers(payments) {
  const seen = [];
  for (const p of payments) {
    const issuer = normalizeIssuer(p.issuer);
    if (issuer && !seen.includes(issuer)) seen.push(issuer);
  }
  return seen.join("; ");
}

function resolveExpectedIssuer(rawIssuer, currency, network) {
  const explicit = normalizeIssuer(rawIssuer);
  if (explicit) return explicit;
  if (currency === "RLUSD" && network === "mainnet") return RLUSD_MAINNET_ISSUER;
  return "";
}

function issuerFieldsForRow({ expected_issuer, validPayments, mismatchPayments }) {
  const mismatchTotal = mismatchPayments.reduce(
    (acc, p) => addDecimal(acc, amountDecimal(p.delivered_amount, p.tx_hash)),
    ZERO
  );
  return {
    expected_issuer,
    issuer: uniqueIssuers(validPayments) || uniqueIssuers(mismatchPayments),
    issuer_mismatch_count: mismatchPayments.length,
    issuer_mismatch_amount: formatDecimal(mismatchTotal),
    issuer_mismatch_tx_hashes: mismatchPayments.map((p) => p.tx_hash).join("; "),
    issuer_mismatch_payments: mismatchPayments,
  };
}

export function computeInvoiceHash(invoiceId) {
  return crypto.createHash("sha256").update(String(invoiceId), "utf8").digest("hex").toUpperCase();
}

export const RECONCILIATION_COLUMNS = [
  "record_type",
  "status",
  "invoice_id",
  "customer",
  "due_date",
  "currency",
  "expected_amount",
  "received_amount",
  "delta",
  "destination_tag",
  "invoice_hash",
  "payment_count",
  "tx_hashes",
  "ledger_indices",
  "expected_issuer",
  "issuer",
  "issuer_mismatch_count",
  "issuer_mismatch_amount",
  "issuer_mismatch_tx_hashes",
  "notes",
];

export const RECONCILIATION_NUMERIC_COLUMNS = new Set([
  "expected_amount",
  "received_amount",
  "delta",
  "destination_tag",
  "payment_count",
  "issuer_mismatch_count",
  "issuer_mismatch_amount",
]);

export function reconcilePayments(payments, invoices, options = {}) {
  const network = String(options.network || "testnet").trim().toLowerCase();
  const invByHash = new Map();
  const invByTag = new Map();

  const normalizedInvoices = invoices.map((raw) => {
    const invoice_id = String(raw.invoice_id || "").trim();
    const customer = String(raw.customer || "").trim();
    const expected_amount = String(raw.expected_amount || "0").trim();
    const currency = normalizeCurrency(raw.currency || "XRP") || "XRP";
    const destination_tag = String(raw.destination_tag ?? "").trim();
    const explicitHash = String(raw.invoice_hash || "").trim().toUpperCase();
    const computedHash = invoice_id ? computeInvoiceHash(invoice_id) : "";
    const due_date = String(raw.due_date || "").trim();
    const expected_issuer = resolveExpectedIssuer(raw.issuer, currency, network);

    const inv = {
      invoice_id,
      customer,
      expected_amount,
      expected_decimal: amountDecimal(expected_amount),
      currency,
      destination_tag,
      invoice_hash: explicitHash || computedHash,
      due_date,
      expected_issuer,
      matched_payments: [],
      issuer_mismatch_payments: [],
    };

    if (explicitHash) invByHash.set(explicitHash, inv);
    if (computedHash && !invByHash.has(computedHash)) invByHash.set(computedHash, inv);
    if (destination_tag !== "") {
      if (!invByTag.has(destination_tag)) invByTag.set(destination_tag, []);
      invByTag.get(destination_tag).push(inv);
    }
    return inv;
  });

  const unmatchedPayments = [];
  const incomingPayments = payments.filter((p) => {
    const receiptType = p.receipt_type || "Payment";
    // EscrowCancel is a refund to the original sender, not invoice income.
    if (receiptType === "EscrowCancel" || receiptType === "EscrowCreate") return false;
    if (receiptType === "clawback") return false;
    // account_delete is incoming XRP and matches invoices the same way a Payment does.
    return p.direction === "incoming" && p.tx_result === "tesSUCCESS" && !p.delivered_unavailable;
  });
  const clawbacks = payments.filter(
    (p) => p.receipt_type === "clawback" && p.tx_result === "tesSUCCESS" && p.direction === "outgoing"
  );

  for (const p of incomingPayments) {
    const pCurr = normalizeCurrency(p.currency);
    const pInvId = String(p.invoice_id || "").toUpperCase();
    const pTag = String(p.destination_tag ?? "").trim();

    let matchedInv = null;
    let mismatchReason = "";

    if (pInvId) {
      const candidate = invByHash.get(pInvId);
      if (candidate) {
        if (candidate.currency === pCurr) {
          matchedInv = candidate;
        } else {
          mismatchReason = "currency_mismatch (expected " + candidate.currency + ", got " + pCurr + ")";
        }
      } else {
        mismatchReason = "unknown_invoice_id (" + pInvId + ")";
      }
    }

    if (!matchedInv && pTag !== "") {
      const candidates = invByTag.get(pTag) || [];
      if (candidates.length > 0) {
        const currMatch = candidates.find((c) => c.currency === pCurr);
        if (currMatch) {
          matchedInv = currMatch;
          mismatchReason = "";
        } else {
          mismatchReason = "currency_mismatch (expected " + candidates[0].currency + ", got " + pCurr + ")";
        }
      } else if (!mismatchReason) {
        mismatchReason = "unknown_destination_tag (" + pTag + ")";
      }
    }

    if (!matchedInv) {
      if (!mismatchReason) mismatchReason = "missing_tag_and_invoice_id";
      unmatchedPayments.push({ payment: p, reason: mismatchReason });
    } else if (matchedInv.expected_issuer) {
      const pIssuer = normalizeIssuer(p.issuer);
      if (pIssuer !== matchedInv.expected_issuer) {
        matchedInv.issuer_mismatch_payments.push(p);
      } else {
        matchedInv.matched_payments.push(p);
      }
    } else {
      matchedInv.matched_payments.push(p);
    }
  }

  const rows = [];
  const counts = {
    exact_match: 0,
    underpaid: 0,
    overpaid: 0,
    missing: 0,
    unmatched_payment: 0,
    issuer_mismatch: 0,
    clawed_back: 0,
  };

  let issuerMismatchPaymentTotal = 0;

  for (const inv of normalizedInvoices) {
    const pCount = inv.matched_payments.length;
    const mismatchCount = inv.issuer_mismatch_payments.length;
    issuerMismatchPaymentTotal += mismatchCount;
    const grossDecimal = inv.matched_payments.reduce(
      (acc, p) => addDecimal(acc, amountDecimal(p.delivered_amount, p.tx_hash)),
      ZERO
    );
    const minLedger = inv.matched_payments.reduce((min, p) => {
      const n = Number(p.ledger_index || 0);
      return min === null || n < min ? n : min;
    }, null);
    const matchedClawbacks = [];
    if (pCount > 0) {
      for (const c of clawbacks) {
        if (normalizeCurrency(c.currency) !== inv.currency) continue;
        const cIssuer = normalizeIssuer(c.issuer);
        if (inv.expected_issuer && cIssuer && cIssuer !== inv.expected_issuer) continue;
        if (minLedger !== null && Number(c.ledger_index || 0) < minLedger) continue;
        matchedClawbacks.push(c);
      }
    }
    const clawbackDecimal = matchedClawbacks.reduce(
      (acc, c) => addDecimal(acc, absDecimal(amountDecimal(c.delivered_amount || "0", c.tx_hash))),
      ZERO
    );
    const receivedDecimal = subtractDecimal(grossDecimal, clawbackDecimal);
    const deltaDecimal = subtractDecimal(receivedDecimal, inv.expected_decimal);

    let status;
    const notes = [];
    if (pCount === 0 && mismatchCount > 0) {
      status = "issuer_mismatch";
      const observed = uniqueIssuers(inv.issuer_mismatch_payments) || "(missing)";
      notes.push(
        "issuer_mismatch (expected " + inv.expected_issuer + ", got " + observed + ")"
      );
    } else if (pCount === 0) {
      status = "missing";
      notes.push("no_matching_payment");
    } else if (matchedClawbacks.length > 0) {
      status = "clawed_back";
      notes.push("clawback_netted (" + matchedClawbacks.length + ")");
      notes.push("gross_received_" + formatDecimal(grossDecimal) + "_" + inv.currency);
    } else if (compareDecimal(deltaDecimal, ZERO) === 0) {
      status = "exact_match";
    } else if (compareDecimal(deltaDecimal, ZERO) < 0) {
      status = "underpaid";
      notes.push("short_by_" + formatDecimal(absDecimal(deltaDecimal)) + "_" + inv.currency);
    } else {
      status = "overpaid";
      notes.push("over_by_" + formatDecimal(deltaDecimal) + "_" + inv.currency);
    }

    if (pCount > 1) {
      notes.push("multiple_payments (" + pCount + ")");
      const exactDupes = inv.matched_payments.filter(
        (p) => compareDecimal(amountDecimal(p.delivered_amount, p.tx_hash), inv.expected_decimal) === 0
      );
      if (exactDupes.length > 1) {
        notes.push("duplicate_payment_warning");
      }
    }

    if (mismatchCount > 0 && pCount > 0) {
      notes.push("issuer_mismatch_warning (" + mismatchCount + ")");
    }

    counts[status]++;
    rows.push({
      record_type: "invoice",
      status,
      invoice_id: inv.invoice_id,
      customer: inv.customer,
      due_date: inv.due_date,
      currency: inv.currency,
      expected_amount: inv.expected_amount,
      received_amount: formatDecimal(receivedDecimal),
      delta: formatDecimal(deltaDecimal),
      destination_tag: inv.destination_tag,
      invoice_hash: inv.invoice_hash,
      payment_count: pCount,
      tx_hashes: inv.matched_payments.map((p) => p.tx_hash).join("; "),
      ledger_indices: inv.matched_payments.map((p) => p.ledger_index).join("; "),
      notes: notes.join("; "),
      payments: inv.matched_payments,
      clawbacks: matchedClawbacks,
      clawback_amount: formatDecimal(clawbackDecimal),
      clawback_tx_hashes: matchedClawbacks.map((c) => c.tx_hash).join("; "),
      ...issuerFieldsForRow({
        expected_issuer: inv.expected_issuer,
        validPayments: inv.matched_payments,
        mismatchPayments: inv.issuer_mismatch_payments,
      }),
    });
  }

  for (const { payment: p, reason } of unmatchedPayments) {
    counts.unmatched_payment++;
    rows.push({
      record_type: "unmatched_payment",
      status: "unmatched_payment",
      invoice_id: "",
      customer: p.counterparty,
      due_date: "",
      currency: p.currency,
      expected_amount: "0",
      received_amount: formatDecimal(amountDecimal(p.delivered_amount, p.tx_hash)),
      delta: formatDecimal(amountDecimal(p.delivered_amount, p.tx_hash)),
      destination_tag: p.destination_tag,
      invoice_hash: p.invoice_id,
      payment_count: 1,
      tx_hashes: p.tx_hash,
      ledger_indices: String(p.ledger_index),
      notes: reason,
      payments: [p],
      expected_issuer: "",
      issuer: normalizeIssuer(p.issuer),
      issuer_mismatch_count: 0,
      issuer_mismatch_amount: "0",
      issuer_mismatch_tx_hashes: "",
      issuer_mismatch_payments: [],
      clawbacks: [],
      clawback_amount: "0",
      clawback_tx_hashes: "",
    });
  }

  return {
    rows,
    counts,
    totals: {
      total_payments_exported: payments.length,
      incoming_success_payments: incomingPayments.length,
      outgoing_payments: payments.filter((p) => p.direction === "outgoing").length,
      total_invoices: normalizedInvoices.length,
      unmatched_payments: unmatchedPayments.length,
      issuer_mismatch: counts.issuer_mismatch,
      issuer_mismatch_payments: issuerMismatchPaymentTotal,
      clawed_back: counts.clawed_back,
      clawbacks: clawbacks.length,
      cross_currency_or_fee_outgoing: payments.filter((p) => {
        if (p.direction !== "outgoing" && p.direction !== "self") return false;
        if (p.tx_result !== "tesSUCCESS") return false;
        if (!p.source_amount || p.source_amount === "UNAVAILABLE") return false;
        const sourceCur = String(p.source_currency || "");
        const deliveredCur = String(p.currency || "");
        if (sourceCur && deliveredCur && sourceCur !== deliveredCur) return true;
        if (String(p.source_issuer || "") !== String(p.issuer || "")) return true;
        try {
          return compareDecimal(p.source_amount, p.delivered_amount || "0") !== 0;
        } catch {
          return false;
        }
      }).length,
    },
  };
}
