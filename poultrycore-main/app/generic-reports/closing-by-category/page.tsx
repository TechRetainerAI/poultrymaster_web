"use client"

// Closing by Category: period totals from APPROVED daily closings, grouped into
// coloured category sections (the poultry closing-report design). Not a list of
// records, so the sections stay as they are; the PDF/Excel carry every line.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile } from "@/components/generic/reports/report-grid"
import { useReportRange } from "@/components/generic/reports/report-parts"
import { getDailyClosings, type GenericDailyClosing } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

type SectionDef = {
  title: string
  color: string
  rows: { label: string; value: number; money?: boolean }[]
}

export default function ClosingByCategoryPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [rows, setRows] = useState<GenericDailyClosing[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getDailyClosings()
      .then((r) => { if (alive) setRows(r) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const inRange = useMemo(() => rows.filter((r) => {
    const d = r.closingDate.slice(0, 10)
    return (!range.from || d >= range.from) && (!range.to || d <= range.to)
  }).filter((r) => r.status === "Approved"), [rows, range.from, range.to])

  const sum = (fn: (r: GenericDailyClosing) => number) => inRange.reduce((s, r) => s + fn(r), 0)
  const sales = sum((r) => r.totalSales)
  const expenses = sum((r) => r.totalExpenses)
  const difference = sum((r) => r.cashDifference)

  const sections: SectionDef[] = useMemo(() => {
    const s = (fn: (r: GenericDailyClosing) => number) => inRange.reduce((t, r) => t + fn(r), 0)
    const latest = inRange.length > 0 ? inRange[inRange.length - 1] : null
    const avg = (fn: (r: GenericDailyClosing) => number) => (inRange.length > 0 ? s(fn) / inRange.length : 0)
    return [
      {
        title: "Financial summary", color: "bg-blue-600",
        rows: [
          { label: "Total sales / income", value: s((r) => r.totalSales), money: true },
          { label: "Total expenses", value: s((r) => r.totalExpenses), money: true },
          { label: "Purchases paid", value: s((r) => r.totalPurchasesPaid), money: true },
          { label: "Net profit / loss", value: s((r) => r.totalSales) - s((r) => r.totalExpenses), money: true },
          { label: "Owed by customers (latest closing)", value: latest?.customerDebtTotal ?? 0, money: true },
          { label: "Owed to suppliers (latest closing)", value: latest?.supplierDebtTotal ?? 0, money: true },
        ],
      },
      {
        title: "Cash summary", color: "bg-emerald-600",
        rows: [
          { label: "Total cash in", value: s((r) => r.totalCashIn), money: true },
          { label: "Total cash out", value: s((r) => r.totalCashOut), money: true },
          { label: "Customer payments", value: s((r) => r.totalCustomerPayments), money: true },
          { label: "Supplier payments", value: s((r) => r.totalSupplierPayments), money: true },
          { label: "Average opening cash", value: avg((r) => r.openingCash), money: true },
        ],
      },
      {
        title: "Cash reconciliation", color: "bg-indigo-600",
        rows: [
          { label: "Average expected cash", value: avg((r) => r.expectedCash), money: true },
          { label: "Average cash counted", value: avg((r) => r.actualCashCounted), money: true },
          { label: "Total cash difference", value: s((r) => r.cashDifference), money: true },
          { label: "Credit sales", value: s((r) => r.creditSales), money: true },
        ],
      },
      {
        title: "Stock & closings", color: "bg-amber-600",
        rows: [
          { label: "Stock adjustments", value: s((r) => r.inventoryAdjustmentsCount) },
          { label: "Approved closings in period", value: inRange.length },
        ],
      },
    ]
  }, [inRange])

  const show = (r: SectionDef["rows"][number]) => (r.money ? fmt(r.value) : r.value.toLocaleString())

  return (
    <GenericReportShell
      title="Closing by category"
      description="Period totals from approved daily closings, grouped into financial categories."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      summary={<>
        <KpiTile label="Sales / income" value={fmt(sales)} tone="good" />
        <KpiTile label="Expenses" value={fmt(expenses)} tone="bad" />
        <KpiTile label="Net profit / loss" value={fmt(sales - expenses)} tone={sales - expenses < 0 ? "bad" : "good"} />
        <KpiTile label="Approved closings" value={String(inRange.length)} hint={difference !== 0 ? `Cash difference ${fmt(difference)}` : "Every count balanced"} />
      </>}
      pdf={() => ({
        title: "Closing by category",
        filename: "closing-by-category",
        recordLabel: "lines",
        columns: [{ header: "Category" }, { header: "Item" }, { header: "Value", align: "right" }],
        rows: sections.flatMap((s) => s.rows.map((r) => [s.title, r.label, show(r)])),
      })}
      mobileCards={false}
    >
      {inRange.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-slate-500">No approved closings in this period.</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {sections.map((s) => (
            <section key={s.title} className="rounded-xl border border-slate-200 overflow-hidden bg-white">
              <h2 className={`${s.color} text-white px-4 py-2.5 font-semibold text-sm`}>{s.title}</h2>
              <table className="w-full text-sm">
                <tbody>
                  {s.rows.map((r) => (
                    <tr key={r.label} className="border-b border-slate-100 last:border-0">
                      <th scope="row" className="px-4 py-2.5 text-left font-normal text-slate-600">{r.label}</th>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-slate-900">{show(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}
    </GenericReportShell>
  )
}
