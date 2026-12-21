// MIT License — Creates real live Credential, MPTokenIssuance, MPToken, and PermissionedDomain objects on XRPL Testnet

import fs from "node:fs/promises";
import path from "node:path";
import xrpl from "xrpl";
import { utf8ToHex, dateToRippleTime } from "../../shared/index.js";

const WS_URL = "wss://s.altnet.rippletest.net:51233/";
const RUN_FILE = path.resolve(import.meta.dirname, "../.testnet-run.json");

async function submitAndCheck(client, tx, wallet, label) {
  const prepared = await client.autofill(tx);
  const signed = wallet.sign(prepared);
  const res = await client.submitAndWait(signed.tx_blob);
  const code = res.result?.meta?.TransactionResult;
  if (code !== "tesSUCCESS") {
    throw new Error("Tx failed (" + label + "): " + code + " — " + JSON.stringify(res.result?.meta));
  }
  return {
    label,
    hash: res.result.hash,
    ledger_index: res.result.ledger_index,
    meta: res.result.meta,
  };
}

async function main() {
  const client = new xrpl.Client(WS_URL);
  await client.connect();
  console.log("Connected to XRPL Testnet:", WS_URL);

  try {
    const [issuerFund, holderFund] = await Promise.all([
      client.fundWallet(),
      client.fundWallet(),
    ]);
    const issuer = issuerFund.wallet;
    const holder = holderFund.wallet;
    console.log("Funded issuer:", issuer.address);
    console.log("Funded holder:", holder.address);

    const txs = [];

    // 1. CredentialCreate (issuer -> holder, KYC_VERIFIED, with URI & Expiration)
    const expRipple = dateToRippleTime(new Date(Date.now() + 365 * 24 * 3600 * 1000));
    const credCreate = await submitAndCheck(
      client,
      {
        TransactionType: "CredentialCreate",
        Account: issuer.address,
        Subject: holder.address,
        CredentialType: utf8ToHex("KYC_VERIFIED"),
        Expiration: expRipple,
        URI: utf8ToHex("https://example.org/credentials/kyc-verified-v1"),
      },
      issuer,
      "CredentialCreate"
    );
    txs.push({ label: credCreate.label, hash: credCreate.hash, ledger_index: credCreate.ledger_index });

    // 2. CredentialAccept (holder accepts)
    const credAccept = await submitAndCheck(
      client,
      {
        TransactionType: "CredentialAccept",
        Account: holder.address,
        Issuer: issuer.address,
        CredentialType: utf8ToHex("KYC_VERIFIED"),
      },
      holder,
      "CredentialAccept"
    );
    txs.push({ label: credAccept.label, hash: credAccept.hash, ledger_index: credAccept.ledger_index });

    // 3. MPTokenIssuanceCreate (issuer creates T-BILL MPT with CanLock | RequireAuth | CanTransfer | CanClawback)
    const mptCreate = await submitAndCheck(
      client,
      {
        TransactionType: "MPTokenIssuanceCreate",
        Account: issuer.address,
        AssetScale: 2,
        MaximumAmount: "1000000",
        TransferFee: 50, // 0.05%
        Flags:
          xrpl.MPTokenIssuanceCreateFlags.tfMPTCanLock |
          xrpl.MPTokenIssuanceCreateFlags.tfMPTRequireAuth |
          xrpl.MPTokenIssuanceCreateFlags.tfMPTCanTransfer |
          xrpl.MPTokenIssuanceCreateFlags.tfMPTCanClawback,
        MPTokenMetadata: utf8ToHex(JSON.stringify({ ticker: "TBILL26", name: "Synthetic Testnet T-Bill" })),
      },
      issuer,
      "MPTokenIssuanceCreate"
    );
    txs.push({ label: mptCreate.label, hash: mptCreate.hash, ledger_index: mptCreate.ledger_index });
    const mptIssuanceId = mptCreate.meta?.mpt_issuance_id;
    if (!mptIssuanceId) {
      throw new Error("Could not extract mpt_issuance_id from MPTokenIssuanceCreate meta");
    }
    console.log("Created MPTokenIssuanceID:", mptIssuanceId);

    // 4. MPTokenAuthorize (holder opts in, then issuer authorizes holder because tfMPTRequireAuth is set)
    const holderOptIn = await submitAndCheck(
      client,
      {
        TransactionType: "MPTokenAuthorize",
        Account: holder.address,
        MPTokenIssuanceID: mptIssuanceId,
      },
      holder,
      "MPTokenAuthorize-holder-optin"
    );
    txs.push({ label: holderOptIn.label, hash: holderOptIn.hash, ledger_index: holderOptIn.ledger_index });

    const issuerAuth = await submitAndCheck(
      client,
      {
        TransactionType: "MPTokenAuthorize",
        Account: issuer.address,
        MPTokenIssuanceID: mptIssuanceId,
        Holder: holder.address,
      },
      issuer,
      "MPTokenAuthorize-issuer-approve"
    );
    txs.push({ label: issuerAuth.label, hash: issuerAuth.hash, ledger_index: issuerAuth.ledger_index });

    // 5. Payment of 25000 MPT units (250.00 with AssetScale=2) from issuer to holder
    const mptPay = await submitAndCheck(
      client,
      {
        TransactionType: "Payment",
        Account: issuer.address,
        Destination: holder.address,
        Amount: { mpt_issuance_id: mptIssuanceId, value: "25000" },
      },
      issuer,
      "MPT-Payment"
    );
    txs.push({ label: mptPay.label, hash: mptPay.hash, ledger_index: mptPay.ledger_index });

    // 6. PermissionedDomainSet (issuer creates a PermissionedDomain accepting issuer's KYC_VERIFIED credential)
    const domainSet = await submitAndCheck(
      client,
      {
        TransactionType: "PermissionedDomainSet",
        Account: issuer.address,
        AcceptedCredentials: [
          {
            Credential: {
              Issuer: issuer.address,
              CredentialType: utf8ToHex("KYC_VERIFIED"),
            },
          },
        ],
      },
      issuer,
      "PermissionedDomainSet"
    );
    txs.push({ label: domainSet.label, hash: domainSet.hash, ledger_index: domainSet.ledger_index });

    const runMeta = {
      network: "testnet",
      created_at: new Date().toISOString(),
      issuer_address: issuer.address,
      holder_address: holder.address,
      mpt_issuance_id: mptIssuanceId,
      transactions: txs,
    };
    await fs.writeFile(RUN_FILE, JSON.stringify(runMeta, null, 2) + "\n", "utf8");
    console.log("SUCCESS: Created all 4 live XRPL compliance object types on Testnet!");
  } finally {
    await client.disconnect();
  }
}

main().catch((err) => {
  console.error("Compliance seeder error:", err);
  process.exit(1);
});
