"use client"

// Order aging: open customer orders and how long each has waited, since it was
// placed and past the date the customer asked for.

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { useAuthStore } from "@/lib/store/auth-store"
import { getOrderAgingReport } from "@/lib/api/generic-customer-orders"
import { useFmt } from "@/lib/currency"

const BUCKETS = ["0-7 days", "8-14 days", "15-30 days", "30+ days"]
const BUCKET_CLS: Record<string, string> = {
  "30+ days": "bg-red-100 text-red-700 hover:bg-red-100",
  "15-30 days": "bg-orange-100 text-orange-700 hover:bg-orange-100",
  "8-14 days": "bg-amber-100 text-amber-700 hover:bg-amber-100",
}
const words = (s: string | null | undefined) => (s ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/ ([A-Z])/g, (m) => m.toLowerCase())

export default function OrderAgingReportPage() {
  const router = useRouter()
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const fmt = useFmt()
  const [rows, setRows] = useState<any[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    if (!activeFarmId) return
    let alive = true
    setBusy(true); setError(null)
    getOrderAgingReport(activeFarmId)
      .then((r) => { if (alive) setRows(r ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [activeFarmId])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? rows.filter((r) => `${r.genericcustomerorderid} ${r.customername ?? ""} ${r.orderreference ?? ""}`.toLowerCase().includes(q)) : rows
  }, [rows, search])

  const columns = useMemo<GridColumn<any>[]>(() => [
    { key: "id", header: "#", value: (r) => r.genericcustomerorderid, format: "text", cellClassName: "font-mono text-xs" },
    { key: "customer", header: "Customer", value: (r) => r.customername ?? null, primary: true },
    { key: "ref", header: "Reference", value: (r) => r.orderreference ?? null, cellClassName: "text-xs" },
    { key: "ordered", header: "Ordered", value: (r) => (r.orderdate ? String(r.orderdate).slice(0, 10) : null), format: "date" },
    { key: "requested", header: "Wanted by", value: (r) => r.requesteddeliverydate ?? null, format: "date" },
    { key: "total", header: "Total", value: (r) => Number(r.totalamount ?? 0), format: "money", total: "sum" },
    { key: "status", header: "Status", value: (r) => words(r.orderstatus), render: (r) => <Badge variant="outline">{words(r.orderstatus)}</Badge> },
    { key: "days", header: "Days waiting", value: (r) => Number(r.dayssinceorder ?? 0), format: "int" },
    { key: "late", header: "Days late", value: (r) => (r.dayssincerequested != null && r.dayssincerequested > 0 ? Number(r.dayssincerequested) : null), format: "int",
      cellClassName: (r) => r.dayssincerequested > 0 ? "text-red-600 font-medium" : undefined },
    { key: "age", header: "Age", value: (r) => r.agebucket ?? null,
      render: (r) => <Badge className={BUCKET_CLS[r.agebucket] ?? "bg-green-100 text-green-700 hover:bg-green-100"}>{r.agebucket}</Badge> },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "days", dir: "desc" }, totalsLabel: `Total · ${filtered.length} orders` })

  const bucketCounts = BUCKETS.map((b) => {
    const list = rows.filter((r) => r.agebucket === b)
    return { bucket: b, count: list.length, value: list.reduce((s: number, r: any) => s + (r.totalamount ?? 0), 0) }
  })
  const late = rows.filter((r) => r.dayssincerequested != null && r.dayssincerequested > 0)
  const findings: Finding[] = []
  if (late.length) findings.push({ tone: "warn", text: <><b>{late.length} order{late.length === 1 ? " is" : "s are"}</b> past the date the customer asked for, worth {fmt(late.reduce((s, r) => s + (r.totalamount ?? 0), 0))}.</> })
  const old = bucketCounts[3]
  if (old.count) findings.push({ tone: "warn", text: <>{old.count} order{old.count === 1 ? " has" : "s have"} been open for more than 30 days.</> })

  return (
    <GenericReportShell
      title="Order aging"
      description="Open customer orders and how long each has been waiting."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => setSearch("")}
      filters={<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search order, customer, reference" aria-label="Search orders"
        className="h-9 w-60 rounded-md border border-slate-300 bg-white px-2 text-sm" />}
      filterSummary={{ Search: search }}
      summary={<>
        {bucketCounts.map((b, i) => (
          <KpiTile key={b.bucket} label={b.bucket.replace("-", "–")} value={b.count.toLocaleString()} hint={fmt(b.value)}
            tone={i === 3 && b.count > 0 ? "bad" : undefined} />
        ))}
      </>}
      pdf={() => grid.pdf({
        title: "Order aging",
        recordLabel: "orders",
        summaryCards: bucketCounts.map((b) => ({ label: b.bucket, value: `${b.count} · ${fmt(b.value)}` })),
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Value of open orders by age"
              data={bucketCounts.map((b) => ({ label: `${b.bucket.replace("-", "–")} (${b.count})`, value: b.value, display: fmt(b.value) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "No order is late or older than 30 days." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.genericcustomerorderid}
        onRowClick={(r) => router.push(`/generic-customer-orders/${r.genericcustomerorderid}`)}
        empty={search ? "No order matches that search." : "No open orders."} />
    </GenericReportShell>
  )
}
