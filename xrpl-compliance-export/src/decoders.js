// MIT License — Module 3: Decoders for Credential, MPTokenIssuance, MPToken, and PermissionedDomain ledger objects

import xrpl from "xrpl";
import {
  decodeHexUtf8,
  formatUtc,
  formatEt,
  parseAmount,
  dropsToXrpString,
  decodeCurrencyCode,
  normalizeDecimalString,
  issuerCapabilities,
  trustLineFreezeState,
  rippleStateFreezeState,
  mptFreezeState,
} from "../../shared/index.js";

export const CREDENTIAL_FLAGS = {
  lsfAccepted: 0x00010000,
};

export const MPT_ISSUANCE_FLAGS = {
  lsfMPTLocked: 0x00000001,
  lsfMPTCanLock: 0x00000002,
  lsfMPTRequireAuth: 0x00000004,
  lsfMPTCanEscrow: 0x00000008,
  lsfMPTCanTrade: 0x00000010,
  lsfMPTCanTransfer: 0x00000020,
  lsfMPTCanClawback: 0x00000040,
};

export const MPT_TOKEN_FLAGS = {
  lsfMPTLocked: 0x00000001,
  lsfMPTAuthorized: 0x00000002,
};

export function decodeBitFlags(flagsNum, flagMap) {
  const n = Number(flagsNum || 0);
  const active = [];
  for (const [name, bit] of Object.entries(flagMap)) {
    if ((n & bit) !== 0) active.push(name);
  }
  return active;
}

/**
 * Compute canonical 48-hex-char MPTokenIssuanceID = uint32be(Sequence) + 20-byte AccountID(Issuer).
 */
export function computeMptIssuanceId(issuer, sequence) {
  if (!issuer || sequence === undefined || sequence === null) return "";
  const seqBuf = Buffer.alloc(4);
  seqBuf.writeUInt32BE(Number(sequence), 0);
  const acctBytes = xrpl.decodeAccountID(issuer);
  return Buffer.concat([seqBuf, Buffer.from(acctBytes)]).toString("hex").toUpperCase();
}

export function decodeCredentialObject(obj, ledgerIndex) {
  const flags = decodeBitFlags(obj.Flags, CREDENTIAL_FLAGS);
  const credType = decodeHexUtf8(obj.CredentialType || "");
  const uri = decodeHexUtf8(obj.URI || "");
  return {
    object_type: "Credential",
    ledger_object_id: obj.index || "",
    ledger_index: ledgerIndex ?? "",
    subject: obj.Subject || "",
    issuer: obj.Issuer || "",
    credential_type_utf8: credType.isValidUtf8 ? credType.utf8 : "<binary>",
    credential_type_hex: credType.hex,
    accepted: flags.includes("lsfAccepted"),
    expiration_utc: obj.Expiration !== undefined ? formatUtc(obj.Expiration) : "",
    expiration_et: obj.Expiration !== undefined ? formatEt(obj.Expiration) : "",
    uri_utf8: uri.isValidUtf8 ? uri.utf8 : "<binary>",
    uri_hex: uri.hex,
    flags_raw: Number(obj.Flags || 0),
    flags_decoded: flags.join("|"),
  };
}

export function decodeMptIssuanceObject(obj, ledgerIndex) {
  const flags = decodeBitFlags(obj.Flags, MPT_ISSUANCE_FLAGS);
  const meta = decodeHexUtf8(obj.MPTokenMetadata || "");
  const issuanceId = obj.mpt_issuance_id || computeMptIssuanceId(obj.Issuer, obj.Sequence);
  return {
    object_type: "MPTokenIssuance",
    ledger_object_id: obj.index || "",
    ledger_index: ledgerIndex ?? "",
    mpt_issuance_id: issuanceId,
    issuer: obj.Issuer || "",
    sequence: Number(obj.Sequence ?? 0),
    asset_scale: Number(obj.AssetScale ?? 0),
    max_amount: obj.MaximumAmount !== undefined ? String(obj.MaximumAmount) : "",
    outstanding_amount: obj.OutstandingAmount !== undefined ? String(obj.OutstandingAmount) : "0",
    locked_amount: obj.LockedAmount !== undefined ? String(obj.LockedAmount) : "",
    transfer_fee: Number(obj.TransferFee ?? 0),
    metadata_utf8: meta.isValidUtf8 ? meta.utf8 : "<binary>",
    metadata_hex: meta.hex,
    flags_raw: Number(obj.Flags || 0),
    flags_decoded: flags.join("|"),
    frozen: flags.includes("lsfMPTLocked"),
    freeze_type: flags.includes("lsfMPTLocked") ? "lsfMPTLocked" : "",
    clawback_enabled: flags.includes("lsfMPTCanClawback"),
  };
}

export function decodeMptTokenObject(obj, ledgerIndex, issuanceObj = {}) {
  const flags = decodeBitFlags(obj.Flags, MPT_TOKEN_FLAGS);
  const freeze = mptFreezeState(obj, issuanceObj);
  return {
    object_type: "MPToken",
    ledger_object_id: obj.index || "",
    ledger_index: ledgerIndex ?? "",
    account: obj.Account || "",
    mpt_issuance_id: obj.MPTokenIssuanceID || "",
    mpt_amount: obj.MPTAmount !== undefined ? String(obj.MPTAmount) : "0",
    locked_amount: obj.LockedAmount !== undefined ? String(obj.LockedAmount) : "",
    locked: flags.includes("lsfMPTLocked"),
    authorized: flags.includes("lsfMPTAuthorized"),
    frozen: freeze.frozen,
    freeze_type: freeze.freeze_type,
    clawback_enabled: freeze.clawback_enabled,
    flags_raw: Number(obj.Flags || 0),
    flags_decoded: flags.join("|"),
  };
}

