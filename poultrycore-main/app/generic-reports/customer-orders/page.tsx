"use client"

// Customer orders: every order with its status, fulfilment and payment, and
// what the orders are worth.

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { useAuthStore } from "@/lib/store/auth-store"
import { getCustomerOrders, getCustomerOrderSummary, type CustomerOrder, type CustomerOrderSummary } from "@/lib/api/generic-customer-orders"
import { useFmt } from "@/lib/currency"

const STATUSES = ["Draft", "Confirmed", "ReadyToLoad", "OutForDelivery", "PartiallyFulfilled", "Fulfilled", "Cancelled"]
/** "ReadyToLoad" → "Ready to load" */
const words = (s: string | null | undefined) => (s ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()).replace(/ ([A-Z])/g, (m) => m.toLowerCase())
const day = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10) : null)

export default function CustomerOrdersReportPage() {
  const router = useRouter()
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const fmt = useFmt()

  const [orders, setOrders] = useState<CustomerOrder[]>([])
  const [, setSummary] = useState<CustomerOrderSummary | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState("__all__")
  const [search, setSearch] = useState("")

  useEffect(() => {
    if (!activeFarmId) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([getCustomerOrders(activeFarmId), getCustomerOrderSummary(activeFarmId)])
      .then(([o, s]) => { if (alive) { setOrders(o); setSummary(s) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [activeFarmId])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return orders
      .filter((o) => statusFilter === "__all__" || o.orderStatus === statusFilter)
      .filter((o) => !q || `${o.genericCustomerOrderId} ${o.customerName ?? ""} ${o.orderReference ?? ""}`.toLowerCase().includes(q))
  }, [orders, statusFilter, search])

  const columns = useMemo<GridColumn<CustomerOrder>[]>(() => [
    { key: "id", header: "#", value: (o) => o.genericCustomerOrderId, format: "text", cellClassName: "font-mono text-xs" },
    { key: "date", header: "Date", value: (o) => day(o.orderDate), format: "date" },
    { key: "customer", header: "Customer", value: (o) => o.customerName ?? null, primary: true },
    { key: "ref", header: "Reference", value: (o) => o.orderReference ?? null, cellClassName: "text-xs text-slate-600" },
    { key: "items", header: "Items", value: (o) => Number(o.itemCount ?? 0), format: "int", total: "sum" },
    { key: "total", header: "Total", value: (o) => Number(o.totalAmount || 0), format: "money", total: "sum", cellClassName: "font-medium" },
    { key: "status", header: "Status", value: (o) => words(o.orderStatus), render: (o) => <Badge variant="outline">{words(o.orderStatus)}</Badge> },
    { key: "fulfilment", header: "Fulfilment", value: (o) => words(o.fulfillmentStatus), render: (o) => <Badge variant="outline">{words(o.fulfillmentStatus)}</Badge> },
    { key: "payment", header: "Payment", value: (o) => words(o.paymentStatus), render: (o) => <Badge variant="outline">{words(o.paymentStatus)}</Badge> },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${filtered.length} orders` })

  const totalValue = filtered.reduce((s, o) => s + o.totalAmount, 0)
  const fulfilled = filtered.filter((o) => o.fulfillmentStatus === "Fulfilled").length
  const pending = filtered.filter((o) => !["Fulfilled", "Cancelled"].includes(o.orderStatus))
  const pendingValue = pending.reduce((s, o) => s + o.totalAmount, 0)

  const byStatus = STATUSES.map((s) => {
    const list = filtered.filter((o) => o.orderStatus === s)
    return { s, n: list.length, v: list.reduce((a, o) => a + o.totalAmount, 0) }
  }).filter((x) => x.n > 0)

  const findings: Finding[] = []
  if (pending.length) findings.push({ tone: "info", text: <><b>{pending.length} order{pending.length === 1 ? " is" : "s are"}</b> still open, worth {fmt(pendingValue)}.</> })
  const unpaidFulfilled = filtered.filter((o) => o.fulfillmentStatus === "Fulfilled" && o.paymentStatus && o.paymentStatus !== "Paid")
  if (unpaidFulfilled.length) findings.push({ tone: "warn", text: <>{unpaidFulfilled.length} fulfilled order{unpaidFulfilled.length === 1 ? " is" : "s are"} not fully paid yet.</> })

  return (
    <GenericReportShell
      title="Customer orders"
      description="Every order with its status, fulfilment and payment."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setStatusFilter("__all__"); setSearch("") }}
      filters={<>
        <FilterSelect id="order-status" label="Status" value={statusFilter} onChange={setStatusFilter}>
          <option value="__all__">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
        </FilterSelect>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search order, customer, reference" aria-label="Search orders"
          className="h-9 w-60 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Status: statusFilter === "__all__" ? "" : words(statusFilter), Search: search }}
      summary={<>
        <KpiTile label="Orders" value={filtered.length.toLocaleString()} />
        <KpiTile label="Fulfilled" value={fulfilled.toLocaleString()} tone="good" />
        <KpiTile label="Still open" value={pending.length.toLocaleString()} hint={fmt(pendingValue)} />
        <KpiTile label="Total value" value={fmt(totalValue)} />
      </>}
      pdf={() => grid.pdf({
        title: "Customer orders",
        recordLabel: "orders",
        summaryCards: [
          { label: "Orders", value: String(filtered.length) },
          { label: "Fulfilled", value: String(fulfilled), accent: "green" },
          { label: "Still open", value: String(pending.length) },
          { label: "Total value", value: fmt(totalValue) },
        ],
      })}
      mobileCards={false}
    >
      {byStatus.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Orders by status" note="Value of orders in each status"
              data={byStatus.map((x) => ({ label: `${words(x.s)} (${x.n})`, value: x.v, display: fmt(x.v) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "No open orders." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(o) => o.genericCustomerOrderId}
        onRowClick={(o) => router.push(`/generic-customer-orders/${o.genericCustomerOrderId}`)}
        empty="No orders match these filters." />
    </GenericReportShell>
  )
}
