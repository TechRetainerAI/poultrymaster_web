// =============================================================================
// Transaction Impact Explorer -- the ONE plain-English explanation framework.
//
// Every sentence the drawer and the Explorer page show about an effect comes
// from here, built from the effect's own code, direction, amount and label.
// Nothing here invents a figure: an amount the API withheld (restricted) or
// never had (null) is said to be unavailable, never shown as zero.
//
// Effect codes are produced by the SQL adapters (fnti_<type>_impact, 656-662).
// An unknown code still gets a truthful generic sentence from its label/detail.
// =============================================================================

import type { ImpactEffect, ImpactResult, ImpactVerification } from "@/lib/api/transaction-impact"

export type Money = (n: number) => string

export interface EffectMeta {
  /** Short title for the effect row ("Revenue", "Cash received"). */
  title: string
  /** Signed short figure for the row, e.g. "+ GHC 1,000.00" or "−20 crates". */
  figure: string
  /** One plain sentence. */
  sentence: string
  /** "good" | "bad" | "neutral" -- for colour only, never for meaning. */
  tone: "good" | "bad" | "neutral"
}

const POSITION_TITLES: Record<string, string> = {
  CustomerReceivable: "Customer owes",
  SupplierPayable: "Owed to supplier",
  LoanLiability: "Loan owed",
  OwnerCapital: "Owner money",
  EmployeeAdvance: "Staff advance",
  EmployeeCreditLiability: "Held for staff",
  CustomerCredit: "Customer credit",
  CustomerAdvance: "Customer advance",
  SupplierAdvance: "Supplier advance",
  SupplierCredit: "Supplier credit",
  Inventory: "Inventory value",
  DeferredInventory: "Deferred inventory cost",
  Stock: "Stock value",
  Animals: "Animals value",
  Asset: "Assets",
  WagesPayable: "Wages owed",
}

function qty(e: ImpactEffect): string {
  const q = e.quantity ?? 0
  const n = Number.isInteger(q) ? q.toLocaleString() : q.toLocaleString(undefined, { maximumFractionDigits: 3 })
  return e.unit ? `${n} ${e.unit}` : n
}

function sign(e: ImpactEffect): string {
  return e.direction === "increase" ? "+ " : e.direction === "decrease" ? "− " : ""
}

/** The money figure, or why there is none. Never "0.00" for a missing value. */
export function moneyOf(e: ImpactEffect, money: Money): string | null {
  if (e.restricted) return null
  if (e.amount === null) return null
  return money(e.amount)
}

function humanizeKey(s: string | null | undefined): string {
  if (!s) return ""
  return s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_:-]+/g, " ").replace(/\s+/g, " ").trim()
}

export function positionTitle(effect: string): string {
  const key = effect.startsWith("position:") ? effect.slice(9) : effect
  return POSITION_TITLES[key] ?? humanizeKey(key)
}

/**
 * Explain one effect. `typeLabel` is the transaction type in words ("Sale").
 */
