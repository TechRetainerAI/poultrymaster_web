"use client"

// Record a customer payment from Payments Received (367) or a supplier payment
// from Supplier Payments (370), poultry.
//
// Pick who, then the ordinary payment dialog opens on their open items. Spread
// it over them, or not: what is not applied is kept as their credit, and a
// payment applied to nothing is an advance. One payment, one cash movement,
// whatever the split.

import { useEffect, useState } from "react"
import { HandCoins } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { cn } from "@/lib/utils"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { RecordPaymentDialog, type CashAccountOption } from "@/components/balances/record-payment-dialog"
import { getCustomers } from "@/lib/api"
import { getSuppliers } from "@/lib/api/supplier"
import { getUserContext } from "@/lib/api/config"
import { listPoultryCashAccounts } from "@/lib/api/poultry-finance"
import type { PartyBalanceRow } from "@/lib/api/balances"
import { creditModule, isGenericCompany, isLivestockCompany, listCreditCashAccounts, listCreditCustomers, listCreditSuppliers, supplierCreditModule } from "@/lib/api/credit-module"

export function RecordCustomerPaymentButton({ onPosted }: { onPosted: () => void }) {
  return <RecordPartyPaymentButton side="customer" onPosted={onPosted} />
}

export function RecordPartyPaymentButton({ side, onPosted }: { side: "customer" | "supplier"; onPosted: () => void }) {
  const isCustomer = side === "customer"
  const word = isCustomer ? "customer" : "supplier"
  const [pickOpen, setPickOpen] = useState(false)
  const [customers, setCustomers] = useState<{ id: number; name: string }[]>([])
  const [customerId, setCustomerId] = useState("")
  const [party, setParty] = useState<PartyBalanceRow | null>(null)
  const [cashAccounts, setCashAccounts] = useState<CashAccountOption[]>([])

  useEffect(() => {
    if (!pickOpen) return
    setCustomerId("")
    const { userId, farmId } = getUserContext()
    // 425: on a Water company the customers are water customers, and a customer
    // payment posts no cash (it is counted at the daily closing) -- no accounts.
    const water = creditModule() === "Water"
    // 449: Generic supplier payments -- generic suppliers and cash accounts.
    // 488: and Generic customer payments -- generic customers and cash accounts.
    const generic = isGenericCompany()
    // 592/594: livestock customers, suppliers and cash accounts.
    const livestock = isLivestockCompany()
    const people: Promise<{ id: number; name: string }[]> = isCustomer && (water || generic || livestock)
      ? listCreditCustomers()
      : isCustomer
      ? getCustomers(userId, farmId).then((r: any) => {
          const list = (r?.success ? r.data : r) ?? []
          return (Array.isArray(list) ? list : [])
            .map((c: any) => ({ id: Number(c.customerId ?? c.id), name: String(c.name ?? c.customerName ?? "") }))
        })
      : water || generic || livestock
      ? listCreditSuppliers()
      : getSuppliers(userId, farmId).then((r) => (r?.data ?? []).map((x) => ({ id: Number(x.supplierId), name: String(x.name ?? "") })))
    people
      .then((list) => setCustomers(list
        .filter((c) => c.id > 0 && c.name)
        .sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setCustomers([]))
    if (water && isCustomer) { setCashAccounts([]); return }
    // 426: water supplier payments post cash from a water account
    ;(water || generic || livestock ? listCreditCashAccounts() : listPoultryCashAccounts())
      .then((accounts) => setCashAccounts(accounts
        .filter((a) => a.isActive)
        .map((a) => ({
          id: a.poultryCashAccountId,
          name: a.accountName,
          currentBalance: a.currentBalance,
          allowNegativeBalance: a.allowNegativeBalance,
        }))))
      .catch(() => setCashAccounts([]))
  }, [pickOpen, isCustomer])

  const next = () => {
    const c = customers.find((x) => String(x.id) === customerId)
    if (!c) return
    setPickOpen(false)
    // Only the id and name are read by the dialog; the totals are not shown.
    setParty({
      partyId: c.id, partyName: c.name, paymentTermsDays: 0, totalBalance: 0, openDocumentCount: 0,
      overdueAmount: 0, totalInvoiced: 0, totalPaid: 0,
    })
  }

  return (
    <>
      <Button onClick={() => setPickOpen(true)} className={isCustomer ? "h-10 bg-sky-600 hover:bg-sky-700" : "h-10 bg-amber-600 hover:bg-amber-700"}>
        <HandCoins className="mr-1 h-4 w-4" /> Record {word} payment
      </Button>

      <Dialog open={pickOpen} onOpenChange={setPickOpen}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader>
            <FormDialogTitle icon={HandCoins} color={isCustomer ? "emerald" : "amber"}>Record {word} payment</FormDialogTitle>
            <DialogDescription>
              {isCustomer
                ? "Choose who paid. You can then apply the money to their open sales; whatever is not applied is kept as their credit."
                : "Choose who you paid. You can then apply the money to what you owe them; whatever is left can be kept as supplier credit or pay an earlier debt."}
            </DialogDescription>
          </DialogHeader>
          <div className="min-w-0 space-y-4">
            <FormSection title={isCustomer ? "Customer" : "Supplier"} color="blue" tinted columns={1}>
              <FormField label={`${isCustomer ? "Customer" : "Supplier"} *`}>
                <Select value={customerId} onValueChange={setCustomerId}>
                  <SelectTrigger className="w-full bg-white"><SelectValue placeholder={customers.length ? `Choose the ${word}` : "Loading…"} /></SelectTrigger>
                  <SelectContent>
                    {customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            </FormSection>
          </div>
          <FormDialogFooter onCancel={() => setPickOpen(false)}>
            <Button onClick={next} disabled={!customerId}
                    className={cn("px-6", isCustomer ? FORM_DIALOG_PRIMARY.emerald : FORM_DIALOG_PRIMARY.amber)}>
              Next
            </Button>
          </FormDialogFooter>
        </DialogContent>
      </Dialog>

      <RecordPaymentDialog
        open={!!party}
        onOpenChange={(o) => { if (!o) setParty(null) }}
        module={isGenericCompany() ? "generic" : isLivestockCompany() ? "livestock" : creditModule() === "Water" ? "water" : "poultry"}
        side={side}
        party={party}
        cashAccounts={cashAccounts}
        sourceType={isCustomer ? "PaymentsPage" : "SupplierPayments"}
        // 383/384: money not applied can pay an old debt on Profit & Loss (customer: only when ticked, with a sale type).
        // 488: Generic customers now get the same overpayment handling as Poultry
        // (Keep as Customer Credit vs Payment for an Earlier Sale).
        // 604: Livestock too, both sides, as Poultry (customer: Keep as Customer
        // Credit vs Payment for an Earlier Sale; supplier: an earlier debt unless kept as credit).
        remainderAsOldDebt
        onPosted={() => { setParty(null); onPosted() }}
      />
    </>
  )
}
