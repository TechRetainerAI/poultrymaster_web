"use client"

// Cleaning -> Cleaning reports (migration 678), for a chosen period:
//   Summary   jobs booked / done / cancelled, still open, overdue, billed, revenue (no tax), supplies
//             used, value covered by contracts, re-cleans, money owed on finished jobs (any date).
//   Crew      jobs done per cleaner, jobs led, value of their jobs, re-cleans of their jobs.
//   Services  what sold: jobs and value per service (covered visits counted apart).
//   Jobs      every finished job: revenue - supplies = margin, and what is still owed.
//   Owed      finished jobs with a balance (any date): who to call.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { Card, CleaningShell, F } from "@/components/generic/cleaning/cleaning-shell"
import { getCleanReports, type CleanReports } from "@/lib/api/generic-cleaning"
import { fmtMoney } from "@/lib/currency"
import { companyMonthStart, companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const TABS = ["Crew", "Services", "Jobs", "Owed"] as const

export default function CleaningReportsPage() {
  const { toast } = useToast()
  const [from, setFrom] = useState(companyMonthStart())
  const [to, setTo] = useState(companyToday())
  const [r, setR] = useState<CleanReports | null>(null)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<(typeof TABS)[number]>("Crew")

  const load = useCallback(() => {
    setBusy(true)
    getCleanReports(from, to).then(setR)
      .catch((e) => toast({ title: "Could not load the reports", description: e?.message, variant: "destructive" }))
      .finally(() => setBusy(false))
  }, [from, to, toast])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const s = r?.summary
  const th = "p-2 text-left text-xs font-medium text-slate-500"
  const thr = "p-2 text-right text-xs font-medium text-slate-500"
  const jobLink = (id: number, n: string) => <Link className="text-teal-700 hover:underline" href={`/generic-cleaning/jobs/${id}`}>{n}</Link>

  return (
    <CleaningShell title="Cleaning reports" subtitle="How the cleaning business is doing">
      <div className="flex flex-wrap items-end gap-2">
        <F label="From"><Input id="crep-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></F>
        <F label="To"><Input id="crep-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></F>
        <Button id="crep-run" onClick={load} disabled={busy} className="bg-teal-600 hover:bg-teal-700">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Show</Button>
      </div>

      {!r || !s ? <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {([
            ["Booked", s.booked], ["Done", s.completed], ["Cancelled", s.cancelled], ["Still open", s.open],
            ["Overdue", s.overdue, s.overdue > 0], ["Re-cleans", s.recleans, s.recleans > 0],
            ["Billed", fmtMoney(s.billed)], ["Revenue (no tax)", fmtMoney(s.revenue)], ["Supplies used", fmtMoney(s.supplies)],
            ["Margin", fmtMoney(s.revenue - s.supplies)], ["Paid by contracts", fmtMoney(s.covered)], ["Owed now", fmtMoney(s.owed), s.owed > 0],
          ] as [string, string | number, boolean?][]).map(([label, value, warn]) => (
            <div key={label} className="rounded-lg border bg-white p-3">
              <div className="text-xs text-slate-500">{label}</div>
              <div className={cn("text-lg font-semibold", warn ? "text-rose-600" : "text-slate-900")}>{value}</div>
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-500">Margin here is revenue less cleaning supplies. Wages, transport and other costs are in Profit & Loss.</p>

        <div className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1">
          {TABS.map((x) => (
            <button key={x} onClick={() => setTab(x)} className={cn("rounded-md px-3 py-1.5 text-sm", tab === x ? "bg-teal-600 text-white" : "text-slate-600 hover:bg-slate-100")}>{x}</button>
          ))}
        </div>

        <Card>
          <div className="overflow-x-auto">
            {tab === "Crew" && (r.crew.length === 0 ? <p className="text-sm text-slate-500">No finished jobs in this period.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b"><th className={th}>Cleaner</th><th className={thr}>Jobs</th><th className={thr}>Led</th><th className={thr}>Value of jobs</th><th className={thr}>Re-cleans</th></tr></thead>
                <tbody>{r.crew.map((c) => (
                  <tr key={c.staffId} className="border-b last:border-0"><td className="p-2">{c.name}</td><td className="p-2 text-right">{c.jobs}</td><td className="p-2 text-right">{c.led}</td>
                    <td className="p-2 text-right">{fmtMoney(c.value)}</td><td className={cn("p-2 text-right", c.recleans > 0 && "text-rose-600")}>{c.recleans}</td></tr>
                ))}</tbody>
              </table>
            ))}
            {tab === "Services" && (r.services.length === 0 ? <p className="text-sm text-slate-500">No finished jobs in this period.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b"><th className={th}>Service</th><th className={thr}>Jobs</th><th className={thr}>Charged</th><th className={thr}>Covered visits</th></tr></thead>
                <tbody>{r.services.map((x) => (
                  <tr key={x.description} className="border-b last:border-0"><td className="p-2">{x.description}</td><td className="p-2 text-right">{x.jobs}</td>
                    <td className="p-2 text-right">{fmtMoney(x.value)}</td><td className="p-2 text-right">{x.covered}</td></tr>
                ))}</tbody>
              </table>
            ))}
            {tab === "Jobs" && (r.jobs.length === 0 ? <p className="text-sm text-slate-500">No finished jobs in this period.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b"><th className={th}>Job</th><th className={th}>Date</th><th className={th}>Client</th><th className={th}>Place</th>
                  <th className={thr}>Revenue</th><th className={thr}>Supplies</th><th className={thr}>Margin</th><th className={thr}>Owed</th></tr></thead>
                <tbody>{r.jobs.map((j) => (
                  <tr key={j.jobId} className="border-b last:border-0">
                    <td className="p-2">{jobLink(j.jobId, j.jobNumber)}{j.isReclean && <span className="ml-1 text-xs text-fuchsia-700">re-clean</span>}</td>
                    <td className="p-2">{fmtBusinessDate(j.billedDate)}</td><td className="p-2">{j.customerName}</td><td className="p-2">{j.siteName ?? "—"}</td>
                    <td className="p-2 text-right">{fmtMoney(j.revenue)}</td><td className="p-2 text-right">{fmtMoney(j.supplies)}</td>
                    <td className="p-2 text-right font-medium">{fmtMoney(j.margin)}</td><td className={cn("p-2 text-right", j.balance > 0 && "text-rose-600")}>{fmtMoney(j.balance)}</td>
                  </tr>
                ))}</tbody>
              </table>
            ))}
            {tab === "Owed" && (r.balances.length === 0 ? <p className="text-sm text-slate-500">Nobody owes on a finished job.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b"><th className={th}>Job</th><th className={th}>Client</th><th className={th}>Phone</th><th className={th}>Billed on</th><th className={thr}>Bill</th><th className={thr}>Owed</th></tr></thead>
                <tbody>{r.balances.map((b) => (
                  <tr key={b.jobId} className="border-b last:border-0"><td className="p-2">{jobLink(b.jobId, b.jobNumber)}</td><td className="p-2">{b.customerName}</td>
                    <td className="p-2">{b.customerPhone ? <a className="text-teal-700" href={`tel:${b.customerPhone}`}>{b.customerPhone}</a> : "—"}</td>
                    <td className="p-2">{fmtBusinessDate(b.billedDate)}</td><td className="p-2 text-right">{fmtMoney(b.total)}</td>
                    <td className="p-2 text-right font-medium text-rose-600">{fmtMoney(b.balance)}</td></tr>
                ))}</tbody>
              </table>
            ))}
          </div>
        </Card>
      </>}
    </CleaningShell>
  )
}
