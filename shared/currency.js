// MIT License — Shared XRPL currency & delivered_amount parsing utilities

import { decodeHexUtf8 } from "./hex.js";
import { normalizeDecimalString } from "./decimal.js";

export const RLUSD_CURRENCY_HEX = "524C555344000000000000000000000000000000";
export const DROPS_PER_XRP = 1_000_000n;

/**
 * Convert XRP drops (string or bigint or integer) to exact decimal XRP string without float drift.
 */
export function dropsToXrpString(drops) {
  if (drops === null || drops === undefined || drops === "") return "0";
  const str = String(drops).trim();
  const neg = str.startsWith("-");
  const abs = BigInt(neg ? str.slice(1) : str);
  const whole = abs / DROPS_PER_XRP;
  const frac = abs % DROPS_PER_XRP;
  if (frac === 0n) return `${neg ? "-" : ""}${whole.toString()}`;
  const fracStr = frac.toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toString()}.${fracStr}`;
}

/**
 * Convert decimal XRP string to drops string.
 */
export function xrpToDropsString(xrp) {
  const s = String(xrp).trim();
  if (!/^-?\d+(\.\d{1,6})?$/.test(s)) {
    throw new Error(`Invalid XRP amount: ${xrp}`);
  }
  const neg = s.startsWith("-");
  const [w, f = ""] = (neg ? s.slice(1) : s).split(".");
  const drops = BigInt(w) * DROPS_PER_XRP + BigInt(f.padEnd(6, "0"));
  return `${neg ? "-" : ""}${drops.toString()}`;
}

/**
 * Decode an XRPL currency code (3-char ASCII or 40-char hex like RLUSD).
 */
export function decodeCurrencyCode(code) {
  if (!code || typeof code !== "string") return "";
  const trimmed = code.trim();
  if (trimmed === "XRP") return "XRP";
  if (trimmed.length === 3) return trimmed;
  if (/^[0-9A-Fa-f]{40}$/.test(trimmed)) {
    // Strip trailing 00 bytes
    const stripped = trimmed.replace(/(00)+$/, "");
    if (stripped.length > 0 && stripped.length % 2 === 0) {
      const dec = decodeHexUtf8(stripped);
      if (dec.isValidUtf8 && /^[\x20-\x7E]+$/.test(dec.utf8)) {
        return dec.utf8.trim();
      }
    }
    return trimmed.toUpperCase();
  }
  return trimmed;
}

/**
 * Encode a currency symbol (e.g. "RLUSD") to XRPL canonical currency code (3-char or 40-hex).
 */
export function encodeCurrencyCode(symbol) {
  const s = String(symbol).trim();
  if (s === "XRP" || s.length === 3) return s;
  if (/^[0-9A-Fa-f]{40}$/.test(s)) return s.toUpperCase();
  const hex = Buffer.from(s, "utf8").toString("hex").toUpperCase();
  if (hex.length > 40) throw new Error(`Currency symbol too long for XRPL: ${symbol}`);
  return hex.padEnd(40, "0");
}

/**
 * Parse an XRPL amount field (XRP drops string, IOU object, or MPT object).
 */
export function parseAmount(raw) {
  if (raw === null || raw === undefined) {
    return { currency: "", currency_raw: "", issuer: "", value: "0", kind: "unknown" };
  }
  if (typeof raw === "string") {
    return {
      currency: "XRP",
      currency_raw: "XRP",
      issuer: "",
      value: dropsToXrpString(raw),
      drops: raw,
      kind: "xrp",
    };
  }
  if (typeof raw === "object") {
    if (raw.mpt_issuance_id) {
      return {
        currency: `MPT:${raw.mpt_issuance_id}`,
        currency_raw: raw.mpt_issuance_id,
        issuer: "",
        value: normalizeDecimalString(raw.value ?? "0"),
        kind: "mpt",
      };
    }
    const rawCode = String(raw.currency || "");
    return {
      currency: decodeCurrencyCode(rawCode),
      currency_raw: rawCode,
      issuer: String(raw.issuer || ""),
      value: normalizeDecimalString(raw.value ?? "0"),
      kind: "iou",
    };
  }
  return { currency: "", currency_raw: "", issuer: "", value: "0", kind: "unknown" };
}

/**
 * Strictly extract delivered_amount from transaction metadata.
 * Never silently fall back to tx.Amount when partial payment flag (tfPartialPayment = 0x00020000) is set
 * or delivered_amount is "unavailable".
 */
export function extractDeliveredAmount(tx, meta) {
  const delivered = meta?.delivered_amount ?? meta?.DeliveredAmount;
  if (delivered !== undefined && delivered !== null) {
    if (delivered === "unavailable") {
      return { ...parseAmount(null), unavailable: true };
    }
    return { ...parseAmount(delivered), unavailable: false, source: "meta.delivered_amount" };
  }
  // If tx failed (not tesSUCCESS), nothing was delivered
  if (meta?.TransactionResult && meta.TransactionResult !== "tesSUCCESS") {
    const base = parseAmount(tx?.DeliverMax ?? tx?.Amount);
    return { ...base, value: "0", unavailable: false, source: "failed_tx" };
  }
  // Check tfPartialPayment flag (0x00020000)
  const flags = Number(tx?.Flags ?? 0);
  if ((flags & 0x00020000) !== 0) {
    return { ...parseAmount(null), unavailable: true, source: "partial_missing_delivered" };
  }
  return { ...parseAmount(tx?.DeliverMax ?? tx?.Amount), unavailable: false, source: "tx.Amount_fallback" };
}
