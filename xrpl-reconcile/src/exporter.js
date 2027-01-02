// MIT License — Module 1: XRPL receipt exporter with Payment, CheckCash, Escrow, PayChannel, and AccountDelete support

import {
  XrplRpcClient,
  formatUtc,
  formatEt,
  rippleTimeToDate,
  resolvePeriod,
  DEFAULT_PERIOD_TZ,
  decodeMemos,
  dropsToXrpString,
  extractDeliveredAmount,
  parseAmount,
  decodeCurrencyCode,
  parseDecimal,
  subtractDecimal,
  absDecimal,
  formatDecimal,
  decimalIsZero,
  decimalIsPositive,
  compareDecimal,
  issuerCapabilities,
  trustLineFreezeState,
  mptFreezeState,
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
  "frozen",
  "freeze_type",
  "clawback_enabled",
  "memo_utf8",
  "memo_hex",
  // Appended so existing column positions stay stable.
  "source_currency",
  "source_issuer",
  "source_amount",
  "source_amount_method",
];

export const TRANSACTION_NUMERIC_COLUMNS = new Set([
  "ledger_index",
  "delivered_amount",
  "fee_xrp",
  "destination_tag",
  "source_tag",
  "source_amount",
]);

const RECEIPT_TYPES = new Set([
  "Payment",
  "CheckCash",
  "EscrowFinish",
  "EscrowCancel",
  "PaymentChannelClaim",
  "Clawback",
  "AMMClawback",
  "AccountDelete",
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

function findAccountRootNode(meta, account) {
  if (!account) return null;
  const nodes = Array.isArray(meta?.AffectedNodes) ? meta.AffectedNodes : [];
  for (const kind of ["ModifiedNode", "CreatedNode", "DeletedNode"]) {
    for (const wrapper of nodes) {
      const node = wrapper?.[kind];
      if (!node || node.LedgerEntryType !== "AccountRoot") continue;
      const fields = node.FinalFields || node.NewFields || {};
      if (fields.Account === account) return { kind, node, fields };
    }
  }
  return null;
}

function dropsOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  try {
    return BigInt(String(value));
  } catch {
    return null;
  }
}

/**
 * When AccountDelete metadata omits delivered_amount, recover the XRP the
 * destination actually received from AffectedNodes.
 *
 * Prefer the destination AccountRoot Balance increase (ModifiedNode) or the
 * created destination Balance (CreatedNode). That delta is the delivered
 * amount. The deleted AccountRoot Balance change also includes the
 * AccountDelete fee, so it is only a fallback: previous Balance minus Fee.
 */
function accountDeleteFallbackDrops(tx, meta) {
  const destination = tx.Destination || "";
  const destRoot = findAccountRootNode(meta, destination);
  if (destRoot) {
    if (destRoot.kind === "ModifiedNode") {
      const next = dropsOrNull(destRoot.fields.Balance);
      const prev = dropsOrNull(destRoot.node.PreviousFields?.Balance);
      if (next !== null && prev !== null && next >= prev) {
        return (next - prev).toString();
      }
    } else if (destRoot.kind === "CreatedNode") {
      const created = dropsOrNull(destRoot.fields.Balance);
      if (created !== null) return created.toString();
    }
  }

  const deleted = findAccountRootNode(meta, tx.Account || "");
  if (deleted?.kind === "DeletedNode") {
    const previous = dropsOrNull(deleted.node.PreviousFields?.Balance ?? deleted.fields.Balance);
    const fee = dropsOrNull(tx.Fee) ?? 0n;
    if (previous !== null && previous >= fee) {
      // DeletedNode FinalFields.Balance is 0 after a successful delete, so the
      // pre-delete Balance lives in PreviousFields. Subtract Fee because the
      // deleted account paid the owner-reserve-increment fee from that Balance.
      const remaining = previous - fee;
      return remaining.toString();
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
    frozen: "",
    freeze_type: "",
    clawback_enabled: "",
    memo_utf8: memos.memo_utf8,
    memo_hex: memos.memo_hex,
    source_currency: "",
    source_issuer: "",
    source_amount: "",
    source_amount_method: "",
  };
}

function emptySourceFields() {
  return {
    source_currency: "",
    source_issuer: "",
    source_amount: "",
    source_amount_method: "",
  };
}

function unavailableSourceFields() {
  return {
    source_currency: "",
    source_issuer: "",
    source_amount: "UNAVAILABLE",
    source_amount_method: "unavailable",
  };
}

function sourceHintFromTx(tx) {
  const raw = tx.SendMax ?? tx.Amount ?? tx.DeliverMax ?? null;
  const parsed = parseAmount(raw);
  return {
    source_currency: parsed.currency || "",
    source_issuer: parsed.issuer || "",
  };
}

function rippleStateAccounts(node) {
  const fields = node.FinalFields || node.NewFields || {};
  const prev = node.PreviousFields || {};
  const high = fields.HighLimit?.issuer || prev.HighLimit?.issuer || "";
  const low = fields.LowLimit?.issuer || prev.LowLimit?.issuer || "";
  const currency = fields.Balance?.currency || prev.Balance?.currency || fields.HighLimit?.currency || prev.HighLimit?.currency || "";
  return { fields, prev, high, low, currency };
}

function iouHolding(balanceValue, account, lowAccount) {
  const value = formatDecimal(parseDecimal(balanceValue ?? "0"));
  if (account === lowAccount) return value;
  if (value === "0") return "0";
  return value.startsWith("-") ? value.slice(1) : "-" + value;
}

function collectPaymentSourceDebits(tx, meta, account) {
  const nodes = meta?.AffectedNodes;
  if (!Array.isArray(nodes) || !account) {
    return { missing: true, debits: [] };
  }

  const debits = [];
  const root = findAccountRootNode(meta, account);
  if (root?.kind === "ModifiedNode") {
    const prev = dropsOrNull(root.node.PreviousFields?.Balance);
    const next = dropsOrNull(root.fields.Balance);
    const fee = dropsOrNull(tx.Fee) ?? 0n;
    if (prev !== null && next !== null) {
      const spent = prev - next - fee;
      if (spent > 0n) {
        debits.push({
          currency: "XRP",
          currency_raw: "XRP",
          issuer: "",
          amount: dropsToXrpString(spent.toString()),
        });
      }
    }
  } else if (!root) {
    // A successful outgoing Payment always touches the sender AccountRoot for the fee.
    // If that node is missing, metadata is incomplete.
    return { missing: true, debits: [] };
  }

  for (const wrapper of nodes) {
    const deleted = Boolean(wrapper.DeletedNode);
    const node = wrapper.ModifiedNode || wrapper.DeletedNode || wrapper.CreatedNode;
    if (!node) continue;

    if (node.LedgerEntryType === "RippleState") {
      const { fields, prev, high, low, currency } = rippleStateAccounts(node);
      if (!high || !low || (account !== high && account !== low)) continue;
      if (account === high && account === low) continue;
      const prevBalance = prev.Balance?.value ?? (wrapper.CreatedNode ? "0" : fields.Balance?.value);
      const finalBalance = deleted ? "0" : (fields.Balance?.value ?? prev.Balance?.value);
      if (prevBalance === undefined || finalBalance === undefined) continue;
      if (prev.Balance === undefined && !wrapper.CreatedNode && !deleted) continue;
      const prevHold = iouHolding(prevBalance, account, low);
      const finalHold = iouHolding(finalBalance, account, low);
      const debit = subtractDecimal(prevHold, finalHold);
      if (!decimalIsPositive(formatDecimal(debit))) continue;
      const issuer = account === high ? low : high;
      // Issuer sending its own IOU has no self trust line; holder lines are handled below as unavailable.
      if (account === issuer) continue;
      debits.push({
        currency: decodeCurrencyCode(currency) || currency,
        currency_raw: currency,
        issuer,
        amount: formatDecimal(debit),
      });
      continue;
    }

    if (node.LedgerEntryType === "MPToken") {
      const fields = node.FinalFields || node.NewFields || {};
      const prev = node.PreviousFields || {};
      const holder = fields.Account || prev.Account || "";
      if (holder && holder !== account) continue;
      const prevAmt = prev.MPTAmount ?? (wrapper.CreatedNode ? "0" : fields.MPTAmount);
      const finalAmt = deleted ? "0" : (fields.MPTAmount ?? prev.MPTAmount);
      if (prevAmt === undefined || finalAmt === undefined) continue;
      if (prev.MPTAmount === undefined && !wrapper.CreatedNode && !deleted) continue;
      let delta;
      try {
        delta = BigInt(String(prevAmt)) - BigInt(String(finalAmt));
      } catch {
        continue;
      }
      if (delta <= 0n) continue;
      const issuanceId = fields.MPTokenIssuanceID || prev.MPTokenIssuanceID || tx.Amount?.mpt_issuance_id || tx.SendMax?.mpt_issuance_id || "";
      debits.push({
        currency: issuanceId ? "MPT:" + issuanceId : "MPT",
        currency_raw: issuanceId,
        issuer: "",
        amount: formatDecimal(delta.toString()),
      });
    }
  }

  return { missing: false, debits };
}

function sourceMatchesDelivered(source, delivered) {
  if (!source || !delivered) return false;
  if (delivered.delivered_unavailable || delivered.delivered_amount === "UNAVAILABLE") return false;
  const sourceCur = decodeCurrencyCode(source.currency) || source.currency || "";
  const deliveredCur = decodeCurrencyCode(delivered.currency) || delivered.currency || "";
  if (sourceCur !== deliveredCur) return false;
  if (String(source.issuer || "") !== String(delivered.issuer || "")) return false;
  try {
    return compareDecimal(source.amount, delivered.delivered_amount) === 0;
  } catch {
    return false;
  }
}

/**
 * Source-side debit for the exported account on a Payment.
 * Incoming rows stay blank. Failed tec rows report 0 (only the XRP fee was charged).
 * Successful outgoing/self rows use metadata balance deltas, never SendMax.
 */
function paymentSourceFields(tx, meta, targetAccount, direction, delivered) {
  if (direction !== "outgoing" && direction !== "self") {
    return emptySourceFields();
  }

  const failed = meta?.TransactionResult && meta.TransactionResult !== "tesSUCCESS";
  if (failed) {
    return {
      ...sourceHintFromTx(tx),
      source_amount: "0",
      source_amount_method: "metadata_balance_delta",
    };
  }

  // If the exported account issued the delivered/source IOU, there is no self
  // RippleState. Simplest correct behavior: do not guess from holder lines.
  const hint = sourceHintFromTx(tx);
  if (hint.source_issuer && hint.source_issuer === targetAccount && hint.source_currency !== "XRP") {
    return unavailableSourceFields();
  }

  const { missing, debits } = collectPaymentSourceDebits(tx, meta, targetAccount);
  if (missing || debits.length !== 1) {
    return unavailableSourceFields();
  }

  const debit = debits[0];
  const method = sourceMatchesDelivered(debit, delivered) ? "same_as_delivered" : "metadata_balance_delta";
  return {
    source_currency: debit.currency,
    source_issuer: debit.issuer,
    source_amount: debit.amount,
    source_amount_method: method,
  };
}

function clawbackHolder(tx) {
  if (tx.TransactionType === "Clawback") {
    if (tx.Holder) return tx.Holder;
    if (tx.Amount && typeof tx.Amount === "object" && tx.Amount.issuer && !tx.Amount.mpt_issuance_id) {
      // Trust-line Clawback stores the holder in Amount.issuer.
      return tx.Amount.issuer;
    }
  }
  if (tx.TransactionType === "AMMClawback") return tx.Holder || "";
  return "";
}

function clawbackAmountRaw(tx, meta, holder) {
  const nodes = Array.isArray(meta?.AffectedNodes) ? meta.AffectedNodes : [];
  if (tx.Amount?.mpt_issuance_id || tx.Asset?.mpt_issuance_id) {
    for (const wrapper of nodes) {
      const node = wrapper.ModifiedNode || wrapper.DeletedNode;
      if (node?.LedgerEntryType !== "MPToken") continue;
      const fields = node.FinalFields || {};
      const prev = node.PreviousFields || {};
      if (fields.Account && fields.Account !== holder) continue;
      if (prev.MPTAmount !== undefined && fields.MPTAmount !== undefined) {
        const delta = BigInt(String(prev.MPTAmount)) - BigInt(String(fields.MPTAmount));
        if (delta > 0n) return { mpt_issuance_id: tx.Amount?.mpt_issuance_id || tx.Asset?.mpt_issuance_id, value: delta.toString() };
      }
    }
  } else {
    for (const wrapper of nodes) {
      const node = wrapper.ModifiedNode || wrapper.DeletedNode;
      if (node?.LedgerEntryType !== "RippleState") continue;
      const fields = node.FinalFields || {};
      const prev = node.PreviousFields || {};
      if (!prev.Balance || fields.Balance === undefined) continue;
      const delta = absDecimal(subtractDecimal(prev.Balance.value, fields.Balance.value));
      if (!decimalIsZero(delta)) {
        return {
          currency: tx.Amount?.currency || tx.Asset?.currency,
          issuer: tx.Account,
          value: formatDecimal(delta),
        };
      }
    }
  }
  if (tx.Amount) {
    if (tx.Amount.mpt_issuance_id) return tx.Amount;
    return { ...tx.Amount, issuer: tx.Account };
  }
  if (tx.Asset) {
    return { currency: tx.Asset.currency, issuer: tx.Account, mpt_issuance_id: tx.Asset.mpt_issuance_id, value: "0" };
  }
  return null;
}

function normalizeClawbackReceipt(tx, meta, targetAccount, common) {
  const issuer = tx.Account || "";
  const holder = clawbackHolder(tx);
  if (targetAccount !== holder && targetAccount !== issuer) return null;
  const failed = meta.TransactionResult && meta.TransactionResult !== "tesSUCCESS";
  const raw = clawbackAmountRaw(tx, meta, holder);
  const parsed = parseAmount(raw);
  // Holder rows are negative adjustments; issuer rows keep the recovered amount.
  const signedValue = targetAccount === holder && parsed.value && parsed.value !== "0"
    ? (String(parsed.value).startsWith("-") ? String(parsed.value) : "-" + parsed.value)
    : parsed.value;
  const delivered = deliveredFromParsed({ ...parsed, issuer, value: signedValue }, { failed });
  const direction = targetAccount === holder ? "outgoing" : targetAccount === issuer ? "incoming" : "other";
  const counterparty = targetAccount === holder ? issuer : holder;
  return baseRow({
    ...common,
    targetAccount,
    direction,
    counterparty,
    receiptType: "clawback",
    delivered,
    tx,
    meta,
    destinationTag: "",
    sourceTag: "",
    invoiceId: "",
  });
}

async function loadIssuerCaps(rpc, issuer, cache) {
  if (!issuer) return {};
  if (cache.has(issuer)) return cache.get(issuer);
  try {
    const info = await rpc.request("account_info", { account: issuer, ledger_index: "validated" });
    const caps = issuerCapabilities(info);
    cache.set(issuer, caps);
    return caps;
  } catch {
    const caps = { issuer, global_freeze: false, clawback_enabled: false };
    cache.set(issuer, caps);
    return caps;
  }
}

export async function annotateFreezeState({ account, rows, client, network = "testnet", endpoints }) {
  const rpc = client || new XrplRpcClient({ network, endpoints });
  const warnings = [];
  const issuerCache = new Map();
  let lines = [];
  let mptokens = [];
  try {
    const issuers = [...new Set(rows.map((r) => r?.issuer).filter(Boolean))];
    if (issuers.length > 0 && typeof rpc.getAllAccountLines === "function") {
      for (const issuer of issuers) {
        const lineRes = await rpc.getAllAccountLines(account, { ledgerIndex: "validated", peer: issuer, maxPages: 5 });
        lines.push(...(lineRes.lines || []));
      }
    } else if (typeof rpc.getAllAccountLines === "function") {
      const lineRes = await rpc.getAllAccountLines(account, { ledgerIndex: "validated", maxPages: 5 });
      lines = lineRes.lines || [];
    }
  } catch (err) {
    warnings.push({ kind: "freeze_lookup_failed", detail: String(err.message || err) });
  }
  try {
    const mptRes = await rpc.getAllAccountObjects(account, { type: "mptoken", ledgerIndex: "validated" });
    mptokens = mptRes.account_objects || [];
  } catch (err) {
    warnings.push({ kind: "mpt_lookup_failed", detail: String(err.message || err) });
  }

  const lineByKey = new Map();
  for (const line of lines) {
    const caps = await loadIssuerCaps(rpc, line.account, issuerCache);
    const state = trustLineFreezeState(line, caps);
    const key = String(line.currency || "") + ":" + String(line.account || "");
    lineByKey.set(key, { line, state, caps });
    if (state.frozen) {
      warnings.push({
        kind: "frozen_trust_line",
        currency: line.currency,
        issuer: line.account,
        freeze_type: state.freeze_type,
        clawback_enabled: state.clawback_enabled,
        balance: line.balance,
      });
    } else if (state.clawback_enabled) {
      warnings.push({
        kind: "clawback_enabled",
        currency: line.currency,
        issuer: line.account,
        clawback_enabled: true,
      });
    }
  }

  const mptById = new Map();
  for (const token of mptokens) {
    const issuanceId = token.MPTokenIssuanceID || "";
    let issuance = {};
    if (issuanceId) {
      try {
        const entry = await rpc.request("ledger_entry", { mpt_issuance: issuanceId, ledger_index: "validated" });
        issuance = entry.node || {};
      } catch {
        issuance = {};
      }
    }
    const state = mptFreezeState(token, issuance);
    mptById.set(issuanceId, { token, issuance, state });
    if (state.frozen || state.clawback_enabled) {
      warnings.push({
        kind: state.frozen ? "mpt_locked" : "mpt_clawback_enabled",
        mpt_issuance_id: issuanceId,
        freeze_type: state.freeze_type,
        clawback_enabled: state.clawback_enabled,
      });
    }
  }

  for (const row of rows) {
    if (!row || row.currency === "XRP" || !row.currency) continue;
    if (String(row.currency).startsWith("MPT:")) {
      const id = row.currency_raw || String(row.currency).slice(4);
      const found = mptById.get(id);
      if (found) {
        row.frozen = found.state.frozen ? "true" : "false";
        row.freeze_type = found.state.freeze_type;
        row.clawback_enabled = found.state.clawback_enabled ? "true" : "false";
      }
      continue;
    }
    const issuer = row.issuer || "";
    const decoded = row.currency_raw || row.currency;
    const found = [...lineByKey.values()].find((item) => {
      const lineCur = item.line.currency;
      return item.line.account === issuer && (lineCur === decoded || lineCur === row.currency);
    });
    if (found) {
      row.frozen = found.state.frozen ? "true" : "false";
      row.freeze_type = found.state.freeze_type;
      row.clawback_enabled = found.state.clawback_enabled ? "true" : "false";
    } else if (issuer) {
      const caps = await loadIssuerCaps(rpc, issuer, issuerCache);
      row.frozen = caps.global_freeze ? "true" : "false";
      row.freeze_type = caps.global_freeze ? "global_freeze" : "";
      row.clawback_enabled = caps.clawback_enabled ? "true" : "false";
    }
  }

  return { rows, freeze_warnings: warnings };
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
  const row = baseRow({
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
  Object.assign(row, paymentSourceFields(tx, meta, targetAccount, direction, delivered));
  return row;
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

function normalizeAccountDeleteReceipt(tx, meta, targetAccount, common) {
  const src = tx.Account || "";
  const dst = tx.Destination || "";
  const { direction, counterparty } = directionFor(targetAccount, src, dst);
  const failed = meta.TransactionResult && meta.TransactionResult !== "tesSUCCESS";
  let delivered;
  if (failed) {
    delivered = deliveredFromParsed(parseAmount("0"), { failed: true });
  } else {
    const rawDelivered = meta.delivered_amount ?? meta.DeliveredAmount;
    if (rawDelivered === "unavailable") {
      delivered = deliveredFromParsed(parseAmount(null), { unavailable: true });
      delivered.currency = "XRP";
      delivered.currency_raw = "XRP";
    } else if (rawDelivered !== undefined && rawDelivered !== null) {
      delivered = deliveredFromParsed(parseAmount(rawDelivered));
    } else {
      const fallbackDrops = accountDeleteFallbackDrops(tx, meta);
      if (fallbackDrops === null) {
        delivered = deliveredFromParsed(parseAmount(null), { unavailable: true });
        delivered.currency = "XRP";
        delivered.currency_raw = "XRP";
      } else {
        delivered = deliveredFromParsed(parseAmount(fallbackDrops));
      }
    }
  }
  return baseRow({
    ...common,
    targetAccount,
    direction,
    counterparty,
    receiptType: "account_delete",
    delivered,
    tx,
    meta,
    destinationTag: tagString(tx.DestinationTag),
    sourceTag: tagString(tx.SourceTag),
    invoiceId: "",
  });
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

  try {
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
      case "Clawback":
      case "AMMClawback":
        return normalizeClawbackReceipt(tx, meta, targetAccount, common);
      case "AccountDelete":
        return normalizeAccountDeleteReceipt(tx, meta, targetAccount, common);
      default:
        return null;
    }
  } catch (err) {
    const message = String(err?.message || err);
    if (message.startsWith("Invalid decimal amount") && hash && !message.includes(" in transaction ")) {
      throw new Error(message + " in transaction " + hash);
    }
    throw err;
  }
}

export async function exportAccountPayments({
  account,
  network = "testnet",
  endpoints,
  from,
  to,
  tz = DEFAULT_PERIOD_TZ,
  includeFailed = true,
  client,
  annotateFreeze = true,
  maxPages = 100,
}) {
  const period = resolvePeriod({ from, to, tz });
  const rpc = client || new XrplRpcClient({ network, endpoints });
  const fetched = await rpc.getAllAccountTx(account, {
    fromMs: period.fromMs,
    maxPages,
  });
  const rawTxs = Array.isArray(fetched) ? fetched : (fetched?.transactions || []);
  const historyTruncated = Boolean(
    fetched?.history_truncated || fetched?.truncated || rawTxs.history_truncated || rawTxs.truncated
  );

  const fromMs = period.fromMs;
  const toMs = period.toMs;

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

  if (annotateFreeze) {
    const annotated = await annotateFreezeState({ account, rows: payments, client: rpc, network, endpoints });
    payments.freeze_warnings = annotated.freeze_warnings;
  }

  payments.period = {
    tz: period.tz,
    from: period.from,
    to: period.to,
  };
  payments.history_truncated = historyTruncated;
  payments.history_truncated_message = historyTruncated
    ? "account_tx history was truncated after maxPages with a marker still present; oldest transactions may be missing"
    : "";

  return payments;
}
