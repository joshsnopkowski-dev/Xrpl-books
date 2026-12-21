// MIT License — Module 3: Live XRPL compliance object fetcher

import { XrplRpcClient, formatUtc, formatEt } from "../../shared/index.js";
import {
  decodeCredentialObject,
  decodeMptIssuanceObject,
  decodeMptTokenObject,
  decodePermissionedDomainObject,
} from "./decoders.js";

const COMPLIANCE_OBJECT_TYPES = [
  "credential",
  "mpt_issuance",
  "mptoken",
  "permissioned_domain",
];

/**
 * Fetch and decode all Credential, MPTokenIssuance, MPToken, and PermissionedDomain objects
 * owned by or associated with one or more XRPL accounts.
 * Uses server-side account_objects type filters so huge issuers (with 10k+ trustlines) query cleanly & fast.
 */
export async function fetchComplianceExport({
  accounts,
  network = "testnet",
  endpoints,
  client,
}) {
  const accountList = Array.isArray(accounts) ? accounts : [accounts];
  const rpc = client || new XrplRpcClient({ network, endpoints });
  const queriedAt = new Date();

  const credentials = [];
  const mptIssuances = [];
  const mptTokens = [];
  const permissionedDomains = [];
  const seenIds = new Set();

  let ledgerIndex = null;
  let ledgerHash = null;
  const accountSummaries = [];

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
      COMPLIANCE_OBJECT_TYPES.map((type) =>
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
            mptTokens.push(decodeMptTokenObject(obj, res.ledger_index));
            break;
          case "PermissionedDomain":
            if (id) seenIds.add(id);
            permissionedDomains.push(decodePermissionedDomainObject(obj, res.ledger_index));
            break;
          default:
            break;
        }
      }
    }

    accountSummaries.push({
      account,
      balance_drops: infoRes?.account_data?.Balance ?? null,
      owner_count: infoRes?.account_data?.OwnerCount ?? null,
      compliance_objects_found: totalScanned,
    });
  }

  return {
    metadata: {
      network,
      accounts: accountList,
      ledger_index: ledgerIndex,
      ledger_hash: ledgerHash,
      queried_at_utc: formatUtc(queriedAt),
      queried_at_et: formatEt(queriedAt),
      account_summaries: accountSummaries,
    },
    counts: {
      credentials: credentials.length,
      mpt_issuances: mptIssuances.length,
      mpt_tokens: mptTokens.length,
      permissioned_domains: permissionedDomains.length,
      total: credentials.length + mptIssuances.length + mptTokens.length + permissionedDomains.length,
    },
    credentials,
    mpt_issuances: mptIssuances,
    mpt_tokens: mptTokens,
    permissioned_domains: permissionedDomains,
  };
}
