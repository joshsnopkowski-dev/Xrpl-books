# XRPL Books — Verification & Test Results

**Suite run:** Saturday, Jan 2, 2027 (UTC)
**Command:** `npm test` on Node v24.24.0
**Result:** 99 tests, 98 passed, 0 failed, 1 skipped
**Skip reason:** the PDF/UA end-to-end case is skipped when the local veraPDF binary is not installed
**Cost:** $0.00 (public read-only Mainnet/Testnet RPC; no paid services)
**Publishing / External Accounts:** None

The Dec 21, 2026 Testnet sample files remain the historical sample outputs. They are not a claim that the current suite still has 11 tests.

---

## Summary Pass/Fail Matrix

| Suite / Module | Tests Run | Passed | Failed | Skipped | Notes |
|---|---:|---:|---:|---:|---|
| `shared/` (RPC, time, hex, currency, decimal, CSV) | 15 | **15** | 0 | 0 | Unit tests, including exact IOU decimal parse/format and `--from`/`--to` period parsing |
| Module 1: `xrpl-reconcile` | 70 | **70** | 0 | 0 | Unit + live Testnet export + offline Mainnet fixtures, including clawback, freeze, period cutoffs, IOU precision, AccountDelete receipts, and outgoing source-amount columns |
| Module 2: `pdfua-x402-api` | 2 | **1** | 0 | 1 | Payment-only source check passed; E2E skipped without veraPDF |
| Module 3: `xrpl-compliance-export` | 12 | **12** | 0 | 0 | Unit + live Testnet/Mainnet + locked-balance and freeze/clawback holdings fixtures |
| **Total** | **99** | **98** | **0** | **1** | **98 passed, 1 skipped** |

---

## Module 1 — `xrpl-reconcile`

Receipt export covers successful `Payment`, `CheckCash`, `EscrowFinish`, `EscrowCancel` (refund to the original sender), `PaymentChannelClaim` rows whose channel `Balance` increased, and successful `AccountDelete` XRP sweeps (`receipt_type` `account_delete`). `EscrowCreate` is not exported as income. Close-only or renew-only channel claims are not receipts.

A successful AccountDelete uses `meta.delivered_amount`. If that field is absent, the exporter uses the destination AccountRoot Balance increase; if that node is missing, it uses the deleted AccountRoot previous Balance minus Fee. Incoming AccountDelete rows match XRP invoices by DestinationTag the same way Payments do, and they do not match non-XRP invoices. Failed AccountDelete rows (`tecHAS_OBLIGATIONS` and other `tec*` results) export with delivered `0` when `includeFailed` is true.

`Clawback` and `AMMClawback` rows are exported as negative adjustments with `receipt_type` `clawback`. A clawback netted against a matched invoice changes the status to `clawed_back` and keeps the original payment hash for the audit trail.

Issued-token amounts use exact decimal math. XRPL scientific notation (`1000000000000000e3`, `1e-7`) is accepted, 12–16 significant-digit values are preserved, and CSV/JSON `delivered_amount` strings are written in plain decimal form. Clawback deltas are subtracted from RippleState `Balance` values without IEEE floats. XRP drop conversion is unchanged.

At export time, issued-token rows are annotated with `frozen`, `freeze_type`, and `clawback_enabled`. The reconcile bundle also writes `freeze-warnings.json`.

Exports include `receipt_type` and `parent_batch_id` (`meta.ParentBatchID`). Inputs may use `meta`, expanded-ledger `metaData`, or API v2 `tx_json`.

Outgoing and self Payment rows now record the source-side debit in `source_currency`, `source_issuer`, `source_amount`, and `source_amount_method`, appended after `memo_hex`. The debit comes from metadata, excluding `fee_xrp`. A real Mainnet cross-currency Payment `AA1A9C9B2081286D1A0C2612C4DF49066405BCBF779AD880710B1A543A4EFC7B` delivered `0.00005` XRPL while the sender spent `0.000048` XRP. A real Mainnet Bitstamp BTC Payment `82F29B6857059F8E245337B48A431D6ABC77DAE21DD803B4651A30AA22B8B805` shows a TransferRate debit of `0.000000030139681905` against delivered `0.0000000300945400947992`. Invoice matching still uses incoming `delivered_amount`.

