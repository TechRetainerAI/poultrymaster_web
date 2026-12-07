/**
 * Business time: which calendar DAY something belongs to for a company, and
 * which UTC instants bound a range of those days (regional settings, 587).
 *
 * TWO KINDS OF DATE, NEVER MIXED
 * ------------------------------
 * - A business date ("2026-12-07") is a calendar date. It is kept as a
 *   yyyy-MM-dd string end to end and never passed through `new Date(str)`,
 *   which would read it as midnight UTC and shift it a day west of Greenwich.
 * - An instant (a Date / "…Z") is a moment. It is shown in the company's zone.
 *
 * Every function here takes the zone and the instant explicitly, so the tests
 * control the clock. The company helpers at the bottom read the cached zone
 * (lib/utils/company-datetime) for code outside React.
 *
 * The SQL twins are fncompany_businessdate / fncompany_businessdayrange /
 * fngenericcompany_daterangeutc; both sides use the IANA rules, and both return
 * half-open ranges: start inclusive, end exclusive. Never 23:59:59.
 */

import { currentCompanyTimeZone } from "@/lib/utils/company-datetime"
import { offsetMinutesAt } from "./timezone-catalog"

const DAY_MS = 86_400_000

// ---------------------------------------------------------------------------
// Calendar-date arithmetic on yyyy-MM-dd strings (no zone involved).
// ---------------------------------------------------------------------------

