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
