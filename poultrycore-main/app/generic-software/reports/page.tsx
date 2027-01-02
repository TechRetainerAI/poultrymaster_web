"use client"

// Reports of a SaaS / software company (migration 739). Every report has its days, its tables and a
// printed paper; the money reports that Generic already has are linked at the bottom.

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, F, Loading, SoftwareShell, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed } from "@/components/generic/software/lifecycle-bits"
import { usePermissions } from "@/hooks/use-permissions"
import { getSoftwareReport } from "@/lib/api/generic-software-running"
import { useAuthStore } from "@/lib/store/auth-store"
import { printHtml } from "@/lib/generic/car-print"
import { cellText, reportView, type Cell, type ReportTable, type ReportView } from "@/lib/generic/software-reports"
import { SOFTWARE_REPORTS } from "@/lib/generic/software-running"
import { reportHtml } from "@/lib/generic/software-running-print"
import { fmtMoney } from "@/lib/currency"
import { businessPeriodRange, companyToday, fmtBusinessDate, type BusinessPeriod } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const PERIODS: [BusinessPeriod, string][] = [["mtd", "This month"], ["lastMonth", "Last month"], ["last90", "Last 90 days"], ["ytd", "This year"], ["lastYear", "Last year"]]
const MONEY = [["/generic-reports/mrr", "Recurring revenue"], ["/generic-reports/subscription-revenue", "Subscription revenue"], ["/generic-reports/unpaid-customers", "Unpaid customers"], ["/generic-reports/hosting-cost", "Hosting and cloud cost"], ["/generic-reports/break-even", "Break-even"]] as const
const WORDS = { money: fmtMoney, day: (d: string | null | undefined) => fmtBusinessDate(d), month: (d: string) => fmtBusinessDate(d, { month: "long", year: "numeric" }) }

const CellView = ({ c }: { c: Cell }) => (c && typeof c === "object" ? <Link className="text-violet-700 hover:underline" href={c.href}>{c.text}</Link> : <>{cellText(c)}</>)

function Table({ t }: { t: ReportTable }) {
  const right = (i: number) => i > 0 && !t.words?.includes(i)
  return (
    <Card title={t.title}>
      {t.note && <p className="text-xs text-slate-500">{t.note}</p>}
      {t.rows.length === 0 ? <p className="text-sm text-slate-500">{t.empty}</p> : <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="border-b text-left text-xs text-slate-500">{t.head.map((h, i) => <th key={i} className={cn("whitespace-nowrap py-2 pr-4 font-medium", right(i) && "text-right")}>{h}</th>)}</tr></thead>
        <tbody className="divide-y">{t.rows.map((r, k) => <tr key={k}>{r.map((c, i) => <td key={i} className={cn("py-2 pr-4 align-top", right(i) ? "whitespace-nowrap text-right tabular-nums" : "min-w-[110px] break-words")}><CellView c={c} /></td>)}</tr>)}</tbody>
      </table></div>}
    </Card>
  )
}

function Reports() {
  const rights = useSoftwareRights()
  const { canOpen } = usePermissions()
  const business = useAuthStore((s) => s.activeFarmName) || "Our company"
  const router = useRouter(), params = useSearchParams()
  const mine = SOFTWARE_REPORTS.filter((r) => rights[r.right]), wanted = params.get("show")
  const report = mine.find((r) => r.key === wanted) ?? mine[0]
  const [range, setRange] = useState(() => businessPeriodRange("mtd", companyToday()))
  const [view, setView] = useState<{ of: string; v: ReportView } | null>(null)
  const [failed, setFailed] = useState("")
  const latest = useRef("")
  const key = rights.ready ? report?.key : undefined, of = `${key} ${range.from} ${range.to}`, wrong = !range.from || !range.to || range.to < range.from
  const load = useCallback(async () => {
    if (!key || wrong) return
    latest.current = of
    setFailed("")
    try {
      const [data, cost] = await Promise.all([getSoftwareReport(key, range.from, range.to), key === "products" && rights.seeCosts ? getSoftwareReport("hosting", range.from, range.to).catch(() => null) : null])
      // Another report or other days were chosen meanwhile: that answer counts, not this one.
      if (latest.current === of) setView({ of, v: reportView(key, data, WORDS, cost) })
    } catch (e: any) { if (latest.current === of) setFailed(e?.message ?? "Could not load the report") }
  }, [key, wrong, range.from, range.to, of, rights.seeCosts])
  useEffect(() => { load() }, [load])
  const shown = view?.of === of ? view.v : null, money = MONEY.filter(([href]) => canOpen(href))
  const period = `${fmtBusinessDate(range.from)} to ${fmtBusinessDate(range.to)}`
  if (!rights.ready) return <Loading />
  if (!report) return <Card><p className="text-sm text-slate-600">You may not see any of these reports.</p></Card>
  return (
    <>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Report">{mine.map((r) => <button key={r.key} aria-pressed={r.key === key} onClick={() => router.replace(`/generic-software/reports?show=${r.key}`)} className={cn("rounded-md border px-3 py-1.5 text-sm", r.key === key ? "border-violet-600 bg-violet-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50")}>{r.label}</button>)}</div>
      <Card title={report.label} actions={<Button id="rp-print" size="sm" variant="outline" disabled={!shown} onClick={() => shown && printHtml(reportHtml(`${report.label} report`, period, shown, business, fmtBusinessDate(companyToday())))}><Printer className="h-4 w-4" /> Print</Button>}>
        <p className="text-sm text-slate-600">{report.hint}.</p>
        <div className="flex flex-wrap items-end gap-2">
          <F label="From" className="w-40"><Input id="rp-from" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></F><F label="To" className="w-40"><Input id="rp-to" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></F>
          {PERIODS.map(([p, l]) => { const r = businessPeriodRange(p, companyToday()), on = r.from === range.from && r.to === range.to; return <Button key={p} size="sm" variant={on ? "secondary" : "ghost"} aria-pressed={on} onClick={() => setRange(r)}>{l}</Button> })}
        </div>
        {wrong && <p className="text-sm text-rose-700">Choose a first and a last day, in that order.</p>}
        {shown && <dl id="rp-facts" className="grid grid-cols-2 gap-3 sm:grid-cols-4">{shown.facts.map(([k, v]) => <div key={k} className="rounded-md border bg-slate-50 px-3 py-2"><dt className="text-xs text-slate-500">{k}</dt><dd className="break-words text-lg font-semibold tabular-nums text-slate-900">{v}</dd></div>)}</dl>}
      </Card>
      {failed ? <Failed message={failed} onRetry={load} /> : wrong ? null : !shown ? <Loading /> : shown.tables.map((t) => <Table key={t.title} t={t} />)}
      {money.length > 0 && <Card title="Money reports"><div className="flex flex-wrap gap-2">{money.map(([href, l]) => <Button key={href} variant="outline" size="sm" asChild><Link href={href}>{l}</Link></Button>)}</div></Card>}
    </>
  )
}

export default function SoftwareReportsPage() {
  return <SoftwareShell title="Software reports" subtitle="Support, customers, sales, tasks and costs."><Suspense fallback={<Loading />}><Reports /></Suspense></SoftwareShell>
}
