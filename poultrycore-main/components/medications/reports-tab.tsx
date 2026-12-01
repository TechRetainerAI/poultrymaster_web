"use client"

// Flock Health & Medicine Report (/poultry-health-report). Every figure comes from recorded transactions:
//  - Purchased  = medicine purchases in the period (what was bought);
//  - Consumed   = medication lines on flock records (what birds were given, at
//                 the cost of the lots drawn) -- this is what each flock and
//                 batch is charged with;
//  - Written off = lots disposed of through Stock Movements;
//  - Stock value = what is left, at lot cost.
// Recognised P&L expense depends on the farm's existing setting: expensed when
// bought, or when used. This page never adds an expense of its own.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Loader2, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useFmt } from "@/lib/currency"
import { downloadCsv } from "@/lib/utils/download-csv"
import { printReport } from "@/lib/utils/print-report"
import { useAuthStore } from "@/lib/store/auth-store"
import {
  getCostByFlock, getCostSummary, getFlockTimeline, getUnallocated, listFlockOptions,
  type CostByFlockRow, type CostSummaryRow, type FlockOption, type TimelineRow, type UnallocatedRow,
  type VaccinationHistoryRow, type VaccinationPlanRow, type WithdrawalRow,
} from "@/lib/api/medications"
import { Empty, Panel, Pill, fmtQ, td, th } from "./bits"

export type ReportSection = "cost" | "vaccination" | "withdrawal" | "unallocated" | "timeline"
type Section = ReportSection

