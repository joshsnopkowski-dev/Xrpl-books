# xrpl-reconcile offline fixtures

Fetched once from public XRPL Mainnet JSON-RPC (`tx` with `binary: false`) and saved so tests run offline.

| File | Hash / source | Notes |
|---|---|---|
| `checkcash.v1.json` | `057021B8E9C2C8FE07FCB501B2C350CFE0CC38E0F8A46101DB011DAB3CB98E63` | Day 8 RLUSD CheckCash |
| `checkcash.v2.json` | same hash, `api_version: 2` | `tx_json` shape |
| `checkcash.ledger_expanded.json` | ledger 109317680 expanded row | `metaData` shape |
| `checkcash.account_tx.json` | account_tx for the casher | `meta` + `tx` shape |
| `escrow_finish.v1.json` / `.v2.json` | `13F86D09B858AFAE0B9B62B1ACEF40E6DFCE4541C2FCA4757F3C9B5E711B3D8A` | Day 7 EscrowFinish |
| `escrow_create_day7.v1.json` | `3CD19FC1C33E30507094A4CB7BEF348EE439FE7E704232AA1AFE863F9743774E` | Day 7 create, not income |
| `escrow_create_day8.v1.json` | `909F65D4FB54F97BF2828A013E02955577B68AB4F56DBA9849BE18D90B5F8B55` | Day 8 create, not income |
| `escrow_cancel.v1.json` | `A7F919386B2ED096440D6C4E0425EF63FC264453B0A70A86D7F9739037ABF301` | Live Mainnet cancel (Days 7-8 found no cancel hash) |
| `escrow_cancel_iou.v1.json` | `497E699ABCAFAD9F0B2C86AD16B1976AD85E16F04F05C85626EF09755EFEBECF` | Token escrow cancel with DestinationTag |
| `escrow_create_token.v1.json` | `DF26E57DD7131B4278B5B0CA0241AB796E5942107B552D0287BEA2BDBBF2EBB4` | Token EscrowCreate, not income |
| `paychan_claim_1xrp.v1.json` | `6DBAAA0621C9D464AF6FB7E9A7C12BBE45A5A8D8274FD037B69C42CA33B8267B` | Live claim; receipt is Balance increment |
| `paychan_claim_close.v1.json` | `E271B1200BB3796D5F96685A4231073AFB8E773BF31A7D06432F691BFD3D0AE6` | Close-only claim, not a receipt |
| `batch_inner_payment.v1.json` / `.v2.json` | `1202E73C82D97DF620ECE596EE551B765D72CF79E13D5DCFFD6F7753FCB165DE` | Day 8 inner Batch Payment |
| `payment_day8.v1.json` | `035A27AB14A31FDCDE1EEF289A8C139CCEECBD827C7FC4AC4ABCF21B939C0211` | Day 8 Payment |
| `clawback_usdc.v1.json` | `4908DAE654876863B214D8E1A21BA7661EA20222497920A367F22F5060EB140E` | Live Mainnet USDC Clawback |
| `clawback_mpt.v1.json` | `1B01DD68DCF5481DA81930657F2A6F1B06DA48F9AED41BADF99A663E8ECE54BD` | Live Mainnet MPT Clawback |
| `rlusd_issuer_account_info.json` | RLUSD issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` | Live Mainnet clawback-enabled issuer flags |
| `rlusd_frozen_holder_lines.json` | holder `rnXyVQzgxZe7TR1EPzTkGj2jxH4LMJYh66` | Live Mainnet RLUSD freeze_peer and deep_freeze_peer |
| `ammclawback.synthetic.json` | SYNTHETIC | No live AMMClawback found; shape from xrpl.org AMMClawback docs |
| `period_nov30_evening.synthetic.json` | SYNTHETIC | Copy of Day 8 Payment `035A27AB14A31FDCDE1EEF289A8C139CCEECBD827C7FC4AC4ABCF21B939C0211` with close time set to 2026-11-30 20:00 ET (`2026-12-01T01:00:00Z`, Ripple date `849402000`) and a synthetic hash |
| `period_dec15_mid.synthetic.json` | SYNTHETIC | Same Day 8 Payment shape with close time set to 2026-12-15 12:00 ET (`2026-12-15T17:00:00Z`, Ripple date `850669200`) and a synthetic hash |
| `period_dec31_evening.synthetic.json` | SYNTHETIC | Same Day 8 Payment shape with close time set to 2026-12-31 20:00 ET (`2027-01-01T01:00:00Z`, Ripple date `852080400`) and a synthetic hash |
| `payment_sci_delivermax.v2.json` | `008395C6649137DB13B9286A6B74310CBCD171AEFA4F24D3F635B873DBB7B21C` | Live Mainnet Payment; API v2 `DeliverMax.value` is `1000000000000000e3` |
| `payment_iou_12dp.v2.json` | `8CCB4C68CE214B3E42B63899E8C113414736859E1C40836DE4AA117709F3600F` | Live Mainnet Payment; `delivered_amount.value` is `433.035154300822` |
| `trustset_limit_sci.v2.json` | `4EE9A376F5FD902C79A6B3DA00D86DF88B1558CA1BAA8535A0A4CA986576509D` | Live Mainnet TrustSet; `LimitAmount.value` is `1000000000000000e-1` |
| `clawback_exact_delta.synthetic.json` | SYNTHETIC | RippleState balances `-1000.1` → `-999.9`; exact clawed amount `0.2` |
| `clawback_sci_delta.synthetic.json` | SYNTHETIC | RippleState balances in XRPL scientific notation; exact clawed amount `0.1` |
| `accountdelete.v1.json` | `1AF19BF9717DA0B05A3BFC5007873E7743BA54C0311CCCCC60776AAEAC5C4635` | Live Mainnet AccountDelete, ledger 75728627, 2022-11-13T15:26:51Z; `meta.delivered_amount` `12665795`; DestinationTag `111100`; Fee `2000000`. Fetched from `https://s1.ripple.com:51234/` with `tx` / `binary: false` |
| `accountdelete.v2.json` | same hash, `api_version: 2` | `tx_json` shape |
| `accountdelete.account_tx.json` | account_tx for destination `rf1BiGeXwwQoi8Z2ueFYTEXSwuJYfV2Jpn` in ledger 75728627 | `meta` + `tx` shape |
| `accountdelete_failed.v1.json` | `07EBEEFFA2971BF18713378C5DD3BBC0F72EBB82CE5D503FE9CCDBDE7392644A` | Live Mainnet AccountDelete that failed `tecHAS_OBLIGATIONS` (ledger 96719980); fee `200000` drops; no `delivered_amount` |
| `payment_cross_xrp_xrpl.v1.json` | `AA1A9C9B2081286D1A0C2612C4DF49066405BCBF779AD880710B1A543A4EFC7B` | Real Mainnet Payment, ledger 109406615. Sender `r9DW7jqMXqa32TaTujSxdxcpwnPgJayG8V` spent 48 drops XRP (`SendMax` `48`) and delivered `0.00005` XRPL; AccountRoot Balance fell by 60 drops including the 12-drop fee. Fetched from `https://s1.ripple.com:51234/` with `api_version` 1 |
| `payment_cross_xrp_xrpl.v2.json` | same hash, `api_version: 2` | Real Mainnet `tx_json` shape |
| `payment_iou_transferrate.v1.json` | `82F29B6857059F8E245337B48A431D6ABC77DAE21DD803B4651A30AA22B8B805` | Real Mainnet same-currency BTC Payment, ledger 109406618. Bitstamp issuer `rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B` TransferRate 0.15%. Sender RippleState debit `0.000000030139681905` exceeds delivered `0.0000000300945400947992`. Sender is the high account, so holding is `-Balance` |
| `payment_failed_tec.v1.json` | `5C0CA231B0652C1DAD46DA13BE5DF7D9DBD9632203AABC7182ADE5FD1A09141B` | Real Mainnet Payment that failed `tecNO_DST_INSUF_XRP` (ledger 109406920); only the 12-drop fee was charged |
