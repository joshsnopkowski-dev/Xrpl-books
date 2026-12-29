// MIT License — Module 2: x402 v2 XRPL Exact Scheme payment gating & verification

import crypto from "node:crypto";
import xrpl from "xrpl";
import { XrplRpcClient, utf8ToHex } from "../../shared/index.js";

export const DEFAULT_FACILITATOR_URL = "https://xrpl-facilitator-testnet.t54.ai";
export const DEFAULT_SOURCE_TAG = 20260601;

export function encodeBase64Json(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

export function decodeBase64Json(str) {
  const raw = Buffer.from(String(str).trim(), "base64").toString("utf8");
  return JSON.parse(raw);
}

export function sha256HexUpper(input) {
  return crypto.createHash("sha256").update(String(input), "utf8").digest("hex").toUpperCase();
}

/**
 * Create an x402 v2 PAYMENT-REQUIRED challenge for XRPL Testnet (xrpl:1).
 */
export function buildPaymentRequiredChallenge({
  payTo,
  amountDrops = "10000",
  asset = "XRP",
  network = "xrpl:1",
  sourceTag = DEFAULT_SOURCE_TAG,
  destinationTag,
  facilitatorUrl = DEFAULT_FACILITATOR_URL,
  resource = "/validate",
  description = "PDF/UA-1 accessibility validation via veraPDF",
  maxTimeoutSeconds = 600,
  issuedInvoices,
}) {
  const invoiceId = "PDFUA-" + Date.now() + "-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  const extra = {
    sourceTag: Number(sourceTag),
    invoiceId,
    facilitatorUrl,
  };
  if (destinationTag !== undefined && destinationTag !== null) {
    extra.destinationTag = Number(destinationTag);
  }

  const requirement = {
    scheme: "exact",
    network,
    asset,
    payTo,
    amount: String(amountDrops),
    maxTimeoutSeconds,
    extra,
  };

  const challenge = {
    x402Version: 2,
    error: "Payment required to validate PDF/UA-1 document",
    resource: {
      url: resource,
      description,
      mimeType: "application/json",
    },
    accepts: [requirement],
  };

  if (issuedInvoices) {
    issuedInvoices.set(invoiceId, {
      requirement,
      createdAt: Date.now(),
      expiresAt: Date.now() + maxTimeoutSeconds * 1000,
      redeemed: false,
    });
  }

  return {
    invoiceId,
    challenge,
    headerValue: encodeBase64Json(challenge),
  };
}

/**
 * Check whether a decoded XRPL Payment tx commits to the given invoiceId via MemoData or InvoiceID.
 */
