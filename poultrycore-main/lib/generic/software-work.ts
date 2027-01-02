// Rules and words for the development board, releases, time log and change requests of a
// SaaS / software company (migration 737). The database checks the same rules again.

import { worksOnTask, type TaskPerson } from "@/lib/generic/tasks"
import { addDaysIso, dayOfWeekIso } from "@/lib/regional/business-time"

export type ItemKind = "Task" | "Bug" | "Feature" | "Improvement"
export type ItemStage = "Backlog" | "ToDo" | "InProgress" | "Review" | "Testing" | "Done"
export type ReleaseStage = "Planned" | "Testing" | "Released" | "Withdrawn"
export type ChangeStage = "New" | "Estimated" | "Sent" | "Approved" | "Declined" | "InProgress" | "Delivered" | "Billed"
export type SheetStage = "Submitted" | "Approved" | "Returned"
type Look = { label: string; tone: string }

export const ITEM_KINDS: Record<ItemKind, Look> = {
  Task:        { label: "Task",            tone: "bg-slate-100 text-slate-700" },
  Bug:         { label: "Bug",             tone: "bg-rose-100 text-rose-800" },
  Feature:     { label: "Feature request", tone: "bg-violet-100 text-violet-800" },
  Improvement: { label: "Improvement",     tone: "bg-sky-100 text-sky-800" },
}
export const ITEM_STAGES: { key: ItemStage; label: string; hint: string; tone: string }[] = [
  { key: "Backlog",    label: "Backlog",     hint: "Not planned yet",      tone: "bg-slate-100 text-slate-700" },
  { key: "ToDo",       label: "To do",       hint: "Next to pick up",      tone: "bg-sky-100 text-sky-800" },
  { key: "InProgress", label: "In progress", hint: "Someone is on it",     tone: "bg-violet-100 text-violet-800" },
  { key: "Review",     label: "Review",      hint: "Another person looks", tone: "bg-indigo-100 text-indigo-800" },
  { key: "Testing",    label: "Testing",     hint: "Being tried out",      tone: "bg-amber-100 text-amber-800" },
  { key: "Done",       label: "Done",        hint: "Finished",             tone: "bg-emerald-100 text-emerald-800" },
]
export const itemStageOf = (s: ItemStage) => ITEM_STAGES.find((x) => x.key === s) ?? ITEM_STAGES[0]
export const SIZES = [["XS", "Very small"], ["S", "Small"], ["M", "Medium"], ["L", "Large"], ["XL", "Very large"]] as const
export const SEVERITIES = [["Minor", "Minor: small annoyance"], ["Major", "Major: something does not work"], ["Critical", "Critical: they cannot work"]] as const
export const DECISIONS = [["Planned", "Planned"], ["Later", "Later"], ["No", "No"]] as const

export const RELEASE_STAGES: Record<ReleaseStage, Look> = {
  Planned:   { label: "Planned",   tone: "bg-slate-100 text-slate-700" },
  Testing:   { label: "Testing",   tone: "bg-amber-100 text-amber-800" },
  Released:  { label: "Released",  tone: "bg-emerald-100 text-emerald-800" },
  Withdrawn: { label: "Withdrawn", tone: "bg-rose-100 text-rose-800" },
}
export const RELEASE_CHECKS = [["tested", "Tested"], ["backup", "Backup taken"], ["notes", "Release notes written"], ["told", "Customers told"]] as const
export type ReleaseCheck = (typeof RELEASE_CHECKS)[number][0]

export const CHANGE_STAGES: Record<ChangeStage, Look> = {
  New:        { label: "New",         tone: "bg-slate-100 text-slate-700" },
  Estimated:  { label: "Estimated",   tone: "bg-sky-100 text-sky-800" },
  Sent:       { label: "Sent",        tone: "bg-indigo-100 text-indigo-800" },
  Approved:   { label: "Approved",    tone: "bg-violet-100 text-violet-800" },
  Declined:   { label: "Declined",    tone: "bg-rose-100 text-rose-800" },
  InProgress: { label: "In progress", tone: "bg-amber-100 text-amber-800" },
  Delivered:  { label: "Delivered",   tone: "bg-teal-100 text-teal-800" },
  Billed:     { label: "Billed",      tone: "bg-emerald-100 text-emerald-800" },
}
/** Same list as fngenericsoftware_changenext in the database; a test compares the two. */
export function nextChangeStages(s: ChangeStage): ChangeStage[] {
  switch (s) {
    case "New": return ["Estimated"]
    case "Estimated": return ["Sent", "Approved", "Declined"]
    case "Sent": return ["Estimated", "Approved", "Declined"]
    case "Declined": return ["Estimated"]
    case "Approved": return ["InProgress", "Declined"]
    case "InProgress": return ["Delivered", "Declined"]
    case "Delivered": return ["InProgress", "Billed"]
    default: return []
  }
}
/** A deposit is possible once the price is approved and until the bill is made. */
export const canTakeDeposit = (s: ChangeStage) => s === "Approved" || s === "InProgress" || s === "Delivered"

