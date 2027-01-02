# XRPL Books

Open-source XRPL/RLUSD business and compliance tooling built on shared Node.js ESM utilities (MIT License). The toolkit is **XRPL Books**: `xrpl-reconcile`, `xrpl-compliance-export`, and `pdfua-x402-api`.

- Live website: https://xrplbooks.com
- GitHub repository: https://github.com/joshsnopkowski-dev/Xrpl-books

XRPL Books is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Ripple Labs Inc. or the XRP Ledger Foundation. XRP is a registered trademark of the XRP Ledger Foundation.

---

## Architecture

```
xrpl-suite/
├── shared/                   # Shared XRPL JSON-RPC failover client, Ripple-epoch UTC/ET time,
│                             # hex/UTF-8 decoders, currency/delivered_amount parser, formula-safe CSV
├── xrpl-reconcile/           # Module 1: XRPL/RLUSD Business Reconciliation Kit (CLI + library)
├── pdfua-x402-api/           # Module 2: Dual-Rail PDF/UA-1 Validator API (x402 XRPL Testnet + API-Key stub)
├── xrpl-compliance-export/   # Module 3: Credentials, MPT & Permissioned Domain Compliance Exporter (CLI)
├── site/                     # Static Cloudflare Pages site source
├── README.md
├── TEST-RESULTS.md
└── LICENSE                   # MIT
```

---

## Quickstart

Requires **Node.js 22+** (tested on Node v22.24.0). For Module 2 (`pdfua-x402-api`), requires local `veraPDF` and Java 21 JRE (defaults to `/workspace/money/tools/verapdf/verapdf` and `/workspace/money/tools/jdk-21.0.13.1+2-jre`).

```bash
git clone https://github.com/joshsnopkowski-dev/Xrpl-books.git
cd Xrpl-books
npm install
npm test
```

`npm test` currently reports 99 tests: 98 passed and 1 skipped when the local `veraPDF` binary is not installed. See [TEST-RESULTS.md](./TEST-RESULTS.md).

---

## Module 1 — `xrpl-reconcile`

Read-only XRPL/RLUSD receipt exporter and invoice reconciliation engine. Preserves fields that ordinary XRPL CSV exporters omit: **DestinationTag, SourceTag, InvoiceID, decoded UTF-8 + raw hex Memos, currency/issuer (including RLUSD hex `524C555344...`), and strict delivered amounts**.

Supported receipt types:
- **Payment:** amount from `meta.delivered_amount`
- **CheckCash:** amount from `meta.delivered_amount`; sender, Destination, DestinationTag, and InvoiceID from the DeletedNode `Check`; the CheckCash `Account` is the casher
- **EscrowFinish:** Amount, sender, Destination, and DestinationTag from the DeletedNode `Escrow` (not `delivered_amount`, not the destination balance delta)
- **EscrowCreate:** not exported as income
- **EscrowCancel:** refund back to the original sender; not treated as invoice income
- **PaymentChannelClaim:** receipt is the increase in the channel `Balance`; close-only or renew-only claims are not receipts
- **AccountDelete:** successful deletes are XRP receipts with `receipt_type` `account_delete`. Amount comes from `meta.delivered_amount` (the string `unavailable` is treated like a Payment). If `delivered_amount` is absent, the exporter uses the destination AccountRoot Balance increase, then the deleted AccountRoot previous Balance minus Fee. DestinationTag, SourceTag, memos, and the owner-reserve-increment fee are kept. Incoming sweeps can match an XRP invoice by DestinationTag; they never satisfy a non-XRP invoice. Failed deletes (`tec*`) follow the existing failed-row path: delivered `0`, exported only when `includeFailed` is true
- **Clawback / AMMClawback:** recorded as negative adjustments with `receipt_type` `clawback` when the exported account is the holder whose issued tokens were clawed back