export function explainEffect(e: ImpactEffect, money: Money, typeLabel = "transaction"): EffectMeta {
  const m = moneyOf(e, money)
  const amt = m ?? "an amount you do not have permission to see"
  const unavailable = e.restricted ? "hidden (permission)" : "not recorded"
  const fig = (v: string | null) => (v === null ? unavailable : `${sign(e)}${v}`)
  const what = typeLabel.toLowerCase()
  const label = e.label ?? ""
  const up = e.direction === "increase"

  switch (e.effect) {
    case "revenue":
      return { title: "Revenue", figure: fig(m), tone: up ? "good" : "bad",
        sentence: up ? `This ${what} recognised ${amt} of revenue${label ? ` (${humanizeKey(label)})` : ""}.`
                     : `This ${what} reduced revenue by ${amt}.` }
    case "expense":
      return { title: "Expense", figure: fig(m), tone: up ? "bad" : "good",
        sentence: up ? `${amt} was recorded as an expense${label ? ` under ${humanizeKey(label)}` : ""}, reducing profit.`
                     : `Expenses were reduced by ${amt}, raising profit.` }
    case "cogs":
      return { title: "Cost of goods sold", figure: fig(m), tone: up ? "bad" : "good",
        sentence: up ? `Goods costing ${amt} were sold, so their cost is charged against this ${what}'s revenue.`
                     : `Cost of goods sold was reduced by ${amt}.` }
    case "cash_in":
      return { title: "Cash received", figure: fig(m), tone: "good",
        sentence: `${amt} was received into ${label || "a cash account"}.` }
    case "cash_out":
      return { title: "Cash paid", figure: fig(m), tone: "bad",
        sentence: `${amt} was paid out of ${label || "a cash account"}.` }
    case "transfer_out":
      return { title: "Transferred out", figure: fig(m), tone: "neutral",
        sentence: `${amt} left ${label || "one account"}. It moved to another account of the business, so it is not an expense.` }
    case "transfer_in":
      return { title: "Transferred in", figure: fig(m), tone: "neutral",
        sentence: `${amt} arrived in ${label || "an account"} from another account of the business. It is not income.` }
    case "no_cash":
      return { title: "No cash movement", figure: "—", tone: "neutral",
        sentence: e.detail ?? `This ${what} did not move any money by itself.` }
    case "no_pl":
      return { title: "No profit effect", figure: "—", tone: "neutral",
        sentence: e.detail ?? `This ${what} did not change profit by itself.` }
    case "inventory_qty": {
      const q = e.quantity === null ? "an unrecorded quantity" : qty(e)
      return { title: up ? "Stock in" : "Stock out", figure: e.quantity === null ? unavailable : `${sign(e)}${qty(e)}`,
        tone: "neutral",
        sentence: up ? `${label || "Stock"} increased by ${q}.` : `${label || "Stock"} decreased by ${q}.` }
    }
    case "inventory_value":
      return { title: "Inventory value", figure: fig(m), tone: "neutral",
        sentence: m === null
          ? `${label || "Inventory"} value ${up ? "rose" : "fell"}, but its cost is ${e.restricted ? "hidden from you" : "not recorded"}.`
          : up ? `Inventory worth ${amt} was added${label ? ` (${label})` : ""}. Buying stock is not an expense until it is used or sold.`
               : `Inventory worth ${amt} was removed${label ? ` (${label})` : ""}.` }
    case "production_output":
      return { title: "Produced", figure: e.quantity === null ? unavailable : `+ ${qty(e)}`, tone: "good",
        sentence: `${e.quantity === null ? "Output" : qty(e)} of ${label || "product"} was produced.` }
    case "material_consumed":
      return { title: "Material used", figure: e.quantity === null ? unavailable : `− ${qty(e)}`, tone: "neutral",
        sentence: `${e.quantity === null ? "Some" : qty(e)} of ${label || "material"} was used${m ? `, costing ${m}` : ""}.` }
    case "bird_qty":
    case "animal_qty":
      return { title: up ? "Birds/animals added" : "Birds/animals removed",
        figure: e.quantity === null ? unavailable : `${sign(e)}${qty(e)}`, tone: "neutral",
        sentence: `${label || "Live count"} ${up ? "increased" : "decreased"} by ${e.quantity === null ? "an unrecorded number" : qty(e)}.` }
    case "mortality":
      return { title: "Mortality", figure: e.quantity === null ? unavailable : `− ${qty(e)}`, tone: "bad",
        sentence: `${e.quantity === null ? "Deaths" : qty(e)} recorded${label ? ` in ${label}` : ""}.` }
    case "attribution":
      return { title: "Attributed to", figure: m === null ? (e.restricted ? unavailable : "—") : m, tone: "neutral",
        sentence: `${m ? `${m} of this ${what}` : `This ${what}`} is attributed to ${label || "a group"}. This splits the same amount; it is not an extra cost.` }
    case "payment_allocation":
      return { title: "Applied to", figure: fig(m), tone: "neutral",
        sentence: `${amt} was applied to ${label || "a document"}.` }
    case "credit_applied":
      return { title: "Credit used", figure: fig(m), tone: "neutral",
        sentence: `${amt} of existing credit was used. No new money changed hands.` }
    case "outstanding":
      return { title: up ? "Still owed" : "Settled", figure: m === null ? unavailable : m, tone: e.amount ? "bad" : "good",
        sentence: e.amount === 0 ? `Nothing is outstanding on this ${what}.` : `${amt} is still outstanding${label ? ` (${label})` : ""}.` }
    case "paid_to_date":
      return { title: "Paid to date", figure: m === null ? unavailable : m, tone: "good",
        sentence: `${amt} has been paid against this ${what} so far.` }
    case "stock_on_hand":
      return { title: "On hand now", figure: e.quantity === null ? unavailable : qty(e), tone: "neutral",
        sentence: `${label || "This item"} has ${e.quantity === null ? "an unknown quantity" : qty(e)} on hand${m ? `, valued at ${m}` : ""}. This is a current balance, not this ${what}'s change.` }
    case "status":
      return { title: "Status", figure: label || "—", tone: "neutral",
        sentence: e.detail ?? `Current status: ${label}.` }
    case "reversal":
      return { title: "Reversed", figure: m === null ? "—" : `− ${m}`, tone: "bad",
        sentence: e.detail ?? `This ${what} was reversed${e.effectiveDate ? "" : ""}. The original effects stay in history and the reversal cancels them.` }
    case "gross_profit":
      return { title: "Gross profit contribution", figure: fig(m), tone: up ? "good" : "bad",
        sentence: `Revenue minus the cost of the goods sold gives ${up ? "" : "a loss of "}${amt}. This is a calculation from the figures above, not a separate posting or cash receipt.` }
    case "created":
      return { title: "Recorded", figure: label || "—", tone: "neutral", sentence: e.detail ?? `Recorded${e.actor ? ` by ${e.actor}` : ""}.` }
    case "approved":
      return { title: "Approved", figure: label || "—", tone: "neutral", sentence: e.detail ?? `Approved${e.actor ? ` by ${e.actor}` : ""}.` }
    case "rejected":
      return { title: "Rejected", figure: label || "—", tone: "bad", sentence: e.detail ?? `Rejected${e.actor ? ` by ${e.actor}` : ""}. Nothing was posted.` }
    case "hidden_related":
      return { title: "Hidden records", figure: e.quantity === null ? "—" : String(e.quantity), tone: "neutral",
        sentence: e.detail ?? "Some linked records are on pages you cannot open." }

    // --- notes the adapters emit when an effect does NOT exist (never a zero) ---
    case "no_cogs":
      return { title: "No cost of goods sold", figure: "—", tone: "neutral",
        sentence: e.detail ?? `No cost was charged to this ${what}: this business's profit report does not cost each sale.` }
    case "no_stock":
      return { title: "No stock movement", figure: "—", tone: "neutral",
        sentence: e.detail ?? `This ${what} did not move stock by itself.` }

    // --- operational facts (counts, not money) ---
    case "delivered_sold":
    case "delivery_loss":
    case "production_loss":
      return { title: e.effect === "delivered_sold" ? "Sold on the route" : e.effect === "delivery_loss" ? "Lost on delivery" : "Production loss",
        figure: e.quantity === null ? fig(m) : qty(e), tone: e.effect === "delivered_sold" ? "neutral" : "bad",
        sentence: e.detail ?? `${e.quantity === null ? (m ?? "An amount") : qty(e)} of ${label || "product"}.` }
    case "driver_shortage":
      return { title: "Driver shortage", figure: fig(m), tone: "bad",
        sentence: e.detail ?? `The driver handed in ${amt} less than the goods sold were worth.` }
    case "driver_overage":
      return { title: "Driver overage", figure: fig(m), tone: "good",
        sentence: e.detail ?? `The driver handed in ${amt} more than expected.` }

    // --- loans and payroll ---
    case "loan":
      return { title: "Loan", figure: fig(m), tone: "neutral",
        sentence: e.detail ?? `${amt} was borrowed. A loan is money owed back, not income.` }
    case "principal_repaid":
      return { title: "Principal repaid", figure: fig(m), tone: "neutral",
        sentence: e.detail ?? `${amt} of the loan itself was repaid. Repaying principal reduces what is owed; it is not an expense.` }
    case "payroll_gross":
      return { title: "Gross pay", figure: fig(m), tone: "bad",
        sentence: e.detail ?? `Staff earned ${amt} before deductions; this is the wage cost.` }
    case "payroll_deductions":
    case "payroll_deduction":
      return { title: "Deductions", figure: fig(m), tone: "neutral",
        sentence: e.detail ?? `${amt} was deducted${label ? ` (${humanizeKey(label)})` : ""}. Deductions are not extra cost; they reduce what is paid out.` }
    case "payroll_net":
      return { title: "Net pay", figure: fig(m), tone: "neutral",
        sentence: e.detail ?? `${amt} is what staff take home: the cash the business pays out.` }

    // --- links between records ---
    case "source_record":
      return { title: "Created by", figure: label || "—", tone: "neutral",
        sentence: e.detail ?? `This ${what} was written automatically by ${label || "another record"}.` }
    case "posted_as":
      return { title: "Became", figure: label || "—", tone: "neutral",
        sentence: e.detail ?? `When posted, this ${what} became ${label || "another record"}.` }
    case "correction":
      return { title: "Correction", figure: m === null ? (label || "—") : fig(m), tone: "neutral",
        sentence: e.detail ?? `A correction is linked to this ${what}${label ? `: ${label}` : ""}.` }
    case "overpaid":
      return { title: "Paid more than the total", figure: fig(m), tone: "neutral",
        sentence: e.detail ?? `${amt} more was paid than this ${what} was worth. That extra is not revenue.` }
    case "paid":
      return { title: "Paid", figure: label || "—", tone: "neutral", sentence: e.detail ?? `Marked paid${e.actor ? ` by ${e.actor}` : ""}.` }
  }

  if (e.effect.startsWith("position:")) {
    const t = positionTitle(e.effect)
    return { title: t, figure: fig(m), tone: "neutral",
      sentence: e.detail ? `${e.detail}${m ? ` (${sign(e)}${m})` : ""}` : `${t} ${up ? "increased" : "decreased"} by ${amt}.` }
  }

  return {
    title: humanizeKey(e.effect) || "Effect",
    figure: e.quantity !== null ? `${sign(e)}${qty(e)}` : fig(m),
    tone: "neutral",
    sentence: e.detail ?? `${humanizeKey(label) || humanizeKey(e.effect)} ${up ? "increased" : e.direction === "decrease" ? "decreased" : "changed"}${m ? ` by ${m}` : ""}.`,
  }
}

