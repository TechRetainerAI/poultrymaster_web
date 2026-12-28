// Rules and words of the SaaS / software company pages (migration 735). The server checks every
// rule again; `nextStages` is a copy of fngenericsoftware_nextstages: keep the two the same.

export type TicketStage = "New" | "InProgress" | "Waiting" | "Solved" | "Closed" | "Reopened"
export type Priority = "Urgent" | "High" | "Normal" | "Low"
export type Clock = "None" | "Met" | "Missed" | "Paused" | "OK" | "Close" | "Late"
export type HealthMark = "Good" | "Watch" | "AtRisk"
export type Targets = Record<Priority, { reply: number; fix: number }>

export const PRIORITIES: Priority[] = ["Urgent", "High", "Normal", "Low"]
export const CHANNELS = ["Phone", "WhatsApp", "Email", "Visit", "Portal", "Other"] as const
export const COMPANY_SIZES = ["1-10 people", "11-50 people", "51-200 people", "Over 200 people"] as const
export const NOTE_KINDS = ["Call", "Meeting", "Visit", "Email", "WhatsApp", "Note"] as const

export const STAGES: { key: TicketStage; label: string; hint: string; tone: string }[] = [
  { key: "New",        label: "New",                hint: "Nobody has answered yet",      tone: "bg-sky-100 text-sky-800" },
  { key: "Reopened",   label: "Reopened",           hint: "The problem came back",        tone: "bg-rose-100 text-rose-800" },
  { key: "InProgress", label: "In progress",        hint: "Someone is working on it",     tone: "bg-indigo-100 text-indigo-800" },
  { key: "Waiting",    label: "Waiting for customer", hint: "The clock is stopped",         tone: "bg-amber-100 text-amber-800" },
  { key: "Solved",     label: "Solved",             hint: "Close it once the customer agrees", tone: "bg-emerald-100 text-emerald-800" },
  { key: "Closed",     label: "Closed",             hint: "Finished",                     tone: "bg-slate-200 text-slate-700" },
]
export const stageOf = (s: TicketStage) => STAGES.find((x) => x.key === s) ?? STAGES[0]

export function nextStages(s: TicketStage): TicketStage[] {
  switch (s) {
    case "New": return ["InProgress", "Waiting", "Solved"]
    case "InProgress": return ["Waiting", "Solved"]
    case "Waiting": return ["InProgress", "Solved"]
    case "Solved": return ["Closed", "Reopened"]
    case "Closed": return ["Reopened"]
    case "Reopened": return ["InProgress", "Waiting", "Solved"]
    default: return []
  }
}

export const isOpen = (s: TicketStage) => s !== "Solved" && s !== "Closed"

export const PRIORITY_TONE: Record<Priority, string> = {
  Urgent: "bg-rose-600 text-white", High: "bg-orange-100 text-orange-800", Normal: "bg-slate-100 text-slate-700", Low: "bg-slate-50 text-slate-500",
}

export const HEALTH: Record<HealthMark, { label: string; tone: string }> = {
  Good:   { label: "Good",    tone: "bg-emerald-100 text-emerald-800" },
  Watch:  { label: "Watch",   tone: "bg-amber-100 text-amber-800" },
  AtRisk: { label: "At risk", tone: "bg-rose-100 text-rose-800" },
}

export const PRODUCT_TYPES = [
  ["WebApp", "Web app"], ["MobileApp", "Mobile app"], ["DesktopApp", "Desktop app"], ["Api", "API"], ["Website", "Website"], ["CustomSystem", "Custom system"],
] as const
export const PRODUCT_STAGES = [
  ["Idea", "Idea"], ["InDevelopment", "In development"], ["Beta", "Beta"], ["Live", "Live"], ["Retired", "Retired"],
] as const
export const CONTACT_ROLES = [
  ["DecisionMaker", "Decision maker"], ["Billing", "Billing"], ["Technical", "Technical"], ["MainUser", "Main user"], ["Other", "Other"],
] as const
export const PRODUCT_STATUSES = [["Trial", "Trial"], ["Active", "Active"], ["Stopped", "Stopped using it"]] as const
export const LIMITS = [
  ["users", "Users"], ["branches", "Branches"], ["storageGb", "Storage (GB)"], ["records", "Records"], ["messages", "Messages a month"],
] as const
export const WEEKDAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]] as const

