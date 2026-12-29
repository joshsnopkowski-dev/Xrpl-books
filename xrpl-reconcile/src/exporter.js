// MIT License — Module 1: XRPL receipt exporter with Payment, CheckCash, Escrow, and PayChannel support

import {
  XrplRpcClient,
  formatUtc,
  formatEt,
  rippleTimeToDate,
  decodeMemos,
  dropsToXrpString,
  extractDeliveredAmount,
  parseAmount,
} from "../../shared/index.js";

export const TRANSACTION_COLUMNS = [
  "tx_hash",
  "ledger_index",
  "timestamp_utc",
  "timestamp_et",
  "direction",
  "account",
  "counterparty",
  "receipt_type",
  "currency",
  "issuer",
  "delivered_amount",
  "fee_xrp",
  "tx_result",
  "destination_tag",
  "source_tag",
  "invoice_id",
  "parent_batch_id",
  "memo_utf8",
  "memo_hex",
];

export const TRANSACTION_NUMERIC_COLUMNS = new Set([
  "ledger_index",
  "delivered_amount",
  "fee_xrp",
  "destination_tag",
  "source_tag",
]);

const RECEIPT_TYPES = new Set([
  "Payment",
  "CheckCash",
  "EscrowFinish",
  "EscrowCancel",
  "PaymentChannelClaim",
]);

/**
 * Normalize account_tx (`meta`/`tx`), API v2 (`tx_json`), and expanded ledger
 * rows (`metaData`, transaction fields at the top level) into one shape.
 */
export function unwrapTxEntry(entry) {
  if (!entry || typeof entry !== "object") {
    return { tx: null, meta: {}, hash: "", ledgerIndex: "", date: null };
  }
  const nested = entry.tx_json || entry.tx;
  const tx = nested && typeof nested === "object" ? nested : entry;
  const meta = entry.meta || entry.metaData || tx.meta || tx.metaData || {};
  return {
    tx,
    meta,
    hash: entry.hash || tx.hash || "",
    ledgerIndex: entry.ledger_index ?? tx.ledger_index ?? tx.inLedger ?? entry.inLedger ?? "",
    date: tx.date ?? entry.date ?? null,
  };
}

function findLedgerNode(meta, entryType, kinds = ["DeletedNode", "ModifiedNode", "CreatedNode"]) {
  const nodes = Array.isArray(meta?.AffectedNodes) ? meta.AffectedNodes : [];
  for (const kind of kinds) {
    for (const wrapper of nodes) {
      const node = wrapper?.[kind];
      if (node && node.LedgerEntryType === entryType) {
        return { kind, node, fields: node.FinalFields || node.NewFields || {} };
      }
    }
  }
  return null;
}

function tagString(value) {
  return value !== undefined && value !== null && value !== "" ? String(value) : "";
}

function invoiceIdString(value) {
  return value ? String(value).toUpperCase() : "";
}

function directionFor(targetAccount, sender, destination) {
  if (sender === targetAccount && destination === targetAccount) {
    return { direction: "self", counterparty: targetAccount };
  }
  if (destination === targetAccount) {
    return { direction: "incoming", counterparty: sender || "" };
  }
  if (sender === targetAccount) {
    return { direction: "outgoing", counterparty: destination || "" };
  }
  return { direction: "other", counterparty: "" };
}

function deliveredFromParsed(parsed, { unavailable = false, failed = false } = {}) {
  if (failed) {
    return {
      currency: parsed.currency,
      currency_raw: parsed.currency_raw,
      issuer: parsed.issuer,
      delivered_amount: "0",
      delivered_unavailable: false,
    };
  }
  if (unavailable) {
    return {
      currency: parsed.currency || "",
      currency_raw: parsed.currency_raw || "",
      issuer: parsed.issuer || "",
      delivered_amount: "UNAVAILABLE",
      delivered_unavailable: true,
    };
  }
  return {
    currency: parsed.currency,
    currency_raw: parsed.currency_raw,
    issuer: parsed.issuer,
    delivered_amount: parsed.value,
    delivered_unavailable: false,
  };
}

