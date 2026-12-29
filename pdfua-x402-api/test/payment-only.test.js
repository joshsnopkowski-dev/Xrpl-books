import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

test("x402 settlement source still requires TransactionType Payment", async () => {
  const src = await fs.readFile(path.resolve(import.meta.dirname, "../src/x402.js"), "utf8");
  assert.match(src, /decodedTx\.TransactionType !== "Payment"/);
  assert.match(src, /tx_not_payment/);
});
