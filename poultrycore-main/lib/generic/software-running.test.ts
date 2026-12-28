import { readdirSync, readFileSync } from "fs"
import { describe, expect, it } from "vitest"
import { HOSTING_KINDS, HOSTING_PER, longText, OUTAGE_STAGES, renewText, SERIOUSNESS, shareProblem, sharesOut, SOFTWARE_REPORTS, stayText, uptimeText, usedBy } from "./software-running"
import { cellText, reportView, type ReportWords } from "./software-reports"
import { reportHtml } from "./software-running-print"

const dir = `${process.cwd()}/../poultrycore_Backend/PoultryFarmAPI/Migrations/`
const sql = readFileSync(dir + readdirSync(dir).find((f) => f.startsWith("739_Winchester"))!, "utf8")
// 753 made the list of kinds longer.
const kinds = readFileSync(dir + readdirSync(dir).find((f) => f.startsWith("753_Winchester"))!, "utf8")
const listed = (name: string, from = sql) => [...from.match(new RegExp(`${name} CHECK \\((?:\\w+) IN \\(([^)]*)\\)`))![1].matchAll(/'(\w+)'/g)].map((m) => m[1])
const w: ReportWords = { money: (n) => `GHS ${n}`, day: (d) => (d ?? "").slice(0, 10), month: (m) => m.slice(0, 7) }

describe("words and sums", () => {
  it("knows which software uses something bought", () => {
    const none = { productId: null, productName: null, shares: [] }
    expect(usedBy(none)).toEqual([])
    expect(usedBy({ ...none, productId: 1, productName: "A" })).toEqual([{ productId: 1, name: "A" }])
    expect(usedBy({ productId: 1, productName: "A", shares: [{ productId: 2, name: "B" }, { productId: null, name: "Customer" }] })).toEqual([{ productId: 2, name: "B" }])
  })
  it("offers exactly what the database accepts", () => {
    expect(HOSTING_KINDS.map(([k]) => k)).toEqual(listed("ck_genericsoftwarehosting_kind", kinds))
    expect(HOSTING_PER.map(([k]) => k)).toEqual(listed("ck_genericsoftwarehosting_per"))
    expect(Object.keys(SERIOUSNESS)).toEqual(listed("ck_genericsoftwareoutages_seriousness"))
    expect(OUTAGE_STAGES.map((s) => s.key)).toEqual(listed("ck_genericsoftwareoutages_stage"))
    for (const r of SOFTWARE_REPORTS) expect(sql).toContain(`WHEN '${r.key}' THEN fngenericsoftware_report${r.key}(`)
  })
  it("says how long", () => {
    expect([0, 45, 95, 1440, 1500].map(longText)).toEqual(["less than a minute", "45 min", "1 h 35 min", "1 day", "1 day 1 h"])
    expect([null, 1, 45, 400, 730].map(stayText)).toEqual(["Not known", "1 day", "45 days", "1 year 1 month", "2 years"])
    expect([-1, 0, 1, 9].map(renewText)).toEqual(["1 day late", "today", "tomorrow", "in 9 days"])
    expect([null, 100, 99.9, 96.77].map(uptimeText)).toEqual(["Not known", "100%", "99.9%", "96.77%"])
  })
  it("checks shares", () => {
    expect(shareProblem([])).toBeNull(); expect(shareProblem([{ who: "", percent: "" }])).toBeNull()
    expect(shareProblem([{ who: "p1", percent: "33.3" }, { who: "p2", percent: "66.7" }])).toBeNull()
    expect(shareProblem([{ who: "p1", percent: "" }])).toMatch(/percentage/); expect(shareProblem([{ who: "p1", percent: "60" }, { who: "p2", percent: "50" }])).toMatch(/100/); expect(shareProblem([{ who: "p1", percent: "6" }, { who: "p1", percent: "5" }])).toMatch(/twice/)
    expect(sharesOut([{ who: "p12", percent: "40" }, { who: "c7", percent: "5" }, { who: "", percent: "" }])).toEqual([{ productId: 12, percent: 40 }, { customerId: 7, percent: 5 }])
  })
})

describe("reports", () => {
  it("shows an empty period without breaking", () => {
    const empty: Record<string, any> = {
      support: { all: null, byProduct: [], byType: [], byPerson: [], lateTickets: [], reopenedTickets: [] }, customers: { clients: 0, new: 0, left: 0, health: {}, daysNow: null, daysLeft: null, atRisk: [], leavers: [], agreements: [], licences: [] },
      sales: { all: null, bySource: [], byPerson: [], byProduct: [], reasons: [], open: [], daysToWin: null, quotes: { sent: 0, accepted: 0 } }, onboarding: { live: 0, days: null, onTime: 0, running: 0, byProduct: [], list: [], blocked: [] },
      development: { done: {}, releases: 0, sprints: [], bugs: [], oldBugs: [], wanted: [] }, time: { all: null, byPerson: [], byClient: [], byProduct: [] }, products: { products: [] }, uptime: { products: [], outages: [] }, hosting: { total: 0, byProduct: [], byClient: [], byService: [] },
    }
    for (const r of SOFTWARE_REPORTS) { const v = reportView(r.key, empty[r.key], w); expect(v.facts.length).toBeGreaterThan(0); expect(JSON.stringify(v)).not.toMatch(/undefined|NaN/); expect(reportHtml(r.label, "x", v, "Us", "y")).toContain("Nothing on these days") }
  })
  it("shows hosting cost per product only to who may see it", () => {
    const d = { products: [{ productId: 1, name: "SchoolPro", stage: "Live", clients: 2, opened: 3, openNow: 1, minutes: 90, uptime: 99.5 }] }, h = { total: 50, byProduct: [{ productId: 1, amount: 30 }, { productId: null, amount: 20 }] }
    expect(reportView("products", d, w).tables[0].rows[0]).toHaveLength(7)
    const t = reportView("products", d, w, h).tables[0]; expect(cellText(t.rows[0][7])).toBe("GHS 30"); expect(t.note).toContain("GHS 20")
  })
  it("prints names safely", () => {
    const v = reportView("hosting", { total: 5, byProduct: [], byClient: [{ customerId: 3, name: "<b>Hope</b>", amount: 5 }], byService: [] }, w), html = reportHtml("Hosting cost", "1 to 2", v, "A & B", "today")
    expect(html).toContain("&lt;b&gt;Hope&lt;/b&gt;"); expect(html).not.toContain("<b>Hope</b>"); expect(html).toContain("A &amp; B")
  })
})
