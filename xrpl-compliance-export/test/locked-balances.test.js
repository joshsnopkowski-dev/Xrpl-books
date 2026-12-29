import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  decodeEscrowObject,
  decodePayChannelObject,
  decodeMptIssuanceObject,
  decodeMptTokenObject,
  fetchComplianceExport,
  writeComplianceBundle,
} from "../src/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

test("decodeEscrowObject records XRP and token escrow locked amounts", async () => {
  const xrp = await loadFixture("escrow_object_xrp_day7.json");
  const token = await loadFixture("escrow_object_token_iou.json");
  const xrpRow = decodeEscrowObject(xrp, 109295428);
  assert.equal(xrpRow.object_type, "Escrow");
  assert.equal(xrpRow.currency, "XRP");
  assert.equal(xrpRow.locked_amount, "25");
  assert.equal(xrpRow.account, "rKAmWHpuP35UGJtjrLRSWj19RiC2DTRCuf");
  assert.equal(xrpRow.destination, "r9hFuXX863MW6bUqtwcuR93DiNWaELwrFA");

  const tokenRow = decodeEscrowObject(token, 106516000);
  assert.equal(tokenRow.destination_tag, "1465212013");
  assert.equal(tokenRow.locked_amount, "4661");
  assert.equal(tokenRow.issuer, "rBZ68iWChEKoUmLe49k5hsQ9fXVhocVFVU");
  assert.notEqual(tokenRow.currency, "XRP");
});

test("decodeEscrowObject uses LockedAmount when the escrow object carries it", async () => {
  const token = await loadFixture("escrow_object_token_iou.json");
  const row = decodeEscrowObject({ ...token, LockedAmount: "1200" }, 1);
  assert.equal(row.locked_amount, "1200");
});

test("decodePayChannelObject locked amount is channel Amount minus Balance", async () => {
  const data = await loadFixture("objects_r4qUkRkA_payment_channel.json");
  const channel = data.account_objects[0];
  const row = decodePayChannelObject(channel, data.ledger_index);
  assert.equal(row.object_type, "PayChannel");
  assert.equal(row.currency, "XRP");
  assert.equal(row.channel_amount, "1");
  assert.equal(row.channel_balance, "0.402861");
  assert.equal(row.locked_amount, "0.597139");
  assert.equal(row.destination, "rLggTEwmTe3eJgyQbCSk4wQazow2TeKrtR");
});

test("MPT decoders export LockedAmount when present", () => {
  const issuance = decodeMptIssuanceObject({
    index: "ISSLOCK",
    Issuer: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh",
    Sequence: 1,
    OutstandingAmount: "25000",
    LockedAmount: "4000",
    Flags: 0,
  }, 10);
  assert.equal(issuance.locked_amount, "4000");

  const token = decodeMptTokenObject({
    index: "TOKLOCK",
    Account: "rHolder",
    MPTokenIssuanceID: issuance.mpt_issuance_id,
    MPTAmount: "21000",
    LockedAmount: "4000",
    Flags: 0,
  }, 10);
  assert.equal(token.locked_amount, "4000");
});

test("optional locked-balances fetch uses fixture objects and writes locked-balances.csv", async () => {
  const escrow = await loadFixture("escrow_object_xrp_day7.json");
  const channels = await loadFixture("objects_r4qUkRkA_payment_channel.json");
  const client = {
    async request(method) {
      if (method === "account_info") {
        return { ledger_index: 109319000, ledger_hash: "A".repeat(64), account_data: { Balance: "1", OwnerCount: 1 } };
      }
      throw new Error("unexpected " + method);
    },
    async getAllAccountObjects(account, { type }) {
      if (type === "escrow") {
        return { account_objects: [escrow], ledger_index: 109319000, ledger_hash: "A".repeat(64) };
      }
      if (type === "payment_channel") {
        return { account_objects: channels.account_objects, ledger_index: 109319000, ledger_hash: "A".repeat(64) };
      }
      return { account_objects: [], ledger_index: 109319000, ledger_hash: "A".repeat(64) };
    },
    async getAllAccountLines() {
      return { lines: [], ledger_index: 109319000, ledger_hash: "A".repeat(64) };
    },
  };

  const without = await fetchComplianceExport({
    accounts: ["rKAmWHpuP35UGJtjrLRSWj19RiC2DTRCuf"],
    network: "mainnet",
    client,
  });
  assert.equal(without.metadata.include_locked_balances, false);
  assert.equal(without.locked_balances.length, 0);

  const withLocked = await fetchComplianceExport({
    accounts: ["rKAmWHpuP35UGJtjrLRSWj19RiC2DTRCuf"],
    network: "mainnet",
    client,
    includeLockedBalances: true,
  });
  assert.equal(withLocked.metadata.include_locked_balances, true);
  assert.equal(withLocked.counts.escrows, 1);
  assert.equal(withLocked.counts.pay_channels, 3);
  assert.equal(withLocked.locked_balances.length, 4);
  assert.equal(withLocked.locked_balances[0].locked_amount, "25");

  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "xrpl-locked-"));
  const { files } = await writeComplianceBundle({ outDir, data: withLocked });
  const csv = await fs.readFile(files.lockedBalancesCsv, "utf8");
  assert.match(csv, /locked_amount/);
  assert.match(csv, /Escrow/);
  assert.match(csv, /PayChannel/);
  await fs.rm(outDir, { recursive: true, force: true });
});
