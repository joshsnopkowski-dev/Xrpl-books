// MIT License — Module 3: Auditor-ready CSV + JSON compliance report writer

import fs from "node:fs/promises";
import path from "node:path";
import { toCsv } from "../../shared/index.js";

const CREDENTIAL_COLS = [
  "ledger_object_id", "ledger_index", "subject", "issuer",
  "credential_type_utf8", "credential_type_hex", "accepted",
  "expiration_utc", "expiration_et", "uri_utf8", "uri_hex", "flags_raw", "flags_decoded",
];

const MPT_ISSUANCE_COLS = [
  "ledger_object_id", "ledger_index", "mpt_issuance_id", "issuer", "sequence",
  "asset_scale", "max_amount", "outstanding_amount", "locked_amount", "transfer_fee",
  "metadata_utf8", "metadata_hex", "flags_raw", "flags_decoded",
  "frozen", "freeze_type", "clawback_enabled",
];

const MPT_TOKEN_COLS = [
  "ledger_object_id", "ledger_index", "account", "mpt_issuance_id",
  "mpt_amount", "locked_amount", "locked", "authorized",
  "frozen", "freeze_type", "clawback_enabled",
  "flags_raw", "flags_decoded",
];

const HOLDINGS_COLS = [
  "object_type", "account", "issuer", "currency", "balance",
  "frozen", "freeze_type", "clawback_enabled", "ledger_index",
];

const DOMAIN_COLS = [
  "domain_id", "ledger_index", "owner", "sequence",
  "accepted_credentials_count", "accepted_credentials_summary",
];

const LOCKED_BALANCE_COLS = [
  "object_type", "ledger_object_id", "ledger_index", "account", "destination",
  "currency", "issuer", "locked_amount", "destination_tag", "source_tag",
];

export async function writeComplianceBundle({ outDir, data }) {
  await fs.mkdir(outDir, { recursive: true });

  const files = {
    reportJson: path.join(outDir, "compliance-report.json"),
    credentialsCsv: path.join(outDir, "credentials.csv"),
    mptIssuancesCsv: path.join(outDir, "mpt-issuances.csv"),
    mptTokensCsv: path.join(outDir, "mpt-tokens.csv"),
    permissionedDomainsCsv: path.join(outDir, "permissioned-domains.csv"),
    lockedBalancesCsv: path.join(outDir, "locked-balances.csv"),
    holdingsCsv: path.join(outDir, "holdings.csv"),
  };

  await Promise.all([
    fs.writeFile(files.reportJson, JSON.stringify(data, null, 2) + "\n", "utf8"),
    fs.writeFile(
      files.credentialsCsv,
      toCsv(data.credentials, CREDENTIAL_COLS, { numericColumns: new Set(["ledger_index", "flags_raw"]) }),
      "utf8"
    ),
    fs.writeFile(
      files.mptIssuancesCsv,
      toCsv(data.mpt_issuances, MPT_ISSUANCE_COLS, {
        numericColumns: new Set(["ledger_index", "sequence", "asset_scale", "max_amount", "outstanding_amount", "locked_amount", "transfer_fee", "flags_raw"]),
      }),
      "utf8"
    ),
    fs.writeFile(
      files.mptTokensCsv,
      toCsv(data.mpt_tokens, MPT_TOKEN_COLS, { numericColumns: new Set(["ledger_index", "mpt_amount", "locked_amount", "flags_raw"]) }),
      "utf8"
    ),
    fs.writeFile(
      files.permissionedDomainsCsv,
      toCsv(data.permissioned_domains, DOMAIN_COLS, { numericColumns: new Set(["ledger_index", "sequence", "accepted_credentials_count"]) }),
      "utf8"
    ),
    fs.writeFile(
      files.holdingsCsv,
      toCsv(data.holdings || [], HOLDINGS_COLS, { numericColumns: new Set(["balance", "ledger_index"]) }),
      "utf8"
    ),
  ]);

  if (data.metadata?.include_locked_balances) {
    await fs.writeFile(
      files.lockedBalancesCsv,
      toCsv(data.locked_balances || [], LOCKED_BALANCE_COLS, {
        numericColumns: new Set(["ledger_index", "locked_amount", "destination_tag", "source_tag"]),
      }),
      "utf8"
    );
  } else {
    delete files.lockedBalancesCsv;
  }

  return { files };
}