export const SHEET_STAGES: Record<SheetStage, Look> = {
  Submitted: { label: "Waiting for approval", tone: "bg-amber-100 text-amber-800" },
  Approved:  { label: "Approved",             tone: "bg-emerald-100 text-emerald-800" },
  Returned:  { label: "Sent back",            tone: "bg-rose-100 text-rose-800" },
}

/** 95 -> "1 h 35 min" */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60)
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`
}
/** What people type for hours: "1.5", "1,5", "1:30", "1h30", "90m", "45 min". Null when it is none of these. */
export function parseHours(text: string): number | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, "")
  let m: RegExpMatchArray | null
  let min: number | null = null
  if ((m = s.match(/^(\d{1,2}):([0-5]\d)$/))) min = Number(m[1]) * 60 + Number(m[2])
  else if ((m = s.match(/^(\d+)(?:m|min|mins)$/))) min = Number(m[1])
  else if ((m = s.match(/^(\d{1,2})h(?:(\d{1,2})(?:m|min)?)?$/))) min = Number(m[1]) * 60 + Number(m[2] ?? 0)
  else if ((m = s.match(/^(\d{0,2}(?:[.,]\d{1,2})?)h?$/)) && m[1] !== "") min = Math.round(Number(m[1].replace(",", ".")) * 60)
  return min != null && Number.isFinite(min) && min >= 1 && min <= 1440 ? min : null
}
/** The Monday of the week a day is in. */
export const weekStartOf = (day: string) => addDaysIso(day, -((dayOfWeekIso(day) + 6) % 7))
export const weekDays = (start: string) => Array.from({ length: 7 }, (_, i) => addDaysIso(start, i))
export const minutesSince = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000))

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
/** Price of an estimate; null until both are filled in. */
export const estimatePrice = (hours: string, rate: string) => (hours !== "" && rate !== "" && Number(hours) >= 0 && Number(rate) >= 0 ? round2(Number(hours) * Number(rate)) : null)
export function changeTotals(price: number, taxPercent: number) { const tax = round2((price * taxPercent) / 100); return { tax, total: round2(price + tax) } }

/** First version of the release notes, from the titles of what is in it. */
export function draftNotes(items: { kind: ItemKind; title: string }[]) {
  const list = (kinds: ItemKind[]) => items.filter((i) => kinds.includes(i.kind)).map((i) => `- ${i.title}`).join("\n")
  return { notesNew: list(["Feature"]), notesImproved: list(["Improvement", "Task"]), notesFixed: list(["Bug"]) }
}

export interface BoardFilter { find: string; product: string; person: string; sprint: string; kind: string; label: string }
export const NO_FILTER: BoardFilter = { find: "", product: "", person: "", sprint: "", kind: "", label: "" }
interface Filterable { number: string; title: string; kind: ItemKind; productId: number | null; productName: string | null; staffId: number | null; staffName: string | null; people?: TaskPerson[]; sprintId: number | null; labels: string[] }
/** person / sprint "none" = nobody / no sprint. */
export function matchesBoard(i: Filterable, f: BoardFilter): boolean {
  const q = f.find.trim().toLowerCase(), one = (v: string, id: number | null) => !v || (v === "none" ? id == null : String(id ?? "") === v)
  return (!f.product || String(i.productId ?? "") === f.product) && (!f.person || (f.person === "none" ? i.staffId == null : worksOnTask(i, Number(f.person)))) && one(f.sprint, i.sprintId) && (!f.kind || i.kind === f.kind) && (!f.label || i.labels.includes(f.label))
    && (!q || [i.number, i.title, i.productName, i.staffName, ...i.labels].some((x) => (x ?? "").toLowerCase().includes(q)))
}
const WEIGHT: Record<string, number> = { Urgent: 0, High: 1, Normal: 2, Low: 3 }
/** Most pressing first: priority, then the nearest due date, then the newest. */
export const byPressing = <T extends { priority: string; dueDate: string | null; itemId: number }>(a: T, b: T) =>
  WEIGHT[a.priority] - WEIGHT[b.priority] || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || b.itemId - a.itemId