Mainnet RLUSD invoice matching still requires issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` and records `issuer_mismatch` when the issuer is wrong or missing. That check applies to CheckCash and other receipt paths, not only Payment.

`--from` / `--to` date-only values are inclusive calendar days in `--tz` (default `America/New_York`). Offline tests cover July and January ET bounds, the 2026-03-08 and 2026-11-01 DST transition days, offset date-times, no-offset date-times interpreted in `--tz`, invalid input, `from > to`, December ET vs UTC month-boundary rows, early-stop paging at `fromMs`, and `history_truncated` when `maxPages` is hit.

### Offline Mainnet fixtures (Days 7–8 research hashes, fetched once)

- CheckCash `057021B8E9C2C8FE07FCB501B2C350CFE0CC38E0F8A46101DB011DAB3CB98E63`: delivered RLUSD `0.392185`, sender/InvoiceID from the DeletedNode Check
- EscrowFinish `13F86D09B858AFAE0B9B62B1ACEF40E6DFCE4541C2FCA4757F3C9B5E711B3D8A`: 25 XRP from the DeletedNode Escrow, not the 24.999650 XRP balance delta
- EscrowCreate `3CD19FC1C33E30507094A4CB7BEF348EE439FE7E704232AA1AFE863F9743774E` and `909F65D4FB54F97BF2828A013E02955577B68AB4F56DBA9849BE18D90B5F8B55`: not receipts
- Inner Batch Payment `1202E73C82D97DF620ECE596EE551B765D72CF79E13D5DCFFD6F7753FCB165DE`: `parent_batch_id` `9B1933B4DB44E5AAC5D6EBEDAC7D4800A495A8E4E1E2297C405682C67B371E88`
- Payment `035A27AB14A31FDCDE1EEF289A8C139CCEECBD827C7FC4AC4ABCF21B939C0211`: delivered `203870000` drops

Days 7–8 did not record an EscrowCancel or PaymentChannelClaim hash. Those paths use later live Mainnet hashes saved as fixtures: EscrowCancel `A7F919386B2ED096440D6C4E0425EF63FC264453B0A70A86D7F9739037ABF301`, PaymentChannelClaim `6DBAAA0621C9D464AF6FB7E9A7C12BBE45A5A8D8274FD037B69C42CA33B8267B`, close-only claim `E271B1200BB3796D5F96685A4231073AFB8E773BF31A7D06432F691BFD3D0AE6`.

AccountDelete fixtures were fetched once from public Mainnet JSON-RPC (`https://s1.ripple.com:51234/`) on Jan 1, 2027:

- AccountDelete `1AF19BF9717DA0B05A3BFC5007873E7743BA54C0311CCCCC60776AAEAC5C4635` (ledger 75728627, 2022-11-13T15:26:51Z): destination `rf1BiGeXwwQoi8Z2ueFYTEXSwuJYfV2Jpn` received `12.665795` XRP with DestinationTag `111100`; fee `2` XRP. Saved as API v1, API v2, and `account_tx` shapes.
- Failed AccountDelete `07EBEEFFA2971BF18713378C5DD3BBC0F72EBB82CE5D503FE9CCDBDE7392644A` (ledger 96719980): `tecHAS_OBLIGATIONS`, delivered `0`.

Source-amount fixtures were fetched once from public Mainnet JSON-RPC (`https://s1.ripple.com:51234/`) on Jan 2, 2027:

- Cross-currency Payment `AA1A9C9B2081286D1A0C2612C4DF49066405BCBF779AD880710B1A543A4EFC7B` (ledger 109406615): real Mainnet, `SendMax` `48` drops, delivered XRPL `0.00005`, sender AccountRoot Balance fell by 60 drops. Saved as API v1 and API v2.
- Same-currency IOU Payment `82F29B6857059F8E245337B48A431D6ABC77DAE21DD803B4651A30AA22B8B805` (ledger 109406618): real Mainnet Bitstamp BTC with TransferRate 0.15%; sender is the high account.
- Failed Payment `5C0CA231B0652C1DAD46DA13BE5DF7D9DBD9632203AABC7182ADE5FD1A09141B` (ledger 109406920): `tecNO_DST_INSUF_XRP`, source_amount `0`.

### Freeze and clawback fixtures verified on live Mainnet JSON