export const VERIFICATION_LABELS: Record<ImpactVerification, { label: string; hint: string }> = {
  verified:         { label: "Verified", hint: "Matches the records that Cash Flow, the P&L or stock read." },
  partial:          { label: "Partial trace", hint: "Some effects could be traced; others could not." },
  no_direct:        { label: "No direct impact", hint: "This record did not post any financial or stock effect by itself." },
  expected_missing: { label: "Expected but missing", hint: "A rule says this effect should exist, and it was not found." },
  unverifiable:     { label: "Unable to verify", hint: "The records needed to confirm this are not available." },
  historical_gap:   { label: "Historical data limitation", hint: "Older records do not keep enough links to rebuild every effect." },
  projected:        { label: "Projected — not yet posted", hint: "What is expected if this is approved. Nothing has been posted." },
  derived:          { label: "Calculated", hint: "Worked out from verified effects; not a posting." },
}

const SECTION_ORDER = ["financial", "inventory", "operational", "administrative"] as const

export function groupBySection(effects: ImpactEffect[]): { section: string; title: string; effects: ImpactEffect[] }[] {
  const titles: Record<string, string> = {
    financial: "Financial", inventory: "Inventory", operational: "Operations", administrative: "Other",
  }
  return SECTION_ORDER
    .map((s) => ({ section: s, title: titles[s], effects: effects.filter((e) => e.section === s) }))
    .filter((g) => g.effects.length > 0)
}

