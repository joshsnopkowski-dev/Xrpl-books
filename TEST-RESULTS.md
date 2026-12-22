# XRPL Picks-and-Shovels Suite — Verification & Test Results

**Verified:** Monday, Dec 21, 2026 (EST / UTC-5)
**Cost:** $0.00 (XRPL Testnet faucet + public read-only Mainnet/Testnet RPC only)
**Publishing / External Accounts:** None (local only, ready for Josh's review)

---

## Summary Pass/Fail Matrix

| Suite / Module | Tests Run | Passed | Failed | Live Network Verified |
|---|---:|---:|---:|---|
| `shared/` (RPC, time, hex, currency, CSV) | 4 | **4** | 0 | Unit tests |
| Module 1: `xrpl-reconcile` | 3 | **3** | 0 | XRPL Testnet (24 real payments: XRP + test-RLUSD) |
| Module 2: `pdfua-x402-api` | 1 (6-step E2E) | **1** | 0 | XRPL Testnet (402 -> signed tx -> 200 veraPDF -> 409 replay -> API-key 200 -> 400 non-PDF) |
| Module 3: `xrpl-compliance-export` | 3 | **3** | 0 | XRPL Testnet (all 4 live object types) + XRPL Mainnet (read-only RPC) |
| **Total** | **11** | **11** | **0** | **100% PASS** |

---

## Module 1 — `xrpl-reconcile` Live Testnet Proof

- **Merchant Testnet Account:** `rEXa6j7EfSLCdD4b55ZcK9m2dDH1kaDHMW`
- **Test-RLUSD Issuer Account:** `r3N2JXdX1se8TeRrrmyjUrYHLwjHTrSp2W` (canonical hex `524C555344000000000000000000000000000000`)
- **Testnet Ledger Range:** `683507` – `683542`
- **Payments Exported:** `24` total (23 scripted payments + 1 Testnet faucet funding payment; 23 incoming `tesSUCCESS`, 1 outgoing)
- **Reconciliation Counts (20 invoices evaluated):**
  - `exact_match`: **16** (8 XRP by DestinationTag, 3 XRP by InvoiceID, 4 RLUSD, 1 split 2-installment XRP payment)
  - `underpaid`: **2** (1 XRP short by 1.5, 1 RLUSD short by 7.5)
  - `overpaid`: **1** (XRP over by 0.75)
  - `missing`: **1** (unpaid invoice `INV-2026-7001`)
  - `unmatched_payment`: **3** (faucet funding, no-tag binary-memo `DEADBEEF0102FF`, unknown tag `999999`)
- **Representative Real Testnet Tx Hashes:**
  - XRP DestinationTag + SourceTag + UTF-8 Memo (`INV-2026-1001`): `9AFF845CF260FEAF8538C8C80FBA6BCC2D8A3B8F2344BE23592C0F7D771ACEB8` (Ledger `683507`)
  - XRP InvoiceID SHA-256 (`INV-2026-2001`): `8CAE80652FC210CDC0A2539A2819B632954F1378A3435C772ECB21D7479B58BC` (Ledger `683518`)
  - Test-RLUSD Payment (`INV-2026-3001`): `ADD335D40FF29BDEF2A77A3EFA6341B0720E48866A07D04140B1E86A0555E434` (Ledger `683522`)
  - Unmatched binary hex Memo: `F04439C54144FF7030559BA5BF99EE0D8C950B4F1B7A338AC8F9661B4AF39107` (Ledger `683539`)
  - Outgoing merchant payment: `41BE11C0AD53F586A669E949EFE4F7B802CFA1714A8694306F935EAFE66ED8E0` (Ledger `683542`)
- **Sample Output Files:** `xrpl-reconcile/sample-output/{invoices.csv,transactions.csv,reconciliation.csv,proof-of-payment.md,summary.json}`

---

## Module 2 — `pdfua-x402-api` Live Testnet Proof

- **veraPDF Runtime:** `veraPDF 1.30.4` (`/workspace/money/tools/verapdf/verapdf`, Java 21 JRE)
- **Verified E2E Flow:**
  - Unpaid `POST /validate` -> `HTTP 402` with x402 v2 `PAYMENT-REQUIRED` header (`xrpl:1`, `10000` drops)
  - Real Signed XRPL Testnet Payment -> `HTTP 200` with `PAYMENT-RESPONSE` header and veraPDF PDF/UA-1 JSON (`before-untagged.pdf`: `compliant: false`, `failed_rules: 10`, `failed_checks: 3291`)
  - Replay attempt with identical `PAYMENT-SIGNATURE` -> `HTTP 409` (`payment_already_consumed`)
  - `X-API-Key` local stub on `after-pdfua1.pdf` -> `HTTP 200` (`compliant: true`, `failed_rules: 0`, `payment_rail: "api-key-stub"`)
  - Non-PDF upload -> `HTTP 400`
- **Verified Testnet Run (final full-suite run):**
  - Merchant: `rwT9DzLqMzKveZZMUi3xT3koSDcw9bCmQB` | Payer: `r9ckhj26GXJLr1iZovNuQGNVqAgD3XWQet`
  - Tx Hash: `1D7D0873CF9C2E072E6D14558C3EAD78281EA36472755E13743E60FF8D79E89A` (Ledger `683701`, settled via `xrpl-testnet-direct`)
- **Facilitator Note:** `https://xrpl-facilitator-testnet.t54.ai/supported` is reachable (HTTP 200, `x402Version: 2`, `scheme: "exact"`, `network: "xrpl:1"`). During `/settle`, the server attempts T54 facilitator settlement first and falls back cleanly to direct XRPL Testnet on-ledger submission & validation (`xrpl-testnet-direct`) so local verification is deterministic and resilient.
- **Sample Output Files:** `pdfua-x402-api/sample-output/{402-challenge.json,200-x402-untagged-report.json,200-apikey-compliant-report.json}`

---

## Module 3 — `xrpl-compliance-export` Live Testnet & Mainnet Proof

- **Live XRPL Amendments Confirmed Enabled (Testnet & Mainnet):** `Credentials`, `MPTokensV1`, `PermissionedDomains`, `PermissionedDEX`
- **Testnet Accounts Created & Exported:**
  - Issuer: `rhcS3u4iwzTTKTkKb6ahDFyJeNPRiXyCWt`
  - Holder: `rwC4R5XhGmb22NXfBWbyNEGUVkAjy7Q7Ax`
  - Export Ledger Index: `683634`
  - `MPTokenIssuanceID`: `000A6E65279BEB305BBAFBF68E476BB1652090CBFBE2E26B`
- **Real Testnet Creation Tx Hashes (all `tesSUCCESS`):**
  - `CredentialCreate`: `A8A013BBC94C281CDBCF47BB31E823AFA05E5B4676A238CABC13CE316E43CDC6` (Ledger `683622`)
  - `CredentialAccept`: `C71A630AB2A25D3FFFC1A745C3D89046DF4BED20195CFD39254E7CCE2E60C912` (Ledger `683624`)
  - `MPTokenIssuanceCreate`: `4454E8E285710282A162D527FBD68AF580E448B77099DE211505400564829911` (Ledger `683626`)
  - `MPTokenAuthorize` (holder opt-in): `A0E93B5F8AB423C8F412F0AFACFEE66F5F93627F4BBF4658B29D381901566B9F` (Ledger `683628`)
  - `MPTokenAuthorize` (issuer approve): `9E9AC1F70BB332FFF68CF163A268B91D2620C035647D010EA087C5369B473273` (Ledger `683630`)
  - `Payment` (25,000 MPT units): `3C5178E83A3A262355B1822D19988EB03C48A80DCBEC02BCB621B0EFF31BB27B` (Ledger `683632`)
  - `PermissionedDomainSet`: `59F7DC8A030FCDF4B73F27D42976C0F6448F6F187F0B39C267A720A20E2396FA` (Ledger `683634`)
- **Live Mainnet Read-Only Verification:** Queried RLUSD Mainnet issuer (`rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De`) cleanly via server-side `account_objects` type filters (`credential`, `mpt_issuance`, `mptoken`, `permissioned_domain`) with pinned ledger index pagination.
- **Sample Output Files:** `xrpl-compliance-export/sample-output/{compliance-report.json,credentials.csv,mpt-issuances.csv,mpt-tokens.csv,permissioned-domains.csv}`
