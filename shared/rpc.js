// MIT License — Shared XRPL JSON-RPC client with failover & retry

import { accountTxCloseMs } from "./time.js";

export const NETWORK_ENDPOINTS = {
  mainnet: [
    "https://xrplcluster.com/",
    "https://s1.ripple.com:51234/",
    "https://s2.ripple.com:51234/",
  ],
  testnet: [
    "https://s.altnet.rippletest.net:51234/",
    "https://testnet.xrpl-labs.com/",
  ],
  devnet: [
    "https://s.devnet.rippletest.net:51234/",
  ],
};

export const WS_ENDPOINTS = {
  mainnet: "wss://xrplcluster.com/",
  testnet: "wss://s.altnet.rippletest.net:51233/",
  devnet: "wss://s.devnet.rippletest.net:51233/",
};

export const EXPLORER_TX_BASE = {
  mainnet: "https://livenet.xrpl.org/transactions/",
  testnet: "https://testnet.xrpl.org/transactions/",
  devnet: "https://devnet.xrpl.org/transactions/",
};

export class XrplRpcClient {
  constructor({ network = "testnet", endpoints, timeoutMs = 15000, maxRetries = 2 } = {}) {
    this.network = network;
    this.endpoints = endpoints && endpoints.length > 0
      ? endpoints
      : (NETWORK_ENDPOINTS[network] || NETWORK_ENDPOINTS.testnet);
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
  }

  async request(method, params = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      for (const url of this.endpoints) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ method, params: [params] }),
            signal: controller.signal,
          });
          if (!res.ok) {
            throw new Error("HTTP " + res.status + " from " + url);
          }
          const json = await res.json();
          const result = json?.result;
          if (!result) {
            throw new Error("Malformed RPC response from " + url);
          }
          if (result.status === "error") {
            const err = new Error("XRPL RPC error (" + result.error + "): " + (result.error_message || result.error_exception || ""));
            err.xrplError = result.error;
            err.result = result;
            if (["actNotFound", "entryNotFound", "txnNotFound", "invalidParams", "malformedAddress"].includes(result.error)) {
              throw err;
            }
            lastError = err;
            continue;
          }
          return result;
        } catch (err) {
          if (err?.xrplError && ["actNotFound", "entryNotFound", "txnNotFound", "invalidParams", "malformedAddress"].includes(err.xrplError)) {
            throw err;
          }
          lastError = err;
        } finally {
          clearTimeout(timer);
        }
      }
      if (attempt < this.maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
    throw lastError || new Error("All XRPL RPC endpoints failed for " + method);
  }

  async getAllAccountTx(account, { ledgerIndexMin = -1, ledgerIndexMax = -1, limit = 200, maxPages = 100, fromMs = null } = {}) {
    const transactions = [];
    let marker = undefined;
    let pages = 0;
    let truncated = false;
    do {
      const params = {
        account,
        ledger_index_min: ledgerIndexMin,
        ledger_index_max: ledgerIndexMax,
        limit,
        forward: false,
      };
      if (marker !== undefined) params.marker = marker;
      const res = await this.request("account_tx", params);
      const pageTxs = Array.isArray(res.transactions) ? res.transactions : [];
      transactions.push(...pageTxs);
      marker = res.marker;
      pages++;

      // account_tx with forward:false is newest-first. Once a page's oldest
      // close time is before fromMs, later pages cannot contain in-period rows.
      if (fromMs !== null && fromMs !== undefined && pageTxs.length > 0) {
        const oldestMs = accountTxCloseMs(pageTxs[pageTxs.length - 1]);
        if (oldestMs !== null && oldestMs < fromMs) {
          marker = undefined;
          break;
        }
      }
    } while (marker !== undefined && pages < maxPages);

    if (marker !== undefined && pages >= maxPages) {
      truncated = true;
    }

    transactions.truncated = truncated;
    transactions.pages = pages;
    transactions.history_truncated = truncated;
    return transactions;
  }

  async getAllAccountLines(account, { ledgerIndex = "validated", limit = 200, maxPages = 100, peer } = {}) {
    const lines = [];
    let marker = undefined;
    let ledger_index = null;
    let ledger_hash = null;
    let pages = 0;
    do {
      const params = {
        account,
        ledger_index: ledgerIndex,
        limit,
      };
      if (peer) params.peer = peer;
      if (marker !== undefined) params.marker = marker;
      const res = await this.request("account_lines", params);
      if (ledger_index === null) {
        ledger_index = res.ledger_index ?? null;
        ledger_hash = res.ledger_hash ?? null;
      }
      if (Array.isArray(res.lines)) lines.push(...res.lines);
      marker = res.marker;
      pages++;
    } while (marker !== undefined && pages < maxPages);
    return { lines, ledger_index, ledger_hash };
  }

  async getAllAccountObjects(account, { type, ledgerIndex = "validated", limit = 200, maxPages = 100 } = {}) {
    const objects = [];
    let marker = undefined;
    let pinnedLedger = ledgerIndex;
    let ledger_index = null;
    let ledger_hash = null;
    let pages = 0;
    do {
      const params = {
        account,
        ledger_index: pinnedLedger,
        limit,
      };
      if (type) params.type = type;
      if (marker !== undefined) params.marker = marker;
      const res = await this.request("account_objects", params);
      if (ledger_index === null) {
        ledger_index = res.ledger_index ?? null;
        ledger_hash = res.ledger_hash ?? null;
        if (ledger_index !== null) pinnedLedger = ledger_index;
      }
      if (Array.isArray(res.account_objects)) {
        objects.push(...res.account_objects);
      }
      marker = res.marker;
      pages++;
    } while (marker !== undefined && pages < maxPages);
    return { account_objects: objects, ledger_index, ledger_hash };
  }
}
