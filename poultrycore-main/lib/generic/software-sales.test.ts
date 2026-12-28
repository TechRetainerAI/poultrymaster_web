import { readFileSync } from "fs"
import { join } from "path"
import { describe, expect, it } from "vitest"
import { byFollowUp, DEMO_RESULTS, followUpOf, isOpenLead, LEAD_STAGES, LEFT_REASONS, lineNet, LOST_REASONS, matchesLead, NO_LEAD_FILTER, nextQuoteStages, perOfPlan, QUOTE_KINDS, QUOTE_PERS, QUOTE_STAGES, quoteTotals, totalsText, TOUCHES, type QuoteLine, type QuoteStage } from "./software-sales"
import { quoteHtml } from "./software-sales-print"

const sql = readFileSync(join(process.cwd(), "../poultrycore_Backend/PoultryFarmAPI/Migrations/738_Winchester_GenericSoftwareSales.postgres.sql"), "utf8")
const fmt = (n: number) => `GHS ${n.toFixed(2)}`
/** Every quoted word of the first list that starts with `start`. */
const words = (start: string) => { const a = sql.indexOf(start); expect(a).toBeGreaterThan(0); return [...sql.slice(a, sql.indexOf(")", a)).matchAll(/'([^']+)'/g)].map((m) => m[1]).sort() }
const lines: QuoteLine[] = [
  { kind: "Plan", serviceId: 1, description: "Gold <plan>", quantity: 1, price: 200, discount: 0, per: "Monthly" },
  { kind: "SetUp", serviceId: null, description: "Set-up", quantity: 1, price: 1000, discount: 100, per: "OneTime" },
  { kind: "Training", serviceId: null, description: "Training", quantity: 2, price: 300, discount: 0, per: "OneTime" },
]

describe("software sales rules", () => {
  it("lets a quote move exactly as the database does", () => {
    const at = sql.indexOf("FUNCTION fngenericsoftware_quotenext"), fn = sql.slice(at, sql.indexOf("$$;", at))
    for (const s of Object.keys(QUOTE_STAGES) as QuoteStage[]) {
      const m = fn.match(new RegExp(`WHEN '${s}'\\s+THEN ARRAY\\[([^\\]]*)\\]`))
      expect(nextQuoteStages(s), s).toEqual(m ? [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]) : [])
    }
  })
  it("offers the same words the database accepts", () => {
    expect(LOST_REASONS.map(([k]) => k as string).sort()).toEqual(words("NOT IN ('Price', 'Missing feature', 'Chose another', 'No money', 'No reply'"))
    expect(LEFT_REASONS.map(([k]) => k as string).sort()).toEqual(words("NOT IN ('Price', 'Missing feature', 'Chose another', 'No money', 'Poor support'"))
    expect(TOUCHES.map(([k]) => k as string).sort()).toEqual(words("v_kind NOT IN ('Call'"))
    expect(Object.keys(DEMO_RESULTS).sort()).toEqual(words("result IN ('Planned'"))
    expect(QUOTE_KINDS.map(([k]) => k as string).sort()).toEqual(words("v_kind NOT IN ('Plan'"))
    expect([...QUOTE_PERS].sort()).toEqual(words("v_per NOT IN ('OneTime'"))
    expect(LEAD_STAGES.map((s) => s.key as string).sort()).toEqual(words("NOT IN ('New', 'Contacted'"))
  })
  it("sorts and marks follow-ups by the company's own day", () => {
    const f = (d: string | null) => followUpOf(d, "2026-12-23", "2026-12-30")
    expect([f("2026-12-22"), f("2026-12-23"), f("2026-12-30"), f("2026-12-31"), f(null)]).toEqual(["Late", "Today", "Soon", "Later", "None"])
    const l = [{ leadId: 1, followUpDate: null }, { leadId: 2, followUpDate: "2026-12-24" }, { leadId: 3, followUpDate: "2026-12-01" }, { leadId: 4, followUpDate: null }]
    expect(l.sort(byFollowUp).map((x) => x.leadId)).toEqual([3, 2, 4, 1])
    expect([isOpenLead("Quote"), isOpenLead("Won"), isOpenLead("Lost")]).toEqual([true, false, false])
  })
  it("finds leads", () => {
    const l = { company: "Hope School", number: "LD-0001", contactName: "Mrs Addo", phone: "055", staffId: null, productId: 3, source: "Referral" }
    const f = (x: object) => matchesLead(l, { ...NO_LEAD_FILTER, ...x })
    expect([f({}), f({ find: "hope" }), f({ find: "addo" }), f({ find: "055" }), f({ person: "none" }), f({ product: "3", source: "Referral" })]).toEqual(Array(6).fill(true))
    expect([f({ product: "none" }), matchesLead({ ...l, productId: null }, { ...NO_LEAD_FILTER, product: "none" })]).toEqual([false, true])
    expect([f({ find: "zz" }), f({ person: "1" }), f({ product: "4" }), f({ source: "Website" })]).toEqual(Array(4).fill(false))
  })
  it("adds up a quote as the database does, never mixing once and every month", () => {
    const t = quoteTotals(lines, 15)
    expect(t).toEqual({ OneTime: { net: 1500, tax: 225, total: 1725 }, Monthly: { net: 200, tax: 30, total: 230 } })
    expect(totalsText(t, fmt)).toBe("GHS 1725.00 once, GHS 230.00 a month")
    expect(totalsText({}, fmt)).toBe("GHS 0.00")
    expect(lineNet({ quantity: 3, price: 0.35, discount: 0 })).toBe(1.05)
    expect([perOfPlan("Annual"), perOfPlan(null), perOfPlan("odd")]).toEqual(["Annual", "Monthly", "Monthly"])
  })
  it("prints the quote with both totals and safe text", () => {
    const q: any = { number: "QT-0001", version: 2, title: "School & co", for: "Hope <School>", stage: "Sent", lines, totals: quoteTotals(lines, 15), taxPercent: 15, createdAt: "2026-12-20T10:00:00Z", validUntil: "2027-01-06", terms: "50% first", contactName: "Mrs Addo" }
    const h = quoteHtml(q, "Soft & Co", fmt)
    for (const x of ["QT-0001, version 2", "Hope &lt;School&gt;", "Gold &lt;plan&gt;", "To pay once", "GHS 1725.00", "To pay every month", "GHS 230.00", "GHS 100.00", "50% first", "Mrs Addo"]) expect(h).toContain(x)
    expect(h).not.toContain("<plan>")
    expect(quoteHtml({ ...q, lines: [], totals: {} }, "S", fmt)).toContain("No lines yet")
  })
})
