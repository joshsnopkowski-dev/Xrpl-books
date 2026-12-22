#!/usr/bin/env node
// MIT License — pdfua-x402-api CLI launcher

import { createPdfUaServer } from "../src/server.js";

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

const opts = parseArgs(process.argv.slice(2));
const port = Number(opts.port || process.env.PORT || 4020);
const payTo = opts["pay-to"] || process.env.XRPL_PAY_TO;
if (!payTo) {
  console.error("Error: --pay-to <rTestnetAddress> or XRPL_PAY_TO env var is required");
  process.exit(1);
}

const { server } = createPdfUaServer({
  payTo,
  priceDrops: opts["price-drops"] || process.env.XRPL_PRICE_DROPS || "10000",
  facilitatorUrl: opts["facilitator-url"] || process.env.XRPL_FACILITATOR_URL,
  apiKeys: (opts["api-key"] || process.env.PDFUA_API_KEY || "dev-local-stripe-stub-key").split(","),
});

server.listen(port, "127.0.0.1", () => {
  console.log("pdfua-x402-api listening on http://127.0.0.1:" + port + " (payTo=" + payTo + ")");
});
