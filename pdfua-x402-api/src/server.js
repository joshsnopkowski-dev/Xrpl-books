// MIT License — Module 2: Dual-Rail PDF/UA Accessibility Validator HTTP API (x402 XRPL Testnet + API-Key Stub)

import http from "node:http";
import { validatePdfUaBuffer } from "./verapdf.js";
import {
  buildPaymentRequiredChallenge,
  verifyAndSettleX402,
  DEFAULT_FACILITATOR_URL,
  DEFAULT_SOURCE_TAG,
} from "./x402.js";

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

function sendJson(res, statusCode, body, extraHeaders = {}) {
  const json = JSON.stringify(body, null, 2);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
    ...extraHeaders,
  });
  res.end(json);
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error("Payload too large");
        err.statusCode = 413;
        req.destroy();
        return reject(err);
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Extract PDF buffer + filename from either raw application/pdf or multipart/form-data.
 */
function extractPdfFromRequest(body, contentType) {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("application/pdf") || ct.includes("application/octet-stream")) {
    return { buffer: body, filename: "upload.pdf" };
  }
  if (ct.includes("multipart/form-data")) {
    const match = String(contentType).match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    if (!match) return { error: "Missing multipart boundary" };
    const boundary = Buffer.from("--" + (match[1] || match[2]), "utf8");
    const headerEndMarker = Buffer.from("\r\n\r\n", "utf8");

    let pos = body.indexOf(boundary);
    while (pos !== -1) {
      const partStart = pos + boundary.length;
      if (body.slice(partStart, partStart + 2).toString("utf8") === "--") break;
      const nextBoundary = body.indexOf(boundary, partStart);
      if (nextBoundary === -1) break;
      // Trim leading \r\n and trailing \r\n
      const part = body.slice(partStart + 2, nextBoundary - 2);
      const sepIdx = part.indexOf(headerEndMarker);
      if (sepIdx !== -1) {
        const headersText = part.slice(0, sepIdx).toString("utf8");
        const content = part.slice(sepIdx + 4);
        const fnMatch = headersText.match(/filename="([^"]+)"/i);
        if (fnMatch || headersText.toLowerCase().includes("application/pdf")) {
          return { buffer: content, filename: fnMatch ? fnMatch[1] : "upload.pdf" };
        }
      }
      pos = nextBoundary;
    }
    return { error: "No file part found in multipart/form-data" };
  }
  // Allow raw PDF even if Content-Type was omitted, as long as magic bytes match
  if (body.length >= 5 && body.slice(0, 5).toString("ascii") === "%PDF-") {
    return { buffer: body, filename: "upload.pdf" };
  }
  return { error: "Unsupported Content-Type; send application/pdf or multipart/form-data" };
}

export function createPdfUaServer({
  payTo,
  priceDrops = "10000", // 0.01 XRP on Testnet
  network = "xrpl:1",
  sourceTag = DEFAULT_SOURCE_TAG,
  destinationTag,
  facilitatorUrl = DEFAULT_FACILITATOR_URL,
  apiKeys = ["dev-local-stripe-stub-key"],
  maxBytes = DEFAULT_MAX_BYTES,
  rpcClient,
  verapdfBin,
  javaHome,
} = {}) {
  if (!payTo) {
    throw new Error("payTo XRPL Testnet address is required");
  }
  const validApiKeys = new Set(apiKeys.filter(Boolean));
  const consumedTxHashes = new Set();
  const issuedInvoices = new Map();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");

      if (req.method === "GET" && url.pathname === "/health") {
        return sendJson(res, 200, {
          status: "ok",
          service: "pdfua-x402-api",
          network,
          pay_to: payTo,
          price_drops: String(priceDrops),
          facilitator_url: facilitatorUrl,
          stripe_rail: "local-api-key-stub",
        });
      }

      if (req.method === "GET" && url.pathname === "/pricing") {
        return sendJson(res, 200, {
          endpoint: "POST /validate",
          profile: "PDF/UA-1 (veraPDF)",
          rails: [
            {
              rail: "x402-xrpl-testnet",
              protocol: "x402 v2 (exact)",
              network,
              asset: "XRP",
              amount_drops: String(priceDrops),
              pay_to: payTo,
              source_tag: sourceTag,
              facilitator_url: facilitatorUrl,
            },
            {
              rail: "api-key-stub",
              header: "X-API-Key",
              status: "local_stub_only",
              note: "Local Stripe/API-key bypass stub; no live Stripe keys configured.",
            },
          ],
        });
      }

      if (req.method === "POST" && url.pathname === "/validate") {
        let body;
        try {
          body = await readRequestBody(req, maxBytes);
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: err.message });
        }

        const extracted = extractPdfFromRequest(body, req.headers["content-type"]);
        if (extracted.error) {
          return sendJson(res, 400, { error: extracted.error });
        }
        const pdfBuf = extracted.buffer;
        if (!pdfBuf || pdfBuf.length < 5 || pdfBuf.slice(0, 5).toString("ascii") !== "%PDF-") {
          return sendJson(res, 400, { error: "Invalid PDF file: missing %PDF- magic bytes" });
        }

        // Rail 1: Local Stripe / API-key bypass stub
        const apiKey = req.headers["x-api-key"];
        if (apiKey && validApiKeys.has(String(apiKey))) {
          const report = await validatePdfUaBuffer(pdfBuf, {
            filename: extracted.filename,
            verapdfBin,
            javaHome,
          });
          return sendJson(res, 200, {
            ...report,
            payment_rail: "api-key-stub",
            tx_hash: null,
          });
        }

        // Rail 2: x402 XRPL Testnet payment gating
        const paymentSig = req.headers["payment-signature"] || req.headers["x-payment"];
        if (!paymentSig) {
          const { challenge, headerValue } = buildPaymentRequiredChallenge({
            payTo,
            amountDrops: priceDrops,
            network,
            sourceTag,
            destinationTag,
            facilitatorUrl,
            resource: "/validate",
            issuedInvoices,
          });
          return sendJson(res, 402, challenge, {
            "PAYMENT-REQUIRED": headerValue,
          });
        }

        const verified = await verifyAndSettleX402({
          headerValue: String(paymentSig),
          payTo,
          amountDrops: priceDrops,
          network,
          facilitatorUrl,
          rpcClient,
          consumedTxHashes,
          issuedInvoices,
        });

        if (!verified.ok) {
          return sendJson(res, verified.status, {
            error: verified.error,
            ...(verified.tx_hash ? { tx_hash: verified.tx_hash } : {}),
            ...(verified.facilitator_note ? { facilitator_note: verified.facilitator_note } : {}),
          });
        }

        const report = await validatePdfUaBuffer(pdfBuf, {
          filename: extracted.filename,
          verapdfBin,
          javaHome,
        });

        return sendJson(
          res,
          200,
          {
            ...report,
            payment_rail: "x402-xrpl-testnet",
            tx_hash: verified.settlement.transaction,
            ledger_index: verified.settlement.ledgerIndex,
            settlement_mode: verified.settlement.settlementMode,
            invoice_id: verified.settlement.invoiceId,
          },
          {
            "PAYMENT-RESPONSE": verified.responseHeaderValue,
          }
        );
      }

      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || "Internal server error" });
    }
  });

  return { server, consumedTxHashes, issuedInvoices };
}