export function decodeTrustLineHolding(line, holder, ledgerIndex, issuerCaps = {}) {
  const freeze = trustLineFreezeState(line, issuerCaps);
  return {
    object_type: "TrustLine",
    ledger_object_id: "",
    ledger_index: ledgerIndex ?? "",
    account: holder,
    issuer: line.account || "",
    currency: decodeCurrencyCode(line.currency || ""),
    currency_raw: line.currency || "",
    balance: normalizeDecimalString(line.balance ?? "0"),
    frozen: freeze.frozen,
    freeze_type: freeze.freeze_type,
    clawback_enabled: freeze.clawback_enabled,
    global_freeze: Boolean(issuerCaps.global_freeze),
  };
}

export function decodeRippleStateHolding(obj, holder, ledgerIndex, issuerCaps = {}) {
  const freeze = rippleStateFreezeState(obj, holder, issuerCaps);
  const low = obj.LowLimit?.issuer || "";
  const high = obj.HighLimit?.issuer || "";
  const issuer = holder === low ? high : low;
  return {
    object_type: "RippleState",
    ledger_object_id: obj.index || "",
    ledger_index: ledgerIndex ?? "",
    account: holder,
    issuer,
    currency: decodeCurrencyCode(obj.Balance?.currency || obj.LowLimit?.currency || ""),
    currency_raw: obj.Balance?.currency || "",
    balance: normalizeDecimalString(obj.Balance?.value ?? "0"),
    frozen: freeze.frozen,
    freeze_type: freeze.freeze_type,
    clawback_enabled: freeze.clawback_enabled,
    flags_raw: freeze.flags_raw,
  };
}

export { issuerCapabilities };

export function decodePermissionedDomainObject(obj, ledgerIndex) {
  const acceptedList = Array.isArray(obj.AcceptedCredentials) ? obj.AcceptedCredentials : [];
  const decodedCreds = acceptedList
    .map((entry) => entry?.Credential || entry)
    .filter(Boolean)
    .map((c) => {
      const ct = decodeHexUtf8(c.CredentialType || "");
      return {
        issuer: c.Issuer || "",
        credential_type_utf8: ct.isValidUtf8 ? ct.utf8 : "<binary>",
        credential_type_hex: ct.hex,
      };
    });

  return {
    object_type: "PermissionedDomain",
    domain_id: obj.index || "",
    ledger_index: ledgerIndex ?? "",
    owner: obj.Owner || "",
    sequence: Number(obj.Sequence ?? 0),
    accepted_credentials_count: decodedCreds.length,
    accepted_credentials_summary: decodedCreds
      .map((c) => c.issuer + ":" + c.credential_type_utf8)
      .join(" | "),
    accepted_credentials: decodedCreds,
  };
}

function amountFields(raw) {
  const parsed = parseAmount(raw);
  return {
    currency: parsed.currency,
    issuer: parsed.issuer,
    amount: parsed.value,
    amount_raw: typeof raw === "string" ? raw : JSON.stringify(raw ?? ""),
    kind: parsed.kind,
  };
}

export function decodeEscrowObject(obj, ledgerIndex) {
  const amt = amountFields(obj.Amount);
  const lockedAmount = obj.LockedAmount !== undefined ? normalizeDecimalString(obj.LockedAmount) : amt.amount;
  return {
    object_type: "Escrow",
    ledger_object_id: obj.index || "",
    ledger_index: ledgerIndex ?? "",
    account: obj.Account || "",
    destination: obj.Destination || "",
    currency: amt.currency,
    issuer: amt.issuer,
    locked_amount: lockedAmount,
    amount_raw: amt.amount_raw,
    destination_tag: obj.DestinationTag !== undefined ? String(obj.DestinationTag) : "",
    source_tag: obj.SourceTag !== undefined ? String(obj.SourceTag) : "",
    finish_after_utc: obj.FinishAfter !== undefined ? formatUtc(obj.FinishAfter) : "",
    cancel_after_utc: obj.CancelAfter !== undefined ? formatUtc(obj.CancelAfter) : "",
    condition: obj.Condition || "",
  };
}

export function decodePayChannelObject(obj, ledgerIndex) {
  const amountDrops = String(obj.Amount ?? "0");
  const balanceDrops = String(obj.Balance ?? "0");
  let remainingDrops = "0";
  try {
    const remaining = BigInt(amountDrops) - BigInt(balanceDrops);
    remainingDrops = remaining > 0n ? remaining.toString() : "0";
  } catch {
    remainingDrops = "0";
  }
  return {
    object_type: "PayChannel",
    ledger_object_id: obj.index || "",
    ledger_index: ledgerIndex ?? "",
    account: obj.Account || "",
    destination: obj.Destination || "",
    currency: "XRP",
    issuer: "",
    channel_amount: dropsToXrpString(amountDrops),
    channel_balance: dropsToXrpString(balanceDrops),
    locked_amount: dropsToXrpString(remainingDrops),
    destination_tag: obj.DestinationTag !== undefined ? String(obj.DestinationTag) : "",
    source_tag: obj.SourceTag !== undefined ? String(obj.SourceTag) : "",
    settle_delay: Number(obj.SettleDelay ?? 0),
    expiration_utc: obj.Expiration !== undefined ? formatUtc(obj.Expiration) : "",
    cancel_after_utc: obj.CancelAfter !== undefined ? formatUtc(obj.CancelAfter) : "",
  };
}
