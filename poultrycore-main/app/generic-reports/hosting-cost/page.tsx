"use client"

// Report 6: hosting / cloud cost, and what share of revenue it eats.
//
// Written for SaaS but useful to anyone with a big fixed supplier line.
//
// The report cannot know which categories count as hosting -- every company
// names its own -- so the server SUGGESTS the ones whose names look like it and
// the owner corrects the selection here. Guessing silently would produce a
// number that is confidently wrong; a checkbox list is a number the owner
// agreed to.
//
// Unticking everything is a real answer, not "go back to the guess": the client
// sends useSuggested=false and the report correctly reads zero.

import { useEffect, useMemo, useRef, useState } from "react"
import { getHostingCost, type GenericHostingCostReport, type GenericHostingCostRow } from "@/lib/api/generic-reports"
import { fmtMonth, fmtPct, trailingMonthsRange } from "@/components/generic/report-shell"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { TopBars, useReportRange } from "@/components/generic/reports/report-parts"
import { Checkbox } from "@/components/ui/checkbox"
import { useFmt } from "@/lib/currency"

const initialRange = () => { const r = trailingMonthsRange(12); return { from: r.fromDate, to: r.toDate } }
const sumOf = (rows: GenericHostingCostRow[], f: (r: GenericHostingCostRow) => number) => rows.reduce((s, r) => s + Number(f(r) || 0), 0)

