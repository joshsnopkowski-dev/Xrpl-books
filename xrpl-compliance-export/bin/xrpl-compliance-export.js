#!/usr/bin/env node
// MIT License — xrpl-compliance-export CLI

import { fetchComplianceExport, writeComplianceBundle } from "../src/index.js";

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      opts[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || opts.h || !opts.account) {
    console.log("Usage: xrpl-compliance-export --account <rAddr1[,rAddr2,...]> [--network testnet|mainnet] [--locked-balances] [--out ./output]");
    process.exit(opts.help || opts.h ? 0 : 1);
  }
  const accounts = opts.account.split(",").map((s) => s.trim()).filter(Boolean);
  const network = opts.network || "testnet";
  const outDir = opts.out || "./output";
  const includeLockedBalances = opts["locked-balances"] === "true" || opts.lockedBalances === "true";

  const data = await fetchComplianceExport({ accounts, network, includeLockedBalances });
  const { files } = await writeComplianceBundle({ outDir, data });
  console.log(JSON.stringify({ network, accounts, ledger_index: data.metadata.ledger_index, counts: data.counts, files }, null, 2));
}

main().catch((err) => {
  console.error("Fatal:", err.message || err);
  process.exit(1);
});
