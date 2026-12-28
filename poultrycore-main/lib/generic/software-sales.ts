// Rules and words for the leads, demos, resellers, win-back list and quotes of a SaaS / software
// company (migration 738). The database checks the same rules again.

export type LeadStage = "New" | "Contacted" | "Demo" | "Quote" | "Negotiation" | "Won" | "Lost"
export type DemoResult = "Planned" | "Interested" | "Thinking" | "NotInterested" | "NoShow" | "Cancelled"
export type QuoteStage = "Draft" | "Sent" | "Accepted" | "Declined" | "Expired" | "Replaced"
export type QuoteKind = "Plan" | "SetUp" | "Training" | "DataImport" | "CustomWork" | "Hosting" | "Other"
export type QuotePer = "OneTime" | "Daily" | "Weekly" | "Monthly" | "Quarterly" | "Termly" | "SemiAnnual" | "Annual"
type Look = { label: string; tone: string }

/** The columns of the board. Won and Lost are reached with their own buttons. */
export const LEAD_STAGES: { key: LeadStage; label: string; hint: string; tone: string }[] = [
  { key: "New",         label: "New",         hint: "Not called yet",         tone: "bg-slate-100 text-slate-700" },
  { key: "Contacted",   label: "Contacted",   hint: "You have talked",        tone: "bg-sky-100 text-sky-800" },
  { key: "Demo",        label: "Demo",        hint: "Showing the software",   tone: "bg-indigo-100 text-indigo-800" },
  { key: "Quote",       label: "Quote",       hint: "They have a price",      tone: "bg-violet-100 text-violet-800" },
  { key: "Negotiation", label: "Negotiation", hint: "Agreeing the last things", tone: "bg-amber-100 text-amber-800" },
]
const CLOSED: Record<"Won" | "Lost", Look> = { Won: { label: "Won", tone: "bg-emerald-100 text-emerald-800" }, Lost: { label: "Lost", tone: "bg-rose-100 text-rose-800" } }
export const leadStageOf = (s: LeadStage): Look => (s === "Won" || s === "Lost" ? CLOSED[s] : LEAD_STAGES.find((x) => x.key === s) ?? LEAD_STAGES[0])
export const isOpenLead = (s: LeadStage) => s !== "Won" && s !== "Lost"
export const LOST_REASONS = [["Price", "The price"], ["Missing feature", "A feature is missing"], ["Chose another", "They chose another"], ["No money", "They have no money"], ["No reply", "They stopped replying"], ["Other", "Something else"]] as const
export const LEFT_REASONS = [["Price", "The price"], ["Missing feature", "A feature is missing"], ["Chose another", "They chose another"], ["No money", "They have no money"], ["Poor support", "Not happy with the support"], ["Closed down", "They closed down"], ["Other", "Something else"]] as const
export const TOUCHES = [["Call", "Phone call"], ["Meeting", "Meeting"], ["Visit", "Visit"], ["Email", "Email"], ["WhatsApp", "WhatsApp"], ["Note", "Note to yourself"]] as const
export const DEMO_RESULTS: Record<DemoResult, Look> = {
  Planned:       { label: "Planned",        tone: "bg-sky-100 text-sky-800" },
  Interested:    { label: "Interested",     tone: "bg-emerald-100 text-emerald-800" },
  Thinking:      { label: "Thinking about it", tone: "bg-amber-100 text-amber-800" },
  NotInterested: { label: "Not interested", tone: "bg-rose-100 text-rose-800" },
  NoShow:        { label: "Nobody came",    tone: "bg-rose-100 text-rose-800" },
  Cancelled:     { label: "Cancelled",      tone: "bg-slate-100 text-slate-700" },
}

export type FollowUp = "Late" | "Today" | "Soon" | "Later" | "None"
/** When this lead must be called again, seen from today (the company's own day). */
export function followUpOf(date: string | null, today: string, soon: string): FollowUp {
  if (!date) return "None"
  return date < today ? "Late" : date === today ? "Today" : date <= soon ? "Soon" : "Later"
}
/** Late first, then today, then by date; leads without a date come last. */
export const byFollowUp = (a: { followUpDate: string | null; leadId: number }, b: { followUpDate: string | null; leadId: number }) =>
  (a.followUpDate ?? "9999").localeCompare(b.followUpDate ?? "9999") || b.leadId - a.leadId

