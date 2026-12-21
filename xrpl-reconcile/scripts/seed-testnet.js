// MIT License — Seeds 23 real XRPL Testnet payments (XRP + test-RLUSD) for Module 1 E2E verification
// Ephemeral seeds are stored ONLY in gitignored .testnet-run.json, never in tracked files.

import fs from "node:fs/promises";
import path from "node:path";
import xrpl from "xrpl";
import { RLUSD_CURRENCY_HEX, utf8ToHex, toCsv } from "../../shared/index.js";
import { computeInvoiceHash } from "../src/matcher.js";

const WS_URL = "wss://s.altnet.rippletest.net:51233/";
const OUT_DIR = path.resolve(import.meta.dirname, "../sample-output");
const RUN_FILE = path.resolve(import.meta.dirname, "../.testnet-run.json");

async function submitAndCheck(client, tx, wallet, label) {
  const prepared = await client.autofill(tx);
  const signed = wallet.sign(prepared);
  const res = await client.submitAndWait(signed.tx_blob);
  const code = res.result?.meta?.TransactionResult;
  if (code !== "tesSUCCESS") {
    throw new Error("Tx failed (" + label + "): " + code);
  }
  return {
    label,
    hash: res.result.hash,
    ledger_index: res.result.ledger_index,
    result: code,
  };
}