/** The few headline figures for the summary cards: only those that apply. */
export function summaryCards(r: ImpactResult, money: Money): { key: string; title: string; value: string; note?: string }[] {
  const base = r.direct.length > 0 ? r.direct : r.projected
  const sum = (code: string | ((c: string) => boolean)) => {
    const rows = base.filter((e) => (typeof code === "string" ? e.effect === code : code(e.effect)))
    if (rows.length === 0) return null
    if (rows.some((e) => e.amount === null)) return undefined
    return rows.reduce((t, e) => t + (e.direction === "decrease" ? -(e.amount ?? 0) : (e.amount ?? 0)), 0)
  }
  const cards: { key: string; title: string; value: string; note?: string }[] = []
  const push = (key: string, title: string, v: number | null | undefined, note?: string) => {
    if (v === null) return
    cards.push({ key, title, value: v === undefined ? "Hidden / not recorded" : money(v), note })
  }
  push("revenue", "Revenue", sum("revenue"))
  push("expense", "Expense", sum("expense"))
  push("cogs", "Cost of goods sold", sum("cogs"))
  const cashIn = sum("cash_in"), cashOut = sum("cash_out")
  if (cashIn !== null || cashOut !== null) {
    if (cashIn === undefined || cashOut === undefined) push("cash", "Cash", undefined)
    else {
      // sum() already signs a 'decrease' row negative; take magnitudes so a
      // cash-out leg is never added back in.
      const net = Math.abs(cashIn ?? 0) - Math.abs(cashOut ?? 0)
      push("cash", net >= 0 ? "Cash in" : "Cash out", Math.abs(net))
    }
  }
  push("receivable", "Customer owes", sum("position:CustomerReceivable"))
  push("payable", "Owed to supplier", sum("position:SupplierPayable"))
  push("inventory", "Inventory value", sum("inventory_value"))
  const gp = r.derived.find((d) => d.effect === "gross_profit")
  if (gp && gp.amount !== null) push("gp", "Gross profit (calculated)", gp.direction === "decrease" ? -gp.amount : gp.amount)
  return cards.slice(0, 6)
}

