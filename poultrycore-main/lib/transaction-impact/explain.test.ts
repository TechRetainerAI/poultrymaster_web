import { describe, expect, it } from "vitest"
import { normalizeEffect, normalizeImpact, type ImpactEffect } from "@/lib/api/transaction-impact"
import { explainEffect, moneyOf, narrative, summaryCards } from "./explain"

const money = (n: number) => `GHS ${n.toFixed(2)}`
const fx = (p: Partial<ImpactEffect>): ImpactEffect => normalizeEffect({ kind: "direct", section: "financial", ...p })

function result(direct: Partial<ImpactEffect>[], extra: Record<string, unknown> = {}) {
  return normalizeImpact({ transaction: { type: "sale", typeLabel: "Sale", id: "1" }, direct: direct.map((d) => ({ kind: "direct", section: "financial", ...d })), ...extra })
}

describe("normalize", () => {
  it("keeps a missing amount as null, never 0", () => {
    expect(fx({ effect: "revenue" }).amount).toBeNull()
    expect(fx({ effect: "revenue", amount: "12.5" as unknown as number }).amount).toBe(12.5)
  })
  it("fills every group even when the API leaves one out", () => {
    const r = normalizeImpact({ transaction: { type: "sale", id: 5 } })
    expect(r.transaction.id).toBe("5")
    expect(r.direct).toEqual([]); expect(r.diagnostics).toEqual([]); expect(r.restrictedGroups).toEqual([])
  })
})

describe("moneyOf", () => {
  it("never shows a restricted amount", () => {
    expect(moneyOf(fx({ effect: "cogs", amount: 40, restricted: true }), money)).toBeNull()
  })
})

describe("explainEffect", () => {
  it("does not call a transfer income or expense", () => {
    const s = explainEffect(fx({ effect: "transfer_in", amount: 100, direction: "increase", label: "Bank" }), money).sentence
    expect(s).toMatch(/not income/)
    expect(explainEffect(fx({ effect: "transfer_out", amount: 100, direction: "decrease" }), money).sentence).toMatch(/not an expense/)
  })
  it("says a restricted cost is hidden instead of inventing a figure", () => {
    const m = explainEffect(fx({ effect: "cogs", amount: null, restricted: true, direction: "increase" }), money)
    expect(m.figure).toBe("hidden (permission)")
    expect(m.sentence).not.toMatch(/GHS/)
  })
  it("explains a loan and principal as not income / not expense", () => {
    expect(explainEffect(fx({ effect: "loan", amount: 500 }), money).sentence).toMatch(/not income/)
    expect(explainEffect(fx({ effect: "principal_repaid", amount: 50 }), money).sentence).toMatch(/not an expense/)
  })
  it("has a sentence for every 'absent effect' note", () => {
    for (const code of ["no_cash", "no_pl", "no_cogs", "no_stock"]) {
      const m = explainEffect(fx({ effect: code }), money)
      expect(m.figure).toBe("—")
      expect(m.sentence.length).toBeGreaterThan(10)
    }
  })
  it("titles an unknown position from its key", () => {
    expect(explainEffect(fx({ effect: "position:SomeNewThing", amount: 3, direction: "increase" }), money).title).toBe("Some New Thing")
  })
})

describe("summaryCards", () => {
  it("nets cash in and cash out instead of adding them", () => {
    const r = result([
      { effect: "cash_in", amount: 100, direction: "increase" },
      { effect: "cash_out", amount: 30, direction: "decrease" },
    ])
    const cash = summaryCards(r, money).find((c) => c.key === "cash")
    expect(cash).toEqual({ key: "cash", title: "Cash in", value: "GHS 70.00", note: undefined })
  })
  it("shows a hidden card, not zero, when an amount is restricted", () => {
    const r = result([{ effect: "cogs", amount: null, restricted: true, direction: "increase" }])
    expect(summaryCards(r, money).find((c) => c.key === "cogs")?.value).toBe("Hidden / not recorded")
  })
  it("falls back to projected effects for a pending record", () => {
    const r = normalizeImpact({ transaction: { type: "expense", id: "9" }, projected: [{ kind: "projected", section: "financial", effect: "expense", amount: 80, direction: "increase" }] })
    expect(summaryCards(r, money).map((c) => c.key)).toEqual(["expense"])
  })
})

describe("narrative", () => {
  it("tells only the verified direct story", () => {
    const r = result([
      { effect: "revenue", amount: 45, direction: "increase" },
      { effect: "position:CustomerReceivable", amount: 45, direction: "increase" },
    ])
    expect(narrative(r, money)).toBe("This sale generated GHS 45.00 in revenue. GHS 45.00 remained owed by the customer.")
  })
  it("is silent when nothing was posted", () => {
    expect(narrative(result([]), money)).toBeNull()
  })
})

import { paymentImpactTarget } from "./payment-target"

describe("paymentImpactTarget", () => {
  it("opens a payment group for Water/Poultry and a guest payment for Hotel", () => {
    expect(paymentImpactTarget("water", "customer", { paymentId: "62e6cb22-8f11-4b17-936d-e260ec79d074" }))
      .toEqual({ type: "customer-payment", id: "62e6cb22-8f11-4b17-936d-e260ec79d074" })
    expect(paymentImpactTarget("hotel", "customer", { paymentId: "x" })?.type).toBe("guest-payment")
  })
  it("splits Restaurant's prefixed ids", () => {
    expect(paymentImpactTarget("restaurant", "customer", { paymentId: "CP-12" })).toEqual({ type: "customer-payment", id: "12" })
    expect(paymentImpactTarget("restaurant", "customer", { paymentId: "OP-7", saleId: 101 })).toEqual({ type: "order", id: "101" })
    expect(paymentImpactTarget("restaurant", "customer", { paymentId: "OP-7" })).toBeNull()
  })
  it("offers no button where no adapter reads the id", () => {
    expect(paymentImpactTarget("restaurant", "supplier", { paymentId: "4" })).toEqual({ type: "supplier-payment", id: "4" })
    expect(paymentImpactTarget("restaurant", "customer", { paymentId: "4" })).toBeNull()
    expect(paymentImpactTarget("poultry", "customer", { paymentId: null })).toBeNull()
  })
})