async function main() {
  const client = new xrpl.Client(WS_URL);
  await client.connect();
  console.log("Connected to XRPL Testnet:", WS_URL);

  try {
    // Fund 4 fresh free Testnet wallets via Testnet faucet
    const [merchantFund, customerAFund, customerBFund, issuerFund] = await Promise.all([
      client.fundWallet(),
      client.fundWallet(),
      client.fundWallet(),
      client.fundWallet(),
    ]);
    const merchant = merchantFund.wallet;
    const customerA = customerAFund.wallet;
    const customerB = customerBFund.wallet;
    const rlusdIssuer = issuerFund.wallet;

    console.log("Funded merchant:", merchant.address);
    console.log("Funded customerA:", customerA.address);
    console.log("Funded customerB:", customerB.address);
    console.log("Funded rlusdIssuer:", rlusdIssuer.address);

    // Enable DefaultRipple on rlusdIssuer so IOU transfers work cleanly
    await submitAndCheck(
      client,
      {
        TransactionType: "AccountSet",
        Account: rlusdIssuer.address,
        SetFlag: xrpl.AccountSetAsfFlags.asfDefaultRipple,
      },
      rlusdIssuer,
      "issuer-default-ripple"
    );

    // Trustlines for test-RLUSD (524C555344...)
    await Promise.all([
      submitAndCheck(
        client,
        {
          TransactionType: "TrustSet",
          Account: merchant.address,
          LimitAmount: { currency: RLUSD_CURRENCY_HEX, issuer: rlusdIssuer.address, value: "100000" },
        },
        merchant,
        "merchant-trustline-rlusd"
      ),
      submitAndCheck(
        client,
        {
          TransactionType: "TrustSet",
          Account: customerA.address,
          LimitAmount: { currency: RLUSD_CURRENCY_HEX, issuer: rlusdIssuer.address, value: "100000" },
        },
        customerA,
        "customerA-trustline-rlusd"
      ),
    ]);

    // Mint 500 test-RLUSD to customerA
    await submitAndCheck(
      client,
      {
        TransactionType: "Payment",
        Account: rlusdIssuer.address,
        Destination: customerA.address,
        Amount: { currency: RLUSD_CURRENCY_HEX, issuer: rlusdIssuer.address, value: "500" },
      },
      rlusdIssuer,
      "mint-rlusd-to-customerA"
    );

    // Define 18 synthetic invoices (17 will receive payments, 1 will remain missing)
    const invoices = [
      // 8 XRP exact via DestinationTag
      { invoice_id: "INV-2026-1001", customer: "Northstar Bakery", expected_amount: "1.5", currency: "XRP", destination_tag: "1001", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-1002", customer: "Harbor Hardware", expected_amount: "2.25", currency: "XRP", destination_tag: "1002", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-1003", customer: "Lakeview Print", expected_amount: "3", currency: "XRP", destination_tag: "1003", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-1004", customer: "Canal Logistics", expected_amount: "0.75", currency: "XRP", destination_tag: "1004", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-1005", customer: "Pinecone Coffee", expected_amount: "1.1", currency: "XRP", destination_tag: "1005", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-1006", customer: "Redwood Design", expected_amount: "2", currency: "XRP", destination_tag: "1006", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-1007", customer: "Summit Plumbing", expected_amount: "1.25", currency: "XRP", destination_tag: "1007", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-1008", customer: "Maple Lawn Care", expected_amount: "0.5", currency: "XRP", destination_tag: "1008", invoice_hash: "", due_date: "2026-12-31" },
      // 3 XRP exact via InvoiceID (SHA-256 hash)
      { invoice_id: "INV-2026-2001", customer: "Cedar Dental", expected_amount: "1.75", currency: "XRP", destination_tag: "", invoice_hash: computeInvoiceHash("INV-2026-2001"), due_date: "2026-12-31" },
      { invoice_id: "INV-2026-2002", customer: "Oakridge Vet", expected_amount: "2.5", currency: "XRP", destination_tag: "", invoice_hash: computeInvoiceHash("INV-2026-2002"), due_date: "2026-12-31" },
      { invoice_id: "INV-2026-2003", customer: "Birch Studio", expected_amount: "0.9", currency: "XRP", destination_tag: "", invoice_hash: computeInvoiceHash("INV-2026-2003"), due_date: "2026-12-31" },
      // 4 RLUSD exact (2 via DestinationTag, 2 via InvoiceID)
      { invoice_id: "INV-2026-3001", customer: "Acme Freight", expected_amount: "25", currency: "RLUSD", destination_tag: "3001", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-3002", customer: "Beacon Supply", expected_amount: "40.5", currency: "RLUSD", destination_tag: "3002", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-3003", customer: "Crestline Media", expected_amount: "15", currency: "RLUSD", destination_tag: "", invoice_hash: computeInvoiceHash("INV-2026-3003"), due_date: "2026-12-31" },
      { invoice_id: "INV-2026-3004", customer: "Delta Optics", expected_amount: "12.75", currency: "RLUSD", destination_tag: "", invoice_hash: computeInvoiceHash("INV-2026-3004"), due_date: "2026-12-31" },
      // 2 Underpaid (1 XRP, 1 RLUSD)
      { invoice_id: "INV-2026-4001", customer: "Elm Auto", expected_amount: "5", currency: "XRP", destination_tag: "4001", invoice_hash: "", due_date: "2026-12-31" },
      { invoice_id: "INV-2026-4002", customer: "Foxtrot Labs", expected_amount: "30", currency: "RLUSD", destination_tag: "4002", invoice_hash: "", due_date: "2026-12-31" },
      // 1 Overpaid (XRP)
      { invoice_id: "INV-2026-5001", customer: "Granite Roof", expected_amount: "2", currency: "XRP", destination_tag: "5001", invoice_hash: "", due_date: "2026-12-31" },
      // 1 Split/multi-payment summing to exact (2 XRP payments of 1.5 + 1.5 = 3.0)
      { invoice_id: "INV-2026-6001", customer: "Horizon Glass", expected_amount: "3", currency: "XRP", destination_tag: "6001", invoice_hash: "", due_date: "2026-12-31" },
      // 1 Missing (unpaid)
      { invoice_id: "INV-2026-7001", customer: "Ivory Florist", expected_amount: "4.5", currency: "XRP", destination_tag: "7001", invoice_hash: "", due_date: "2026-12-31" },
    ];

    const sentTxs = [];

    // 1-8: XRP exact via DestinationTag (alternate customerA / customerB, include SourceTag & UTF-8 memos)
    const xrpTagInvs = invoices.slice(0, 8);
    for (let i = 0; i < xrpTagInvs.length; i++) {
      const inv = xrpTagInvs[i];
      const sender = i % 2 === 0 ? customerA : customerB;
      const tx = {
        TransactionType: "Payment",
        Account: sender.address,
        Destination: merchant.address,
        Amount: xrpl.xrpToDrops(inv.expected_amount),
        DestinationTag: Number(inv.destination_tag),
        SourceTag: 5000 + i,
        Memos: [
          {
            Memo: {
              MemoType: utf8ToHex("invoice"),
              MemoData: utf8ToHex("Payment for " + inv.invoice_id + " (" + inv.customer + ")"),
            },
          },
        ],
      };
      sentTxs.push(await submitAndCheck(client, tx, sender, inv.invoice_id));
    }

    // 9-11: XRP exact via InvoiceID
    for (const inv of invoices.slice(8, 11)) {
      const tx = {
        TransactionType: "Payment",
        Account: customerB.address,
        Destination: merchant.address,
        Amount: xrpl.xrpToDrops(inv.expected_amount),
        InvoiceID: inv.invoice_hash,
        Memos: [{ Memo: { MemoType: utf8ToHex("ref"), MemoData: utf8ToHex(inv.invoice_id) } }],
      };
      sentTxs.push(await submitAndCheck(client, tx, customerB, inv.invoice_id));
    }

    // 12-15: RLUSD exact (2 via DestinationTag, 2 via InvoiceID)
    for (const inv of invoices.slice(11, 15)) {
      const tx = {
        TransactionType: "Payment",
        Account: customerA.address,
        Destination: merchant.address,
        Amount: { currency: RLUSD_CURRENCY_HEX, issuer: rlusdIssuer.address, value: inv.expected_amount },
        ...(inv.destination_tag ? { DestinationTag: Number(inv.destination_tag) } : {}),
        ...(inv.invoice_hash ? { InvoiceID: inv.invoice_hash } : {}),
        SourceTag: 8801,
        Memos: [{ Memo: { MemoType: utf8ToHex("rlusd-settlement"), MemoData: utf8ToHex(inv.invoice_id) } }],
      };
      sentTxs.push(await submitAndCheck(client, tx, customerA, inv.invoice_id));
    }

    // 16: Underpaid XRP (expected 5, send 3.5)
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: customerB.address,
          Destination: merchant.address,
          Amount: xrpl.xrpToDrops("3.5"),
          DestinationTag: 4001,
          Memos: [{ Memo: { MemoType: utf8ToHex("note"), MemoData: utf8ToHex("Partial payment 1") } }],
        },
        customerB,
        "INV-2026-4001-underpaid"
      )
    );

    // 17: Underpaid RLUSD (expected 30, send 22.5)
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: customerA.address,
          Destination: merchant.address,
          Amount: { currency: RLUSD_CURRENCY_HEX, issuer: rlusdIssuer.address, value: "22.5" },
          DestinationTag: 4002,
        },
        customerA,
        "INV-2026-4002-underpaid"
      )
    );

    // 18: Overpaid XRP (expected 2, send 2.75)
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: customerB.address,
          Destination: merchant.address,
          Amount: xrpl.xrpToDrops("2.75"),
          DestinationTag: 5001,
        },
        customerB,
        "INV-2026-5001-overpaid"
      )
    );

    // 19-20: Split/multi-payment summing to exact (1.5 + 1.5 = 3.0 XRP on tag 6001)
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: customerA.address,
          Destination: merchant.address,
          Amount: xrpl.xrpToDrops("1.5"),
          DestinationTag: 6001,
          Memos: [{ Memo: { MemoData: utf8ToHex("Installment 1 of 2") } }],
        },
        customerA,
        "INV-2026-6001-part1"
      )
    );
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: customerA.address,
          Destination: merchant.address,
          Amount: xrpl.xrpToDrops("1.5"),
          DestinationTag: 6001,
          Memos: [{ Memo: { MemoData: utf8ToHex("Installment 2 of 2") } }],
        },
        customerA,
        "INV-2026-6001-part2"
      )
    );

    // 21: Unmatched incoming payment (no tag, no InvoiceID, binary non-UTF8 hex Memo)
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: customerB.address,
          Destination: merchant.address,
          Amount: xrpl.xrpToDrops("0.88"),
          Memos: [{ Memo: { MemoData: "DEADBEEF0102FF" } }],
        },
        customerB,
        "unmatched-no-tag-binary-memo"
      )
    );

    // 22: Unmatched incoming payment (unknown tag 999999)
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: customerB.address,
          Destination: merchant.address,
          Amount: xrpl.xrpToDrops("1.23"),
          DestinationTag: 999999,
          SourceTag: 4242,
        },
        customerB,
        "unmatched-unknown-tag"
      )
    );

    // 23: Outgoing XRP payment from merchant to customerB
    sentTxs.push(
      await submitAndCheck(
        client,
        {
          TransactionType: "Payment",
          Account: merchant.address,
          Destination: customerB.address,
          Amount: xrpl.xrpToDrops("0.5"),
          Memos: [{ Memo: { MemoType: utf8ToHex("refund"), MemoData: utf8ToHex("Vendor rebate") } }],
        },
        merchant,
        "outgoing-merchant-rebate"
      )
    );

    await fs.mkdir(OUT_DIR, { recursive: true });
    const invoicesCsv = toCsv(
      invoices,
      ["invoice_id", "customer", "expected_amount", "currency", "destination_tag", "invoice_hash", "due_date"],
      { numericColumns: new Set(["expected_amount", "destination_tag"]) }
    );
    await fs.writeFile(path.join(OUT_DIR, "invoices.csv"), invoicesCsv, "utf8");

    // Save ephemeral run metadata to gitignored file (addresses + tx list; never commit seeds)
    const runMeta = {
      network: "testnet",
      created_at: new Date().toISOString(),
      merchant_address: merchant.address,
      customerA_address: customerA.address,
      customerB_address: customerB.address,
      rlusd_issuer_address: rlusdIssuer.address,
      payments_submitted: sentTxs.length,
      transactions: sentTxs,
    };
    await fs.writeFile(RUN_FILE, JSON.stringify(runMeta, null, 2) + "\n", "utf8");

    console.log("SUCCESS: Submitted", sentTxs.length, "real XRPL Testnet payments for merchant", merchant.address);
    console.log("Invoices CSV:", path.join(OUT_DIR, "invoices.csv"));
    console.log("Run metadata:", RUN_FILE);
  } finally {
    await client.disconnect();
  }
}

main().catch((err) => {
  console.error("Seeder error:", err);
  process.exit(1);
});
