import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { XrplRpcClient, RIPPLE_EPOCH_OFFSET } from "../../shared/index.js";
import { exportAccountPayments } from "../src/index.js";

const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures");
const DESTINATION = "rBA7oBScBPccjDcmGhkmCY82v2ZeLa2K2f";

async function loadFixture(name) {
  return JSON.parse(await fs.readFile(path.join(FIXTURE_DIR, name), "utf8"));
}

function fakeExportClient(entries) {
  return {
    async getAllAccountTx() {
      return entries;
    },
    async getAllAccountLines() {
      return { lines: [] };
    },
    async getAllAccountObjects() {
      return { account_objects: [] };
    },
    async request() {
      return {};
    },
  };
}

function rippleDateFromIso(iso) {
  return Math.floor(Date.parse(iso) / 1000) - RIPPLE_EPOCH_OFFSET;
}

function pagingTx({ hash, iso, ledger }) {
  return {
    tx: {
      TransactionType: "Payment",
      Account: "rXFzdhk7VCBSSVTorbzu6azyWeqkhpTeX",
      Destination: DESTINATION,
      Amount: "1000000",
      Fee: "12",
      date: rippleDateFromIso(iso),
      hash,
      ledger_index: ledger,
    },
    meta: {
      TransactionResult: "tesSUCCESS",
      delivered_amount: "1000000",
    },
  };
}

test("exportAccountPayments: December ET includes Dec 31 evening and excludes Nov 30 evening", async () => {
  const entries = [
    await loadFixture("period_nov30_evening.synthetic.json"),
    await loadFixture("period_dec15_mid.synthetic.json"),
    await loadFixture("period_dec31_evening.synthetic.json"),
  ];
  const client = fakeExportClient(entries);

  const et = await exportAccountPayments({
    account: DESTINATION,
    from: "2026-12-01",
    to: "2026-12-31",
    tz: "America/New_York",
    client,
    annotateFreeze: false,
  });
  const etTimes = et.map((row) => row.timestamp_utc).sort();
  assert.deepEqual(etTimes, ["2026-12-15T17:00:00.000Z", "2027-01-01T01:00:00.000Z"]);
  assert.equal(et.period.tz, "America/New_York");
  assert.equal(et.period.from, "2026-12-01T05:00:00.000Z");
  assert.equal(et.period.to, "2027-01-01T04:59:59.999Z");

  const utc = await exportAccountPayments({
    account: DESTINATION,
    from: "2026-12-01",
    to: "2026-12-31",
    tz: "UTC",
    client,
    annotateFreeze: false,
  });
  const utcTimes = utc.map((row) => row.timestamp_utc).sort();
  assert.deepEqual(utcTimes, ["2026-12-01T01:00:00.000Z", "2026-12-15T17:00:00.000Z"]);
  assert.equal(utc.period.tz, "UTC");
  assert.equal(utc.period.from, "2026-12-01T00:00:00.000Z");
  assert.equal(utc.period.to, "2026-12-31T23:59:59.999Z");
});

test("exportAccountPayments: invalid from/to throws instead of exporting the full history", async () => {
  const client = fakeExportClient([await loadFixture("period_dec15_mid.synthetic.json")]);
  await assert.rejects(
    () => exportAccountPayments({
      account: DESTINATION,
      from: "12/31/2026x",
      client,
      annotateFreeze: false,
    }),
    /Invalid from value/
  );
});

test("getAllAccountTx: stops paging once a page's oldest tx is older than fromMs", async () => {
  const pages = [
    {
      transactions: [
        pagingTx({ hash: "PAGE1NEW", iso: "2026-12-20T12:00:00Z", ledger: 30 }),
        pagingTx({ hash: "PAGE1OLD", iso: "2026-12-10T12:00:00Z", ledger: 20 }),
      ],
      marker: { page: 2 },
    },
    {
      transactions: [
        pagingTx({ hash: "PAGE2NEW", iso: "2026-12-02T12:00:00Z", ledger: 10 }),
        pagingTx({ hash: "PAGE2OLD", iso: "2026-11-20T12:00:00Z", ledger: 5 }),
      ],
      marker: { page: 3 },
    },
    {
      transactions: [
        pagingTx({ hash: "PAGE3OLD", iso: "2026-10-01T12:00:00Z", ledger: 1 }),
      ],
    },
  ];
  let calls = 0;
  const client = new XrplRpcClient({ endpoints: ["https://example.invalid/"] });
  client.request = async () => {
    const page = pages[calls];
    calls += 1;
    return page;
  };

  const fromMs = Date.parse("2026-12-01T05:00:00.000Z");
  const result = await client.getAllAccountTx(DESTINATION, { fromMs, maxPages: 100, limit: 2 });
  assert.equal(calls, 2);
  assert.equal(result.length, 4);
  assert.equal(result.truncated, false);
  assert.equal(result.history_truncated, false);
});

test("getAllAccountTx: reports truncation when maxPages is hit with a marker still present", async () => {
  let calls = 0;
  const client = new XrplRpcClient({ endpoints: ["https://example.invalid/"] });
  client.request = async () => {
    calls += 1;
    return {
      transactions: [
        pagingTx({ hash: "TRUNC" + calls, iso: "2026-12-20T12:00:00Z", ledger: 100 - calls }),
      ],
      marker: { page: calls + 1 },
    };
  };

  const result = await client.getAllAccountTx(DESTINATION, { maxPages: 2, limit: 1 });
  assert.equal(calls, 2);
  assert.equal(result.length, 2);
  assert.equal(result.truncated, true);
  assert.equal(result.history_truncated, true);
});

test("exportAccountPayments: surfaces history_truncated when paging stops at maxPages", async () => {
  let calls = 0;
  const client = {
    async getAllAccountTx(_account, opts = {}) {
      const rpc = new XrplRpcClient({ endpoints: ["https://example.invalid/"] });
      rpc.request = async () => {
        calls += 1;
        return {
          transactions: [
            pagingTx({ hash: "EXPORTTRUNC" + calls, iso: "2026-12-15T17:00:00Z", ledger: 50 - calls }),
          ],
          marker: { page: calls + 1 },
        };
      };
      return rpc.getAllAccountTx(DESTINATION, { ...opts, maxPages: 2, limit: 1 });
    },
    async getAllAccountLines() {
      return { lines: [] };
    },
    async getAllAccountObjects() {
      return { account_objects: [] };
    },
    async request() {
      return {};
    },
  };

  const payments = await exportAccountPayments({
    account: DESTINATION,
    from: "2026-12-01",
    to: "2026-12-31",
    tz: "America/New_York",
    client,
    annotateFreeze: false,
    maxPages: 2,
  });
  assert.equal(payments.history_truncated, true);
  assert.match(payments.history_truncated_message, /truncated/);
  assert.equal(payments.length, 2);
});
