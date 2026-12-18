// 656: which record the Transaction Impact view opens for one row of the shared
// payment pages (Payments Received, Supplier Payments, payment history dialog).
//
// A module is listed only when its adapter reads the id those pages pass in
// `row.paymentId`; no entry means no button, never a dead one.
//   customer side: Water/Poultry pass a payment GROUP uuid (657/658 read it),
//                  Hotel a group uuid (660), Generic/Livestock the payment id,
//                  Restaurant a prefixed id ("CP-n" / "OP-n", 661).
//   supplier side: the module's supplier payment id.

import type { BalanceModule, BalanceSide } from "@/lib/api/balances"

const CUSTOMER: Partial<Record<BalanceModule, string>> = {
  poultry: "customer-payment",
  water: "customer-payment",
  generic: "customer-payment",
  hotel: "guest-payment",
  livestock: "customer-payment",
}

const SUPPLIER: Partial<Record<BalanceModule, string>> = {
  poultry: "supplier-payment",
  water: "supplier-payment",
  generic: "supplier-payment",
  hotel: "supplier-payment",
  livestock: "supplier-payment",
  restaurant: "supplier-payment",   // restaurantsupplierpayments.supplierpaymentid (661)
}

export interface ImpactTarget { type: string; id: string }

export function paymentImpactTarget(
  module: BalanceModule,
  side: BalanceSide,
  row: { paymentId?: string | number | null; saleId?: number | null },
): ImpactTarget | null {
  const id = row.paymentId == null ? "" : String(row.paymentId)
  if (!id) return null
  if (side === "customer" && module === "restaurant") {
    if (id.startsWith("CP-")) return { type: "customer-payment", id: id.slice(3) }
    // An order's till payment has no type of its own: it opens its order.
    if (id.startsWith("OP-") && row.saleId != null) return { type: "order", id: String(row.saleId) }
    return null
  }
  const type = (side === "customer" ? CUSTOMER : SUPPLIER)[module]
  return type ? { type, id } : null
}