export function ReportsTab({
  from, to, onRange, today, plan, history, withdrawal, initialSection, initialFlockId,
}: {
  from: string
  to: string
  onRange: (from: string, to: string) => void
  today: string
  plan: VaccinationPlanRow[]
  history: VaccinationHistoryRow[]
  withdrawal: WithdrawalRow[]
  initialSection?: Section
  initialFlockId?: number | null
}) {
  const fmt = useFmt()
  const farmName = useAuthStore((s) => s.activeFarmName) ?? "Farm"
  const [section, setSection] = useState<Section>(initialSection ?? "cost")
  const [byFlock, setByFlock] = useState<CostByFlockRow[] | null>(null)
  const [summary, setSummary] = useState<CostSummaryRow[] | null>(null)
  const [unalloc, setUnalloc] = useState<UnallocatedRow[] | null>(null)
  const [flocks, setFlocks] = useState<FlockOption[]>([])
  const [flockId, setFlockId] = useState<number | null>(initialFlockId ?? null)
  const [timeline, setTimeline] = useState<TimelineRow[] | null>(null)
  const [costView, setCostView] = useState<"batch" | "flock">("batch")

  useEffect(() => { if (initialSection) setSection(initialSection) }, [initialSection])
  useEffect(() => { if (initialFlockId) setFlockId(initialFlockId) }, [initialFlockId])

  useEffect(() => {
    if (section !== "cost" && section !== "unallocated") return
    let live = true
    setByFlock(null); setSummary(null); setUnalloc(null)
    Promise.all([getCostByFlock(from, to), getCostSummary(from, to), getUnallocated(from, to)])
      .then(([a, b, c]) => { if (live) { setByFlock(a); setSummary(b); setUnalloc(c) } })
      .catch(() => { if (live) { setByFlock([]); setSummary([]); setUnalloc([]) } })
    return () => { live = false }
  }, [section, from, to])

  useEffect(() => {
    if (section !== "timeline") return
    listFlockOptions(today).then(setFlocks).catch(() => {})
  }, [section, today])

  useEffect(() => {
    if (section !== "timeline" || !flockId) { setTimeline(null); return }
    let live = true
    setTimeline(null)
    getFlockTimeline(flockId, from, to).then((r) => { if (live) setTimeline(r) }).catch(() => { if (live) setTimeline([]) })
    return () => { live = false }
  }, [section, flockId, from, to])

  const batchRows = useMemo(() => {
    const m = new Map<string, { batch: string; flocks: Set<number>; prelay: number; laying: number; notlaying: number; vacc: number; treat: number; other: number; direct: number; shared: number; total: number }>()
    ;(byFlock ?? []).forEach((r) => {
      const k = r.batchname ?? "No batch"
      const e = m.get(k) ?? { batch: k, flocks: new Set<number>(), prelay: 0, laying: 0, notlaying: 0, vacc: 0, treat: 0, other: 0, direct: 0, shared: 0, total: 0 }
      e.flocks.add(r.flockid)
      if (r.stage === "Pre-lay") e.prelay += r.totalcost; else if (r.stage === "Laying") e.laying += r.totalcost; else e.notlaying += r.totalcost
      e.vacc += r.vaccinationcost ?? 0; e.treat += r.treatmentcost ?? 0; e.other += r.othercost ?? 0
      e.direct += r.directcost ?? 0; e.shared += r.sharedcost ?? 0; e.total += r.totalcost
      m.set(k, e)
    })
    return [...m.values()]
  }, [byFlock])

  const totals = useMemo(() => (summary ?? []).reduce((a, r) => ({
    purchased: a.purchased + r.purchasedvalue, consumed: a.consumed + r.consumedvalue,
    disposed: a.disposed + r.disposedvalue, stock: a.stock + r.stockvalue, recognised: a.recognised + r.recognisedonconsumption,
  }), { purchased: 0, consumed: 0, disposed: 0, stock: 0, recognised: 0 }), [summary])

  const unallocTotal = (unalloc ?? []).filter((u) => !u.islotdisposal).reduce((a, u) => a + u.value, 0)

  const vaccRows = useMemo(() => {
    const done = history.filter((h) => (h.administereddate ?? h.duedate) >= from && (h.administereddate ?? h.duedate) <= to)
    const open = plan.filter((p) => p.duedate >= from && p.duedate <= to && p.status !== "Completed" && p.status !== "Skipped")
    return [
      ...done.map((h) => ({ date: h.administereddate ?? h.duedate, flock: h.flockname, title: h.title, status: h.status, ref: h.administrationno ?? "", note: h.note ?? "" })),
      ...open.map((p) => ({ date: p.duedate, flock: p.flockname, title: p.title, status: p.status, ref: "", note: "" })),
    ].sort((a, b) => b.date.localeCompare(a.date))
  }, [plan, history, from, to])

  function exportAndPrint(kind: "csv" | "print") {
    let title = "", headers: string[] = [], rows: (string | number | null)[][] = [], cards: { label: string; value: string }[] = []
    if (section === "cost") {
      title = costView === "batch" ? "Medication cost by batch" : "Medication cost by flock"
      cards = [
        { label: "Purchased", value: fmt(totals.purchased) }, { label: "Consumed by flocks", value: fmt(totals.consumed) },
        { label: "Written off", value: fmt(totals.disposed) }, { label: "Still in stock", value: fmt(totals.stock) },
      ]
      if (costView === "batch") {
        headers = ["Batch", "Flocks", "Vaccination", "Treatment", "Vitamins/other", "Pre-lay", "Laying", "Not laying yet", "Direct", "Shared", "Total"]
        rows = batchRows.map((b) => [b.batch, b.flocks.size, b.vacc, b.treat, b.other, b.prelay, b.laying, b.notlaying, b.direct, b.shared, b.total])
      } else {
        headers = ["Batch", "Flock", "Stage", "Vaccination", "Treatment", "Vitamins/other", "Direct", "Shared", "Total"]
        rows = (byFlock ?? []).map((r) => [r.batchname, r.flockname, r.stage, r.vaccinationcost, r.treatmentcost, r.othercost, r.directcost, r.sharedcost, r.totalcost])
      }
    } else if (section === "vaccination") {
      title = "Vaccination record"
      headers = ["Date", "Flock", "Vaccination", "Status", "Recorded as", "Note"]
      rows = vaccRows.map((v) => [v.date, v.flock, v.title, v.status, v.ref, v.note])
    } else if (section === "withdrawal") {
      title = "Withdrawal restrictions"
      headers = ["Flock", "Product", "Applies to", "Last dose", "Days", "Until", "Source"]
      rows = withdrawal.map((w) => [w.flockname, w.itemname, w.kind, w.lastdosedate, w.withdrawaldays, w.withdrawaluntil, w.source])
    } else if (section === "unallocated") {
      title = "Medicine not charged to a flock"
      headers = ["Date", "Movement", "Product", "Reason", "Note", "Quantity", "Value"]
      rows = (unalloc ?? []).map((u) => [u.effectivedate, u.movementno, u.itemname, u.reason, u.note, u.quantity, u.value])
    } else {
      const f = flocks.find((x) => x.flockid === flockId)
      title = `Health timeline${f ? ` — ${f.flockname}` : ""}`
      headers = ["Date", "Event", "What", "Detail", "Cost"]
      rows = (timeline ?? []).map((t) => [t.eventdate, t.kind, t.title, t.detail, t.cost])
    }
    if (kind === "csv") downloadCsv(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${from}-${to}.csv`, headers, rows)
    else printReport({ hotelName: farmName, title, dateRange: { from, to }, summaryCards: cards, headers, rows: rows.map((r) => r.map((c) => (typeof c === "number" ? Math.round(c * 100) / 100 : c))) })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <Select value={section} onValueChange={(v) => setSection(v as Section)}>
          <SelectTrigger className="h-9 w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="cost">Medication cost</SelectItem>
            <SelectItem value="vaccination">Vaccination record</SelectItem>
            <SelectItem value="withdrawal">Withdrawal restrictions</SelectItem>
            <SelectItem value="unallocated">Not charged to a flock</SelectItem>
            <SelectItem value="timeline">Flock health timeline</SelectItem>
          </SelectContent>
        </Select>
        {section !== "withdrawal" && <>
          <Input type="date" className="h-9 w-36" value={from} onChange={(e) => onRange(e.target.value, to)} aria-label="From" />
          <Input type="date" className="h-9 w-36" value={to} onChange={(e) => onRange(from, e.target.value)} aria-label="To" />
        </>}
        {section === "cost" && (
          <div className="flex rounded-md border border-slate-200 p-0.5 text-xs">
            {(["batch", "flock"] as const).map((v) => <button key={v} onClick={() => setCostView(v)} className={`rounded px-2.5 py-1 ${costView === v ? "bg-slate-900 text-white" : "text-slate-600"}`}>By {v}</button>)}
          </div>
        )}
        {section === "timeline" && (
          <Select value={flockId ? String(flockId) : ""} onValueChange={(v) => setFlockId(Number(v))}>
            <SelectTrigger className="h-9 w-56"><SelectValue placeholder="Choose a flock" /></SelectTrigger>
            <SelectContent>{flocks.map((f) => <SelectItem key={f.flockid} value={String(f.flockid)}>{f.flockname}{f.batchname ? ` · ${f.batchname}` : ""}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" className="h-9" onClick={() => exportAndPrint("csv")}>Export</Button>
          <Button variant="outline" size="sm" className="h-9" onClick={() => exportAndPrint("print")}><Printer className="mr-1 h-4 w-4" />Print</Button>
        </div>
      </div>

      {section === "cost" && (
        !summary || !byFlock ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" /> : <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            {[
              ["Purchased", totals.purchased, "Medicine bought in the period"],
              ["Consumed by flocks", totals.consumed, "Given to birds, at the cost of the lots used"],
              ["Written off", totals.disposed, "Expired, damaged or lost lots"],
              ["Still in stock", totals.stock, "What is left, at lot cost (today)"],
              ["Expensed on use", totals.recognised, "Part of consumed that reached the P&L when used. Stock expensed when bought is already in the P&L."],
            ].map(([l, v, h]) => (
              <div key={l as string} className="rounded-lg border border-slate-200 bg-white px-3 py-2" title={h as string}>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">{l}</div>
                <div className="font-semibold tabular-nums">{fmt(v as number)}</div>
                <div className="text-[11px] text-slate-400">{h}</div>
              </div>
            ))}
          </div>
          <Panel title={costView === "batch" ? "Cost by batch" : "Cost by flock"} right={<span className="text-xs text-slate-500">Pre-lay = before the flock&apos;s first egg</span>}>
            {byFlock.length === 0 ? <Empty title="No medicine given to flocks in this period" /> : (
              <div className="overflow-x-auto">
                {costView === "batch" ? (
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50"><tr>
                      <th className={th}>Batch</th><th className={`${th} text-right`}>Vaccination</th><th className={`${th} text-right`}>Treatment</th><th className={`${th} text-right`}>Vitamins/other</th>
                      <th className={`${th} text-right`}>Pre-lay</th><th className={`${th} text-right`}>Laying</th><th className={`${th} text-right`}>Shared</th><th className={`${th} text-right`}>Total</th>
                    </tr></thead>
                    <tbody>{batchRows.map((b) => (
                      <tr key={b.batch} className="border-t border-slate-100">
                        <td className={td}>{b.batch}<div className="text-xs text-slate-500">{b.flocks.size} flock{b.flocks.size === 1 ? "" : "s"}</div></td>
                        <td className={`${td} text-right tabular-nums`}>{fmt(b.vacc)}</td><td className={`${td} text-right tabular-nums`}>{fmt(b.treat)}</td><td className={`${td} text-right tabular-nums`}>{fmt(b.other)}</td>
                        <td className={`${td} text-right tabular-nums`}>{fmt(b.prelay)}</td><td className={`${td} text-right tabular-nums`}>{fmt(b.laying)}{b.notlaying > 0 && <div className="text-[11px] text-slate-500">+{fmt(b.notlaying)} not laying yet</div>}</td>
                        <td className={`${td} text-right tabular-nums`}>{fmt(b.shared)}</td><td className={`${td} text-right font-medium tabular-nums`}>{fmt(b.total)}</td>
                      </tr>))}</tbody>
                  </table>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50"><tr>
                      <th className={th}>Flock</th><th className={th}>Stage</th><th className={`${th} text-right`}>Vaccination</th><th className={`${th} text-right`}>Treatment</th>
                      <th className={`${th} text-right`}>Vitamins/other</th><th className={`${th} text-right`}>Shared</th><th className={`${th} text-right`}>Total</th>
                    </tr></thead>
                    <tbody>{byFlock.map((r, i) => (
                      <tr key={i} className="border-t border-slate-100">
                        <td className={td}><Link className="hover:underline" href={`/flocks/${r.flockid}`}>{r.flockname}</Link><div className="text-xs text-slate-500">{r.batchname ?? "No batch"}</div></td>
                        <td className={td}>{r.stage}</td>
                        <td className={`${td} text-right tabular-nums`}>{fmt(r.vaccinationcost ?? 0)}</td><td className={`${td} text-right tabular-nums`}>{fmt(r.treatmentcost ?? 0)}</td>
                        <td className={`${td} text-right tabular-nums`}>{fmt(r.othercost ?? 0)}</td><td className={`${td} text-right tabular-nums`}>{fmt(r.sharedcost ?? 0)}</td>
                        <td className={`${td} text-right font-medium tabular-nums`}>{fmt(r.totalcost)}</td>
                      </tr>))}</tbody>
                  </table>
                )}
              </div>
            )}
            <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">
              Every amount is a recorded medication line on a flock&apos;s day, at the cost of the lots it drew. &quot;Shared&quot; came from one administration split over several flocks.
              Medicine with no flock (Stock Movements decreases) is listed under &quot;Not charged to a flock&quot; and is never spread over flocks.
            </p>
          </Panel>
          {summary.length > 0 && (
            <Panel title="By product">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50"><tr><th className={th}>Product</th><th className={`${th} text-right`}>Purchased</th><th className={`${th} text-right`}>Consumed</th><th className={`${th} text-right`}>Written off</th><th className={`${th} text-right`}>In stock</th></tr></thead>
                  <tbody>{summary.map((r) => (
                    <tr key={r.itemid} className="border-t border-slate-100">
                      <td className={td}>{r.itemname}<div className="text-xs text-slate-500">{r.category}</div></td>
                      <td className={`${td} text-right tabular-nums`}>{fmt(r.purchasedvalue)}</td><td className={`${td} text-right tabular-nums`}>{fmt(r.consumedvalue)}</td>
                      <td className={`${td} text-right tabular-nums`}>{fmt(r.disposedvalue)}</td><td className={`${td} text-right tabular-nums`}>{fmt(r.stockvalue)}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}

      {section === "vaccination" && (
        <Panel title="Vaccination record" right={<span className="text-xs text-slate-500">A recorded vaccination is not proof of immunity.</span>}>
          {vaccRows.length === 0 ? <Empty title="No vaccinations planned or recorded in this period" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr><th className={th}>Date</th><th className={th}>Flock</th><th className={th}>Vaccination</th><th className={th}>Status</th><th className={th}>Recorded as</th></tr></thead>
                <tbody>{vaccRows.map((v, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className={`${td} tabular-nums`}>{v.date}</td><td className={td}>{v.flock}</td><td className={td}>{v.title}{v.note && <div className="text-xs text-slate-500">{v.note}</div>}</td>
                    <td className={td}><Pill tone={v.status === "Completed" ? "ok" : v.status === "Overdue" ? "bad" : v.status === "Due" ? "warn" : "muted"}>{v.status}</Pill></td>
                    <td className={td}>{v.ref || "–"}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {section === "withdrawal" && <WithdrawalPanel rows={withdrawal} />}

      {section === "unallocated" && (
        <Panel title="Medicine not charged to a flock" right={<span className="text-xs text-slate-500">Uncharged use: {fmt(unallocTotal)}</span>}>
          {!unalloc ? <Loader2 className="mx-auto my-4 h-5 w-5 animate-spin text-slate-400" /> : unalloc.length === 0 ? <Empty title="None in this period" body="All medicine that left stock went to a flock." /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr><th className={th}>Date</th><th className={th}>Movement</th><th className={th}>Product</th><th className={th}>Reason</th><th className={`${th} text-right`}>Quantity</th><th className={`${th} text-right`}>Value</th></tr></thead>
                <tbody>{unalloc.map((u) => (
                  <tr key={u.movementid} className="border-t border-slate-100">
                    <td className={`${td} tabular-nums`}>{u.effectivedate}</td><td className={td}>{u.movementno}</td><td className={td}>{u.itemname}</td>
                    <td className={td}>{u.islotdisposal ? "Written off" : u.reason}{u.note && <div className="text-xs text-slate-500">{u.note}</div>}</td>
                    <td className={`${td} text-right tabular-nums`}>{fmtQ(u.quantity)}</td><td className={`${td} text-right tabular-nums`}>{fmt(u.value)}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
          <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">Kept unallocated on purpose: without a recorded flock, the cost is not guessed onto birds.</p>
        </Panel>
      )}

      {section === "timeline" && (
        <Panel title="Flock health timeline">
          {!flockId ? <Empty title="Choose a flock" body="Health records, administrations, other medicine on its records, vaccination tasks and mortality, newest first." />
            : !timeline ? <Loader2 className="mx-auto my-4 h-5 w-5 animate-spin text-slate-400" />
            : timeline.length === 0 ? <Empty title="Nothing recorded for this flock in the period" /> : (
              <ol className="divide-y divide-slate-100">
                {timeline.map((t, i) => (
                  <li key={i} className="flex gap-3 px-4 py-2 text-sm">
                    <div className="w-24 shrink-0 tabular-nums text-slate-500">{t.eventdate}</div>
                    <div className="min-w-0 flex-1">
                      <div><Pill tone={t.kind === "Mortality" ? "bad" : t.kind.startsWith("Vaccination") ? "info" : t.kind === "Health record" ? "warn" : "muted"}>{t.kind}</Pill> <span className="ml-1 font-medium">{t.title}</span></div>
                      {t.detail && <div className="text-xs text-slate-500">{t.detail}</div>}
                    </div>
                    {t.cost != null && <div className="tabular-nums text-slate-600">{fmt(t.cost)}</div>}
                  </li>
                ))}
              </ol>
            )}
          <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">Events are listed side by side; the timeline does not claim one caused another.</p>
        </Panel>
      )}
    </div>
  )
}

export function WithdrawalPanel({ rows, compact }: { rows: WithdrawalRow[]; compact?: boolean }) {
  const active = rows.filter((r) => r.kind !== "Not verified")
  const unknown = rows.filter((r) => r.kind === "Not verified")
  return (
    <Panel title="Withdrawal restrictions" right={<span className="text-xs text-slate-500">From recorded doses and the product&apos;s verified figures</span>}>
      {rows.length === 0 ? <Empty title="No active restrictions" body="No recorded dose has a withdrawal period running today." /> : (
        <div className="divide-y divide-slate-100 text-sm">
          {active.map((w, i) => (
            <div key={`a${i}`} className="flex flex-wrap items-center gap-2 px-4 py-2">
              <Pill tone="bad">{w.kind}</Pill>
              <Link className="font-medium hover:underline" href={`/flocks/${w.flockid}`}>{w.flockname}</Link>
              <span className="text-slate-600">{w.itemname}: last dose {w.lastdosedate}, {w.withdrawaldays} days → until <b>{w.withdrawaluntil}</b></span>
              {!compact && <span className="text-xs text-slate-400">{w.source}</span>}
            </div>
          ))}
          {unknown.slice(0, compact ? 5 : unknown.length).map((w, i) => (
            <div key={`u${i}`} className="flex flex-wrap items-center gap-2 px-4 py-2">
              <Pill tone="warn">Not verified</Pill>
              <Link className="font-medium hover:underline" href={`/flocks/${w.flockid}`}>{w.flockname}</Link>
              <span className="text-slate-600">{w.itemname} given {w.lastdosedate}. No withdrawal period is recorded for it — check the label or your vet before selling eggs or birds.</span>
            </div>
          ))}
          {compact && unknown.length > 5 && <div className="px-4 py-2 text-xs text-slate-500">+{unknown.length - 5} more not verified</div>}
        </div>
      )}
    </Panel>
  )
}
