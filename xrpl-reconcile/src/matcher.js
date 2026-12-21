// MIT License — Module 1: Invoice-to-XRPL payment reconciliation engine

import crypto from "node:crypto";

const SCALE = 1_000_000_000n;

function decimalToScaled(val) {
  const s = String(val ?? "0").trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) {
    throw new Error("Invalid decimal amount: " + val);
  }
  const neg = s.startsWith("-");
  const [w, f = ""] = (neg ? s.slice(1) : s).split(".");
  const fracPadded = (f + "000000000").slice(0, 9);
  const abs = BigInt(w) * SCALE + BigInt(fracPadded);
  return neg ? -abs : abs;
}

function scaledToDecimal(scaled) {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const w = abs / SCALE;
  const f = abs % SCALE;
  if (f === 0n) return (neg ? "-" : "") + w.toString();
  const fracStr = f.toString().padStart(9, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + w.toString() + "." + fracStr;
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
  "notes",
];

export const RECONCILIATION_NUMERIC_COLUMNS = new Set([
  "expected_amount",
  "received_amount",
  "delta",
  "destination_tag",
  "payment_count",
]);

export function reconcilePayments(payments, invoices) {
  const invByHash = new Map();
  const invByTag = new Map();

  const normalizedInvoices = invoices.map((raw) => {
    const invoice_id = String(raw.invoice_id || "").trim();
    const customer = String(raw.customer || "").trim();
    const expected_amount = String(raw.expected_amount || "0").trim();
    const currency = String(raw.currency || "XRP").trim().toUpperCase();
    const destination_tag = String(raw.destination_tag ?? "").trim();
    const explicitHash = String(raw.invoice_hash || "").trim().toUpperCase();
    const computedHash = invoice_id ? computeInvoiceHash(invoice_id) : "";
    const due_date = String(raw.due_date || "").trim();

    const inv = {
      invoice_id,
      customer,
      expected_amount,
      expected_scaled: decimalToScaled(expected_amount),
      currency,
      destination_tag,
      invoice_hash: explicitHash || computedHash,
      due_date,
      matched_payments: [],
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
  const incomingPayments = payments.filter(
    (p) => p.direction === "incoming" && p.tx_result === "tesSUCCESS" && !p.delivered_unavailable
  );

  for (const p of incomingPayments) {
    const pCurr = String(p.currency || "").toUpperCase();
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
  };

  for (const inv of normalizedInvoices) {
    const pCount = inv.matched_payments.length;
    const receivedScaled = inv.matched_payments.reduce(
      (acc, p) => acc + decimalToScaled(p.delivered_amount),
      0n
    );
    const deltaScaled = receivedScaled - inv.expected_scaled;

    let status;
    const notes = [];
    if (pCount === 0) {
      status = "missing";
      notes.push("no_matching_payment");
    } else if (deltaScaled === 0n) {
      status = "exact_match";
    } else if (deltaScaled < 0n) {
      status = "underpaid";
      notes.push("short_by_" + scaledToDecimal(-deltaScaled) + "_" + inv.currency);
    } else {
      status = "overpaid";
      notes.push("over_by_" + scaledToDecimal(deltaScaled) + "_" + inv.currency);
    }

    if (pCount > 1) {
      notes.push("multiple_payments (" + pCount + ")");
      const exactDupes = inv.matched_payments.filter(
        (p) => decimalToScaled(p.delivered_amount) === inv.expected_scaled
      );
      if (exactDupes.length > 1) {
        notes.push("duplicate_payment_warning");
      }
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
      received_amount: scaledToDecimal(receivedScaled),
      delta: scaledToDecimal(deltaScaled),
      destination_tag: inv.destination_tag,
      invoice_hash: inv.invoice_hash,
      payment_count: pCount,
      tx_hashes: inv.matched_payments.map((p) => p.tx_hash).join("; "),
      ledger_indices: inv.matched_payments.map((p) => p.ledger_index).join("; "),
      notes: notes.join("; "),
      payments: inv.matched_payments,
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
      received_amount: p.delivered_amount,
      delta: p.delivered_amount,
      destination_tag: p.destination_tag,
      invoice_hash: p.invoice_id,
      payment_count: 1,
      tx_hashes: p.tx_hash,
      ledger_indices: String(p.ledger_index),
      notes: reason,
      payments: [p],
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
    },
  };
}