/**
 * A short story of the transaction from its verified direct effects only.
 * Returns null when there is nothing verified to tell.
 */
export function narrative(r: ImpactResult, money: Money): string | null {
  const base = r.direct
  if (base.length === 0) return null
  const t = r.transaction.typeLabel || "transaction"
  const total = (code: string) => {
    const rows = base.filter((e) => e.effect === code && !e.restricted && e.amount !== null)
    return rows.length ? rows.reduce((s, e) => s + (e.direction === "decrease" ? -(e.amount ?? 0) : (e.amount ?? 0)), 0) : null
  }
  const parts: string[] = []
  const rev = total("revenue"), exp = total("expense"), cin = total("cash_in"), cout = total("cash_out")
  const ar = total("position:CustomerReceivable"), ap = total("position:SupplierPayable")
  const inv = total("inventory_value"), cogs = total("cogs")
  if (rev) parts.push(`This ${t.toLowerCase()} generated ${money(rev)} in revenue.`)
  if (exp) parts.push(`It recorded ${money(exp)} of expense.`)
  if (cin) parts.push(`${money(cin)} was received.`)
  if (cout) parts.push(`${money(Math.abs(cout))} was paid out.`)
  if (ar && ar > 0) parts.push(`${money(ar)} remained owed by the customer.`)
  if (ap && ap > 0) parts.push(`${money(ap)} remained owed to the supplier.`)
  if (inv && inv > 0) parts.push(`Inventory worth ${money(inv)} was added.`)
  if (cogs) parts.push(`Goods costing ${money(cogs)} left inventory.`)
  const gp = r.derived.find((d) => d.effect === "gross_profit")
  if (gp && gp.amount !== null)
    parts.push(`That gives an estimated gross profit contribution of ${money(gp.direction === "decrease" ? -gp.amount : gp.amount)} under the recorded accounting treatment.`)
  return parts.length ? parts.join(" ") : null
}
