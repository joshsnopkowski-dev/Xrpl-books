import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  decodeMptIssuanceObject,
  decodeMptTokenObject,
  decodeTrustLineHolding,
  decodeRippleStateHolding,
  issuerCapabilities,
} from "../src/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

test("live Mainnet RLUSD deep-freeze trust line is flagged on holdings", async () => {
  const state = await loadFixture("rlusd_deep_freeze_state.json");
  const issuerInfo = JSON.parse(
    await fs.readFile(
      path.resolve(import.meta.dirname, "../../xrpl-reconcile/test/fixtures/rlusd_issuer_account_info.json"),
      "utf8"
    )
  );
  const caps = issuerCapabilities(issuerInfo);
  const row = decodeRippleStateHolding(state, "rnXyVQzgxZe7TR1EPzTkGj2jxH4LMJYh66", state.PreviousTxnLgrSeq || 1, caps);
  assert.equal(row.frozen, true);
  assert.match(row.freeze_type, /DeepFreeze|deep_freeze|lsfHighDeepFreeze/);
  assert.equal(row.clawback_enabled, true);
  assert.equal(row.issuer, "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
});

test("live Mainnet MPT issuance reports clawback capability", async () => {
  const issuanceWrap = await loadFixture("mpt_issuance_clawback.json");
  const tokens = await loadFixture("mpt_holder_tokens.json");
  const issuance = decodeMptIssuanceObject(issuanceWrap.node, issuanceWrap.ledger_index);
  assert.equal(issuance.clawback_enabled, true);
  assert.equal(issuance.frozen, false);
  const token = decodeMptTokenObject(tokens.account_objects[0], tokens.ledger_index, issuanceWrap.node);
  assert.equal(token.clawback_enabled, true);
  assert.equal(token.frozen, false);
});

test("account_lines freeze_peer flags decode for a holder", () => {
  const row = decodeTrustLineHolding(
    {
      account: "rIssuer",
      currency: "USD",
      balance: "5",
      freeze_peer: true,
    },
    "rHolder",
    10,
    { clawback_enabled: true, global_freeze: false }
  );
  assert.equal(row.frozen, true);
  assert.equal(row.freeze_type, "lsfFreeze");
  assert.equal(row.clawback_enabled, true);
});

test("trust-line holdings normalize XRPL scientific-notation balances", () => {
  const row = decodeTrustLineHolding(
    {
      account: "rIssuer",
      currency: "USD",
      balance: "1000000000000000e-1",
    },
    "rHolder",
    10,
    { clawback_enabled: false, global_freeze: false }
  );
  assert.equal(row.balance, "100000000000000");
  assert.doesNotMatch(row.balance, /e/i);
});
