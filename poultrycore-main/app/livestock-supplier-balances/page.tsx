"use client"

// Livestock "Supplier Balances" -- poultry's page (components/balances), on
// livestock's own purchases and supplier payments through the shared contract (590).

import { BalancesPage } from "@/components/balances/balances-page"
import { RecordSupplierDebtButton, ReverseSupplierDebtButton } from "@/components/balances/supplier-debts-panel"
import { SupplierCreditPanel } from "@/components/suppliers/supplier-credit-panel"
import { LIVESTOCK_ICON, livestockBalanceAccounts, livestockDocumentHref } from "@/lib/livestock/balance-accounts"

export default function LivestockSupplierBalancesPage() {
  return (
    <BalancesPage
      module="livestock"
      side="supplier"
      companyType="Livestock"
      iconClassName={LIVESTOCK_ICON}
      loadCashAccounts={livestockBalanceAccounts}
      partyHref={() => "/livestock-suppliers"}
      documentHref={livestockDocumentHref}
      // 594: debts recorded by hand (owed without a purchase), and the credit
      // suppliers hold for the farm, under the table.
      headerActions={(reload) => <RecordSupplierDebtButton onChanged={reload} />}
      documentActions={(doc, party, compact, reload) => (
        <ReverseSupplierDebtButton doc={doc} partyName={party.partyName} compact={compact} onChanged={reload} />
      )}
      afterTable={(_reload, paymentsVersion) => <SupplierCreditPanel refreshKey={paymentsVersion} />}
      permissions={{
        view: "livestock.supplier-balances.view",
        pay: "livestock.supplier-payments.create",
        reverse: "livestock.supplier-payments.reverse",
        statement: "livestock.supplier-balances.view",
      }}
    />
  )
}
