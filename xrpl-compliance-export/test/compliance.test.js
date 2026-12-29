import test from "node:test";
import assert from "node:assert/strict";
import { utf8ToHex } from "../../shared/index.js";
import {
  decodeCredentialObject,
  decodeMptIssuanceObject,
  decodeMptTokenObject,
  decodePermissionedDomainObject,
  fetchComplianceExport,
} from "../src/index.js";

const ISSUER_TESTNET = "rhcS3u4iwzTTKTkKb6ahDFyJeNPRiXyCWt";
const HOLDER_TESTNET = "rwC4R5XhGmb22NXfBWbyNEGUVkAjy7Q7Ax";
const EXPECTED_MPT_ID = "000A6E65279BEB305BBAFBF68E476BB1652090CBFBE2E26B";

test("unit: decoders decode flags, hex UTF-8 metadata/URI/CredentialType, and timestamps", () => {
  const cred = decodeCredentialObject({
    index: "CRED1",
    Subject: "rSubj",
    Issuer: "rIss",
    CredentialType: utf8ToHex("ACCREDITED_INVESTOR"),
    URI: utf8ToHex("https://example.org/cred/1"),
    Flags: 0x00010000,
    Expiration: 851202000,
  }, 100);
  assert.equal(cred.accepted, true);
  assert.equal(cred.credential_type_utf8, "ACCREDITED_INVESTOR");
  assert.equal(cred.uri_utf8, "https://example.org/cred/1");
  assert.match(cred.expiration_utc, /^2026-12-21T/);

  const mptIss = decodeMptIssuanceObject({
    index: "ISS1",
    Issuer: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh",
    Sequence: 1,
    AssetScale: 2,
    MaximumAmount: "1000000",
    OutstandingAmount: "25000",
    TransferFee: 50,
    Flags: 0x00000002 | 0x00000004 | 0x00000020 | 0x00000040,
    MPTokenMetadata: utf8ToHex('{"ticker":"TBILL"}'),
  }, 101);
  assert.equal(mptIss.flags_decoded, "lsfMPTCanLock|lsfMPTRequireAuth|lsfMPTCanTransfer|lsfMPTCanClawback");
  assert.equal(mptIss.metadata_utf8, '{"ticker":"TBILL"}');
  assert.equal(mptIss.mpt_issuance_id.length, 48);
  assert.equal(mptIss.locked_amount, "");

  const mptTok = decodeMptTokenObject({
    index: "TOK1",
    Account: "rHolder",
    MPTokenIssuanceID: mptIss.mpt_issuance_id,
    MPTAmount: "25000",
    Flags: 0x00000002,
  }, 102);
  assert.equal(mptTok.authorized, true);
  assert.equal(mptTok.locked, false);
  assert.equal(mptTok.mpt_amount, "25000");

  const dom = decodePermissionedDomainObject({
    index: "DOM1",
    Owner: "rIss",
    Sequence: 4,
    AcceptedCredentials: [
      { Credential: { Issuer: "rIss", CredentialType: utf8ToHex("KYC_VERIFIED") } },
    ],
  }, 103);
  assert.equal(dom.accepted_credentials_count, 1);
  assert.equal(dom.accepted_credentials_summary, "rIss:KYC_VERIFIED");
});

test("live testnet: export and decode all 4 live object types (Credential, MPTokenIssuance, MPToken, PermissionedDomain)", async () => {
  const data = await fetchComplianceExport({
    accounts: [ISSUER_TESTNET, HOLDER_TESTNET],
    network: "testnet",
  });
  assert.equal(data.counts.credentials, 1);
  assert.equal(data.counts.mpt_issuances, 1);
  assert.equal(data.counts.mpt_tokens, 1);
  assert.equal(data.counts.permissioned_domains, 1);

  assert.equal(data.credentials[0].credential_type_utf8, "KYC_VERIFIED");
  assert.equal(data.credentials[0].accepted, true);
  assert.equal(data.mpt_issuances[0].mpt_issuance_id, EXPECTED_MPT_ID);
  assert.equal(data.mpt_issuances[0].outstanding_amount, "25000");
  assert.equal(data.mpt_tokens[0].mpt_amount, "25000");
  assert.equal(data.mpt_tokens[0].authorized, true);
  assert.equal(data.permissioned_domains[0].accepted_credentials[0].credential_type_utf8, "KYC_VERIFIED");
});

test("live mainnet (read-only): query XRPL Mainnet public RPC cleanly", async () => {
  // Query RLUSD mainnet issuer account (read-only) to verify Mainnet RPC path & metadata
  const data = await fetchComplianceExport({
    accounts: ["rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"],
    network: "mainnet",
  });
  assert.equal(data.metadata.network, "mainnet");
  assert.ok(Number(data.metadata.ledger_index) > 90000000, "Expected live Mainnet ledger index");
  assert.ok(data.metadata.ledger_hash && data.metadata.ledger_hash.length === 64);
});