function parts(iso: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) throw new Error(`Not a yyyy-MM-dd date: "${iso}"`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}
function fromUtc(t: number): string {
  const d = new Date(t)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`
}
function ymd(y: number, m: number, d: number): string {
  // Date.UTC rolls months/days over, so (2026, 13, 1) is 2027-01-01 and (y, m, 0) is the last day of m-1.
  return fromUtc(Date.UTC(y, m - 1, d))
}

export function addDaysIso(iso: string, n: number): string {
  const [y, m, d] = parts(iso)
  return fromUtc(Date.UTC(y, m - 1, d) + n * DAY_MS)
}
/** 0 = Sunday .. 6 = Saturday. */
export function dayOfWeekIso(iso: string): number {
  const [y, m, d] = parts(iso)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}
export function isIsoDate(s: string | null | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)
}

// ---------------------------------------------------------------------------
// Zone <-> instant.
// ---------------------------------------------------------------------------

/** The wall clock in `zone` at `instant`. */
export function zonedParts(zone: string, instant: Date = new Date()) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  })
  const p: Record<string, string> = {}
  for (const x of f.formatToParts(instant)) p[x.type] = x.value
  return {
    year: Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second),
    date: `${p.year}-${p.month}-${p.day}`,
  }
}

/** Today in `zone`, yyyy-MM-dd. Falls back to the UTC date for an unknown zone. */
export function businessTodayIn(zone: string, instant: Date = new Date()): string {
  try { return zonedParts(zone, instant).date } catch { return instant.toISOString().slice(0, 10) }
}

export type LocalTimeResolution =
  | { status: "ok"; instant: Date }
  /** The local time happens twice (clocks went back). `instant` is the first; `later` the second. */
  | { status: "ambiguous"; instant: Date; later: Date }
  /** The local time never happens (clocks went forward). `instant` is the first moment after the gap. */
  | { status: "nonexistent"; instant: Date }

/**
 * The UTC instant of a local wall-clock time in `zone`, detecting the two
 * daylight-saving cases instead of silently picking one.
 */
export function localToUtc(zone: string, isoDate: string, hour = 0, minute = 0, second = 0): LocalTimeResolution {
  const [y, m, d] = parts(isoDate)
  const wall = Date.UTC(y, m - 1, d, hour, minute, second)
  // The real instant is within ±14 h of `wall`; offsets a day either side are
  // the ones in force before and after any transition near it.
  const before = offsetMinutesAt(zone, new Date(wall - DAY_MS))
  const after = offsetMinutesAt(zone, new Date(wall + DAY_MS))
  const want = `${isoDate} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`
  const fits = (t: number) => {
    const z = zonedParts(zone, new Date(t))
    return `${z.date} ${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}:${String(z.second).padStart(2, "0")}` === want
  }
  const cands = [...new Set([wall - before * 60_000, wall - after * 60_000])].filter(fits).sort((a, b) => a - b)
  if (cands.length === 2) return { status: "ambiguous", instant: new Date(cands[0]), later: new Date(cands[1]) }
  if (cands.length === 1) return { status: "ok", instant: new Date(cands[0]) }
  // In a gap: the old offset lands exactly on the first real moment after it.
  return { status: "nonexistent", instant: new Date(wall - before * 60_000) }
}

/** The instant a business day starts (local midnight, or the first moment after a midnight gap). */
export function startOfBusinessDayUtc(zone: string, isoDate: string): Date {
  return localToUtc(zone, isoDate).instant
}

/**
 * Half-open UTC bounds of the inclusive business-date range [from, to]:
 * start = start of `from`, end = start of the day AFTER `to`. Each bound is
 * resolved on its own, so a 23- or 25-hour day is covered exactly.
 */
export function businessRangeToUtc(zone: string, from: string, to: string): { startUtc: Date; endUtc: Date } {
  return { startUtc: startOfBusinessDayUtc(zone, from), endUtc: startOfBusinessDayUtc(zone, addDaysIso(to, 1)) }
}

/** The business date an instant falls on in `zone`. */
export function businessDateOf(zone: string, instant: Date | string): string {
  const t = typeof instant === "string" ? new Date(instant) : instant
  return businessTodayIn(zone, t)
}

// ---------------------------------------------------------------------------
// Period presets, computed from a business date (never from the browser).
// ---------------------------------------------------------------------------

export type BusinessPeriod =
  | "today" | "yesterday" | "thisWeek" | "lastWeek" | "last7"
  | "thisMonth" | "lastMonth" | "last30" | "last90"
  | "thisQuarter" | "lastQuarter" | "thisYear" | "lastYear" | "ytd" | "mtd"
  | "allTime"

/** Inclusive yyyy-MM-dd range for a preset. `firstDayOfWeek`: 0 = Sunday .. 6 = Saturday (default Monday). */
export function businessPeriodRange(period: BusinessPeriod, today: string, firstDayOfWeek = 1): { from: string; to: string } {
  const [y, m] = parts(today)
  const weekStart = addDaysIso(today, -((dayOfWeekIso(today) - firstDayOfWeek + 7) % 7))
  const q = Math.floor((m - 1) / 3)
  switch (period) {
    case "today": return { from: today, to: today }
    case "yesterday": { const d = addDaysIso(today, -1); return { from: d, to: d } }
    case "thisWeek": return { from: weekStart, to: addDaysIso(weekStart, 6) }
    case "lastWeek": { const s = addDaysIso(weekStart, -7); return { from: s, to: addDaysIso(s, 6) } }
    case "last7": return { from: addDaysIso(today, -6), to: today }
    case "last30": return { from: addDaysIso(today, -29), to: today }
    case "last90": return { from: addDaysIso(today, -89), to: today }
    case "thisMonth": return { from: ymd(y, m, 1), to: ymd(y, m + 1, 0) }
    case "mtd": return { from: ymd(y, m, 1), to: today }
    case "lastMonth": return { from: ymd(y, m - 1, 1), to: ymd(y, m, 0) }
    case "thisQuarter": return { from: ymd(y, q * 3 + 1, 1), to: ymd(y, q * 3 + 4, 0) }
    case "lastQuarter": return { from: ymd(y, q * 3 - 2, 1), to: ymd(y, q * 3 + 1, 0) }
    case "thisYear": return { from: ymd(y, 1, 1), to: ymd(y, 12, 31) }
    case "lastYear": return { from: ymd(y - 1, 1, 1), to: ymd(y - 1, 12, 31) }
    case "ytd": return { from: ymd(y, 1, 1), to: today }
    case "allTime": return { from: "2000-01-01", to: today }
  }
}

// ---------------------------------------------------------------------------
// The active company (outside React). Generic regional settings keep the zone
// cache warm on every company switch, so this is the company's day, not the
// browser's and not UTC's.
// ---------------------------------------------------------------------------

/** Today for the active company, yyyy-MM-dd. Use instead of new Date().toISOString().slice(0, 10). */
export function companyToday(instant: Date = new Date()): string {
  return businessTodayIn(currentCompanyTimeZone(), instant)
}

/** A business date `n` days from the active company's today (negative = past). */
export function companyDaysFromToday(n: number): string {
  return addDaysIso(companyToday(), n)
}

/** First day of the active company's current month. */
export function companyMonthStart(): string {
  const [y, m] = parts(companyToday())
  return ymd(y, m, 1)
}

/** First day of the active company's current year. */
export function companyYearStart(): string {
  return `${companyToday().slice(0, 4)}-01-01`
}

/**
 * "Now" as the company's wall clock, for a datetime-local input
 * ("yyyy-MM-ddTHH:mm"). Use instead of new Date().toISOString().slice(0, 16).
 */
export function companyLocalDateTimeInput(instant: Date = new Date()): string {
  const z = zonedParts(currentCompanyTimeZone(), instant)
  return `${z.date}T${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`
}

/** Same day `n` months later, clamped to the month's end (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsIso(iso: string, n: number): string {
  const [y, m, d] = parts(iso)
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate()
  return ymd(y, m + n, Math.min(d, last))
}

/** First day of the month `k` months before the active company's current month (0 = this month). */
export function companyMonthStartOffset(k: number): string {
  const [y, m] = parts(companyToday())
  return ymd(y, m - k, 1)
}

/**
 * Show a date the way `new Date(x).toLocaleDateString(undefined, opts)` did,
 * without its two bugs:
 *  - a business date ("2026-12-07" / "2026-12-07T00:00:00") is read as that
 *    calendar day, never as UTC midnight (which showed 6 Dec west of Greenwich);
 *  - a real moment (with a time or a zone) is shown on the company's day.
 */
export function fmtBusinessDate(value: string | Date | null | undefined, opts?: Intl.DateTimeFormatOptions): string {
  if (value == null || value === "") return ""
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:[T ]00:00(?::00(?:\.0+)?)?)?$/.test(value.trim())) {
    const [y, m, d] = parts(value.trim())
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { ...opts, timeZone: "UTC" })
  }
  const t = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(t.getTime())) return String(value)
  try { return t.toLocaleDateString(undefined, { ...opts, timeZone: currentCompanyTimeZone() }) }
  catch { return t.toLocaleDateString(undefined, opts) }
}
