"use client"

// Livestock "Customer Balances" -- poultry's page (components/balances), on
// livestock's own sales and payments through the shared contract (590).

import { BalancesPage } from "@/components/balances/balances-page"
import { CustomerCreditPanel } from "@/components/sales/customer-credit-panel"
import { RecordCustomerDebtButton, ReverseCustomerDebtButton } from "@/components/balances/customer-debts-panel"
import { LIVESTOCK_ICON, livestockBalanceAccounts, livestockDocumentHref } from "@/lib/livestock/balance-accounts"

export default function LivestockCustomerBalancesPage() {
  return (
    <BalancesPage
      module="livestock"
      side="customer"
      companyType="Livestock"
      iconClassName={LIVESTOCK_ICON}
      loadCashAccounts={livestockBalanceAccounts}
      partyHref={() => "/livestock-customers"}
      documentHref={livestockDocumentHref}
      // 594: debts recorded by hand (owed without a sale).
      headerActions={(reload) => <RecordCustomerDebtButton onChanged={reload} />}
      documentActions={(doc, party, compact, reload) => (
        <ReverseCustomerDebtButton doc={doc} partyName={party.partyName} compact={compact} onChanged={reload} />
      )}
      // 592: money held for customers, beside (never netted into) what they owe.
      afterTable={(_reload, paymentsVersion) => <CustomerCreditPanel refreshKey={paymentsVersion} />}
      permissions={{
        view: "livestock.customer-balances.view",
        pay: "livestock.payments.create",
        reverse: "livestock.payments.reverse",
        statement: "livestock.customer-balances.view",
      }}
    />
  )
}