function baseRow({
  hash,
  ledgerIndex,
  dateObj,
  targetAccount,
  direction,
  counterparty,
  receiptType,
  delivered,
  tx,
  meta,
  destinationTag,
  sourceTag,
  invoiceId,
  memos,
}) {
  return {
    tx_hash: hash,
    ledger_index: ledgerIndex === "" ? "" : Number(ledgerIndex),
    timestamp_utc: formatUtc(dateObj),
    timestamp_et: formatEt(dateObj),
    timestamp_ms: dateObj ? dateObj.getTime() : null,
    direction,
    account: targetAccount,
    counterparty,
    receipt_type: receiptType,
    currency: delivered.currency,
    currency_raw: delivered.currency_raw,
    issuer: delivered.issuer,
    delivered_amount: delivered.delivered_amount,
    delivered_unavailable: Boolean(delivered.delivered_unavailable),
    fee_xrp: tx.Fee ? dropsToXrpString(tx.Fee) : "0",
    tx_result: meta.TransactionResult || "",
    destination_tag: destinationTag,
    source_tag: sourceTag,
    invoice_id: invoiceId,
    parent_batch_id: meta.ParentBatchID ? String(meta.ParentBatchID).toUpperCase() : "",
    memo_utf8: memos.memo_utf8,
    memo_hex: memos.memo_hex,
  };
}

function normalizePaymentReceipt(tx, meta, targetAccount, common) {
  const src = tx.Account || "";
  const dst = tx.Destination || "";
  const { direction, counterparty } = directionFor(targetAccount, src, dst);
  const extracted = extractDeliveredAmount(tx, meta);
  const delivered = deliveredFromParsed(extracted, { unavailable: Boolean(extracted.unavailable) });
  if (extracted.unavailable) {
    delivered.delivered_amount = "UNAVAILABLE";
    delivered.delivered_unavailable = true;
  } else {
    delivered.delivered_amount = extracted.value;
  }
  return baseRow({
    ...common,
    targetAccount,
    direction,
    counterparty,
    receiptType: "Payment",
    delivered,
    tx,
    meta,
    destinationTag: tagString(tx.DestinationTag),
    sourceTag: tagString(tx.SourceTag),
    invoiceId: invoiceIdString(tx.InvoiceID),
  });
}

function normalizeCheckCashReceipt(tx, meta, targetAccount, common) {
  const check = findLedgerNode(meta, "Check", ["DeletedNode"]);
  const fields = check?.fields || {};
  const sender = fields.Account || "";
  const destination = fields.Destination || tx.Account || "";
  const { direction, counterparty } = directionFor(targetAccount, sender, destination);
  const failed = meta.TransactionResult && meta.TransactionResult !== "tesSUCCESS";
  const rawDelivered = meta.delivered_amount ?? meta.DeliveredAmount;
  let delivered;
  if (failed) {
    delivered = deliveredFromParsed(parseAmount(rawDelivered ?? tx.Amount ?? null), { failed: true });
  } else if (rawDelivered === undefined || rawDelivered === null || rawDelivered === "unavailable") {
    delivered = deliveredFromParsed(parseAmount(null), { unavailable: true });
  } else {
    delivered = deliveredFromParsed(parseAmount(rawDelivered));
  }
  return baseRow({
    ...common,
    targetAccount,
    direction,
    counterparty,
    receiptType: "CheckCash",
    delivered,
    tx,
    meta,
    destinationTag: tagString(fields.DestinationTag ?? tx.DestinationTag),
    sourceTag: tagString(fields.SourceTag ?? tx.SourceTag),
    invoiceId: invoiceIdString(fields.InvoiceID),
  });
}

function normalizeEscrowReceipt(tx, meta, targetAccount, common, receiptType) {
  const escrow = findLedgerNode(meta, "Escrow", ["DeletedNode"]);
  if (!escrow) return null;
  const fields = escrow.fields || {};
  const sender = fields.Account || tx.Owner || "";
  const destination = fields.Destination || "";
  let direction;
  let counterparty;
  if (receiptType === "EscrowCancel") {
    // Cancel returns the locked funds to the original sender.
    if (targetAccount === sender) {
      direction = "incoming";
      counterparty = destination;
    } else if (targetAccount === destination) {
      direction = "other";
      counterparty = sender;
    } else {
      direction = "other";
      counterparty = "";
    }
  } else {
    ({ direction, counterparty } = directionFor(targetAccount, sender, destination));
  }
  const failed = meta.TransactionResult && meta.TransactionResult !== "tesSUCCESS";
  const parsed = parseAmount(fields.Amount);
  const delivered = deliveredFromParsed(parsed, { failed });
  return baseRow({
    ...common,
    targetAccount,
    direction,
    counterparty,
    receiptType,
    delivered,
    tx,
    meta,
    destinationTag: tagString(fields.DestinationTag),
    sourceTag: tagString(fields.SourceTag),
    invoiceId: invoiceIdString(fields.InvoiceID),
  });
}

