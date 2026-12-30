// MIT License — Shared XRPL Ripple-epoch timestamp utilities

export const RIPPLE_EPOCH_OFFSET = 946684800; // Seconds between 1970-01-01 and 2000-01-01 UTC

const ET_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZoneName: "short",
});

/**
 * Convert Ripple epoch seconds to a JS Date (UTC).
 */
export function rippleTimeToDate(rippleSeconds) {
  if (rippleSeconds === null || rippleSeconds === undefined || Number.isNaN(Number(rippleSeconds))) {
    return null;
  }
  return new Date((Number(rippleSeconds) + RIPPLE_EPOCH_OFFSET) * 1000);
}

/**
 * Format a Date or Ripple epoch timestamp as ISO-8601 UTC string.
 */
export function formatUtc(dateOrRipple) {
  const d = dateOrRipple instanceof Date ? dateOrRipple : rippleTimeToDate(dateOrRipple);
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toISOString();
}

/**
 * Format a Date or Ripple epoch timestamp in America/New_York (ET), e.g. "2026-12-21 16:30:05 EST".
 */
export function formatEt(dateOrRipple) {
  const d = dateOrRipple instanceof Date ? dateOrRipple : rippleTimeToDate(dateOrRipple);
  if (!d || Number.isNaN(d.getTime())) return "";
  const parts = Object.fromEntries(
    ET_FORMATTER.formatToParts(d).map((p) => [p.type, p.value])
  );
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}:${parts.second} ${parts.timeZoneName}`;
}

/**
 * Convert Unix milliseconds or Date to Ripple epoch seconds.
 */
export function dateToRippleTime(date) {
  const ms = date instanceof Date ? date.getTime() : new Date(date).getTime();
  return Math.floor(ms / 1000) - RIPPLE_EPOCH_OFFSET;
}

/** Default IANA zone for --from/--to, matching the timestamp_et column. */
export const DEFAULT_PERIOD_TZ = "America/New_York";

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/;

function padMs(fraction) {
  if (!fraction) return 0;
  return Number((fraction + "000").slice(0, 3));
}

function isValidCalendarDate(year, month, day) {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function assertValidTimeZone(tz) {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
  } catch {
    throw new Error("Invalid timezone: " + tz);
  }
}

/**
 * Offset of `timeZone` at instant `utcMs`, in milliseconds east of UTC.
 * Uses Intl so the result does not depend on the host process timezone.
 */
function timeZoneOffsetMs(utcMs, timeZone) {
  // Intl formats whole seconds only. Drop milliseconds so the offset is not
  // skewed by the sub-second remainder (end-of-day uses 999 ms).
  const millis = ((utcMs % 1000) + 1000) % 1000;
  const utcWholeSeconds = utcMs - millis;
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcWholeSeconds)).map((p) => [p.type, p.value]));
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second)
  );
  return asUtc - utcWholeSeconds;
}

/**
 * Convert a wall-clock time in `timeZone` to UTC milliseconds.
 * DST-correct: the offset is resolved at the resulting instant, with a
 * second pass when the first guess lands on the other side of a transition.
 */
export function zonedWallTimeToUtcMs(
  { year, month, day, hour = 0, minute = 0, second = 0, millisecond = 0 },
  timeZone
) {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  let utc = wallAsUtc - timeZoneOffsetMs(wallAsUtc, timeZone);
  const offset2 = timeZoneOffsetMs(utc, timeZone);
  utc = wallAsUtc - offset2;
  const offset3 = timeZoneOffsetMs(utc, timeZone);
  if (offset3 !== offset2) utc = wallAsUtc - offset3;
  return utc;
}

function parseOffsetToMinutes(offset) {
  if (offset === "Z") return 0;
  const sign = offset[0] === "-" ? -1 : 1;
  const digits = offset.slice(1).replace(":", "");
  const hours = Number(digits.slice(0, 2));
  const minutes = Number(digits.slice(2, 4) || "0");
  return sign * (hours * 60 + minutes);
}

/**
 * Parse one --from or --to bound.
 *
 * Semantics:
 * - Date-only YYYY-MM-DD: start of that calendar day when `bound === "from"`,
 *   end of that calendar day (23:59:59.999, inclusive) when `bound === "to"`,
 *   in `tz`.
 * - Date-time with Z or a numeric offset: honored exactly.
 * - Date-time without an offset: interpreted in `tz`, never the host zone.
 * - Invalid input throws.
 */
export function parsePeriodBound(value, { bound = "from", tz = DEFAULT_PERIOD_TZ } = {}) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    throw new Error("Invalid " + bound + " value: " + String(value));
  }
  const raw = value.trim();
  assertValidTimeZone(tz);

  const dateOnly = DATE_ONLY_RE.exec(raw);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new Error("Invalid " + bound + " date: " + raw);
    }
    if (bound === "to") {
      return zonedWallTimeToUtcMs(
        { year, month, day, hour: 23, minute: 59, second: 59, millisecond: 999 },
        tz
      );
    }
    return zonedWallTimeToUtcMs({ year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 }, tz);
  }

  const dateTime = DATE_TIME_RE.exec(raw);
  if (!dateTime) {
    throw new Error("Invalid " + bound + " value: " + raw);
  }
  const year = Number(dateTime[1]);
  const month = Number(dateTime[2]);
  const day = Number(dateTime[3]);
  const hour = Number(dateTime[4]);
  const minute = Number(dateTime[5]);
  const second = dateTime[6] === undefined ? 0 : Number(dateTime[6]);
  const millisecond = padMs(dateTime[7]);
  const offset = dateTime[8];
  if (!isValidCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
    throw new Error("Invalid " + bound + " value: " + raw);
  }

  if (offset) {
    const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
    return utcGuess - parseOffsetToMinutes(offset) * 60 * 1000;
  }

  return zonedWallTimeToUtcMs({ year, month, day, hour, minute, second, millisecond }, tz);
}

/**
 * Resolve --from/--to/--tz into UTC millisecond bounds and ISO strings.
 * Throws on invalid input or when from > to.
 */
export function resolvePeriod({ from, to, tz = DEFAULT_PERIOD_TZ } = {}) {
  const zone = tz || DEFAULT_PERIOD_TZ;
  assertValidTimeZone(zone);
  const fromMs = parsePeriodBound(from, { bound: "from", tz: zone });
  const toMs = parsePeriodBound(to, { bound: "to", tz: zone });
  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw new Error("Invalid period: --from is after --to");
  }
  return {
    tz: zone,
    fromMs,
    toMs,
    from: fromMs === null ? null : new Date(fromMs).toISOString(),
    to: toMs === null ? null : new Date(toMs).toISOString(),
  };
}

/**
 * Ripple-epoch close time of an account_tx / tx row, in Unix milliseconds.
 */
export function accountTxCloseMs(entry) {
  if (!entry || typeof entry !== "object") return null;
  const nested = entry.tx_json || entry.tx;
  const tx = nested && typeof nested === "object" ? nested : entry;
  const date = tx.date ?? entry.date ?? null;
  const d = rippleTimeToDate(date);
  return d ? d.getTime() : null;
}
