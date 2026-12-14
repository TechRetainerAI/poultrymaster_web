// Activity Log: security event names and company-time-zone date ranges
// (migration 639).
//
// Dates are compared as calendar days IN THE COMPANY'S TIME ZONE, not the
// browser's and not UTC: "Yesterday" for a company in Tokyo is Tokyo's
// yesterday, so a sign-in at 23:30 UTC lands on the right local day.

export const SECURITY_EVENT_LABELS: Record<string, string> = {
  USER_LOGIN_SUCCESS: "Logged in",
  USER_LOGIN_FAILURE: "Sign-in refused",
  USER_LOGOUT: "Logged out",
  SESSION_EXPIRED: "Session expired",
  SESSION_REVOKED: "Session ended",
  COMPANY_ACCESS_STARTED: "Opened company",
  LOGIN_ALERTS_CHANGED: "Login alerts changed",
}

/** Event filter choices. "activity" = ordinary business activity only. */
export const EVENT_FILTERS: ReadonlyArray<{ value: string; label: string; security: boolean }> = [
  { value: "all", label: "All events", security: false },
  { value: "activity", label: "Business activity", security: false },
  { value: "security", label: "All sign-in events", security: true },
  { value: "USER_LOGIN_SUCCESS", label: "Logged in", security: true },
  { value: "USER_LOGIN_FAILURE", label: "Sign-in refused", security: true },
  { value: "USER_LOGOUT", label: "Logged out", security: true },
  { value: "SESSION_EXPIRED", label: "Session expired", security: true },
  { value: "SESSION_REVOKED", label: "Session ended", security: true },
  { value: "COMPANY_ACCESS_STARTED", label: "Opened company", security: true },
  { value: "LOGIN_ALERTS_CHANGED", label: "Login alert settings", security: true },
]

export function matchesEventFilter(eventType: string | null | undefined, filter: string): boolean {
  if (filter === "all") return true
  if (filter === "activity") return !eventType
  if (filter === "security") return !!eventType
  return eventType === filter
}

export interface LoginEventData {
  displayName?: string | null
  isStaff?: boolean
  authMethod?: string | null
  client?: string | null
  device?: string | null
  companyName?: string | null
  organizationName?: string | null
}

/** The JSON a security row carries in `data`; {} when absent or not JSON. */
export function parseLoginEventData(raw: string | null | undefined): LoginEventData {
  if (!raw) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === "object" && !Array.isArray(v) ? (v as LoginEventData) : {}
  } catch {
    return {}
  }
}

export function authMethodLabel(m: string | null | undefined): string | null {
  if (!m) return null
  if (m === "password") return "Password"
  if (m === "password+email-code") return "Password and email code"
  return null
}

// ---- dates ----------------------------------------------------------------------

/** YYYY-MM-DD of an instant in a time zone. Falls back to UTC for an unknown zone. */
export function dayKeyInZone(instant: Date, timeZone: string): string {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant)
  try {
    return fmt(timeZone || "UTC")
  } catch {
    return fmt("UTC")
  }
}

/** Server timestamps are UTC; older ones may arrive without a zone suffix. */
export function parseUtc(value: string | null | undefined): Date | null {
  if (!value) return null
  const s = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

function addDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return t.toISOString().slice(0, 10)
}

export type DatePreset = "all" | "today" | "yesterday" | "last7" | "last30" | "thisMonth" | "custom"

export const DATE_PRESETS: ReadonlyArray<{ value: DatePreset; label: string }> = [
  { value: "all", label: "All dates" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last7", label: "Last 7 days" },
  { value: "last30", label: "Last 30 days" },
  { value: "thisMonth", label: "This month" },
  { value: "custom", label: "Custom range" },
]

/**
 * Inclusive day range (company calendar days) for a preset. `todayKey` is
 * today's date in the company's zone. null bounds mean open-ended.
 */
export function presetRange(
  preset: DatePreset, todayKey: string, customFrom = "", customTo = "",
): { from: string | null; to: string | null } {
  switch (preset) {
    case "today": return { from: todayKey, to: todayKey }
    case "yesterday": { const y = addDays(todayKey, -1); return { from: y, to: y } }
    case "last7": return { from: addDays(todayKey, -6), to: todayKey }
    case "last30": return { from: addDays(todayKey, -29), to: todayKey }
    case "thisMonth": return { from: `${todayKey.slice(0, 7)}-01`, to: todayKey }
    case "custom": return { from: customFrom || null, to: customTo || null }
    default: return { from: null, to: null }
  }
}

export function inDayRange(dayKey: string, range: { from: string | null; to: string | null }): boolean {
  if (!dayKey) return range.from === null && range.to === null
  if (range.from && dayKey < range.from) return false
  if (range.to && dayKey > range.to) return false
  return true
}

/** "26 Nov 2026, 8:15 AM" in the zone, plus a short zone label for the column header. */
export function formatInZone(instant: Date, timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  }
  try {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: timeZone || "UTC" }).format(instant)
  } catch {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(instant)
  }
}

export function zoneShortName(timeZone: string, at = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || "UTC", timeZoneName: "short" })
      .formatToParts(at).find((p) => p.type === "timeZoneName")
    return part?.value ?? (timeZone || "UTC")
  } catch {
    return "UTC"
  }
}
