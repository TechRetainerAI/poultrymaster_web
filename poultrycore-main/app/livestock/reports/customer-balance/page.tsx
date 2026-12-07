"use client"

// Customer Balance -- poultry's Customer Balance report: what each customer owes the farm, how much is overdue,
// and when they last paid (the livestock balances, 590).
import { useFmt } from "@/lib/currency"
import { listBalances, type PartyBalanceRow } from "@/lib/api/balances"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockCustomerBalanceReport() {
  const fmt = useFmt()
  const r = useReportNow(() => listBalances("livestock", "customer"))
  const rows = (r.data ?? []).filter((x) => x.totalBalance !== 0 || x.openDocumentCount > 0)
  return (
    <LivestockReport title="Customer Balance" description="Customer receivables: open balances, overdue amounts and last payments." now={r}
      tiles={[
        { label: "Owed to the farm", value: fmt(rows.reduce((t, x) => t + x.totalBalance, 0)), accent: "indigo" },
        { label: "Overdue", value: fmt(rows.reduce((t, x) => t + x.overdueAmount, 0)), accent: "rose" },
        { label: "Customers with a balance", value: String(rows.filter((x) => x.totalBalance > 0).length) },
      ]}
      sections={[{ rows, rowKey: (x) => x.partyId, empty: "Nobody owes the farm anything.", cols: [
        { label: "Customer", value: (x) => x.partyName },
        { label: "Phone", value: (x) => x.contactPhone },
        { label: "Invoiced", value: (x) => x.totalInvoiced, kind: "money", total: true },
        { label: "Paid", value: (x) => x.totalPaid, kind: "money", total: true },
        { label: "Balance", value: (x) => x.totalBalance, kind: "money", total: true },
        { label: "Overdue", value: (x) => x.overdueAmount, kind: "money", total: true },
        { label: "Open", value: (x) => x.openDocumentCount, kind: "num" },
        { label: "Oldest", value: (x) => x.oldestDocumentDate, kind: "date" },
        { label: "Last payment", value: (x) => x.lastPaymentDate, kind: "date" },
      ] } as RSection<PartyBalanceRow>]} />
  )
}
