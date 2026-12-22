// MIT License — Module 1: XRPL transaction exporter with full tag/InvoiceID/memo/delivered_amount support

import {
  XrplRpcClient,
  formatUtc,
  formatEt,
  rippleTimeToDate,
  decodeMemos,
  dropsToXrpString,
  extractDeliveredAmount,
} from "../../shared/index.js";

export const TRANSACTION_COLUMNS = [
  "tx_hash",
  "ledger_index",
  "timestamp_utc",
  "timestamp_et",
  "direction",
  "account",
  "counterparty",
  "currency",
  "issuer",
  "delivered_amount",
  "fee_xrp",
  "tx_result",
  "destination_tag",
  "source_tag",
  "invoice_id",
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

export function normalizePaymentEntry(entry, targetAccount) {
  const tx = entry.tx_json || entry.tx || entry;
  const meta = entry.meta || {};
  if (!tx || tx.TransactionType !== "Payment") return null;

  const hash = entry.hash || tx.hash || "";
  const ledgerIndex = entry.ledger_index ?? tx.ledger_index ?? tx.inLedger ?? "";
  const rippleDate = tx.date ?? entry.date ?? null;
  const dateObj = rippleTimeToDate(rippleDate);

  const src = tx.Account || "";
  const dst = tx.Destination || "";
  let direction = "other";
  let counterparty = "";
  if (src === targetAccount && dst === targetAccount) {
    direction = "self";
    counterparty = targetAccount;
  } else if (dst === targetAccount) {
    direction = "incoming";
    counterparty = src;
  } else if (src === targetAccount) {
    direction = "outgoing";
    counterparty = dst;
  }

  const delivered = extractDeliveredAmount(tx, meta);
  const memos = decodeMemos(tx.Memos);

  return {
    tx_hash: hash,
    ledger_index: ledgerIndex === "" ? "" : Number(ledgerIndex),
    timestamp_utc: formatUtc(dateObj),
    timestamp_et: formatEt(dateObj),
    timestamp_ms: dateObj ? dateObj.getTime() : null,
    direction,
    account: targetAccount,
    counterparty,
    currency: delivered.currency,
    currency_raw: delivered.currency_raw,
    issuer: delivered.issuer,
    delivered_amount: delivered.unavailable ? "UNAVAILABLE" : delivered.value,
    delivered_unavailable: Boolean(delivered.unavailable),
    fee_xrp: tx.Fee ? dropsToXrpString(tx.Fee) : "0",
    tx_result: meta.TransactionResult || "",
    destination_tag: tx.DestinationTag !== undefined ? String(tx.DestinationTag) : "",
    source_tag: tx.SourceTag !== undefined ? String(tx.SourceTag) : "",
    invoice_id: tx.InvoiceID ? String(tx.InvoiceID).toUpperCase() : "",
    memo_utf8: memos.memo_utf8,
    memo_hex: memos.memo_hex,
  };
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
