/**
 * Time zone helpers (no dependencies). Meetings are entered and shown in the
 * business time zone and stored in UTC.
 */
export const BUSINESS_TZ = "America/Toronto";

function offsetMinutes(utc: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(utc);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUtc - utc.getTime()) / 60000;
}

/** "2026-03-05" + "14:30" in the given zone -> UTC Date. */
export function zonedToUtc(dateKey: string, time: string, timeZone = BUSINESS_TZ): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // Two passes handle the DST boundary correctly.
  let utc = guess - offsetMinutes(new Date(guess), timeZone) * 60000;
  utc = guess - offsetMinutes(new Date(utc), timeZone) * 60000;
  return new Date(utc);
}

/** UTC Date -> { dateKey: "YYYY-MM-DD", time: "HH:MM" } in the zone. */
export function utcToZoned(date: Date, timeZone = BUSINESS_TZ) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { dateKey: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

export function formatMeetingDate(date: Date, timeZone = BUSINESS_TZ) {
  return date.toLocaleDateString("en-CA", { timeZone, weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export function formatMeetingTime(date: Date, timeZone = BUSINESS_TZ) {
  return date.toLocaleTimeString("en-CA", { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

export function addDaysToKey(key: string, days: number) {
  const d = new Date(`${key}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
