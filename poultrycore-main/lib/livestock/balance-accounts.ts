// Livestock cash accounts in the shape the shared balances / payments
// components take (components/balances, components/payments).

import { listCashAccounts } from "@/lib/api/livestock"

export async function livestockBalanceAccounts() {
  const accounts = await listCashAccounts()
  return accounts.map((a) => ({
    id: a.accountId,
    name: a.name,
    currentBalance: a.balance,
    allowNegativeBalance: a.allowNegative,
  }))
}

/** Where a sale or purchase behind a balance lives. */
export function livestockDocumentHref(doc: { documentType: string; documentId: number }): string | null {
  switch (doc.documentType) {
    case "Sale": return `/livestock-sales/${doc.documentId}`
    case "Purchase": return `/livestock-purchases/${doc.documentId}`
    // 594: debts recorded by hand have no page of their own.
    default: return null
  }
}

/** The amber the livestock pages use for their header icons. */
export const LIVESTOCK_ICON = "text-amber-700"