function channelDeliveredIncrement(meta) {
  const channel = findLedgerNode(meta, "PayChannel", ["ModifiedNode", "DeletedNode"]);
  if (!channel) return { channel: null, incrementDrops: 0n };
  const fields = channel.fields || {};
  const previous = channel.node.PreviousFields || {};
  if (previous.Balance === undefined || previous.Balance === null || previous.Balance === "") {
    // Balance did not change: close-only, renew-only, or expiration cleanup.
    return { channel, incrementDrops: 0n, fields };
  }
  const next = BigInt(String(fields.Balance ?? "0"));
  const prev = BigInt(String(previous.Balance));
  const incrementDrops = next > prev ? next - prev : 0n;
  return { channel, incrementDrops, fields };
}

function normalizePaymentChannelClaimReceipt(tx, meta, targetAccount, common) {
  const { channel, incrementDrops, fields } = channelDeliveredIncrement(meta);
  if (!channel) return null;
  if (incrementDrops <= 0n) return null;
  const sender = fields.Account || "";
  const destination = fields.Destination || "";
  const { direction, counterparty } = directionFor(targetAccount, sender, destination);
  const failed = meta.TransactionResult && meta.TransactionResult !== "tesSUCCESS";
  const parsed = parseAmount(incrementDrops.toString());
  const delivered = deliveredFromParsed(parsed, { failed });
  return baseRow({
    ...common,
    targetAccount,
    direction,
    counterparty,
    receiptType: "PaymentChannelClaim",
    delivered,
    tx,
    meta,
    destinationTag: tagString(fields.DestinationTag ?? tx.DestinationTag),
    sourceTag: tagString(fields.SourceTag ?? tx.SourceTag),
    invoiceId: "",
  });
}

export function normalizePaymentEntry(entry, targetAccount) {
  const { tx, meta, hash, ledgerIndex, date } = unwrapTxEntry(entry);
  if (!tx || !RECEIPT_TYPES.has(tx.TransactionType)) return null;
  // EscrowCreate locks funds; it is not a receipt.
  if (tx.TransactionType === "EscrowCreate") return null;

  const dateObj = rippleTimeToDate(date);
  const memos = decodeMemos(tx.Memos);
  const common = { hash, ledgerIndex, dateObj, memos };

  switch (tx.TransactionType) {
    case "Payment":
      return normalizePaymentReceipt(tx, meta, targetAccount, common);
    case "CheckCash":
      return normalizeCheckCashReceipt(tx, meta, targetAccount, common);
    case "EscrowFinish":
      return normalizeEscrowReceipt(tx, meta, targetAccount, common, "EscrowFinish");
    case "EscrowCancel":
      return normalizeEscrowReceipt(tx, meta, targetAccount, common, "EscrowCancel");
    case "PaymentChannelClaim":
      return normalizePaymentChannelClaimReceipt(tx, meta, targetAccount, common);
    default:
      return null;
  }
}

export async function exportAccountPayments({
  account,
  network = "testnet",
  endpoints,
  from,
  to,
  includeFailed = true,
  client,
}) {
  const rpc = client || new XrplRpcClient({ network, endpoints });
  const rawTxs = await rpc.getAllAccountTx(account);

  const fromMs = from ? new Date(from).getTime() : null;
  const toMs = to ? new Date(to).getTime() : null;

  const payments = [];
  for (const entry of rawTxs) {
    const row = normalizePaymentEntry(entry, account);
    if (!row) continue;
    if (!includeFailed && row.tx_result !== "tesSUCCESS") continue;
    if (fromMs !== null && row.timestamp_ms !== null && row.timestamp_ms < fromMs) continue;
    if (toMs !== null && row.timestamp_ms !== null && row.timestamp_ms > toMs) continue;
    payments.push(row);
  }

  payments.sort((a, b) => {
    const la = Number(a.ledger_index || 0);
    const lb = Number(b.ledger_index || 0);
    if (la !== lb) return la - lb;
    return a.tx_hash.localeCompare(b.tx_hash);
  });

  return payments;
}