export interface LeadFilter { find: string; person: string; product: string; source: string }
export const NO_LEAD_FILTER: LeadFilter = { find: "", person: "", product: "", source: "" }
export function matchesLead(l: { company: string; number: string; contactName: string | null; phone: string | null; staffId: number | null; productId: number | null; source: string | null }, f: LeadFilter) {
  const t = f.find.trim().toLowerCase()
  return (!t || [l.company, l.number, l.contactName, l.phone].some((x) => x?.toLowerCase().includes(t)))
    && (!f.person || (f.person === "none" ? l.staffId == null : String(l.staffId) === f.person))
    && (!f.product || (f.product === "none" ? l.productId == null : String(l.productId) === f.product)) && (!f.source || l.source === f.source)
}

export const QUOTE_STAGES: Record<QuoteStage, Look> = {
  Draft:    { label: "Draft",    tone: "bg-slate-100 text-slate-700" },
  Sent:     { label: "Sent",     tone: "bg-sky-100 text-sky-800" },
  Accepted: { label: "Accepted", tone: "bg-emerald-100 text-emerald-800" },
  Declined: { label: "Declined", tone: "bg-rose-100 text-rose-800" },
  Expired:  { label: "Expired",  tone: "bg-amber-100 text-amber-800" },
  Replaced: { label: "Older version", tone: "bg-slate-100 text-slate-500" },
}
/** The same list as fngenericsoftware_quotenext in the database. */
const QUOTE_NEXT: Record<QuoteStage, QuoteStage[]> = { Draft: ["Sent"], Sent: ["Draft", "Accepted", "Declined"], Expired: ["Draft", "Declined"], Accepted: ["Sent"], Declined: [], Replaced: [] }
export const nextQuoteStages = (s: QuoteStage) => QUOTE_NEXT[s]

export const QUOTE_KINDS: [QuoteKind, string][] = [["Plan", "Plan"], ["SetUp", "Set-up fee"], ["Training", "Training"], ["DataImport", "Data import"], ["CustomWork", "Custom work"], ["Hosting", "Hosting"], ["Other", "Something else"]]
export const QUOTE_PER: Record<QuotePer, { pick: string; short: string; pay: string; title: string }> = {
  OneTime:    { pick: "Once",           short: "once",          pay: "once", title: "One-off fees" },
  Daily:      { pick: "Every day",      short: "a day",         pay: "every day", title: "Every day" },
  Weekly:     { pick: "Every week",     short: "a week",        pay: "every week", title: "Every week" },
  Monthly:    { pick: "Every month",    short: "a month",       pay: "every month", title: "Every month" },
  Quarterly:  { pick: "Every 3 months", short: "every 3 months", pay: "every 3 months", title: "Every 3 months" },
  Termly:     { pick: "Every term",     short: "a term",        pay: "every term", title: "Every term" },
  SemiAnnual: { pick: "Every 6 months", short: "every 6 months", pay: "every 6 months", title: "Every 6 months" },
  Annual:     { pick: "Every year",     short: "a year",        pay: "every year", title: "Every year" },
}
export const QUOTE_PERS = Object.keys(QUOTE_PER) as QuotePer[]
/** A plan's own billing words, as a way of paying on a quote. */
export const perOfPlan = (frequency: string | null | undefined): QuotePer => (frequency && frequency in QUOTE_PER ? (frequency as QuotePer) : "Monthly")

export interface QuoteLine { kind: QuoteKind; serviceId: number | null; description: string; quantity: number; price: number; discount: number; per: QuotePer }
export type QuoteTotals = Partial<Record<QuotePer, { net: number; tax: number; total: number }>>
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const lineNet = (l: Pick<QuoteLine, "quantity" | "price" | "discount">) => cents(cents(l.quantity * l.price) - l.discount)
/** Money paid once and money paid every month or year are never added together. */
export function quoteTotals(lines: QuoteLine[], taxPercent: number): QuoteTotals {
  const out: QuoteTotals = {}
  for (const p of QUOTE_PERS) {
    const mine = lines.filter((l) => l.per === p)
    if (!mine.length) continue
    const net = cents(mine.reduce((a, l) => a + lineNet(l), 0)), tax = cents((net * taxPercent) / 100)
    out[p] = { net, tax, total: cents(net + tax) }
  }
  return out
}
/** "GHS 1,725.00 once, GHS 230.00 a month" */
export const totalsText = (t: QuoteTotals, fmt: (n: number) => string) =>
  QUOTE_PERS.filter((p) => t[p]).map((p) => `${fmt(t[p]!.total)} ${QUOTE_PER[p].short}`).join(", ") || fmt(0)
