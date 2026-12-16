"use client"

// Purchases by supplier: how much was bought from each supplier in the period,
// how often, how much of it is paid and what is still owed on those purchases.
// Approved purchases only (a reversed purchase is Cancelled and drops out).
// For what is owed to a supplier overall, as of today, see Supplier balance.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getPurchases, type GenericPurchase } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

type Row = { key: string; supplierId: number | null; supplier: string; count: number; total: number; paid: number; owed: number; last: string; share: number | null; before: number | null }

const day = (s: string) => s.slice(0, 10)
const inRange = (p: GenericPurchase, from: string, to: string) => day(p.purchaseDate) >= from && day(p.purchaseDate) <= to
const NO_SUPPLIER = "No supplier recorded"

function bySupplier(list: GenericPurchase[]) {
  const m = new Map<string, Omit<Row, "share" | "before">>()
  for (const p of list) {
    const key = p.genericSupplierId ? String(p.genericSupplierId) : "none"
    const r = m.get(key) ?? { key, supplierId: p.genericSupplierId ?? null, supplier: p.supplierName || NO_SUPPLIER, count: 0, total: 0, paid: 0, owed: 0, last: "" }
    r.count++; r.total += Number(p.totalAmount || 0); r.paid += Number(p.amountPaid || 0); r.owed += Number(p.balance || 0)
    if (day(p.purchaseDate) > r.last) r.last = day(p.purchaseDate)
    m.set(key, r)
  }
  return m
}

export default function PurchasesBySupplierPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [all, setAll] = useState<GenericPurchase[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  // One read of approved purchases; the period and the comparison are cut from it.
  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    getPurchases("Approved")
      .then((r) => { if (alive) setAll(r ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const prev = comparisonRange(compare, range.from, range.to)
  const now = useMemo(() => all.filter((p) => p.status === "Approved" && inRange(p, range.from, range.to)), [all, range.from, range.to])
  const then = useMemo(() => (prev ? all.filter((p) => p.status === "Approved" && inRange(p, prev.from, prev.to)) : null), [all, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo<Row[]>(() => {
    const total = now.reduce((a, p) => a + Number(p.totalAmount || 0), 0)
    const b = then ? bySupplier(then) : null
    const q = search.trim().toLowerCase()
    return [...bySupplier(now).values()]
      .filter((r) => !q || r.supplier.toLowerCase().includes(q))
      .map((r) => ({ ...r, share: total ? (r.total / total) * 100 : null, before: b ? b.get(r.key)?.total ?? 0 : null }))
  }, [now, then, search])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "supplier", header: "Supplier", value: (r) => r.supplier, primary: true,
      render: (r) => <span className={r.supplierId ? "font-medium text-slate-900" : "italic text-slate-600"}>{r.supplier}</span> },
    { key: "count", header: "Purchases", value: (r) => r.count, format: "int", total: "sum" },
    { key: "total", header: "Bought", value: (r) => r.total, format: "money", total: "sum" },
    { key: "paid", header: "Paid", value: (r) => r.paid, format: "money", total: "sum" },
    { key: "owed", header: "Still owed", value: (r) => r.owed, format: "money", total: "sum",
      cellClassName: (r) => (r.owed > 0 ? "font-semibold text-amber-700" : undefined) },
    { key: "avg", header: "Average purchase", value: (r) => (r.count ? r.total / r.count : 0), format: "money",
      total: (rs) => { const c = rs.reduce((a, r) => a + r.count, 0); return c ? rs.reduce((a, r) => a + r.total, 0) / c : null } },
    { key: "share", header: "Share", value: (r) => r.share, format: "pct", total: () => null },
    ...(prev ? [{ key: "change", header: "vs before", value: (r: Row) => pctChange(r.total, r.before), format: "pct" as const, total: () => null,
      cellClassName: (r: Row) => { const c = pctChange(r.total, r.before); return c == null ? undefined : c > 0 ? "text-amber-700" : "text-emerald-700" } }] : []),
    { key: "last", header: "Last purchase", value: (r) => r.last, format: "date" },
  ], [prev != null])  // eslint-disable-line react-hooks/exhaustive-deps
  const grid = useReportGrid(columns, rows, { sort: { key: "total", dir: "desc" }, totalsLabel: `Total · ${rows.length} suppliers` })

  const total = now.reduce((a, p) => a + Number(p.totalAmount || 0), 0)
  const paid = now.reduce((a, p) => a + Number(p.amountPaid || 0), 0)
  const owed = now.reduce((a, p) => a + Number(p.balance || 0), 0)
  const bTotal = then ? then.reduce((a, p) => a + Number(p.totalAmount || 0), 0) : null
  const cmp = prev ? (n: number, b: number | null) => pctChange(n, b) : () => undefined
  const top = [...rows].sort((a, b) => b.total - a.total)

  const findings: Finding[] = []
  if (top[0] && total > 0 && top[0].total / total >= 0.5) findings.push({ tone: "info", text: <><b>{top[0].supplier}</b> supplied {Math.round((top[0].total / total) * 100)}% of everything bought. A lot rests on one supplier.</> })
  const owing = rows.filter((r) => r.owed > 0)
  if (owing.length) findings.push({ tone: "warn", text: <>{fmt(owed)} is still unpaid on this period&apos;s purchases, across {owing.length} {owing.length === 1 ? "supplier" : "suppliers"}.</> })
  const none = rows.find((r) => !r.supplierId)
  if (none) findings.push({ tone: "info", text: <>{none.count} {none.count === 1 ? "purchase has" : "purchases have"} no supplier recorded ({fmt(none.total)}).</> })
  const jump = prev ? rows.filter((r) => r.before && r.total > r.before * 1.5 && r.total - r.before > total * 0.05) : []
  if (jump.length) findings.push({ tone: "info", text: <>Buying from <b>{jump.slice(0, 2).map((r) => r.supplier).join(", ")}</b> rose by more than half against the period before.</> })

  return (
    <GenericReportShell
      title="Purchases by supplier"
      description="What was bought from each supplier, how often, what is paid and what is still owed. Approved purchases only."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setCompare("previous") }}
      filters={<>
        <CompareSelect value={compare} onChange={setCompare} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search supplier" aria-label="Search supplier"
          className="h-9 w-52 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Search: search, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Bought" value={fmt(total)} change={cmp(total, bTotal)} upIsGood={false} hint={`${now.length} purchases`} />
        <KpiTile label="Paid" value={fmt(paid)} hint={total ? `${Math.round((paid / total) * 100)}% of bought` : undefined} />
        <KpiTile label="Still owed" value={fmt(owed)} tone={owed > 0 ? "bad" : undefined} hint="On these purchases" />
        <KpiTile label="Suppliers" value={String(rows.filter((r) => r.supplierId).length)} hint={top[0] ? `Biggest: ${top[0].supplier}` : undefined} />
      </>}
      pdf={() => grid.pdf({
        title: "Purchases by supplier", recordLabel: "suppliers",
        summaryCards: [{ label: "Bought", value: fmt(total) }, { label: "Paid", value: fmt(paid), accent: "green" }, { label: "Still owed", value: fmt(owed), accent: owed > 0 ? "rose" : undefined }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Biggest suppliers" note="Bar = bought · dark part = paid"
              data={top.slice(0, 8).map((r) => ({ label: r.supplier, value: r.total, inner: r.paid, display: fmt(r.total) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Everything bought this period is paid." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.key} empty={search ? "No supplier matches that search." : "No approved purchases in this period."} />
    </GenericReportShell>
  )
}
