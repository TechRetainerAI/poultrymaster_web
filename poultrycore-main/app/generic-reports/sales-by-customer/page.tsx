"use client"

// Sales by customer: revenue, payments and what is still owed per customer,
// with the same period before it for comparison.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getSalesByCustomerReport, type GenericSalesByCustomerRow } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

type Row = GenericSalesByCustomerRow
const sum = (rows: Row[], f: (r: Row) => number) => rows.reduce((a, r) => a + Number(f(r) || 0), 0)

export default function SalesByCustomerPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [rows, setRows] = useState<Row[]>([])
  const [before, setBefore] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getSalesByCustomerReport(range.from, range.to),
      prev ? getSalesByCustomerReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([now, then]) => { if (alive) { setRows(now ?? []); setBefore(then) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? rows.filter((r) => `${r.customerName} ${r.phoneNumber ?? ""}`.toLowerCase().includes(q)) : rows
  }, [rows, search])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "customer", header: "Customer", value: (r) => r.customerName, primary: true },
    { key: "phone", header: "Phone", value: (r) => r.phoneNumber ?? null },
    { key: "sales", header: "Sales", value: (r) => Number(r.salesCount || 0), format: "int", total: "sum" },
    { key: "revenue", header: "Revenue", value: (r) => Number(r.totalRevenue || 0), format: "money", total: "sum" },
    { key: "paid", header: "Paid", value: (r) => Number(r.totalPaid || 0), format: "money", total: "sum" },
    { key: "outstanding", header: "Outstanding", value: (r) => Number(r.totalOutstanding || 0), format: "money", total: "sum",
      cellClassName: (r) => r.totalOutstanding > 0 ? "text-rose-700 font-semibold" : undefined },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "revenue", dir: "desc" }, totalsLabel: `Total · ${filtered.length} customers` })

  const revenue = sum(rows, (r) => r.totalRevenue)
  const paid = sum(rows, (r) => r.totalPaid)
  const outstanding = sum(rows, (r) => r.totalOutstanding)
  const bRevenue = before ? sum(before, (r) => r.totalRevenue) : null
  const bPaid = before ? sum(before, (r) => r.totalPaid) : null
  const cmp = prev ? (now: number, then: number | null) => pctChange(now, then) : () => undefined

  const top = [...rows].sort((a, b) => b.totalRevenue - a.totalRevenue).slice(0, 8)
  const findings: Finding[] = []
  if (revenue > 0 && top[0] && top[0].totalRevenue / revenue >= 0.3)
    findings.push({ tone: "info", text: <><b>{top[0].customerName}</b> brought in {Math.round((top[0].totalRevenue / revenue) * 100)}% of revenue this period.</> })
  const owing = rows.filter((r) => r.totalOutstanding > 0)
  if (owing.length) {
    const most = [...owing].sort((a, b) => b.totalOutstanding - a.totalOutstanding)[0]
    findings.push({ tone: "warn", text: <>{owing.length} customer{owing.length === 1 ? "" : "s"} still owe{owing.length === 1 ? "s" : ""} {fmt(outstanding)} on this period&apos;s sales; the most is <b>{most.customerName}</b> ({fmt(most.totalOutstanding)}).</> })
  }
  if (before && rows.length) {
    const fresh = rows.filter((r) => r.totalRevenue > 0 && !before.some((b) => b.customerName === r.customerName)).length
    if (fresh) findings.push({ tone: "good", text: <>{fresh} customer{fresh === 1 ? "" : "s"} bought this period but not in the comparison period.</> })
  }

  return (
    <GenericReportShell
      title="Sales by customer"
      description="Revenue, payments and what is still owed, per customer."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setCompare("previous") }}
      filters={<>
        <CompareSelect value={compare} onChange={setCompare} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer or phone" aria-label="Search customer or phone"
          className="h-9 w-52 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Search: search, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Revenue" value={fmt(revenue)} change={cmp(revenue, bRevenue)} />
        <KpiTile label="Paid" value={fmt(paid)} change={cmp(paid, bPaid)} />
        <KpiTile label="Still owed" value={fmt(outstanding)} tone={outstanding > 0 ? "bad" : undefined} hint="On sales in this period" />
        <KpiTile label="Customers" value={rows.length.toLocaleString()} hint={`${sum(rows, (r) => r.salesCount).toLocaleString()} sales`} />
      </>}
      pdf={() => grid.pdf({
        title: "Sales by customer",
        recordLabel: "customers",
        summaryCards: [
          { label: "Revenue", value: fmt(revenue) },
          { label: "Paid", value: fmt(paid), accent: "green" },
          { label: "Still owed", value: fmt(outstanding), accent: outstanding > 0 ? "rose" : undefined },
          { label: "Customers", value: rows.length.toLocaleString() },
        ],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Top customers by revenue" note="Bar = revenue · dark part = paid"
              data={top.map((r) => ({ label: r.customerName, value: r.totalRevenue, inner: r.totalPaid, display: fmt(r.totalRevenue) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every sale in this period is fully paid." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r, i) => r.genericCustomerId ?? `row-${i}`}
        empty={search ? "No customer matches that search." : "No approved sales in this period."} />
    </GenericReportShell>
  )
}
