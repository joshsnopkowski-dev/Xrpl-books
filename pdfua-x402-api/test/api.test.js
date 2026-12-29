import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import xrpl from "xrpl";
import { utf8ToHex } from "../../shared/index.js";
import { createPdfUaServer, decodeBase64Json, encodeBase64Json, sha256HexUpper } from "../src/index.js";
import { DEFAULT_VERAPDF_BIN } from "../src/verapdf.js";

const UNTAGGED_PDF = "/workspace/money/ada-pdf/site/samples/before-untagged.pdf";
const COMPLIANT_PDF = "/workspace/money/ada-pdf/site/samples/after-pdfua1.pdf";
const WS_URL = "wss://s.altnet.rippletest.net:51233/";
const veraPdfInstalled = existsSync(DEFAULT_VERAPDF_BIN);

test(
  "end-to-end: pdfua-x402-api full 402 -> signed Testnet payment -> 200 veraPDF -> replay 409 -> API-key 200 -> invalid 400",
  { skip: veraPdfInstalled ? false : "local veraPDF binary is not installed" },
  async () => {
  const xrplClient = new xrpl.Client(WS_URL);
  await xrplClient.connect();

  let server;
  try {
    const [merchantFund, payerFund] = await Promise.all([
      xrplClient.fundWallet(),
      xrplClient.fundWallet(),
    ]);
    const merchant = merchantFund.wallet;
    const payer = payerFund.wallet;

    const apiKey = "local-stripe-stub-test-key";
    const built = createPdfUaServer({
      payTo: merchant.address,
      priceDrops: "10000", // 0.01 XRP
      apiKeys: [apiKey],
    });
    server = built.server;

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = "http://127.0.0.1:" + port;

    // 1. Health & Pricing
    const healthRes = await fetch(baseUrl + "/health");
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.pay_to, merchant.address);

    const pricingRes = await fetch(baseUrl + "/pricing");
    assert.equal(pricingRes.status, 200);

    // 2. Non-PDF rejected with 400
    const badRes = await fetch(baseUrl + "/validate", {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: Buffer.from("NOT_A_PDF_FILE"),
    });
    assert.equal(badRes.status, 400);

    // 3. Unpaid POST /validate -> HTTP 402 with valid x402 PAYMENT-REQUIRED header
    const untaggedBuf = await fs.readFile(UNTAGGED_PDF);
    const unpaidRes = await fetch(baseUrl + "/validate", {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: untaggedBuf,
    });
    assert.equal(unpaidRes.status, 402);
    const payReqHeader = unpaidRes.headers.get("payment-required");
    assert.ok(payReqHeader, "Expected PAYMENT-REQUIRED header");
    const challenge = decodeBase64Json(payReqHeader);
    assert.equal(challenge.x402Version, 2);
    assert.equal(challenge.accepts[0].scheme, "exact");
    assert.equal(challenge.accepts[0].network, "xrpl:1");
    assert.equal(challenge.accepts[0].payTo, merchant.address);
    const reqAccept = challenge.accepts[0];
    const invoiceId = reqAccept.extra.invoiceId;
    assert.ok(invoiceId);

    const sampleWriteDir = await fs.mkdtemp(path.join(os.tmpdir(), "pdfua-sample-"));
    await fs.writeFile(
      path.join(sampleWriteDir, "402-challenge.json"),
      JSON.stringify(challenge, null, 2) + "\n",
      "utf8"
    );

    // 4. Client signs a real XRPL Testnet Payment bound to invoiceId and retries with PAYMENT-SIGNATURE
    const prepared = await xrplClient.autofill({
      TransactionType: "Payment",
      Account: payer.address,
      Destination: reqAccept.payTo,
      Amount: reqAccept.amount,
      SourceTag: reqAccept.extra.sourceTag,
      InvoiceID: sha256HexUpper(invoiceId),
      Memos: [
        {
          Memo: {
            MemoType: utf8ToHex("x402-invoice"),
            MemoData: utf8ToHex(invoiceId),
          },
        },
      ],
    });
    const signed = payer.sign(prepared);
    const paymentSigPayload = {
      x402Version: 2,
      accepted: reqAccept,
      payload: {
        signedTxBlob: signed.tx_blob,
      },
    };
    const paymentSigHeader = encodeBase64Json(paymentSigPayload);

    const paidRes = await fetch(baseUrl + "/validate", {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "PAYMENT-SIGNATURE": paymentSigHeader,
      },
      body: untaggedBuf,
    });
    const paidJson = await paidRes.json();
    assert.equal(paidRes.status, 200, "Expected 200 after x402 payment, got: " + JSON.stringify(paidJson));
    assert.equal(paidJson.compliant, false);
    assert.equal(paidJson.profile, "PDF/UA-1");
    assert.ok(paidJson.failed_rules > 0);
    assert.ok(paidJson.top_failures.length > 0);
    assert.equal(paidJson.payment_rail, "x402-xrpl-testnet");
    assert.equal(paidJson.tx_hash, signed.hash);
    assert.ok(paidRes.headers.get("payment-response"), "Expected PAYMENT-RESPONSE header");

    await fs.writeFile(
      path.join(sampleWriteDir, "200-x402-untagged-report.json"),
      JSON.stringify(paidJson, null, 2) + "\n",
      "utf8"
    );

    // 5. Replay attempt with same payment -> rejected (409)
    const replayRes = await fetch(baseUrl + "/validate", {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "PAYMENT-SIGNATURE": paymentSigHeader,
      },
      body: untaggedBuf,
    });
    assert.equal(replayRes.status, 409);

    // 6. API-key bypass stub on compliant PDF/UA-1 document -> 200 compliant: true
    const compliantBuf = await fs.readFile(COMPLIANT_PDF);
    const apiKeyRes = await fetch(baseUrl + "/validate", {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "X-API-Key": apiKey,
      },
      body: compliantBuf,
    });
    assert.equal(apiKeyRes.status, 200);
    const compliantJson = await apiKeyRes.json();
    assert.equal(compliantJson.compliant, true);
    assert.equal(compliantJson.failed_rules, 0);
    assert.equal(compliantJson.payment_rail, "api-key-stub");
    assert.equal(compliantJson.tx_hash, null);

    await fs.writeFile(
      path.join(sampleWriteDir, "200-apikey-compliant-report.json"),
      JSON.stringify(compliantJson, null, 2) + "\n",
      "utf8"
    );
    await fs.rm(sampleWriteDir, { recursive: true, force: true });

    console.log("VERIFIED Module 2:", {
      merchant: merchant.address,
      payer: payer.address,
      tx_hash: paidJson.tx_hash,
      ledger_index: paidJson.ledger_index,
      settlement_mode: paidJson.settlement_mode,
      untagged_failed_rules: paidJson.failed_rules,
      compliant_failed_rules: compliantJson.failed_rules,
    });
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await xrplClient.disconnect();
  }
});
