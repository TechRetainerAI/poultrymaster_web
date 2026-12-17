// Pure helpers for the Generic stock reports (stock movement ledger, loss &
// damage). Kept out of the page files: Next pages may export only the page.

export const ADJ_GROUPS = ["Theft", "Damage & expiry", "Stock count difference", "Found stock", "Opening stock", "Restocking", "Entry undone", "Other"] as const
export type AdjGroup = typeof ADJ_GROUPS[number]

/** Groups that mean stock was really lost (not corrections or stock coming in). */
export const LOSS_GROUPS: ReadonlySet<AdjGroup> = new Set<AdjGroup>(["Theft", "Damage & expiry", "Stock count difference", "Other"])

/** Adjustment reasons are free text; group them by what they say. */
export function adjustmentGroup(reason: string | null | undefined): AdjGroup {
  const r = (reason ?? "").toLowerCase()
  if (/^reversal of|entered by mistake/.test(r)) return "Entry undone"
  if (/theft|stolen|missing/.test(r)) return "Theft"
  if (/damage|spoil|broken|expir|rotten|leak/.test(r)) return "Damage & expiry"
  if (/count|stocktake|stock take|shortage|surplus/.test(r)) return "Stock count difference"
  if (/found/.test(r)) return "Found stock"
  if (/opening/.test(r)) return "Opening stock"
  if (/restock/.test(r)) return "Restocking"
  return "Other"
}

/** Plain words for the stock ledger's movement types. */
export const MOVEMENT_LABEL: Record<string, string> = {
  OpeningStock: "Opening stock",
  PurchaseIn: "Bought",
  PurchaseReversal: "Purchase reversed",
  SaleOut: "Sold",
  ReturnIn: "Returned by customer",
  AdjustmentIn: "Adjustment in",
  AdjustmentOut: "Adjustment out",
  InternalUseOut: "Own use",
  TransferOut: "Loaded on vehicle",
  "Delivery Load": "Loaded for delivery",
  ProjectTransfer: "Moved between projects",
  Production: "Produced",
  Reversal: "Reversed",
}
export const movementLabel = (t: string) => MOVEMENT_LABEL[t] ?? t.replace(/([a-z])([A-Z])/g, "$1 $2")

/**
 * Value of a movement, signed like its quantity. The ledger stores the cost as
 * a positive total on both in and out rows (a PurchaseReversal has quantity -6
 * and totalcostvalue +12000), so the sign comes from the quantity.
 */
export function signedValue(m: { quantity: number; unitCost: number | null; totalCostValue: number | null }): number {
  const qty = Number(m.quantity || 0)
  if (m.totalCostValue != null) return Math.abs(Number(m.totalCostValue)) * (qty < 0 ? -1 : 1)
  return Number(m.unitCost || 0) * qty
}

export interface LedgerInput { id: number; productId: number; date: string; quantity: number }
/**
 * Opening balance per product (everything before `from`) and the running
 * balance after each movement from `from` on, oldest first within a product.
 */
export function runningBalances<T extends LedgerInput>(all: T[], from: string): { opening: Map<number, number>; balances: Map<number, number>; inPeriod: T[] } {
  const sorted = [...all].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))
  const bal = new Map<number, number>()
  const opening = new Map<number, number>()
  const balances = new Map<number, number>()
  const inPeriod: T[] = []
  for (const m of sorted) {
    const before = bal.get(m.productId) ?? 0
    if (m.date.slice(0, 10) < from) { bal.set(m.productId, before + Number(m.quantity || 0)); continue }
    if (!opening.has(m.productId)) opening.set(m.productId, before)
    const after = before + Number(m.quantity || 0)
    bal.set(m.productId, after)
    balances.set(m.id, after)
    inPeriod.push(m)
  }
  // products with history but nothing in the period still have an opening
  for (const [p, b] of bal) if (!opening.has(p)) opening.set(p, b)
  return { opening, balances, inPeriod }
}
