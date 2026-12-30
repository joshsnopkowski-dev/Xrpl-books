#!/usr/bin/env node
// MIT License — xrpl-reconcile CLI

import fs from "node:fs/promises";
import path from "node:path";
import { parseCsv } from "../../shared/index.js";
import { exportAccountPayments, reconcilePayments, buildTransactionsCsv, writeReconciliationBundle } from "../src/index.js";

function parseArgs(argv) {
  const cmd = argv[0];
  const opts = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      opts[key] = val;
    }
  }
  return { cmd, opts };
}

function usage() {
  console.log([
    "Usage:",
    "  xrpl-reconcile export --account <rAddress> [--network testnet|mainnet] [--from ISO] [--to ISO] [--tz IANA] [--out ./output]",
    "  xrpl-reconcile reconcile --account <rAddress> --invoices <invoices.csv> [--network testnet|mainnet] [--from ISO] [--to ISO] [--tz IANA] [--out ./output]",
  ].join("\n"));
}

async function main() {
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  if (!cmd || cmd === "--help" || cmd === "-h") {
    usage();
    process.exit(0);
  }
  const account = opts.account;
  const network = opts.network || "testnet";
  const outDir = opts.out || "./output";
  if (!account) {
    console.error("Error: --account is required");
    process.exit(1);
  }

  const payments = await exportAccountPayments({
    account,
    network,
    from: opts.from,
    to: opts.to,
    tz: opts.tz,
  });

  if (payments.history_truncated) {
    console.error("Warning: " + payments.history_truncated_message);
  }

  if (cmd === "export") {
    await fs.mkdir(outDir, { recursive: true });
    const outPath = path.join(outDir, "transactions.csv");
    await fs.writeFile(outPath, buildTransactionsCsv(payments), "utf8");
    console.log(JSON.stringify({
      command: "export",
      account,
      network,
      exported: payments.length,
      outPath,
      period: payments.period,
      history_truncated: Boolean(payments.history_truncated),
      history_truncated_message: payments.history_truncated_message || "",
    }, null, 2));
    return;
  }

  if (cmd === "reconcile") {
    if (!opts.invoices) {
      console.error("Error: --invoices <path.csv> is required for reconcile");
      process.exit(1);
    }
    const csvText = await fs.readFile(opts.invoices, "utf8");
    const invoices = parseCsv(csvText);
    const reconciliation = reconcilePayments(payments, invoices, { network });
    const { files } = await writeReconciliationBundle({
      outDir,
      account,
      network,
      payments,
      reconciliation,
      freezeWarnings: payments.freeze_warnings || [],
      period: payments.period,
      historyTruncated: payments.history_truncated,
      historyTruncatedMessage: payments.history_truncated_message,
    });
    console.log(JSON.stringify({
      command: "reconcile",
      account,
      network,
      totals: reconciliation.totals,
      counts: reconciliation.counts,
      files,
      period: payments.period,
      history_truncated: Boolean(payments.history_truncated),
      history_truncated_message: payments.history_truncated_message || "",
    }, null, 2));
    return;
  }

  console.error("Unknown command: " + cmd);
  usage();
  process.exit(1);
}

main().catch((err) => {
  console.error("Fatal:", err.message || err);
  process.exit(1);
});
