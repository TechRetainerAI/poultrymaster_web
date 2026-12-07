"use client"

// Livestock "Supplier Payments" -- poultry's page (components/balances), on
// livestock's own supplier payments through the shared contract (590).

import { PaymentsLedgerPage } from "@/components/balances/payments-ledger-page"
import { RecordPartyPaymentButton } from "@/components/payments/record-customer-payment-button"
import { usePermissions } from "@/hooks/use-permissions"
import { LIVESTOCK_ICON, livestockBalanceAccounts, livestockDocumentHref } from "@/lib/livestock/balance-accounts"

export default function LivestockSupplierPaymentsPage() {
  const { can } = usePermissions()
  return (
    <PaymentsLedgerPage
      module="livestock"
      companyType="Livestock"
      iconClassName={LIVESTOCK_ICON}
      loadCashAccounts={livestockBalanceAccounts}
      partyHref={() => "/livestock-suppliers"}
      documentHref={livestockDocumentHref}
      permissions={{
        view: "livestock.supplier-balances.view",
        reverse: "livestock.supplier-payments.reverse",
      }}
      // 594: pay spread over several purchases / debts, or an advance.
      headerActions={(reload) => can("livestock.supplier-payments.create")
        ? <RecordPartyPaymentButton side="supplier" onPosted={reload} />
        : null}
    />
  )
}
