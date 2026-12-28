// Hosting, outages and the overview of a SaaS / software company (migration 739): the words, the
// colours and the small sums the pages share. The server decides every state; nothing here moves money.

type Look = { label: string; tone: string }
export type HostingKind = "Server" | "Hosting" | "Database" | "Domain" | "Certificate" | "Email" | "Sms" | "Storage" | "AppStore" | "Tool" | "Other"
export type HostingPer = "Monthly" | "Quarterly" | "Yearly" | "TwoYears" | "OneTime" | "Usage"
export type HostingState = "OK" | "Soon" | "Late" | "None" | "Ended"
export type BackupState = "OK" | "Late" | "Failed" | "Never" | "None"
export type Seriousness = "Down" | "Partly" | "Slow"
export type OutageStage = "Looking" | "Found" | "Watching" | "Solved"

export const HOSTING_KINDS: [HostingKind, string][] = [["Server", "Server"], ["Hosting", "Hosting plan"], ["Database", "Database"], ["Domain", "Domain name"], ["Certificate", "Security certificate"], ["Email", "Email service"], ["Sms", "SMS service"], ["Storage", "File storage"], ["AppStore", "App store account"], ["Tool", "Software tool"], ["Other", "Something else"]]
export const hostingKindName = (k: string) => HOSTING_KINDS.find(([x]) => x === k)?.[1] ?? k
export const HOSTING_PER: [HostingPer, string, string][] = [["Monthly", "Every month", "a month"], ["Quarterly", "Every 3 months", "every 3 months"], ["Yearly", "Every year", "a year"], ["TwoYears", "Every 2 years", "every 2 years"], ["OneTime", "Once", "once"], ["Usage", "By use", "by use"]]
export const perWord = (p: string) => HOSTING_PER.find(([x]) => x === p)?.[2] ?? p
export const HOSTING_STATE: Record<HostingState, Look> = {
  OK: { label: "In use", tone: "bg-emerald-100 text-emerald-800" }, Soon: { label: "Renews soon", tone: "bg-amber-100 text-amber-800" }, Late: { label: "Renewal is late", tone: "bg-rose-100 text-rose-800" },
  None: { label: "No renewal date", tone: "bg-slate-100 text-slate-700" }, Ended: { label: "Not used any more", tone: "bg-slate-200 text-slate-700" },
}
export const BACKUP_EVERY = [["Hourly", "Every hour"], ["Daily", "Every day"], ["Weekly", "Every week"], ["Monthly", "Every month"]] as const
export const BACKUP_STATE: Record<Exclude<BackupState, "None">, Look> = {
  OK: { label: "Backup checked", tone: "bg-emerald-100 text-emerald-800" }, Late: { label: "Check the backup", tone: "bg-amber-100 text-amber-800" },
  Failed: { label: "Backup did not work", tone: "bg-rose-100 text-rose-800" }, Never: { label: "Backup never checked", tone: "bg-amber-100 text-amber-800" },
}
export const SERIOUSNESS: Record<Seriousness, Look & { hint: string }> = {
  Down: { label: "Down", tone: "bg-rose-100 text-rose-800", hint: "Nobody can use it" }, Partly: { label: "Partly down", tone: "bg-orange-100 text-orange-800", hint: "Some of it does not work" }, Slow: { label: "Slow", tone: "bg-amber-100 text-amber-800", hint: "It works, but slowly" },
}
export const OUTAGE_STAGES: { key: OutageStage; label: string; tone: string }[] = [
  { key: "Looking", label: "Looking into it", tone: "bg-rose-100 text-rose-800" }, { key: "Found", label: "Found", tone: "bg-amber-100 text-amber-800" },
  { key: "Watching", label: "Watching", tone: "bg-sky-100 text-sky-800" }, { key: "Solved", label: "Solved", tone: "bg-emerald-100 text-emerald-800" },
]
export const outageStageOf = (s: OutageStage) => OUTAGE_STAGES.find((x) => x.key === s) ?? OUTAGE_STAGES[0]

