// The reports of a SaaS / software company (migration 739) as plain facts and tables. The screen and
// the printed paper are both made from this, so they always say the same.

import { HEALTH, PRODUCT_STAGES, wordFor, type HealthMark } from "./software"
import { daysLeftText } from "./software-lifecycle"
import { LEAD_STAGES, LEFT_REASONS, LOST_REASONS } from "./software-sales"
import { hostingKindName, longText, outageStageOf, SERIOUSNESS, stayText, uptimeText, type OutageStage, type ReportName, type Seriousness } from "./software-running"
import { hoursText, ITEM_KINDS, type ItemKind } from "./software-work"

export type Cell = string | number | null | { text: string; href: string }
export interface ReportTable { title: string; note?: string; head: string[]; rows: Cell[][]; empty: string; /** Columns with words instead of numbers, after the first. */ words?: number[] }
export interface ReportView { facts: [string, string][]; tables: ReportTable[] }
export interface ReportWords { money: (n: number) => string; day: (d: string | null | undefined) => string; month: (d: string) => string }
type Row = Record<string, any>

export const cellText = (c: Cell) => (c == null ? "" : typeof c === "object" ? c.text : String(c))
const to = (page: string, id: number, text: string): Cell => ({ text, href: `/generic-software/${page}/${id}` })
const share = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "")
const mins = (m: number | null) => (m == null ? "" : hoursText(m))
const sum = (rows: Row[], k: string) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0)
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`

function support(d: Row, w: ReportWords): ReportView {
  const a: Row = d.all ?? { opened: 0, solved: 0, late: 0, reopened: 0, rated: 0 }
  const by = (title: string, rows: Row[], none: string): ReportTable => ({ title, head: ["", "Tickets", "Solved", "Late", "First reply", "Time to fix", "Rating", "Opened again"], empty: "No tickets on these days.",
    rows: rows.map((r) => [r.name ?? none, r.opened, r.solved, r.late, mins(r.replyMinutes), mins(r.fixMinutes), r.rating == null ? "" : `${r.rating} (${r.rated})`, r.reopened]) })
  const list = (title: string, rows: Row[], empty: string): ReportTable => ({ title, head: ["Ticket", "What", "Customer", "Who has it"], words: [1, 2, 3], empty, rows: rows.map((t) => [to("tickets", t.ticketId, t.ticketNumber), t.subject, t.customerName, t.staffName ?? "Nobody"]) })
  return {
    facts: [["Tickets", String(a.opened)], ["Solved", String(a.solved)], ["Late", String(a.late)], ["First reply, average", mins(a.replyMinutes) || "Not known"], ["Time to fix, average", mins(a.fixMinutes) || "Not known"], ["Rating, out of 5", a.rating == null ? "None yet" : String(a.rating)], ["Opened again", String(a.reopened)]],
    tables: [by("By product", d.byProduct, "No product named"), by("By type", d.byType, ""), by("By person", d.byPerson, "Nobody"), list("Late tickets", d.lateTickets, "No late tickets."), list("Opened again after solving", d.reopenedTickets, "None.")],
  }
}

function customers(d: Row, w: ReportWords): ReportView {
  return {
    facts: [["Customers now", String(d.clients)], ["New", String(d.new)], ["Left", String(d.left)], ...(["Good", "Watch", "AtRisk"] as HealthMark[]).map((h): [string, string] => [HEALTH[h].label, String(d.health[h] ?? 0)]), ["With us, on average", stayText(d.daysNow)], ...(d.daysLeft == null ? [] : [["Stayed before leaving", stayText(d.daysLeft)] as [string, string]])],
    tables: [
      { title: "Customers who need attention", head: ["Customer", "Health", "Why", "Account manager"], words: [1, 2, 3], empty: "Everybody is doing well.", rows: d.atRisk.map((c: Row) => [to("clients", c.customerId, c.name), HEALTH[c.health.mark as HealthMark].label, [c.health.byHand && c.health.note, ...(c.health.reasons ?? [])].filter(Boolean).join("; "), c.managerName ?? "Nobody"]) },
      { title: "Customers who left on these days", head: ["Customer", "Left on", "Why", "Stayed", "Now"], words: [1, 2, 3, 4], empty: "Nobody left.", rows: d.leavers.map((l: Row) => [to("clients", l.customerId, l.name), w.day(l.leftOn), wordFor(LEFT_REASONS, l.reason), stayText(l.days), l.outcome === "CameBack" ? "Came back" : l.outcome === "Closed" ? "Closed" : "Left"]) },
      { title: "Agreements ending in the next 90 days", head: ["Agreement", "With", "Ends", "Renews by itself"], words: [1, 2, 3], empty: "None.", rows: d.agreements.map((a: Row) => [to("agreements", a.agreementId, `${a.number} ${a.title}`), a.party, w.day(a.termEnd), a.renews ? "Yes" : "No"]) },
      { title: "Licences ending in the next 90 days", head: ["Licence", "Customer", "Product", "Ends"], words: [1, 2, 3], empty: "None.", rows: d.licences.map((l: Row) => [to("licences", l.licenceId, l.number), l.customerName, l.productName, `${w.day(l.endDate)}, ${daysLeftText(l.daysLeft)}`]) },
    ],
  }
}

function sales(d: Row, w: ReportWords): ReportView {
  const a: Row = d.all ?? { added: 0, won: 0, lost: 0, wonValue: 0, lostValue: 0 }
  const by = (title: string, rows: Row[], none: string): ReportTable => ({ title, head: ["", "New", "Won", "Lost", "Won of closed", "Value won", "Value lost"], empty: "No leads on these days.", rows: rows.map((r) => [r.name ?? none, r.added, r.won, r.lost, share(r.won, r.won + r.lost), w.money(r.wonValue), w.money(r.lostValue)]) })
  const open = LEAD_STAGES.map((s) => ({ s, r: d.open.find((x: Row) => x.stage === s.key) })).filter((x) => x.r)
  return {
    facts: [["New leads", String(a.added)], ["Won", String(a.won)], ["Lost", String(a.lost)], ["Won of closed", share(a.won, a.won + a.lost) || "None closed"], ["Value won", w.money(a.wonValue)], ["Days to win, average", d.daysToWin == null ? "Not known" : String(d.daysToWin)], ["Quotes sent", String(d.quotes.sent)], ["Quotes accepted", String(d.quotes.accepted)]],
    tables: [by("By source", d.bySource, "Not written down"), by("By sales person", d.byPerson, "Nobody"), by("By product", d.byProduct, "No product named"),
      { title: "Why leads were lost", head: ["Reason", "Leads", "Value"], empty: "No lost leads on these days.", rows: d.reasons.map((r: Row) => [wordFor(LOST_REASONS, r.reason) || "Not written down", r.count, w.money(r.value)]) },
      { title: "Open leads now", note: "What you expect from them, today.", head: ["Stage", "Leads", "Value expected"], empty: "No open leads.", rows: open.map(({ s, r }) => [s.label, r!.count, w.money(r!.value)]) }],
  }
}

const onboarding = (d: Row, w: ReportWords): ReportView => ({
  facts: [["Went live", String(d.live)], ["Days to go live, average", d.days == null ? "Not known" : String(d.days)], ["Live on time", d.live ? `${d.onTime} of ${d.live}` : "None yet"], ["Running now", String(d.running)], ["Blocked now", String(d.blocked.length)]],
  tables: [
    { title: "By product", head: ["Product", "Went live", "Days, average"], empty: "Nobody went live on these days.", rows: d.byProduct.map((r: Row) => [r.name, r.live, r.days]) },
    { title: "Went live on these days", head: ["Onboarding", "Customer", "Product", "Live on", "Days"], words: [1, 2, 3], empty: "Nobody.", rows: d.list.map((o: Row) => [to("onboarding", o.onboardingId, o.number), o.customerName, o.productName, w.day(o.goLiveDate), o.days]) },
    { title: "Blocked now", head: ["Onboarding", "Customer", "Product", "Waiting for", "Should be live"], words: [1, 2, 3, 4], empty: "Nothing is blocked.", rows: d.blocked.map((o: Row) => [to("onboarding", o.onboardingId, o.number), o.customerName, o.productName, o.blockedReason, w.day(o.targetDate)]) },
  ],
})

function development(d: Row, w: ReportWords): ReportView {
  const bugs = ["Critical", "Major", "Minor", "None"].map((s) => d.bugs.find((b: Row) => b.severity === s)).filter(Boolean) as Row[], all = (b: Row) => b.week + b.month + b.quarter + b.older
  return {
    facts: [...(Object.keys(ITEM_KINDS) as ItemKind[]).map((k): [string, string] => [`${ITEM_KINDS[k].label}: finished`, String(d.done[k] ?? 0)]), ["Versions released", String(d.releases)], ["Open bugs now", String(bugs.reduce((s, b) => s + all(b), 0))]],
    tables: [
      { title: "Sprints", head: ["Sprint", "Days", "Finished", "Not finished", "Done"], words: [1], empty: "No sprint on these days.", rows: d.sprints.map((s: Row) => [`${s.name}${s.stage === "Closed" ? "" : " (running)"}`, `${w.day(s.startDate)} to ${w.day(s.endDate)}`, s.finished, s.unfinished, share(s.finished, s.finished + s.unfinished)]) },
      { title: "Open bugs now, by age", head: ["How bad", "Up to a week", "8 to 30 days", "31 to 90 days", "Older", "All"], empty: "No open bugs.", rows: bugs.map((b) => [b.severity === "None" ? "Not marked" : b.severity, b.week, b.month, b.quarter, b.older, all(b)]) },
      { title: "Oldest open bugs", head: ["Bug", "What", "Product", "Age"], words: [1, 2], empty: "No open bugs.", rows: d.oldBugs.map((i: Row) => [to("board", i.itemId, i.number), i.title, i.productName, days(i.age)]) },
      { title: "Most wanted features", head: ["Feature", "What", "Product", "Customers who asked"], words: [1, 2], empty: "No customer has asked for a feature yet.", rows: d.wanted.map((i: Row) => [to("board", i.itemId, i.number), i.title, i.productName, i.votes]) },
    ],
  }
}

function time(d: Row): ReportView {
  const a: Row = d.all ?? { minutes: 0, billable: 0, unbilled: 0 }
  const by = (title: string, rows: Row[], none: string): ReportTable => ({ title, head: ["", "Hours", "Billable", "Billable share", "Not billed yet"], empty: "No hours on these days.", rows: rows.map((r) => [r.name ?? none, hoursText(r.minutes), hoursText(r.billable), share(r.billable, r.minutes), hoursText(r.unbilled)]) })
  return { facts: [["Hours", hoursText(a.minutes)], ["Billable", hoursText(a.billable)], ["Billable share", share(a.billable, a.minutes) || "None"], ["Not billed yet", hoursText(a.unbilled)]], tables: [by("By person", d.byPerson, "Nobody"), by("By customer", d.byClient, "Our own work"), by("By product", d.byProduct, "No product named")] }
}

/** hosting is only there for someone who may see what the company pays. */
function products(d: Row, w: ReportWords, hosting?: Row | null): ReportView {
  const cost = (id: number | null) => Number(hosting?.byProduct.find((x: Row) => x.productId === id)?.amount ?? 0), list: Row[] = d.products, free = cost(null)
  return {
    facts: [["Products", String(list.length)], ["Tickets", String(sum(list, "opened"))], ["Hours", hoursText(sum(list, "minutes"))], ...(hosting ? [["Hosting paid", w.money(hosting.total)] as [string, string]] : [])],
    tables: [{ title: "Each product", note: hosting && free > 0 ? `${w.money(free)} of the hosting cost belongs to no product.` : undefined, head: ["Product", "Stage", "Customers", "Tickets", "Open now", "Hours", "Uptime", ...(hosting ? ["Hosting cost"] : [])], words: [1], empty: "No products yet.",
      rows: list.map((p) => [to("products", p.productId, p.name), wordFor(PRODUCT_STAGES, p.stage), p.clients, p.opened, p.openNow, hoursText(p.minutes), uptimeText(p.uptime), ...(hosting ? [w.money(cost(p.productId))] : [])]) }],
  }
}

function uptime(d: Row, w: ReportWords): ReportView {
  const months: string[] = d.products[0]?.months.map((m: Row) => m.month) ?? []
  return {
    facts: [["Outages", String(d.outages.length)], ["Longest", d.outages.length ? longText(Math.max(...d.outages.map((o: Row) => o.minutes))) : "None"]],
    tables: [
      { title: "Uptime", note: "Only the time a product was down counts, not when it was slow or partly down.", head: ["Product", "All these days", "Time down"], empty: "No product is live or in beta.", rows: d.products.map((p: Row) => [to("products", p.productId, p.name), uptimeText(p.percent), p.downMinutes ? longText(p.downMinutes) : "None"]) },
      ...(months.length > 1 ? d.products.map((p: Row): ReportTable => ({ title: `${p.name}, month by month`, head: ["Month", "Uptime", "Time down", "Outages"], empty: "", rows: p.months.map((m: Row) => [w.month(m.month), uptimeText(m.percent), m.downMinutes ? longText(m.downMinutes) : "None", m.outages]) })) : []),
      { title: "Outages on these days", head: ["Outage", "What", "How serious", "Started", "How long", "Stage"], words: [1, 2, 3, 4, 5], empty: "No outages.", rows: d.outages.map((o: Row) => [to("outages", o.outageId, o.number), `${o.title}${o.products.length ? ` (${o.products.map((p: Row) => p.name).join(", ")})` : ""}`, SERIOUSNESS[o.seriousness as Seriousness].label, w.day(o.startedAt), longText(o.minutes), outageStageOf(o.stage as OutageStage).label]) },
    ],
  }
}

const hostingCost = (d: Row, w: ReportWords): ReportView => ({
  facts: [["Paid on these days", w.money(d.total)], ["Services paid", String(d.byService.length)]],
  tables: [
    { title: "By product", head: ["Product", "Paid"], empty: "Nothing was paid on these days.", rows: d.byProduct.map((r: Row) => [r.productId ? to("products", r.productId, r.name) : "No product", w.money(r.amount)]) },
    { title: "By customer", head: ["Customer", "Paid"], empty: "Nothing was paid on these days.", rows: d.byClient.map((r: Row) => [r.customerId ? to("clients", r.customerId, r.name) : "No customer in particular", w.money(r.amount)]) },
    { title: "By service", head: ["Service", "What it is", "Provider", "Paid"], words: [1, 2], empty: "Nothing was paid on these days.", rows: d.byService.map((r: Row) => [to("hosting", r.hostingId, r.name), hostingKindName(r.kind), r.provider, w.money(r.amount)]) },
  ],
})

export function reportView(name: ReportName, data: Row, w: ReportWords, hosting?: Row | null): ReportView {
  switch (name) {
    case "support": return support(data, w)
    case "customers": return customers(data, w)
    case "sales": return sales(data, w)
    case "onboarding": return onboarding(data, w)
    case "development": return development(data, w)
    case "time": return time(data)
    case "products": return products(data, w, hosting)
    case "uptime": return uptime(data, w)
    case "hosting": return hostingCost(data, w)
  }
}
