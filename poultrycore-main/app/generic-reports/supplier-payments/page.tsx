"use client"

// Supplier payments: every movement of money to or from suppliers in the
// period, from the cash book (migration 679): money paid when a purchase was
// recorded, later payments (including for an earlier debt), payments taken
// back, refunds and reversed purchases. The cash book is the only place all of
// these meet; the supplier-payments list alone misses money paid at purchase.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, FilterSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getSupplierPaymentsReport, type GenericSupplierPaymentRow, type GenericSupplierPaymentsReport } from "@/lib/api/generic-reports"
import { useFmt } from "@/lib/currency"

type View = "each" | "supplier" | "account"
type Group = { key: string; label: string; count: number; out: number; back: number; net: number; last: string }

function group(rows: GenericSupplierPaymentRow[], by: (r: GenericSupplierPaymentRow) => [string, string]): Group[] {
  const m = new Map<string, Group>()
  for (const r of rows) {
    const [key, label] = by(r)
    const g = m.get(key) ?? { key, label, count: 0, out: 0, back: 0, net: 0, last: "" }
    g.count++; g.net += r.amount
    if (r.amount > 0) g.out += r.amount; else g.back -= r.amount
    if (r.date > g.last) g.last = r.date
    m.set(key, g)
  }
  return [...m.values()]
}