`transactions.csv` includes `receipt_type`, `parent_batch_id` (`meta.ParentBatchID`), and freeze columns `frozen`, `freeze_type`, and `clawback_enabled`. Outgoing and self Payment rows also include `source_currency`, `source_issuer`, `source_amount`, and `source_amount_method`, appended after `memo_hex` so existing column positions stay stable. `source_amount` is the amount debited from the exported account by that transaction, excluding the XRP network fee in `fee_xrp`. It is computed from metadata balance deltas, not from `SendMax`: XRP uses AccountRoot `PreviousFields.Balance − FinalFields.Balance − Fee`; IOU uses the sign-correct RippleState change on the exported account's trust line with the source issuer (RippleState `Balance` is from the low account's perspective); MPT uses the exported account's `MPToken` `MPTAmount` decrease. `source_amount_method` is `metadata_balance_delta`, `same_as_delivered` (plain same-asset payment with no transfer fee), or `unavailable`. Incoming rows leave the source columns blank. Failed (`tec*`) outgoing Payments report `source_amount` `0`. If more than one source asset changes, metadata is missing, or the exported account is itself the issuer of the source IOU, the method is `unavailable` and `source_amount` is `UNAVAILABLE`. Invoice matching still keys on incoming `delivered_amount`. `summary.json` and the proof-of-payment report count outgoing rows where the source side differs from delivered as `cross_currency_or_fee_outgoing`.

At export time the tool checks current trust-line freeze and deep-freeze flags, issuer `GlobalFreeze`, MPT lock (`lsfMPTLocked`), and whether the issuer has clawback enabled (`lsfAllowTrustLineClawback` or MPT `lsfMPTCanClawback`). Warnings are also written to `freeze-warnings.json`. The exporter accepts `account_tx` rows (`meta` + `tx`), API v2 `tx_json`, and expanded ledger rows that name metadata `metaData`.

A later clawback is netted against a matched invoice. The invoice status becomes `clawed_back` instead of `exact_match`, and the original payment row stays in the audit trail.

IOU and MPT amounts are parsed with exact decimal arithmetic, including XRPL scientific notation such as `1000000000000000e3`. CSV and JSON outputs write plain decimal strings with no exponent and no 9-decimal truncation, so values with 12–16 significant digits stay intact. XRP drop conversion is unchanged. Invalid amount strings fail with an error that names the transaction hash.

On Mainnet, RLUSD invoice matching still requires issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De`. A wrong or missing issuer is recorded as `issuer_mismatch` on every receipt path.

### CLI Usage

```bash
# Export receipts only (Testnet or Mainnet read-only)
node xrpl-reconcile/bin/xrpl-reconcile.js export \
  --account rEXa6j7EfSLCdD4b55ZcK9m2dDH1kaDHMW \
  --network testnet \
  --out ./out

# Export & reconcile against an invoice CSV for a calendar month
node xrpl-reconcile/bin/xrpl-reconcile.js reconcile \
  --account rEXa6j7EfSLCdD4b55ZcK9m2dDH1kaDHMW \
  --invoices xrpl-reconcile/sample-output/invoices.csv \
  --network testnet \
  --from 2026-12-01 --to 2026-12-31 --tz America/New_York \
  --out ./out
