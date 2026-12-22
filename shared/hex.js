// MIT License — Shared XRPL hex/UTF-8 decoding utilities

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const UTF8_ENCODER = new TextEncoder();

/**
 * Encode a UTF-8 string to uppercase hex.
 */
export function utf8ToHex(str) {
  if (str === null || str === undefined) return "";
  const bytes = UTF8_ENCODER.encode(String(str));
  return Buffer.from(bytes).toString("hex").toUpperCase();
}

/**
 * Decode a hex string to UTF-8 if valid printable/UTF-8 text; returns { utf8, isValidUtf8, hex }.
 */
export function decodeHexUtf8(hex) {
  if (!hex || typeof hex !== "string") {
    return { utf8: "", isValidUtf8: true, hex: "" };
  }
  const clean = hex.trim().replace(/^0x/i, "");
  if (clean.length === 0) return { utf8: "", isValidUtf8: true, hex: "" };
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return { utf8: "", isValidUtf8: false, hex: clean.toUpperCase() };
  }
  const buf = Buffer.from(clean, "hex");
  try {
    const decoded = UTF8_DECODER.decode(buf);
    // Treat strings containing NUL or non-whitespace control chars (0x00-0x08, 0x0E-0x1F) as binary
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(decoded)) {
      return { utf8: "", isValidUtf8: false, hex: clean.toUpperCase() };
    }
    return { utf8: decoded, isValidUtf8: true, hex: clean.toUpperCase() };
  } catch {
    return { utf8: "", isValidUtf8: false, hex: clean.toUpperCase() };
  }
}

/**
 * Decode an XRPL Memos array into parallel UTF-8 and raw hex representations.
 */
export function decodeMemos(memos) {
  if (!Array.isArray(memos) || memos.length === 0) {
    return { memo_utf8: "", memo_hex: "", items: [] };
  }
  const items = memos
    .map((entry) => entry?.Memo || entry)
    .filter(Boolean)
    .map((m) => {
      const typeDec = decodeHexUtf8(m.MemoType || "");
      const dataDec = decodeHexUtf8(m.MemoData || "");
      const formatDec = decodeHexUtf8(m.MemoFormat || "");
      return {
        type_utf8: typeDec.utf8,
        type_hex: typeDec.hex,
        data_utf8: dataDec.utf8,
        data_hex: dataDec.hex,
        data_is_utf8: dataDec.isValidUtf8,
        format_utf8: formatDec.utf8,
        format_hex: formatDec.hex,
      };
    });

  const utf8Parts = items.map((it) => {
    const dataText = it.data_is_utf8 ? it.data_utf8 : `<binary:0x${it.data_hex}>`;
    return it.type_utf8 ? `[${it.type_utf8}] ${dataText}` : dataText;
  });
  const hexParts = items.map((it) =>
    [it.type_hex ? `type=${it.type_hex}` : "", it.data_hex ? `data=${it.data_hex}` : ""]
      .filter(Boolean)
      .join(":")
  );

  return {
    memo_utf8: utf8Parts.join(" | "),
    memo_hex: hexParts.join(" | "),
    items,
  };
}
