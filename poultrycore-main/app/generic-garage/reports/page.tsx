"use client"

// Garage -> Garage reports (migration 616), for a chosen period:
//   Summary     vehicles in / out, still in the workshop, average days in, billed, profit,
//               comebacks, money owed on bills.
//   Workshop    open jobs per stage (where the bottleneck is).
//   Mechanics   labour value per mechanic on billed jobs, and commission (staff commission %).
//   Jobs        profit per billed job: income (no tax) - parts cost - outside work.
//   Comebacks   vehicles that came back, with the first job and its mechanic.
//   Owed        billed jobs with a balance (any date).
//   Service due vehicles whose next service is due within 30 days or overdue (call them).

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { Card, F, GarageShell } from "@/components/generic/garage/garage-shell"
import { getGarageReports, type GarageReports } from "@/lib/api/generic-garage"
import { OPEN_STAGES } from "@/lib/generic/garage"
import { fmtMoney } from "@/lib/currency"
import { companyMonthStart, companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const TABS = ["Mechanics", "Jobs", "Comebacks", "Owed", "Service due"] as const

export default function GarageReportsPage() {
  const { toast } = useToast()
  const [from, setFrom] = useState(companyMonthStart())
  const [to, setTo] = useState(companyToday())
  const [r, setR] = useState<GarageReports | null>(null)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<(typeof TABS)[number]>("Mechanics")

  const load = useCallback(() => {
    setBusy(true)
    getGarageReports(from, to).then(setR)
      .catch((e) => toast({ title: "Could not load the reports", description: e?.message, variant: "destructive" }))
      .finally(() => setBusy(false))
  }, [from, to, toast])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const s = r?.summary
  const th = "p-2 text-left text-xs font-medium text-slate-500"
  const jobLink = (id: number, n: string) => <Link className="text-teal-700 hover:underline" href={`/generic-garage/jobs/${id}`}>{n}</Link>

  return (
    <GarageShell title="Garage reports" subtitle="How the workshop is doing">
      <div className="flex flex-wrap items-end gap-2">
        <F label="From"><Input id="rep-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></F>
        <F label="To"><Input id="rep-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></F>
        <Button id="rep-run" onClick={load} disabled={busy} className="bg-teal-600 hover:bg-teal-700">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Show</Button>
      </div>

      {!r ? <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          {[
            ["Checked in", s!.checkedIn], ["Delivered", s!.delivered], ["In workshop now", s!.open],
            ["Average days in", s!.avgDays ?? "—"], ["Billed", fmtMoney(s!.billed)], ["Profit", fmtMoney(s!.profit)],
            ["Comebacks", s!.comebacks], ["Owed on bills", fmtMoney(s!.owed)],
          ].map(([l, v]) => (
            <div key={l as string} className="rounded-lg border bg-white px-3 py-2">
              <div className="text-xs text-slate-500">{l}</div><div className="text-lg font-semibold text-slate-900" data-testid={`sum-${l}`}>{v as any}</div>
            </div>
          ))}
        </div>

        <Card title="In the workshop now, by stage">
          <div className="flex flex-wrap gap-2">
            {OPEN_STAGES.map((st) => (
              <div key={st.value} className={cn("rounded-md px-3 py-1.5 text-sm", st.tone)}>{st.label}: <b>{r.byStatus[st.value] ?? 0}</b></div>
            ))}
          </div>
        </Card>

        <div className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1">
          {TABS.map((t) => (
            <button key={t} onClick={() => setTab(t)} className={cn("whitespace-nowrap rounded-md px-3 py-1.5 text-sm", tab === t ? "bg-teal-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
              {t}{t === "Service due" && r.serviceDue.length ? ` (${r.serviceDue.length})` : ""}{t === "Owed" && r.balances.length ? ` (${r.balances.length})` : ""}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto rounded-lg border bg-white">
          {tab === "Mechanics" && (
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr><th className={th}>Mechanic</th><th className={th}>Jobs</th><th className={th}>Tasks</th><th className={cn(th, "text-right")}>Labour billed</th><th className={cn(th, "text-right")}>Commission %</th><th className={cn(th, "text-right")}>Commission</th></tr></thead>
              <tbody>{r.mechanics.map((m) => <tr key={m.staffId} className="border-t"><td className="p-2">{m.name}</td><td className="p-2">{m.jobs}</td><td className="p-2">{m.tasks}</td>
                <td className="p-2 text-right">{fmtMoney(m.labour)}</td><td className="p-2 text-right">{m.commissionRate}</td><td className="p-2 text-right font-medium">{fmtMoney(m.commission)}</td></tr>)}
                {r.mechanics.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-slate-500">No billed labour with a mechanic in this period.</td></tr>}</tbody>
            </table>
          )}
          {tab === "Jobs" && (
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr><th className={th}>Job</th><th className={th}>Billed</th><th className={th}>Vehicle</th><th className={th}>Customer</th><th className={cn(th, "text-right")}>Income</th><th className={cn(th, "text-right")}>Parts cost</th><th className={cn(th, "text-right")}>Outside work</th><th className={cn(th, "text-right")}>Profit</th></tr></thead>
              <tbody>{r.jobs.map((j) => <tr key={j.jobId} className="border-t"><td className="p-2">{jobLink(j.jobId, j.jobNumber)}{j.isWarranty ? " (warranty)" : ""}</td><td className="p-2 whitespace-nowrap">{fmtBusinessDate(j.billedDate)}</td>
                <td className="p-2">{j.plateNumber}</td><td className="p-2">{j.customerName}</td><td className="p-2 text-right">{fmtMoney(j.revenue)}</td><td className="p-2 text-right">{fmtMoney(j.partsCost)}</td>
                <td className="p-2 text-right">{fmtMoney(j.outsideCost)}</td><td className={cn("p-2 text-right font-medium", j.profit < 0 && "text-rose-600")}>{fmtMoney(j.profit)}</td></tr>)}
                {r.jobs.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-slate-500">No job billed in this period.</td></tr>}</tbody>
            </table>
          )}
          {tab === "Comebacks" && (
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr><th className={th}>Job</th><th className={th}>Came back</th><th className={th}>Vehicle</th><th className={th}>First job</th><th className={th}>Mechanic then</th><th className={th}>Complaint</th></tr></thead>
              <tbody>{r.comebacks.map((c) => <tr key={c.jobId} className="border-t"><td className="p-2">{jobLink(c.jobId, c.jobNumber)}{c.isWarranty ? " (warranty)" : ""}</td>
                <td className="p-2 whitespace-nowrap">{fmtBusinessDate(c.checkinDate)}</td><td className="p-2">{c.plateNumber}</td>
                <td className="p-2">{jobLink(c.originalJobId, c.originalJobNumber)} {c.originalDelivered ? `(out ${fmtBusinessDate(c.originalDelivered)})` : ""}</td>
                <td className="p-2">{c.mechanic ?? "—"}</td><td className="p-2">{c.complaint}</td></tr>)}
                {r.comebacks.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-slate-500">No comebacks in this period.</td></tr>}</tbody>
            </table>
          )}
          {tab === "Owed" && (
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr><th className={th}>Job</th><th className={th}>Customer</th><th className={th}>Vehicle</th><th className={th}>Delivered</th><th className={cn(th, "text-right")}>Bill</th><th className={cn(th, "text-right")}>Owed</th></tr></thead>
              <tbody>{r.balances.map((b) => <tr key={b.jobId} className="border-t"><td className="p-2">{jobLink(b.jobId, b.jobNumber)}</td><td className="p-2">{b.customerName}<div className="text-xs text-slate-500">{b.customerPhone}</div></td>
                <td className="p-2">{b.plateNumber}</td><td className="p-2">{b.deliveredDate ? fmtBusinessDate(b.deliveredDate) : "Still here"}</td>
                <td className="p-2 text-right">{fmtMoney(b.total)}</td><td className="p-2 text-right font-medium text-rose-600">{fmtMoney(b.balance)}</td></tr>)}
                {r.balances.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-slate-500">Nothing owed on garage bills.</td></tr>}</tbody>
            </table>
          )}
          {tab === "Service due" && (
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr><th className={th}>Vehicle</th><th className={th}>Owner</th><th className={th}>Due</th><th className={th}>Due at</th><th className={th}>Last job</th></tr></thead>
              <tbody>{r.serviceDue.map((d) => <tr key={d.vehicleId} className="border-t"><td className="p-2 font-medium">{d.plateNumber}<div className="text-xs font-normal text-slate-500">{[d.make, d.model].filter(Boolean).join(" ")}</div></td>
                <td className="p-2">{d.customerName}<div className="text-xs text-slate-500">{d.customerPhone}</div></td>
                <td className={cn("p-2 whitespace-nowrap", d.overdue && "text-rose-600 font-medium")}>{fmtBusinessDate(d.dueDate)}{d.overdue ? " (overdue)" : ""}</td>
                <td className="p-2">{d.dueMileage ? `${d.dueMileage.toLocaleString()} km` : "—"}{d.lastMileage != null ? <div className="text-xs text-slate-500">last seen {d.lastMileage.toLocaleString()} km</div> : null}</td>
                <td className="p-2">{d.lastJobNumber}</td></tr>)}
                {r.serviceDue.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-slate-500">No service due in the next 30 days. (Set “Next service after” in Garage settings to fill this list.)</td></tr>}</tbody>
            </table>
          )}
        </div>
      </>}
    </GarageShell>
  )
}
