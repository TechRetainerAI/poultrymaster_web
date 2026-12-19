// Generic Cleaning service (migration 678): words, colours and small date helpers the cleaning
// pages share. The real rules live in the database; these only decide what the screens show.

import type { CleanJobCard, CleanStatus, RepeatEvery, SiteType } from "@/lib/api/generic-cleaning"

export const STATUSES: { value: CleanStatus; label: string; tone: string; hint: string }[] = [
  { value: "Booked",     label: "Booked",      tone: "bg-sky-100 text-sky-800",         hint: "Date set, crew to go" },
  { value: "InProgress", label: "In progress", tone: "bg-indigo-100 text-indigo-800",   hint: "Crew on site" },
  { value: "Completed",  label: "Done",        tone: "bg-emerald-100 text-emerald-800", hint: "Finished and billed" },
  { value: "Cancelled",  label: "Cancelled",   tone: "bg-rose-100 text-rose-700",       hint: "Not done" },
]

export const statusOf = (s: CleanStatus) => STATUSES.find((x) => x.value === s) ?? STATUSES[0]

export const SITE_TYPES: SiteType[] = ["Home", "Office", "Shop", "Church", "School", "Other"]

export const REPEATS: { value: RepeatEvery; label: string }[] = [
  { value: "None", label: "Just once" },
  { value: "Weekly", label: "Every week" },
  { value: "Fortnightly", label: "Every two weeks" },
  { value: "Monthly", label: "Every month" },
]

export const PAY_METHODS = ["Cash", "Mobile Money", "Bank transfer", "Card", "Cheque"]

/** YYYY-MM-DD plus n days (calendar dates, no time zone shift). */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}

/** Monday of the week the date is in. */
export function weekStart(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  return addDays(iso, -((dow + 6) % 7))
}

/** "Mon 15 Dec" */
export function dayLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}

/** The dates a repeated booking will fall on (the server uses the same rule). */
export function repeatDates(first: string, every: RepeatEvery, count: number): string[] {
  if (every === "None" || count <= 1) return [first]
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    if (every === "Weekly") out.push(addDays(first, 7 * i))
    else if (every === "Fortnightly") out.push(addDays(first, 14 * i))
    else {
      const [y, m, d] = first.split("-").map(Number)
      const last = new Date(Date.UTC(y, m - 1 + i + 1, 0)).getUTCDate() // Postgres keeps 31 Jan + 1 month = 28/29 Feb
      out.push(new Date(Date.UTC(y, m - 1 + i, Math.min(d, last))).toISOString().slice(0, 10))
    }
  }
  return out
}

/** "08:00 – 12:00", "08:00" or "". */
export function timeRange(j: { startTime: string | null; endTime: string | null }): string {
  if (j.startTime && j.endTime) return `${j.startTime} – ${j.endTime}`
  return j.startTime ?? ""
}

export const crewNames = (j: CleanJobCard) => j.crew.map((c) => c.name + (c.isLead && j.crew.length > 1 ? " (lead)" : "")).join(", ")

/** Do two HH:MM ranges overlap? A missing end counts as a two-hour job. */
export function overlaps(a: { startTime: string | null; endTime: string | null }, b: { startTime: string | null; endTime: string | null }): boolean {
  if (!a.startTime || !b.startTime) return true
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  const aS = toMin(a.startTime), aE = a.endTime ? toMin(a.endTime) : aS + 120
  const bS = toMin(b.startTime), bE = b.endTime ? toMin(b.endTime) : bS + 120
  return aS < bE && bS < aE
}