/** The word shown for a stored key. */
export const wordFor = (list: readonly (readonly [string, string])[], key: string | null | undefined) =>
  list.find(([k]) => k === key)?.[1] ?? key ?? ""

export interface Timed { stage: TicketStage; replyClock: Clock; fixClock: Clock; replyDueAt: string | null; fixDueAt: string | null; firstReplyAt: string | null }

/** Past a target and still open. */
export const isLate = (t: Pick<Timed, "stage" | "replyClock" | "fixClock">) =>
  isOpen(t.stage) && (t.replyClock === "Late" || t.fixClock === "Late")

/** The one clock worth showing on a card: the first reply until someone answers, then the fix. */
export function cardClock(t: Timed): { what: "Reply" | "Fix"; state: Clock; due: string | null } | null {
  if (!isOpen(t.stage)) return null
  if (!t.firstReplyAt && t.replyClock !== "None") return { what: "Reply", state: t.replyClock, due: t.replyDueAt }
  if (t.fixClock !== "None") return { what: "Fix", state: t.fixClock, due: t.fixDueAt }
  return null
}

export const CLOCK: Record<Clock, { label: string; tone: string }> = {
  None:   { label: "No target",         tone: "text-slate-400" },
  Met:    { label: "On time",           tone: "text-emerald-700" },
  Missed: { label: "Done late",         tone: "text-rose-700" },
  Paused: { label: "Stopped, waiting",  tone: "text-slate-500" },
  OK:     { label: "In time",           tone: "text-slate-600" },
  Close:  { label: "Nearly due",        tone: "text-amber-700 font-medium" },
  Late:   { label: "Late",              tone: "text-rose-700 font-semibold" },
}

/** How far a moment is: "in 3 h", "2 days ago". */
export function timeAway(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return ""
  const ms = new Date(iso).getTime() - now.getTime()
  if (Number.isNaN(ms)) return ""
  const min = Math.round(Math.abs(ms) / 60000)
  const t = min < 1 ? "" : min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`
  if (!t) return "now"
  return ms > 0 ? `in ${t}` : `${t} ago`
}

export type TicketView = "all" | "mine" | "late" | "unassigned"

export function inView(t: Timed & { staffId: number | null }, view: TicketView, myStaffIds: number[]): boolean {
  if (view === "mine") return t.staffId != null && myStaffIds.includes(t.staffId)
  if (view === "late") return isLate(t)
  if (view === "unassigned") return t.staffId == null && isOpen(t.stage)
  return true
}

/** Late first, then nearest target, then the oldest. */
export function byUrgency<T extends Timed & { openedAt: string }>(a: T, b: T): number {
  const late = Number(isLate(b)) - Number(isLate(a))
  if (late) return late
  const da = cardClock(a)?.due, db = cardClock(b)?.due
  if (da && db && da !== db) return new Date(da).getTime() - new Date(db).getTime()
  if (!!da !== !!db) return da ? -1 : 1
  return new Date(a.openedAt).getTime() - new Date(b.openedAt).getTime()
}

/** "vip, School , vip" -> ["vip", "School"] */
export function parseTags(s: string): string[] {
  const seen = new Set<string>()
  return s.split(",").map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase()))
}

/** An address that may be used as a link. Anything that is not http(s) is shown as text only. */
export const safeUrl = (u: string | null | undefined): string | null => (u && /^https?:\/\//i.test(u) ? u : null)

/** "Trial" with a day they bought it: it is theirs, and not in use yet. */
export const productStatusName = (p: { status: string; boughtOn: string | null }) => p.status === "Trial" && p.boughtOn ? "Bought, not in use yet" : wordFor(PRODUCT_STATUSES, p.status)