export default function SupplierPaymentsReportPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [view, setView] = useState<View>("supplier")
  const [kind, setKind] = useState("all")
  const [search, setSearch] = useState("")
  const [data, setData] = useState<GenericSupplierPaymentsReport | null>(null)
  const [before, setBefore] = useState<GenericSupplierPaymentsReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getSupplierPaymentsReport(range.from, range.to),
      prev ? getSupplierPaymentsReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([n, b]) => { if (alive) { setData(n); setBefore(b) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const all = data?.rows ?? []
  const kinds = useMemo(() => [...new Set(all.map((r) => r.kind))].sort(), [all])
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all.filter((r) => (kind === "all" || r.kind === kind) && (!q || `${r.supplierName} ${r.invoiceNumber ?? ""} ${r.accountName ?? ""} ${r.description ?? ""}`.toLowerCase().includes(q)))
  }, [all, kind, search])
  const groups = useMemo(() => view === "supplier"
    ? group(rows, (r) => [String(r.supplierId ?? "none"), r.supplierName])
    : group(rows, (r) => [String(r.accountId ?? "none"), r.accountName ?? "No account"]), [rows, view])

  const eachCols = useMemo<GridColumn<GenericSupplierPaymentRow>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.date, format: "date" },
    { key: "supplier", header: "Supplier", value: (r) => r.supplierName, primary: true, render: (r) => <span className="font-medium text-slate-900">{r.supplierName}</span> },
    { key: "kind", header: "What", value: (r) => r.kind, format: "text" },
    { key: "ref", header: "Purchase", value: (r) => r.invoiceNumber ?? (r.purchaseId ? `#${r.purchaseId}` : ""), format: "text",
      render: (r) => (r.purchaseId ? <Link href={`/generic-purchases/${r.purchaseId}`} className="text-emerald-700 hover:underline">{r.invoiceNumber ?? `#${r.purchaseId}`}</Link> : <span className="text-slate-400">—</span>) },
    { key: "account", header: "Account", value: (r) => r.accountName ?? "", format: "text" },
    { key: "method", header: "Method", value: (r) => r.method ?? "", format: "text" },
    { key: "amount", header: "Amount", value: (r) => r.amount, format: "money", total: "sum",
      cellClassName: (r) => (r.amount < 0 ? "text-emerald-700" : "font-semibold") },
  ], [])
  const groupCols = useMemo<GridColumn<Group>[]>(() => [
    { key: "label", header: view === "supplier" ? "Supplier" : "Paid from account", value: (r) => r.label, primary: true, render: (r) => <span className="font-medium text-slate-900">{r.label}</span> },
    { key: "count", header: "Payments", value: (r) => r.count, format: "int", total: "sum" },
    { key: "out", header: "Paid out", value: (r) => r.out, format: "money", total: "sum" },
    { key: "back", header: "Came back", value: (r) => r.back, format: "money", total: "sum", cellClassName: (r) => (r.back > 0 ? "text-emerald-700" : undefined) },
    { key: "net", header: "Net paid", value: (r) => r.net, format: "money", total: "sum", cellClassName: () => "font-semibold" },
    { key: "last", header: "Last payment", value: (r) => r.last, format: "date" },
  ], [view])
  const eGrid = useReportGrid(eachCols, rows, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${rows.length} payments` })
  const gGrid = useReportGrid(groupCols, groups, { sort: { key: "net", dir: "desc" }, totalsLabel: `Total · ${groups.length} ${view === "supplier" ? "suppliers" : "accounts"}` })

  const net = data?.net ?? 0
  const atPurchase = all.filter((r) => r.kind === "Paid at purchase").reduce((a, r) => a + r.amount, 0)
  const later = all.filter((r) => r.kind.startsWith("Payment") && r.amount > 0).reduce((a, r) => a + r.amount, 0)
  const cmp = prev ? (n: number, b: number | null) => pctChange(n, b) : () => undefined
  const bySupplier = group(all, (r) => [String(r.supplierId ?? "none"), r.supplierName]).sort((a, b) => b.net - a.net)

  const findings: Finding[] = []
  if (bySupplier[0] && net > 0 && bySupplier[0].net / net >= 0.5 && bySupplier.length > 1) findings.push({ tone: "info", text: <><b>{bySupplier[0].label}</b> received {Math.round((bySupplier[0].net / net) * 100)}% of everything paid to suppliers.</> })
  const noSupp = all.filter((r) => !r.supplierId)
  if (noSupp.length) findings.push({ tone: "info", text: <>{noSupp.length} {noSupp.length === 1 ? "payment has" : "payments have"} no supplier recorded ({fmt(noSupp.reduce((a, r) => a + r.amount, 0))}).</> })
  if ((data?.cameBack ?? 0) > 0) findings.push({ tone: "info", text: <>{fmt(data!.cameBack)} came back from suppliers (refunds, reversed purchases, payments taken back) and is taken off.</> })
  const noAccount = all.filter((r) => !r.accountId)
  if (noAccount.length) findings.push({ tone: "warn", text: <>{noAccount.length} {noAccount.length === 1 ? "payment has" : "payments have"} no cash account.</> })

  const grid = view === "each" ? eGrid : gGrid
  return (
    <GenericReportShell
      title="Supplier payments"
      description="Every payment to suppliers, paid at purchase or later, which account it came from and what came back."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setView("supplier"); setKind("all"); setSearch(""); setCompare("previous") }}
      filters={<>
        <FilterSelect id="sp-view" label="Show" value={view} onChange={(v) => setView(v as View)}>
          <option value="supplier">By supplier</option>
          <option value="account">By account</option>
          <option value="each">Each payment</option>
        </FilterSelect>
        <FilterSelect id="sp-kind" label="What" value={kind} onChange={setKind}>
          <option value="all">Everything</option>
          {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
        </FilterSelect>
        <CompareSelect value={compare} onChange={setCompare} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search supplier, invoice or account" aria-label="Search supplier, invoice or account"
          className="h-9 w-60 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Show: view === "each" ? "Each payment" : view === "supplier" ? "By supplier" : "By account", What: kind === "all" ? "" : kind, Search: search, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Net paid to suppliers" value={fmt(net)} change={cmp(net, before?.net ?? null)} upIsGood={false} hint={`${all.length} payments`} />
        <KpiTile label="Paid at purchase" value={fmt(atPurchase)} />
        <KpiTile label="Paid later" value={fmt(later)} hint="Supplier payments" />
        <KpiTile label="Came back" value={fmt(data?.cameBack ?? 0)} hint="Refunds and reversals" />
      </>}
      pdf={() => grid.pdf({
        title: "Supplier payments", recordLabel: view === "each" ? "payments" : view === "supplier" ? "suppliers" : "accounts", orientation: view === "each" ? "landscape" : undefined,
        summaryCards: [{ label: "Net paid", value: fmt(net) }, { label: "Paid at purchase", value: fmt(atPurchase) }, { label: "Paid later", value: fmt(later) }, { label: "Came back", value: fmt(data?.cameBack ?? 0) }],
      })}
      mobileCards={false}
    >
      {all.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Paid to each supplier" data={bySupplier.filter((g) => g.net > 0).slice(0, 8).map((g) => ({ label: g.label, value: g.net, display: fmt(g.net) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every payment has a supplier and an account." }]} />
        </div>
      )}
      {view === "each"
        ? <ReportGrid grid={eGrid} rowKey={(r) => r.id} empty="No supplier payments in this period." />
        : <ReportGrid grid={gGrid} rowKey={(r) => r.key} onRowClick={() => setView("each")} empty="No supplier payments in this period." />}
    </GenericReportShell>
  )
}
