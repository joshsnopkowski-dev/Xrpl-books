// MIT License — RFC-4180 CSV reader/writer with formula-injection neutralization

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const NUMERIC_RE = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/**
 * Neutralize spreadsheet formula injection in string cells without corrupting numeric values.
 */
export function sanitizeCsvCell(value, { isNumeric = false } = {}) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  const str = String(value);
  if (str.length === 0) return "";
  if (isNumeric && NUMERIC_RE.test(str.trim())) return str;
  if (FORMULA_PREFIX_RE.test(str)) {
    // Allow plain negative numbers even if isNumeric was not explicitly set
    if (str.startsWith("-") && NUMERIC_RE.test(str.trim())) {
      return str;
    }
    return "'" + str;
  }
  return str;
}

/**
 * Escape one CSV cell per RFC-4180.
 */
export function escapeCsvCell(value, opts) {
  const safe = sanitizeCsvCell(value, opts);
  if (/[",\r\n]/.test(safe)) {
    return '"' + safe.replace(/"/g, '""') + '"';
  }
  return safe;
}

/**
 * Serialize an array of row objects to an RFC-4180 CSV string.
 * numericColumns: optional Set<string> of column names that contain numeric strings.
 */
export function toCsv(rows, columns, { numericColumns = new Set() } = {}) {
  const header = columns.map((c) => escapeCsvCell(c)).join(",");
  const lines = [header];
  for (const row of rows) {
    lines.push(
      columns
        .map((col) => escapeCsvCell(row[col], { isNumeric: numericColumns.has(col) }))
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/**
 * Parse an RFC-4180 CSV string into an array of objects keyed by header names.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
  if (nonEmpty.length === 0) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((r) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = (r[i] ?? "").trim();
    }
    return obj;
  });
}
