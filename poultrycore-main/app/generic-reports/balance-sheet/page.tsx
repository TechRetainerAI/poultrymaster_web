"use client"

// Balance sheet, as of today (migration 680): what the business has, what it
// owes, and what is left for the owners. Each line comes from the same
// function as its own report, so the figures agree with those pages. The
// owners' share is then worked out separately from what the records say funded
// the business (owner money, profit to date, balances brought in), and any
// difference between the two is shown, not hidden.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { CheckCircle2, AlertTriangle, ChevronRight } from "lucide-react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, type Finding } from "@/components/generic/reports/report-parts"
import { fmtDate } from "@/components/generic/report-shell"
import { getBalanceSheet, type GenericBalanceLine, type GenericBalanceSheet } from "@/lib/api/generic-reports"
import { useFmt } from "@/lib/currency"

type PdfRow = { section: string; line: string; amount: number | null }

function Section({ title, lines, total, totalLabel, fmt, tone }: {
  title: string; lines: GenericBalanceLine[]; total: number; totalLabel: string; fmt: (n: number) => string; tone: "assets" | "liabilities" | "equity"
}) {
  const [open, setOpen] = useState<string | null>(null)
  const shown = lines.filter((l) => l.amount !== 0)
  const hidden = lines.length - shown.length
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <h2 className={`rounded-t-xl border-b px-4 py-2.5 text-sm font-semibold ${tone === "assets" ? "bg-emerald-50 text-emerald-900" : tone === "liabilities" ? "bg-amber-50 text-amber-900" : "bg-sky-50 text-sky-900"}`}>{title}</h2>
      <ul className="divide-y divide-slate-100">
        {shown.map((l) => (
          <li key={l.key} className="px-4 py-2.5">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-1.5 text-slate-800">
                {l.detail && l.detail.some((d) => d.amount !== 0) ? (
                  <button type="button" onClick={() => setOpen(open === l.key ? null : l.key)} className="flex items-center gap-1 hover:text-emerald-700" aria-expanded={open === l.key}>
                    <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open === l.key ? "rotate-90" : ""}`} aria-hidden />{l.label}
                  </button>
                ) : l.label}
                {l.href && <Link href={l.href} className="text-xs text-emerald-700 hover:underline print:hidden">open</Link>}
              </span>
              <span className={`tabular-nums font-medium ${l.amount < 0 ? "text-rose-700" : "text-slate-900"}`}>{fmt(l.amount)}</span>
            </div>
            {open === l.key && l.detail && (
              <ul className="mt-1.5 space-y-1 pl-5">
                {l.detail.filter((d) => d.amount !== 0).map((d, i) => (
                  <li key={i} className="flex justify-between text-xs text-slate-600"><span>{d.label}</span><span className="tabular-nums">{fmt(d.amount)}</span></li>
                ))}
              </ul>
            )}
          </li>
        ))}
        {shown.length === 0 && <li className="px-4 py-2.5 text-sm text-slate-500">Nothing recorded.</li>}
      </ul>
      <div className="flex justify-between rounded-b-xl border-t bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-900">
        <span>{totalLabel}</span><span className="tabular-nums">{fmt(total)}</span>
      </div>
      {hidden > 0 && <p className="px-4 pb-2 pt-1 text-[11px] text-slate-400">{hidden} {hidden === 1 ? "line is" : "lines are"} zero and not shown.</p>}
    </section>
  )
}

export default function BalanceSheetPage() {
  const fmt = useFmt()
  const [data, setData] = useState<GenericBalanceSheet | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    getBalanceSheet()
      .then((r) => { if (alive) setData(r) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const pdfRows = useMemo<PdfRow[]>(() => {
    if (!data) return []
    const sec = (name: string, lines: GenericBalanceLine[]) => lines.filter((l) => l.amount !== 0).map((l) => ({ section: name, line: l.label, amount: l.amount }))
    return [
      ...sec("What the business has", data.assets),
      { section: "What the business has", line: "Total", amount: data.totalAssets },
      ...sec("What the business owes", data.liabilities),
      { section: "What the business owes", line: "Total", amount: data.totalLiabilities },
      { section: "Owners' share", line: "Net assets (has less owes)", amount: data.netAssets },
      ...sec("How it was funded", data.equity),
      { section: "How it was funded", line: "Not explained by the records", amount: data.unexplained },
    ]
  }, [data])
  const pdfCols = useMemo<GridColumn<PdfRow>[]>(() => [
    { key: "section", header: "Section", value: (r) => r.section, format: "text", noSort: true },
    { key: "line", header: "Line", value: (r) => r.line, format: "text", noSort: true, primary: true },
    { key: "amount", header: "Amount", value: (r) => r.amount, format: "money", noSort: true },
  ], [])
  const grid = useReportGrid(pdfCols, pdfRows)

  const unexplained = data?.unexplained ?? 0
  const balanced = Math.abs(unexplained) < 1
  const findings: Finding[] = []
  if (data) {
    const cashLine = data.assets.find((l) => l.key === "cash")
    const negative = (cashLine?.detail ?? []).filter((d) => d.amount < 0)
    if (negative.length) findings.push({ tone: "warn", text: <>{negative.length} cash {negative.length === 1 ? "account is" : "accounts are"} below zero: {negative.map((d) => d.label).join(", ")}.</> })
    if (data.netAssets < 0) findings.push({ tone: "warn", text: <>The business owes more than it has, by {fmt(-data.netAssets)}.</> })
    const party = data.partyOpeningsNotCounted
    if (party && (party.customers !== 0 || party.suppliers !== 0)) findings.push({ tone: "info", text: <>Opening balances typed on customer or supplier records ({party.customers ? `customers ${fmt(party.customers)}` : ""}{party.customers && party.suppliers ? ", " : ""}{party.suppliers ? `suppliers ${fmt(party.suppliers)}` : ""}) are not on the Customer and Supplier balance pages, so they are left out here too. Record them as earlier debts to count them.</> })
    if (!balanced) findings.push({ tone: "info", text: <>A difference usually comes from stock bought and counted as a cost at purchase but still on the shelf, stock counts or write-offs at a different cost, or balances entered without a matching record.</> })
  }

  return (
    <GenericReportShell
      title="Balance sheet"
      description="What the business has, what it owes, and what is left for the owners, as of today."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      filters={<span className="text-xs text-slate-500">As of today{data ? ` (${fmtDate(data.asOf)})` : ""}. Each line matches its own report; click &quot;open&quot; to see it.</span>}
      summary={data ? <>
        <KpiTile label="What the business has" value={fmt(data.totalAssets)} />
        <KpiTile label="What it owes" value={fmt(data.totalLiabilities)} />
        <KpiTile label="Owners' share" value={fmt(data.netAssets)} tone={data.netAssets < 0 ? "bad" : "good"} hint="Has less owes" />
        <KpiTile label="Not explained" value={fmt(unexplained)} tone={balanced ? "good" : "bad"} hint={balanced ? "The books agree" : "See below"} />
      </> : undefined}
      pdf={() => grid.pdf({
        title: `Balance sheet · ${data ? fmtDate(data.asOf) : ""}`, recordLabel: "lines",
        summaryCards: data ? [{ label: "Has", value: fmt(data.totalAssets) }, { label: "Owes", value: fmt(data.totalLiabilities) }, { label: "Owners' share", value: fmt(data.netAssets), accent: data.netAssets < 0 ? "rose" : "green" }] : [],
      })}
      mobileCards={false}
    >
      {data && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="What the business has" lines={data.assets} total={data.totalAssets} totalLabel="Total" fmt={fmt} tone="assets" />
            <div className="space-y-4">
              <Section title="What the business owes" lines={data.liabilities} total={data.totalLiabilities} totalLabel="Total" fmt={fmt} tone="liabilities" />
              <section className="rounded-xl border-2 border-slate-300 bg-white px-4 py-3">
                <div className="flex justify-between text-sm font-semibold text-slate-900">
                  <span>Owners&apos; share (has less owes)</span><span className="tabular-nums">{fmt(data.netAssets)}</span>
                </div>
              </section>
            </div>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div>
              <Section title="How the owners' share was built (from the records)" lines={data.equity} total={data.equityExplained} totalLabel="Explained by the records" fmt={fmt} tone="equity" />
              <div className={`mt-3 flex items-start gap-2 rounded-lg border p-3 text-sm ${balanced ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                {balanced ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                <div>
                  {balanced
                    ? <>Checked: the owners&apos; share above matches what the records say funded the business.</>
                    : <><b>{fmt(unexplained)}</b> of the owners&apos; share is not explained by the records ({fmt(data.netAssets)} has less owes, against {fmt(data.equityExplained)} from owner money, profit and opening balances).</>}
                </div>
              </div>
            </div>
            <Findings items={findings.length ? findings : [{ tone: "good", text: "Nothing to flag." }]} />
          </div>
        </>
      )}
    </GenericReportShell>
  )
}
