"use client"

// Sales -- poultry's Egg Sales: what sold, at what average price, to whom, and
// day by day (465).
import { useFmt } from "@/lib/currency"
import { getSalesReport, type SalesReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockSalesReportPage() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getSalesReport(f, t))
  const d = r.data
  return (
    <LivestockReport title="Sales" description="Sales by date, customer and what was sold." range={r}
      tiles={d ? [
        { label: "Sold", value: fmt(d.total), accent: "green" },
        { label: "Received", value: fmt(d.received), accent: "indigo" },
        { label: "Still owed", value: fmt(d.total - d.received), accent: d.total > d.received ? "rose" : undefined },
        { label: "Sales", value: String(d.sales) },
      ] : []}
      sections={[
        { title: "What sold", rows: d?.byWhat ?? [], rowKey: (w, i) => `${w.kind}-${w.what}-${i}`, cols: [
          { label: "What", value: (w) => w.what },
          { label: "Kind", value: (w) => (w.kind === "Animals" ? "Animals" : "Produce & stock") },
          { label: "Quantity", value: (w) => `${(Math.round(w.quantity * 100) / 100).toLocaleString()} ${w.unit}` },
          { label: "Average price", value: (w) => w.averagePrice, kind: "money" },
          { label: "Amount", value: (w) => w.amount, kind: "money", total: true },
        ] } as RSection<SalesReport["byWhat"][number]>,
        { title: "By customer", rows: d?.byCustomer ?? [], rowKey: (c, i) => c.customerId ?? `walkin-${i}`, cols: [
          { label: "Customer", value: (c) => c.name },
          { label: "Sales", value: (c) => c.sales, kind: "num", total: true },
          { label: "Amount", value: (c) => c.amount, kind: "money", total: true },
          { label: "Owes now", value: (c) => c.owes || null, kind: "money", total: true },
        ] } as RSection<SalesReport["byCustomer"][number]>,
        { title: "Day by day", rows: d?.daily ?? [], rowKey: (x) => x.date, cols: [
          { label: "Date", value: (x) => x.date, kind: "date" },
          { label: "Amount", value: (x) => x.amount, kind: "money", total: true },
        ] } as RSection<SalesReport["daily"][number]>,
      ]} />
  )
}
