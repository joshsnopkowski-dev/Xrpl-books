// MIT License — Module 3: Live XRPL compliance object fetcher

import { XrplRpcClient, formatUtc, formatEt, decimalIsPositive } from "../../shared/index.js";
import {
  decodeCredentialObject,
  decodeMptIssuanceObject,
  decodeMptTokenObject,
  decodePermissionedDomainObject,
  decodeEscrowObject,
  decodePayChannelObject,
  decodeTrustLineHolding,
  issuerCapabilities,
} from "./decoders.js";

const COMPLIANCE_OBJECT_TYPES = [
  "credential",
  "mpt_issuance",
  "mptoken",
  "permissioned_domain",
];

const LOCKED_BALANCE_OBJECT_TYPES = [
  "escrow",
  "payment_channel",
];

/**
 * Fetch and decode all Credential, MPTokenIssuance, MPToken, and PermissionedDomain objects
 * owned by or associated with one or more XRPL accounts.
 * Uses server-side account_objects type filters so huge issuers (with 10k+ trustlines) query cleanly & fast.
 * When includeLockedBalances is true, also lists open Escrow and PayChannel objects.
 */
export async function fetchComplianceExport({
  accounts,
  network = "testnet",
  endpoints,
  client,
  includeLockedBalances = false,
}) {
  const accountList = Array.isArray(accounts) ? accounts : [accounts];
  const rpc = client || new XrplRpcClient({ network, endpoints });
  const queriedAt = new Date();

  const credentials = [];
  const mptIssuances = [];
  const mptTokens = [];
  const permissionedDomains = [];
  const escrows = [];
  const payChannels = [];
  const holdings = [];
  const seenIds = new Set();
  const issuerCache = new Map();

  async function capsFor(issuer, rpc) {
    if (!issuer) return {};
    if (issuerCache.has(issuer)) return issuerCache.get(issuer);
    try {
      const info = await rpc.request("account_info", { account: issuer, ledger_index: "validated" });
      const caps = issuerCapabilities(info);
      issuerCache.set(issuer, caps);
      return caps;
    } catch {
      const caps = { issuer, global_freeze: false, clawback_enabled: false };
      issuerCache.set(issuer, caps);
      return caps;
    }
  }

  let ledgerIndex = null;
  let ledgerHash = null;
  const accountSummaries = [];

  const types = includeLockedBalances
    ? [...COMPLIANCE_OBJECT_TYPES, ...LOCKED_BALANCE_OBJECT_TYPES]
    : COMPLIANCE_OBJECT_TYPES;

  for (const account of accountList) {
    const infoRes = await rpc
      .request("account_info", { account, ledger_index: "validated" })
      .catch((e) => ({ error: e.message }));

    const pinnedLedger = infoRes?.ledger_index ?? "validated";
    if (ledgerIndex === null && infoRes?.ledger_index) {
      ledgerIndex = infoRes.ledger_index;
      ledgerHash = infoRes.ledger_hash ?? null;
    }

    const typeResults = await Promise.all(
      types.map((type) =>
        rpc.getAllAccountObjects(account, { type, ledgerIndex: pinnedLedger })
      )
    );

    let totalScanned = 0;
    for (const res of typeResults) {
      if (ledgerIndex === null && res.ledger_index) {
        ledgerIndex = res.ledger_index;
        ledgerHash = res.ledger_hash;
      }
      totalScanned += res.account_objects.length;
      for (const obj of res.account_objects) {
        const id = obj.index || "";
        if (id && seenIds.has(id)) continue;

        switch (obj.LedgerEntryType) {
          case "Credential":
            if (id) seenIds.add(id);
            credentials.push(decodeCredentialObject(obj, res.ledger_index));
            break;
          case "MPTokenIssuance":
            if (id) seenIds.add(id);
            mptIssuances.push(decodeMptIssuanceObject(obj, res.ledger_index));
            break;
          case "MPToken":
            if (id) seenIds.add(id);
            {
              let issuance = {};
              const issuanceId = obj.MPTokenIssuanceID || "";
              if (issuanceId) {
                try {
                  const entry = await rpc.request("ledger_entry", {
                    mpt_issuance: issuanceId,
                    ledger_index: pinnedLedger,
                  });
                  issuance = entry.node || {};
                } catch {
                  issuance = {};
                }
              }
              const decoded = decodeMptTokenObject(obj, res.ledger_index, issuance);
              mptTokens.push(decoded);
              holdings.push({
                object_type: "MPToken",
                account: decoded.account,
                issuer: issuance.Issuer || "",
                currency: "MPT:" + decoded.mpt_issuance_id,
                balance: decoded.mpt_amount,
                frozen: decoded.frozen,
                freeze_type: decoded.freeze_type,
                clawback_enabled: decoded.clawback_enabled,
                ledger_index: decoded.ledger_index,
              });
            }
            break;
          case "PermissionedDomain":
            if (id) seenIds.add(id);
            permissionedDomains.push(decodePermissionedDomainObject(obj, res.ledger_index));
            break;
          case "Escrow":
            if (!includeLockedBalances) break;
            if (id) seenIds.add(id);
            escrows.push(decodeEscrowObject(obj, res.ledger_index));
            break;
          case "PayChannel":
            if (!includeLockedBalances) break;
            if (id) seenIds.add(id);
            payChannels.push(decodePayChannelObject(obj, res.ledger_index));
            break;
          default:
            break;
        }
      }
    }

    try {
      const lineRes = await rpc.getAllAccountLines(account, { ledgerIndex: pinnedLedger, maxPages: 5 });
      for (const line of lineRes.lines || []) {
        // Keep positive holdings, plus any frozen line even at a zero balance.
        const frozenLine = Boolean(line.freeze || line.freeze_peer || line.deep_freeze || line.deep_freeze_peer);
        let positiveBalance = false;
        try {
          positiveBalance = decimalIsPositive(line.balance ?? "0");
        } catch {
          throw new Error(
            "Invalid decimal amount: " + line.balance + " on trust line " + (line.account || "") + "/" + (line.currency || "")
          );
        }
        if (!positiveBalance && !frozenLine) continue;
        const caps = await capsFor(line.account, rpc);
        holdings.push(decodeTrustLineHolding(line, account, lineRes.ledger_index ?? pinnedLedger, caps));
      }
    } catch (err) {
      if (String(err?.message || err).startsWith("Invalid decimal amount")) throw err;
      // Holdings freeze flags are best-effort if account_lines is unavailable.
    }

    accountSummaries.push({
      account,
      balance_drops: infoRes?.account_data?.Balance ?? null,
      owner_count: infoRes?.account_data?.OwnerCount ?? null,
      account_flags: infoRes?.account_data?.Flags ?? null,
      global_freeze: Boolean(infoRes?.account_flags?.globalFreeze),
      clawback_enabled: Boolean(infoRes?.account_flags?.allowTrustLineClawback),
      compliance_objects_found: totalScanned,
    });
  }

  const lockedBalances = includeLockedBalances
    ? [
        ...escrows.map((row) => ({
          object_type: row.object_type,
          ledger_object_id: row.ledger_object_id,
          ledger_index: row.ledger_index,
          account: row.account,
          destination: row.destination,
          currency: row.currency,
          issuer: row.issuer,
          locked_amount: row.locked_amount,
          destination_tag: row.destination_tag,
          source_tag: row.source_tag,
        })),
        ...payChannels.map((row) => ({
          object_type: row.object_type,
          ledger_object_id: row.ledger_object_id,
          ledger_index: row.ledger_index,
          account: row.account,
          destination: row.destination,
          currency: row.currency,
          issuer: row.issuer,
          locked_amount: row.locked_amount,
          destination_tag: row.destination_tag,
          source_tag: row.source_tag,
        })),
      ]
    : [];

  return {
    metadata: {
      network,
      accounts: accountList,
      ledger_index: ledgerIndex,
      ledger_hash: ledgerHash,
      queried_at_utc: formatUtc(queriedAt),
      queried_at_et: formatEt(queriedAt),
      include_locked_balances: Boolean(includeLockedBalances),
      account_summaries: accountSummaries,
    },
    counts: {
      credentials: credentials.length,
      mpt_issuances: mptIssuances.length,
      mpt_tokens: mptTokens.length,
      permissioned_domains: permissionedDomains.length,
      escrows: escrows.length,
      pay_channels: payChannels.length,
      locked_balances: lockedBalances.length,
      holdings: holdings.length,
      frozen_holdings: holdings.filter((h) => h.frozen).length,
      total: credentials.length + mptIssuances.length + mptTokens.length + permissionedDomains.length
        + holdings.length
        + (includeLockedBalances ? lockedBalances.length : 0),
    },
    credentials,
    mpt_issuances: mptIssuances,
    mpt_tokens: mptTokens,
    permissioned_domains: permissionedDomains,
    escrows,
    pay_channels: payChannels,
    locked_balances: lockedBalances,
    holdings,
  };
}