/** 4320 -> "3 days", 95 -> "1 h 35 min" */
export function longText(minutes: number): string {
  if (minutes < 1) return "less than a minute"
  const d = Math.floor(minutes / 1440), h = Math.floor((minutes % 1440) / 60), m = Math.floor(minutes % 60)
  return [d && `${d} day${d === 1 ? "" : "s"}`, h && `${h} h`, !d && m && `${m} min`].filter(Boolean).join(" ")
}
/** 400 -> "1 year 1 month" */
export function stayText(days: number | null | undefined): string {
  if (days == null) return "Not known"
  if (days < 60) return `${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"}`
  const months = Math.floor(days / 30.4), y = Math.floor(months / 12), m = months % 12
  return [y && `${y} year${y === 1 ? "" : "s"}`, m && `${m} month${m === 1 ? "" : "s"}`].filter(Boolean).join(" ")
}
export const renewText = (days: number | null) => days == null ? "" : days < 0 ? `${-days} day${days === -1 ? "" : "s"} late` : days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`
/** The server cuts the number; a 100 is a real 100. */
export const uptimeText = (p: number | null | undefined) => (p == null ? "Not known" : `${Number(p).toFixed(2).replace(/\.?0+$/, "")}%`)
export const uptimeTone = (p: number | null | undefined) => p == null ? "text-slate-500" : p >= 99.9 ? "text-emerald-700" : p >= 99 ? "text-amber-700" : "text-rose-700"

/** The software that uses something bought: the ones sharing it, or the one it is for. */
export function usedBy(h: { productId: number | null; productName: string | null; shares: { productId: number | null; name: string }[] }): { productId: number; name: string }[] {
  const s = h.shares.flatMap((x) => (x.productId != null ? [{ productId: x.productId, name: x.name }] : []))
  return s.length ? s : h.productId != null ? [{ productId: h.productId, name: h.productName ?? "" }] : []
}

export interface ShareRow { who: string; percent: string }
/** What is wrong with the shares of one side, or null. "p12" is product 12, "c7" client 7. */
export function shareProblem(rows: ShareRow[]): string | null {
  const used = rows.filter((r) => r.who || r.percent)
  if (used.some((r) => !r.who || !(Number(r.percent) > 0))) return "Each share needs a name and a percentage."
  if (new Set(used.map((r) => r.who)).size < used.length) return "The same name is there twice."
  return used.reduce((s, r) => s + Number(r.percent), 0) > 100.0001 ? "The shares are more than 100%." : null
}
export const sharesOut = (rows: ShareRow[]) => rows.filter((r) => r.who).map((r) => ({ [r.who[0] === "p" ? "productId" : "customerId"]: Number(r.who.slice(1)), percent: Number(r.percent) }))

export type ReportName = "support" | "customers" | "sales" | "onboarding" | "development" | "time" | "products" | "uptime" | "hosting"
export type ReportRight = "seeClients" | "seeWork" | "seeStaff" | "seeCosts"
export const SOFTWARE_REPORTS: { key: ReportName; label: string; hint: string; right: ReportRight }[] = [
  { key: "support", label: "Support", hint: "Tickets, reply and fix times, late ones, ratings", right: "seeClients" }, { key: "customers", label: "Customers", hint: "Health, who is at risk, who left and what ends soon", right: "seeClients" },
  { key: "sales", label: "Sales", hint: "Leads won and lost, why, from where and by whom", right: "seeClients" }, { key: "onboarding", label: "Onboarding", hint: "How long until customers go live, and what is blocked", right: "seeClients" },
  { key: "products", label: "Products", hint: "Customers, tickets, hours and cost of each product", right: "seeClients" }, { key: "uptime", label: "Uptime", hint: "How much of each month every product worked", right: "seeClients" },
  { key: "development", label: "Development", hint: "Sprints, open bugs and the most wanted features", right: "seeWork" }, { key: "time", label: "Time", hint: "Hours by person, customer and product", right: "seeStaff" },
  { key: "hosting", label: "Hosting cost", hint: "What was paid, by product, customer and service", right: "seeCosts" },
]