```

`--from` / `--to` accept `YYYY-MM-DD` or an ISO date-time. Date-only values are inclusive calendar days in `--tz` (default `America/New_York`, matching `timestamp_et`; `UTC` is supported): `--from` is the start of that day and `--to` is the end of that day. A date-time with `Z` or a numeric offset is honored exactly. A date-time without an offset is interpreted in `--tz`, never the host machine's local zone. Invalid values, an unknown timezone, or `--from` after `--to` exit non-zero. The resolved UTC period is recorded on the payments result, in `summary.json`, and in the CLI JSON stdout. If `account_tx` paging hits `maxPages` while a marker is still present, the export sets `history_truncated: true` and warns on stderr instead of silently returning a partial history. When `--from` is set, paging stops once a page's oldest transaction is older than that bound.

**Outputs:** `transactions.csv`, `reconciliation.csv`, `proof-of-payment.md`, `summary.json`, `freeze-warnings.json`.
Flags `exact_match`, `underpaid`, `overpaid`, `missing`, `issuer_mismatch`, `clawed_back`, and `unmatched_payment`, sums multi-payment installments, and warns on duplicate exact payments. CSV string fields are protected against spreadsheet formula injection (`=`, `+`, `-`, `@`).

---

## Module 2 — `pdfua-x402-api`

Local HTTP API wrapping `veraPDF` (`--flavour ua1 --format json`) behind dual payment rails:
1. **x402 v2 XRPL Exact Scheme (`xrpl:1` Testnet):** Returns `HTTP 402 Payment Required` with base64 `PAYMENT-REQUIRED` challenge (`scheme: "exact"`, `network: "xrpl:1"`, `asset: "XRP"`, `extra.invoiceId`, `extra.sourceTag`). Accepts signed XRPL Payment blobs in `PAYMENT-SIGNATURE`, verifies invoice binding (`InvoiceID = SHA256(invoiceId)` or `MemoData = HEX(invoiceId)`), settles via T54 facilitator with direct XRPL Testnet fallback, enforces replay protection (`HTTP 409` on reuse), and returns `PAYMENT-RESPONSE` + structured PDF/UA-1 JSON. Settlement stays Payment-only.
2. **Local Stripe / API-Key Bypass Stub:** `X-API-Key` header validated against a local env/config stub (no live Stripe keys).

### CLI Usage

```bash
node pdfua-x402-api/bin/pdfua-x402-api.js \
  --port 4020 \
  --pay-to <rTestnetAddress> \
  --price-drops 10000 \
  --api-key dev-local-stripe-stub-key
```

Endpoints: `GET /health`, `GET /pricing`, `POST /validate` (`application/pdf` or `multipart/form-data`, 10 MB limit, `%PDF-` magic-byte validation).

---

## Module 3 — `xrpl-compliance-export`

Read-only auditor-ready CLI querying live XRPL Mainnet/Testnet public RPC (`account_objects` with server-side type filtering + pinned ledger index pagination) for:
- **`Credential`** (subject, issuer, decoded `CredentialType`, `lsfAccepted`, expiration UTC/ET, decoded URI)
- **`MPTokenIssuance`** (canonical 48-hex `mpt_issuance_id`, scale, max/outstanding, `LockedAmount` when present, transfer fee, decoded flags & metadata, MPT lock and clawback capability)
- **`MPToken`** (holder, issuance ID, balance, `LockedAmount` when present, `lsfMPTLocked` / `lsfMPTAuthorized`, freeze and clawback-capability flags)
- **`PermissionedDomain`** (domain ID, owner, accepted credentials list with decoded types)
- **Holdings** (`holdings.csv`): trust-line and MPT balances with freeze / deep-freeze / MPT lock flags and issuer clawback capability
- Optional **locked balances** (`--locked-balances`): open `Escrow` and `PayChannel` objects, including token/MPT escrow amounts and `LockedAmount` where present

### CLI Usage

```bash
node xrpl-compliance-export/bin/xrpl-compliance-export.js \
  --account rhcS3u4iwzTTKTkKb6ahDFyJeNPRiXyCWt,rwC4R5XhGmb22NXfBWbyNEGUVkAjy7Q7Ax \
  --network testnet \
  --out ./out

node xrpl-compliance-export/bin/xrpl-compliance-export.js \
  --account rKAmWHpuP35UGJtjrLRSWj19RiC2DTRCuf \
  --network mainnet \
  --locked-balances \
  --out ./out
```

**Outputs:** `compliance-report.json`, `credentials.csv`, `mpt-issuances.csv`, `mpt-tokens.csv`, `permissioned-domains.csv`, and `locked-balances.csv` when `--locked-balances` is set.

---

## License

MIT — see [LICENSE](./LICENSE).
