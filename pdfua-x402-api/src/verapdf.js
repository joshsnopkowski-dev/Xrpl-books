// MIT License — Module 2: veraPDF PDF/UA-1 wrapper

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const DEFAULT_VERAPDF_BIN = process.env.VERAPDF_BIN || "/workspace/money/tools/verapdf/verapdf";
export const DEFAULT_JAVA_HOME = process.env.JAVA_HOME || "/workspace/money/tools/jdk-21.0.13.1+2-jre";

/**
 * Validate a PDF Buffer with veraPDF PDF/UA-1 (--flavour ua1 --format json).
 */
export async function validatePdfUaBuffer(pdfBuffer, {
  verapdfBin = DEFAULT_VERAPDF_BIN,
  javaHome = DEFAULT_JAVA_HOME,
  filename = "upload.pdf",
  timeoutMs = 60000,
} = {}) {
  const tmpName = "pdfua-" + crypto.randomBytes(8).toString("hex") + ".pdf";
  const tmpPath = path.join(os.tmpdir(), tmpName);
  await fs.writeFile(tmpPath, pdfBuffer);

  try {
    const stdout = await new Promise((resolve, reject) => {
      const env = {
        ...process.env,
        JAVA_HOME: javaHome,
        PATH: path.join(javaHome, "bin") + ":" + (process.env.PATH || ""),
      };
      execFile(
        verapdfBin,
        ["--flavour", "ua1", "--format", "json", tmpPath],
        { env, timeout: timeoutMs, maxBuffer: 25 * 1024 * 1024 },
        (err, out, stderr) => {
          // veraPDF exits with code 1 when a PDF is non-compliant, while still outputting valid JSON to stdout
          if (out && out.trim().startsWith("{")) {
            return resolve(out);
          }
          reject(new Error("veraPDF execution failed: " + (stderr || err?.message || "unknown error")));
        }
      );
    });

    const parsed = JSON.parse(stdout);
    const verapdfVersion =
      parsed?.report?.buildInformation?.releaseDetails?.find((r) => r.id === "core")?.version || "unknown";
    const job = parsed?.report?.jobs?.[0];
    const validation = job?.validationResult?.[0];
    if (!validation || !validation.details) {
      throw new Error("Unexpected veraPDF JSON structure: missing validationResult");
    }

    const details = validation.details;
    const ruleSummaries = Array.isArray(details.ruleSummaries) ? details.ruleSummaries : [];
    const failedRulesList = ruleSummaries
      .filter((r) => String(r.ruleStatus || r.status || "").toLowerCase() === "failed")
      .sort((a, b) => Number(b.failedChecks || 0) - Number(a.failedChecks || 0));

    const topFailures = failedRulesList.slice(0, 15).map((r) => ({
      specification: r.specification || "ISO 14289-1:2014",
      clause: String(r.clause || ""),
      test_number: Number(r.testNumber ?? 0),
      description: String(r.description || ""),
      failed_checks: Number(r.failedChecks ?? 0),
      tags: Array.isArray(r.tags) ? r.tags : [],
    }));

    const passedRules = Number(details.passedRules ?? 0);
    const failedRules = Number(details.failedRules ?? 0);
    const passedChecks = Number(details.passedChecks ?? 0);
    const failedChecks = Number(details.failedChecks ?? 0);
    const compliant =
      typeof validation.compliant === "boolean" ? validation.compliant : failedRules === 0;

    return {
      filename,
      file_size_bytes: pdfBuffer.length,
      compliant,
      profile: "PDF/UA-1",
      verapdf_version: verapdfVersion,
      passed_rules: passedRules,
      failed_rules: failedRules,
      passed_checks: passedChecks,
      failed_checks: failedChecks,
      top_failures: topFailures,
    };
  } finally {
    await fs.unlink(tmpPath).catch(() => {});
  }
}
