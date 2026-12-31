// MIT License — Exact decimal arithmetic for XRPL IOU amount strings.
// Parses plain decimals and XRPL scientific notation ("1000000000000000e3")
// into a BigInt coefficient plus decimal scale. No IEEE floats.

const DECIMAL_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const MAX_ABS_EXPONENT = 200;

function pow10(exp) {
  return 10n ** BigInt(exp);
}

function asDecimal(value) {
  if (value && typeof value === "object" && typeof value.coeff === "bigint" && Number.isInteger(value.scale)) {
    return normalizeDecimal(value.coeff, value.scale);
  }
  return parseDecimal(value);
}

function normalizeDecimal(coeff, scale) {
  if (coeff === 0n) return { coeff: 0n, scale: 0 };
  let c = coeff;
  let s = scale;
  if (s < 0) {
    c *= pow10(-s);
    s = 0;
  }
  while (s > 0 && c % 10n === 0n) {
    c /= 10n;
    s -= 1;
  }
  return { coeff: c, scale: s };
}

function align(left, right) {
  const scale = Math.max(left.scale, right.scale);
  return {
    left: left.coeff * pow10(scale - left.scale),
    right: right.coeff * pow10(scale - right.scale),
    scale,
  };
}

/**
 * Parse a plain or scientific-notation decimal into { coeff, scale }
 * where the numeric value is coeff / 10^scale.
 */
export function parseDecimal(value) {
  const raw = String(value ?? "").trim();
  if (!DECIMAL_RE.test(raw)) {
    throw new Error("Invalid decimal amount: " + value);
  }
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const expIndex = unsigned.search(/[eE]/);
  const mantissa = expIndex === -1 ? unsigned : unsigned.slice(0, expIndex);
  const exponent = expIndex === -1 ? 0 : Number(unsigned.slice(expIndex + 1));
  if (!Number.isInteger(exponent) || Math.abs(exponent) > MAX_ABS_EXPONENT) {
    throw new Error("Invalid decimal amount: " + value);
  }
  const [intRaw, frac = ""] = mantissa.split(".");
  const intPart = intRaw === "" ? "0" : intRaw;
  const digits = (intPart + frac).replace(/^0+(?=\d)/, "") || "0";
  let coeff = BigInt(digits);
  if (negative) coeff = -coeff;
  return normalizeDecimal(coeff, frac.length - exponent);
}

/**
 * Format a parsed decimal as a plain string with no exponent and no trailing zeros.
 */
export function formatDecimal(value) {
  const { coeff, scale } = asDecimal(value);
  const negative = coeff < 0n;
  const abs = negative ? -coeff : coeff;
  if (scale === 0) return (negative ? "-" : "") + abs.toString();
  const digits = abs.toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const frac = digits.slice(digits.length - scale).replace(/0+$/, "");
  return (negative ? "-" : "") + (frac ? whole + "." + frac : whole);
}

/** Parse then format, producing a canonical plain decimal string. */
export function normalizeDecimalString(value) {
  return formatDecimal(parseDecimal(value));
}

export function addDecimal(left, right) {
  const a = asDecimal(left);
  const b = asDecimal(right);
  const aligned = align(a, b);
  return normalizeDecimal(aligned.left + aligned.right, aligned.scale);
}

export function subtractDecimal(left, right) {
  const a = asDecimal(left);
  const b = asDecimal(right);
  const aligned = align(a, b);
  return normalizeDecimal(aligned.left - aligned.right, aligned.scale);
}

/** @returns {-1 | 0 | 1} */
export function compareDecimal(left, right) {
  const aligned = align(asDecimal(left), asDecimal(right));
  if (aligned.left < aligned.right) return -1;
  if (aligned.left > aligned.right) return 1;
  return 0;
}

export function absDecimal(value) {
  const parsed = asDecimal(value);
  return parsed.coeff < 0n ? { coeff: -parsed.coeff, scale: parsed.scale } : parsed;
}

export function decimalIsPositive(value) {
  return parseDecimal(value).coeff > 0n;
}

export function decimalIsZero(value) {
  return asDecimal(value).coeff === 0n;
}