export default function HostingCostReportPage() {
  const fmt = useFmt()
  const range = useReportRange(initialRange())
  const [data, setData] = useState<GenericHostingCostReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // null = "server's suggestion"; an array = the owner has chosen, even if empty.
  const [chosen, setChosen] = useState<number[] | null>(null)
  // Adopting the suggestion after the first load must not trigger a second load.
  const adopting = useRef(false)
  const chosenKey = chosen === null ? "auto" : [...chosen].sort((a, b) => a - b).join(",")

  useEffect(() => {
    if (adopting.current) { adopting.current = false; return }
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    getHostingCost(range.from, range.to, chosen ?? undefined)
      .then((d) => {
        if (!alive) return
        setData(d)
        // First load adopts the suggestion so the checkboxes show what was used.
        if (chosen === null) {
          adopting.current = true
          setChosen(d.categories.filter((c) => c.isSuggested).map((c) => c.genericExpenseCategoryId))
        }
      })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, chosenKey])  // eslint-disable-line react-hooks/exhaustive-deps

  const months = data?.months ?? []
  const totalHosting = sumOf(months, (m) => m.hostingCost)
  const totalRevenue = sumOf(months, (m) => m.totalRevenue)
  const totalExpenses = sumOf(months, (m) => m.totalExpenses)
  const avgMonthly = months.length ? totalHosting / months.length : 0
  const sharePct = totalRevenue > 0 ? (totalHosting * 100) / totalRevenue : 0

  const toggle = (id: number) => {
    setChosen((prev) => {
      const cur = prev ?? []
      return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    })
  }

  const columns = useMemo<GridColumn<GenericHostingCostRow>[]>(() => [
    { key: "m", header: "Month", value: (r) => r.monthStart?.slice(0, 7), render: (r) => fmtMonth(r.monthStart), primary: true },
    { key: "h", header: "Hosting", value: (r) => r.hostingCost, format: "money", total: "sum" },
    { key: "n", header: "Bills", value: (r) => r.expenseCount, format: "int", total: "sum" },
    { key: "rev", header: "Revenue", value: (r) => r.totalRevenue, format: "money", total: "sum" },
    // Percentages: the totals row is the period's own ratio, never a sum.
    { key: "pr", header: "% of revenue", value: (r) => (r.totalRevenue > 0 ? r.pctOfRevenue : null), format: "pct",
      total: (rows) => { const rev = sumOf(rows, (x) => x.totalRevenue); return rev > 0 ? (sumOf(rows, (x) => x.hostingCost) * 100) / rev : null },
      cellClassName: (r) => (r.pctOfRevenue > 30 ? "text-rose-600" : undefined) },
    { key: "pe", header: "% of costs", value: (r) => (r.totalExpenses > 0 ? r.pctOfExpenses : null), format: "pct",
      total: (rows) => { const exp = sumOf(rows, (x) => x.totalExpenses); return exp > 0 ? (sumOf(rows, (x) => x.hostingCost) * 100) / exp : null } },
  ], [])

  const grid = useReportGrid(columns, months, { sort: { key: "m", dir: "asc" }, totalsLabel: `Total · ${months.length} months` })
  const categories = data?.categories ?? []
  const counted = categories.filter((c) => (chosen ?? []).includes(c.genericExpenseCategoryId)).map((c) => c.categoryName)

  return (
    <GenericReportShell
      title="Hosting & cloud cost"
      description="What infrastructure costs each month, and how much of revenue it consumes."
      busy={busy && !data}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setChosen(null)}
      filterSummary={{ "Categories counted": counted.join(", ") || "none" }}
      summary={<>
        <KpiTile label="Total hosting" value={fmt(totalHosting)} hint={`${months.length} month(s)`} />
        <KpiTile label="Average a month" value={fmt(avgMonthly)} />
        <KpiTile label="Share of revenue" value={fmtPct(sharePct)}
          hint={totalRevenue > 0 ? `of ${fmt(totalRevenue)}` : "No revenue in range"}
          tone={sharePct > 30 ? "bad" : sharePct > 15 ? undefined : "good"} />
        <KpiTile label="Categories counted" value={String((chosen ?? []).length)}
          hint={totalExpenses > 0 ? `${fmtPct((totalHosting * 100) / totalExpenses)} of all costs` : undefined} />
      </>}
      pdf={() => grid.pdf({
        title: "Hosting & cloud cost",
        recordLabel: "months",
        summaryCards: [
          { label: "Total hosting", value: fmt(totalHosting) },
          { label: "Average a month", value: fmt(avgMonthly) },
          { label: "Share of revenue", value: fmtPct(sharePct), accent: sharePct > 30 ? "rose" : "green" },
          { label: "Categories counted", value: String((chosen ?? []).length) },
        ],
      })}
      mobileCards={false}
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-1 print:hidden">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Which categories count</h2>
          {categories.length === 0 ? (
            <p className="text-sm text-slate-500">No expense categories yet.</p>
          ) : (
            <>
              <ul className="space-y-2">
                {categories.map((c) => (
                  <li key={c.genericExpenseCategoryId} className="flex items-start gap-2 text-sm">
                    <Checkbox
                      id={`cat-${c.genericExpenseCategoryId}`}
                      checked={(chosen ?? []).includes(c.genericExpenseCategoryId)}
                      onCheckedChange={() => toggle(c.genericExpenseCategoryId)}
                      className="mt-0.5"
                    />
                    <label htmlFor={`cat-${c.genericExpenseCategoryId}`} className="min-w-0 flex-1 cursor-pointer">
                      <span className="block truncate">{c.categoryName}</span>
                      <span className="text-xs text-slate-500">
                        {fmt(c.totalAmount)} all time{c.isSuggested ? " · suggested" : ""}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-slate-500 mt-3">
                Suggestions come from the category name. Ticking or unticking updates the report straight away;
                unticking everything reports zero rather than falling back to the guess. &ldquo;Clear filters&rdquo; goes back to the suggestion.
              </p>
            </>
          )}
        </section>

        <div className="lg:col-span-2 space-y-4">
          {months.length > 0 && (
            <div className="print:hidden">
              <TopBars title="Hosting cost by month" note="Bar = hosting cost"
                data={months.map((m) => ({ label: fmtMonth(m.monthStart), value: m.hostingCost, display: fmt(m.hostingCost) }))} />
            </div>
          )}
          <ReportGrid grid={grid} caption="Month by month" rowKey={(r) => r.monthStart} empty="No months in this range." />
        </div>
      </div>
    </GenericReportShell>
  )
}
