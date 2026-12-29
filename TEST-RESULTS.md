# XRPL Books — Verification & Test Results

**Suite run:** Tuesday, Dec 29, 2026 (UTC)
**Command:** `npm test` on Node v22.24.0
**Result:** 43 tests, 42 passed, 0 failed, 1 skipped
**Skip reason:** the PDF/UA end-to-end case is skipped when the local veraPDF binary is not installed
**Cost:** $0.00 (public read-only Mainnet/Testnet RPC; no paid services)
**Publishing / External Accounts:** None

The Dec 21, 2026 Testnet sample files remain the historical sample outputs. They are not a claim that the current suite still has 11 tests.

---

## Summary Pass/Fail Matrix

| Suite / Module | Tests Run | Passed | Failed | Skipped | Notes |
|---|---:|---:|---:|---:|---|
| `shared/` (RPC, time, hex, currency, CSV) | 4 | **4** | 0 | 0 | Unit tests |
| Module 1: `xrpl-reconcile` | 29 | **29** | 0 | 0 | Unit + live Testnet export + offline Mainnet fixtures |
| Module 2: `pdfua-x402-api` | 2 | **1** | 0 | 1 | Payment-only source check passed; E2E skipped without veraPDF |
| Module 3: `xrpl-compliance-export` | 8 | **8** | 0 | 0 | Unit + live Testnet/Mainnet + locked-balance fixtures |
| **Total** | **43** | **42** | **0** | **1** | **42 passed, 1 skipped** |

---

## Module 1 — `xrpl-reconcile`

Receipt export now covers successful `Payment`, `CheckCash`, `EscrowFinish`, `EscrowCancel` (refund to the original sender), and `PaymentChannelClaim` rows whose channel `Balance` increased. `EscrowCreate` is not exported as income. Close-only or renew-only channel claims are not receipts.

Exports include `receipt_type` and `parent_batch_id` (`meta.ParentBatchID`). Inputs may use `meta`, expanded-ledger `metaData`, or API v2 `tx_json`.

Mainnet RLUSD invoice matching still requires issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` and records `issuer_mismatch` when the issuer is wrong or missing. That check applies to CheckCash and other receipt paths, not only Payment.

### Offline Mainnet fixtures (Days 7–8 research hashes, fetched once)

- CheckCash `057021B8E9C2C8FE07FCB501B2C350CFE0CC38E0F8A46101DB011DAB3CB98E63`: delivered RLUSD `0.392185`, sender/InvoiceID from the DeletedNode Check
- EscrowFinish `13F86D09B858AFAE0B9B62B1ACEF40E6DFCE4541C2FCA4757F3C9B5E711B3D8A`: 25 XRP from the DeletedNode Escrow, not the 24.999650 XRP balance delta
- EscrowCreate `3CD19FC1C33E30507094A4CB7BEF348EE439FE7E704232AA1AFE863F9743774E` and `909F65D4FB54F97BF2828A013E02955577B68AB4F56DBA9849BE18D90B5F8B55`: not receipts
- Inner Batch Payment `1202E73C82D97DF620ECE596EE551B765D72CF79E13D5DCFFD6F7753FCB165DE`: `parent_batch_id` `9B1933B4DB44E5AAC5D6EBEDAC7D4800A495A8E4E1E2297C405682C67B371E88`
- Payment `035A27AB14A31FDCDE1EEF289A8C139CCEECBD827C7FC4AC4ABCF21B939C0211`: delivered `203870000` drops

Days 7–8 did not record an EscrowCancel or PaymentChannelClaim hash. Those paths use later live Mainnet hashes saved as fixtures: EscrowCancel `A7F919386B2ED096440D6C4E0425EF63FC264453B0A70A86D7F9739037ABF301`, PaymentChannelClaim `6DBAAA0621C9D464AF6FB7E9A7C12BBE45A5A8D8274FD037B69C42CA33B8267B`, close-only claim `E271B1200BB3796D5F96685A4231073AFB8E773BF31A7D06432F691BFD3D0AE6`.

### Historical Dec 21, 2026 Testnet sample

- **Merchant Testnet Account:** `rEXa6j7EfSLCdD4b55ZcK9m2dDH1kaDHMW`
- **Payments Exported in that sample:** 24
- **Reconciliation Counts (20 invoices):** 16 exact_match, 2 underpaid, 1 overpaid, 1 missing, 3 unmatched_payment
- **Sample Output Files:** `xrpl-reconcile/sample-output/{invoices.csv,transactions.csv,reconciliation.csv,proof-of-payment.md,summary.json}`

The live Testnet reconcile test still reads that merchant account and expects at least 23 payments.

---

## Module 2 — `pdfua-x402-api`

x402 settlement remains Payment-only. The Dec 29 suite added an offline check that `verifyAndSettleX402` still rejects any `TransactionType` other than `Payment`.

The PDF/UA end-to-end case is skipped in this environment because `/workspace/money/tools/verapdf/verapdf` is not installed.

Historical Dec 21, 2026 Testnet proof remains in `pdfua-x402-api/sample-output/`. The Dec 29 test run writes temporary reports under the OS temp directory and does not rewrite those checked-in samples.

---

## Module 3 — `xrpl-compliance-export`

Default export still covers Credential, MPTokenIssuance, MPToken, and PermissionedDomain. `--locked-balances` adds open Escrow and PayChannel objects. Token and MPT escrow amounts are recorded from the escrow `Amount`, and `LockedAmount` is exported when the object carries that field. MPTokenIssuance and MPToken CSV rows also include `locked_amount` when present.

Live Testnet objects from the Dec 21 sample are unchanged: issuer `rhcS3u4iwzTTKTkKb6ahDFyJeNPRiXyCWt`, holder `rwC4R5XhGmb22NXfBWbyNEGUVkAjy7Q7Ax`.

---

## Earlier recorded runs

- Dec 21, 2026: original 11-test Testnet verification write-up. That count is stale.
- Dec 24, 2026: issuer-matching work reported 23 passed and 1 skipped.
