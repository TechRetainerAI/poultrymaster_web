// Generic Employee Management: the words and small sums the screens share. No fetching here.

import { currentCompanyTimeZone } from "@/lib/utils/company-datetime"
import { zonedParts } from "@/lib/regional/business-time"

import type { ReportMode } from "@/lib/generic/report"

export type WorkPreset = "SoftwareTeam" | "ServiceShop" | "RetailDesk"
export type HoursMode = "Flexible" | "Fixed"

export interface WorkSettings {
  /** False until the owner saves once. */
  saved: boolean
  isOn: boolean
  preset: WorkPreset | null
  attendanceOn: boolean
  hoursMode: HoursMode
  /** 1 = Monday ... 7 = Sunday */
  workDays: number[]
  workStart: string
  workEnd: string
  /** Minutes after the start time that are still fine. */
  lateAfter: number
  /** 758: tasks of a software company. The other four only count while this one is on. */
  tasksOn: boolean
  selfTasks: boolean
  /** Only a manager brings a task to Done. */
  approval: boolean
  codeLinks: boolean
  proof: boolean
  /** 760: a task is handed in with a report: code, database and app settings changes. */
  taskReport: boolean
  /** 759: the daily report. */
  report: ReportMode
}

type PresetValues = Pick<WorkSettings, "attendanceOn" | "hoursMode" | "workDays" | "workStart" | "workEnd" | "report">
export const WORK_PRESETS: { key: WorkPreset; label: string; hint: string; values: PresetValues }[] = [
  { key: "SoftwareTeam", label: "Software team", hint: "Flexible hours. Work in as many sessions as you like; nobody is marked late. A final report each day.",
    values: { attendanceOn: true, hoursMode: "Flexible", workDays: [1, 2, 3, 4, 5], workStart: "08:00", workEnd: "17:00", report: "Required" } },
  { key: "ServiceShop", label: "Service shop", hint: "Garage, cleaning, repairs. Fixed hours, Monday to Saturday, 08:00 to 17:00. Final report if they want.",
    values: { attendanceOn: true, hoursMode: "Fixed", workDays: [1, 2, 3, 4, 5, 6], workStart: "08:00", workEnd: "17:00", report: "Optional" } },
  { key: "RetailDesk", label: "Retail desk", hint: "Shop or showroom. Fixed hours, Monday to Saturday, 08:00 to 18:00.",
    values: { attendanceOn: true, hoursMode: "Fixed", workDays: [1, 2, 3, 4, 5, 6], workStart: "08:00", workEnd: "18:00", report: "Off" } },
]
export const WEEK_DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]] as const

/** Tasks belong to software companies (`software`), so only there the software preset switches them on. */
export const withPreset = (s: WorkSettings, key: WorkPreset, software = false): WorkSettings => {
  const next = { ...s, preset: key, ...WORK_PRESETS.find((p) => p.key === key)!.values, tasksOn: software && key === "SoftwareTeam" }
  return next.tasksOn && !s.tasksOn ? { ...next, selfTasks: true, approval: true, codeLinks: true, proof: true, taskReport: true } : next
}

/** The preset offered first, from the company's business type. */
export function suggestedPreset(industry: string | null | undefined): WorkPreset {
  if (industry === "SaaS" || industry === "Freelancer") return "SoftwareTeam"
  if (["AutoRepair", "CleaningService", "Laundry", "Tailor", "Salon", "Barbershop"].includes(industry ?? "")) return "ServiceShop"
  return "RetailDesk"
}

/** Are work sessions in use? */
export const sessionsOn = (s: Pick<WorkSettings, "isOn" | "attendanceOn"> | null | undefined) => Boolean(s?.isOn && s.attendanceOn)
/** Is there anything on My day? Decides whether it is in the menu. */
export const myDayOn = (s: Pick<WorkSettings, "isOn" | "attendanceOn" | "tasksOn" | "report"> | null | undefined) => Boolean(s?.isOn && (s.attendanceOn || s.tasksOn || (s.report ?? "Off") !== "Off"))

/** 135 -> "2 h 15 min" */
export function durationText(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes)), h = Math.floor(m / 60), r = m % 60
  return h === 0 ? `${r} min` : r === 0 ? `${h} h` : `${h} h ${r} min`
}

/** Minutes of a session up to `now`: an open one keeps counting on the screen. One that was forgotten counts nothing until
 * its end time is known: the night must not become working time. */
export const minutesOf = (s: { startedAt: string; endedAt: string | null; minutes: number; forgotten?: boolean }, now: number) =>
  s.endedAt ? s.minutes : s.forgotten ? 0 : Math.max(0, Math.floor((now - new Date(s.startedAt).getTime()) / 60000))

/** The time of day on the company's clock: "14:05". A day later than `day` is said too: "02:30 (next day)". */
export function clockText(iso: string | null, day?: string): string {
  if (!iso) return ""
  const z = zonedParts(currentCompanyTimeZone(), new Date(iso))
  const t = `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`
  return day && z.date > day ? `${t} (next day)` : t
}

/** Sessions by day, newest day first, each with its total. */
export function byDay<T extends { day: string; startedAt: string; endedAt: string | null; minutes: number; forgotten?: boolean }>(list: T[], now: number) {
  const days = new Map<string, T[]>()
  for (const s of list) days.set(s.day, [...(days.get(s.day) ?? []), s])
  return [...days].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, sessions]) => ({
    day, sessions: sessions.sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1)), minutes: sessions.reduce((t, s) => t + minutesOf(s, now), 0),
  }))
}

/** "1:04:09" of a running session, for the big clock. */
export function runningClock(startedAt: string, now: number): string {
  const s = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000)), two = (n: number) => String(n).padStart(2, "0")
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
}

/** The seven days, Monday first, of the week `back` weeks before the one `today` is in. */
export function weekOf(today: string, back = 0): string[] {
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 7 * back)
  return Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + i * 86400000).toISOString().slice(0, 10))
}

/** Where sessions lie on a line of one day, in percent. The line runs 06:00 to 20:00 and grows when somebody worked outside it. */
export function dayLine(groups: { startedAt: string; endedAt: string | null; forgotten?: boolean }[][], day: string, now: number) {
  const tz = currentCompanyTimeZone()
  const at = (iso: string) => { const z = zonedParts(tz, new Date(iso)); return z.date > day ? 1440 : z.date < day ? 0 : z.hour * 60 + z.minute }
  const spans = groups.map((g) => g.map((s) => {
    const from = at(s.startedAt)
    // Nobody knows when a forgotten session ended, so it is only a mark at its start.
    return { from, to: s.endedAt ? at(s.endedAt) : s.forgotten ? from : at(new Date(now).toISOString()) }
  }))
  const all = spans.flat(), start = Math.min(360, ...all.map((s) => Math.floor(s.from / 60) * 60)), end = Math.max(1200, ...all.map((s) => Math.ceil(s.to / 60) * 60))
  const pc = (m: number) => ((m - start) / (end - start)) * 100
  return { start, end, lines: spans.map((g) => g.map((s) => ({ left: pc(s.from), width: Math.max(0.8, pc(s.to) - pc(s.from)) }))) }
}
