"use client"

// Livestock "Customer Payments" -- poultry's page (components/payments), on
// livestock's own payments through the shared contract (590).

import { PaymentsReceivedPage } from "@/components/payments/payments-received-page"
import { RecordCustomerPaymentButton } from "@/components/payments/record-customer-payment-button"
import { usePermissions } from "@/hooks/use-permissions"
import { LIVESTOCK_ICON } from "@/lib/livestock/balance-accounts"

export default function LivestockCustomerPaymentsPage() {
  const { can } = usePermissions()
  return (
    <PaymentsReceivedPage
      module="livestock"
      companyType="Livestock"
      title="Customer Payments"
      iconClassName={LIVESTOCK_ICON}
      saleHref={(saleId) => `/livestock-sales/${saleId}`}
      // 592: a payment not tied to one sale -- spread over sales, or kept as credit.
      headerActions={(reload) => can("livestock.payments.create")
        ? <RecordCustomerPaymentButton onPosted={reload} />
        : null}
      // Hand-added credit is reversed or refunded on Customer Credits.
      manualCreditHref={(row) =>
        `/livestock-customer-credits?tab=manual&q=${encodeURIComponent(row.paymentNumber ?? row.partyName ?? "")}`}
      permissions={{
        view: "livestock.customer-balances.view",
        reverse: "livestock.payments.reverse",
      }}
    />
  )
}