- USDC Clawback `4908DAE654876863B214D8E1A21BA7661EA20222497920A367F22F5060EB140E`: holder `raRUXZwixMyUF6a5j9m7CS5jk3NBVpZwDM` lost 10 USDC; RippleState balance moved from 21 to 11
- MPT Clawback `1B01DD68DCF5481DA81930657F2A6F1B06DA48F9AED41BADF99A663E8ECE54BD`: holder `rDvuE3MJoh7FtiWvF3qTYCgFQmtXkiuVE2`, issuance `064E27366D15D1F5614B4D4E3183F835BCD62E7F6FD9FFD8`
- RLUSD issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De`: `account_info` Flags include `lsfAllowTrustLineClawback`; `globalFreeze` is false
- RLUSD holder `rnXyVQzgxZe7TR1EPzTkGj2jxH4LMJYh66`: live `account_lines` shows `freeze_peer` and `deep_freeze_peer`; RippleState Flags `76677120` include `lsfHighFreeze` and `lsfHighDeepFreeze`
- MPT issuance Flags `126` include `lsfMPTCanClawback`; the live holder MPToken is not locked

### IOU precision fixtures verified on live Mainnet JSON (fetched 2026-12-31)

- Payment `008395C6649137DB13B9286A6B74310CBCD171AEFA4F24D3F635B873DBB7B21C` (ledger 109362134): API v2 `DeliverMax.value` is `1000000000000000e3`
- Payment `8CCB4C68CE214B3E42B63899E8C113414736859E1C40836DE4AA117709F3600F` (ledger 109362128): `DeliverMax.value` is `1000000000000000e15`; `meta.delivered_amount.value` is `433.035154300822`
- TrustSet `4EE9A376F5FD902C79A6B3DA00D86DF88B1558CA1BAA8535A0A4CA986576509D`: `LimitAmount.value` is `1000000000000000e-1`

### Synthetic fixture

- `ammclawback.synthetic.json` is labeled SYNTHETIC. No live Mainnet `AMMClawback` transaction was found in the issuer histories and recent ledgers scanned on Dec 29, 2026. The shape follows https://xrpl.org/docs/references/protocol/transactions/types/ammclawback.
- `period_nov30_evening.synthetic.json`, `period_dec15_mid.synthetic.json`, and `period_dec31_evening.synthetic.json` are labeled SYNTHETIC. They reuse the Day 8 Payment JSON and change the ledger close time (and hash) so the rows sit on the November/December ET month boundary.
- `clawback_exact_delta.synthetic.json` is labeled SYNTHETIC. RippleState balances `-1000.1` → `-999.9` must export clawed amount `0.2`.
- `clawback_sci_delta.synthetic.json` is labeled SYNTHETIC. RippleState balances use XRPL scientific notation and must export clawed amount `0.1`.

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

Default export still covers Credential, MPTokenIssuance, MPToken, and PermissionedDomain. Holdings now include trust-line and MPT freeze flags plus issuer clawback capability. `--locked-balances` adds open Escrow and PayChannel objects. Token and MPT escrow amounts are recorded from the escrow `Amount`, and `LockedAmount` is exported when the object carries that field. MPTokenIssuance and MPToken CSV rows also include `locked_amount` when present. Trust-line holdings normalize scientific-notation balances to plain decimal strings.

Live Testnet objects from the Dec 21 sample are unchanged: issuer `rhcS3u4iwzTTKTkKb6ahDFyJeNPRiXyCWt`, holder `rwC4R5XhGmb22NXfBWbyNEGUVkAjy7Q7Ax`.

---

## Earlier recorded runs

- Dec 21, 2026: original 11-test Testnet verification write-up. That count is stale.
- Dec 24, 2026: issuer-matching work reported 23 passed and 1 skipped.
- Dec 29, 2026 earlier run: multi-receipt and locked-balance work reported 42 passed and 1 skipped of 43.
- Dec 29, 2026 freeze/clawback run: 53 passed and 1 skipped of 54.
- Dec 30, 2026 period-cutoff run: 64 passed and 1 skipped of 65.
- Dec 31, 2026 IOU precision run: 79 passed and 1 skipped of 80.
- Jan 1, 2027 AccountDelete run: 89 passed and 1 skipped of 90.