export function hasValidInvoiceBinding(decodedTx, invoiceId) {
  const expectedInvoiceHash = sha256HexUpper(invoiceId);
  if (decodedTx.InvoiceID && String(decodedTx.InvoiceID).toUpperCase() === expectedInvoiceHash) {
    return true;
  }
  const expectedMemoHex = utf8ToHex(invoiceId);
  if (Array.isArray(decodedTx.Memos)) {
    for (const entry of decodedTx.Memos) {
      const m = entry?.Memo || entry;
      if (m?.MemoData && String(m.MemoData).toUpperCase() === expectedMemoHex) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Try settling via T54 x402 facilitator if reachable; returns { ok, txHash, ledgerIndex, mode } or { ok: false, reason }.
 */
async function tryFacilitatorSettle(facilitatorUrl, paymentPayload) {
  if (!facilitatorUrl) return { ok: false, reason: "no_facilitator_configured" };
  try {
    const body = JSON.stringify({
      x402Version: paymentPayload.x402Version,
      paymentPayload,
      paymentRequirements: paymentPayload.accepted,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(facilitatorUrl.replace(/\/$/, "") + "/settle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, reason: "facilitator_http_" + res.status };
    }
    const json = await res.json();
    if (json && (json.success === true || json.transaction)) {
      return {
        ok: true,
        txHash: json.transaction || json.txHash || json.hash || "",
        ledgerIndex: json.ledgerIndex || json.ledger_index || null,
        mode: "t54-facilitator",
      };
    }
    return { ok: false, reason: json?.errorReason || "facilitator_rejected" };
  } catch (err) {
    return { ok: false, reason: "facilitator_unreachable: " + (err?.message || String(err)) };
  }
}

/**
 * Local XRPL Testnet settlement & on-ledger verification fallback:
 * submits signedTxBlob (if not already on-ledger) and polls tx until validated with tesSUCCESS.
 */
async function settleDirectlyOnXrpl(rpcClient, signedTxBlob, expectedHash, requiredDrops) {
  // First check if tx is already on-ledger
  let txInfo = null;
  try {
    txInfo = await rpcClient.request("tx", { transaction: expectedHash });
  } catch (err) {
    if (err?.xrplError !== "txnNotFound") throw err;
  }

  if (!txInfo || !txInfo.validated) {
    const submitRes = await rpcClient.request("submit", { tx_blob: signedTxBlob });
    const eng = submitRes.engine_result || "";
    if (!["tesSUCCESS", "terQUEUED", "tefPAST_SEQ", "tefALREADY"].includes(eng) && !eng.startsWith("tes")) {
      throw new Error("XRPL submit rejected: " + eng + " (" + (submitRes.engine_result_message || "") + ")");
    }
    // Poll for validation (XRPL Testnet closes in ~3-5s)
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      try {
        txInfo = await rpcClient.request("tx", { transaction: expectedHash });
        if (txInfo && txInfo.validated) break;
      } catch (err) {
        if (err?.xrplError !== "txnNotFound") throw err;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  }

  if (!txInfo || !txInfo.validated) {
    throw new Error("Transaction not validated on XRPL Testnet within timeout");
  }
  const meta = txInfo.meta || {};
  if (meta.TransactionResult !== "tesSUCCESS") {
    throw new Error("Transaction failed on-ledger: " + meta.TransactionResult);
  }
  const delivered = meta.delivered_amount ?? meta.DeliveredAmount;
  if (typeof delivered !== "string" || BigInt(delivered) < BigInt(requiredDrops)) {
    throw new Error("Delivered amount (" + delivered + ") is less than required (" + requiredDrops + " drops)");
  }

  return {
    txHash: expectedHash,
    ledgerIndex: txInfo.ledger_index ?? txInfo.inLedger ?? null,
    deliveredDrops: delivered,
    mode: "xrpl-testnet-direct",
  };
}

/**
 * Verify and settle an incoming PAYMENT-SIGNATURE header.
 */
export async function verifyAndSettleX402({
  headerValue,
  payTo,
  amountDrops,
  network = "xrpl:1",
  facilitatorUrl,
  rpcClient,
  consumedTxHashes,
  issuedInvoices,
}) {
  let payload;
  try {
    payload = decodeBase64Json(headerValue);
  } catch {
    return { ok: false, status: 402, error: "invalid_payment_signature_encoding" };
  }

  if (payload?.x402Version !== 2) {
    return { ok: false, status: 402, error: "unsupported_x402_version" };
  }
  const accepted = payload.accepted || {};
  if (accepted.scheme !== "exact" || accepted.network !== network) {
    return { ok: false, status: 402, error: "scheme_or_network_mismatch" };
  }
  if (accepted.payTo !== payTo) {
    return { ok: false, status: 402, error: "payTo_mismatch" };
  }
  if (accepted.asset !== "XRP") {
    return { ok: false, status: 402, error: "unsupported_asset_expected_XRP" };
  }
  if (BigInt(accepted.amount || "0") < BigInt(amountDrops)) {
    return { ok: false, status: 402, error: "insufficient_payment_amount" };
  }

  const invoiceId = accepted.extra?.invoiceId;
  if (!invoiceId || typeof invoiceId !== "string") {
    return { ok: false, status: 402, error: "missing_invoice_id" };
  }

  // Check if invoice was issued by this server (when store is active)
  if (issuedInvoices && issuedInvoices.size > 0) {
    const rec = issuedInvoices.get(invoiceId);
    if (!rec) {
      return { ok: false, status: 402, error: "unknown_invoice_id" };
    }
    if (rec.redeemed) {
      return { ok: false, status: 409, error: "invoice_already_redeemed" };
    }
    if (Date.now() > rec.expiresAt) {
      return { ok: false, status: 402, error: "invoice_expired" };
    }
  }

  const signedTxBlob = payload?.payload?.signedTxBlob;
  if (!signedTxBlob || typeof signedTxBlob !== "string") {
    return { ok: false, status: 402, error: "missing_signed_tx_blob" };
  }

  let decodedTx;
  let txHash;
  try {
    decodedTx = xrpl.decode(signedTxBlob);
    txHash = xrpl.hashes.hashSignedTx(signedTxBlob);
  } catch (err) {
    return { ok: false, status: 402, error: "malformed_xrpl_tx_blob: " + err.message };
  }

  if (consumedTxHashes && consumedTxHashes.has(txHash)) {
    return { ok: false, status: 409, error: "payment_already_consumed", tx_hash: txHash };
  }

  // x402 exact settlement stays Payment-only. CheckCash, EscrowFinish, and
  // PaymentChannelClaim are bookkeeping receipt types, not x402 settlement.
  if (decodedTx.TransactionType !== "Payment") {
    return { ok: false, status: 402, error: "tx_not_payment" };
  }
  if (decodedTx.Destination !== payTo) {
    return { ok: false, status: 402, error: "tx_destination_mismatch" };
  }
  const txAmt = decodedTx.DeliverMax ?? decodedTx.Amount;
  if (typeof txAmt !== "string" || BigInt(txAmt) < BigInt(amountDrops)) {
    return { ok: false, status: 402, error: "tx_amount_below_required" };
  }
  if (!hasValidInvoiceBinding(decodedTx, invoiceId)) {
    return { ok: false, status: 402, error: "missing_or_invalid_invoice_binding" };
  }

  // Attempt T54 facilitator settle first if configured; fallback cleanly to direct XRPL Testnet settlement
  const rpc = rpcClient || new XrplRpcClient({ network: "testnet" });
  let settlement = null;
  let facilitatorNote = null;

  if (facilitatorUrl) {
    const fac = await tryFacilitatorSettle(facilitatorUrl, payload);
    if (fac.ok) {
      settlement = {
        txHash: fac.txHash || txHash,
        ledgerIndex: fac.ledgerIndex,
        mode: fac.mode,
      };
    } else {
      facilitatorNote = fac.reason;
    }
  }

  if (!settlement) {
    try {
      settlement = await settleDirectlyOnXrpl(rpc, signedTxBlob, txHash, amountDrops);
    } catch (err) {
      return { ok: false, status: 402, error: "settlement_failed: " + err.message, facilitator_note: facilitatorNote };
    }
  }

  // Mark txHash & invoiceId consumed (replay protection)
  if (consumedTxHashes) consumedTxHashes.add(txHash);
  if (issuedInvoices && issuedInvoices.has(invoiceId)) {
    issuedInvoices.get(invoiceId).redeemed = true;
  }

  const paymentResponse = {
    x402Version: 2,
    success: true,
    network,
    transaction: settlement.txHash || txHash,
    ledgerIndex: settlement.ledgerIndex,
    payer: decodedTx.Account,
    payTo,
    amount: String(amountDrops),
    asset: "XRP",
    invoiceId,
    settlementMode: settlement.mode,
    ...(facilitatorNote ? { facilitatorFallbackNote: facilitatorNote } : {}),
  };

  return {
    ok: true,
    status: 200,
    settlement: paymentResponse,
    responseHeaderValue: encodeBase64Json(paymentResponse),
  };
}
