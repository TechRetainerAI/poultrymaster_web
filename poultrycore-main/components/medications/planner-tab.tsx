"use client"

// Vaccination Planner: the Flock Lifecycle schedule (templates, age-based
// steps, repeats, assignments to batches or flocks), shown as vaccination
// work. Nothing is scheduled here that is not on the lifecycle plan, and
// planning never touches stock: only "Record" -- an actual administration --
// does. Plans are the farm's own (or the national schedule it chose to add);
// the software does not prescribe one.

import { useMemo, useState } from "react"
import Link from "next/link"
import { CalendarDays, ChevronLeft, ChevronRight, List, Search, Syringe } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { formatAgeDays } from "@/lib/poultry/lifecycle"
import { downloadCsv } from "@/lib/utils/download-csv"
import { planTone, setMilestoneItem, type MedicineStockRow, type VaccinationHistoryRow, type VaccinationPlanRow } from "@/lib/api/medications"
import { Empty, Pill, fmtQ, td, th } from "./bits"

const ORDER: Record<string, number> = { Overdue: 0, Due: 1, Upcoming: 2, Scheduled: 3, Completed: 4, Skipped: 5 }

export function PlannerTab({
  plan, history, stock, today, canCreate, canEdit, onRecord, onChanged, onBuy,
}: {
  plan: VaccinationPlanRow[]
  history: VaccinationHistoryRow[]
  stock: MedicineStockRow[]
  today: string
  canCreate: boolean
  canEdit: boolean
  onRecord: (row: VaccinationPlanRow) => void
  onChanged: () => void
  onBuy: (itemId: number) => void
}) {
  const { toast } = useToast()
  const [view, setView] = useState<"list" | "calendar">("list")
  const [status, setStatus] = useState("open")
  const [batch, setBatch] = useState("all")
  const [search, setSearch] = useState("")
  const [month, setMonth] = useState(() => today.slice(0, 7))

  const batches = useMemo(() => {
    const m = new Map<string, string>()
    plan.forEach((p) => { if (p.batchid) m.set(String(p.batchid), p.batchcode ?? `Batch ${p.batchid}`) })
    return [...m.entries()]
  }, [plan])
  const vaccines = stock.filter((s) => s.isadministrable && s.isactive)

  const s = search.trim().toLowerCase()
  const rows = plan
    .filter((p) =>
      (status === "all" || (status === "open" ? ["Overdue", "Due", "Upcoming", "Scheduled"].includes(p.status) : p.status === status))
      && (batch === "all" || String(p.batchid) === batch)
      && (!s || [p.title, p.flockname, p.templatename, p.planneditemname].some((x) => (x ?? "").toLowerCase().includes(s))))
    .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || a.duedate.localeCompare(b.duedate))

  async function pickItem(row: VaccinationPlanRow, v: string) {
    try {
      await setMilestoneItem(row.milestoneid, v === "none" ? null : Number(v))
      toast({ title: "Planned product saved", description: `Every flock on "${row.templatename}" uses it for "${row.title}".` })
      onChanged()
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    }
  }

  if (plan.length === 0 && history.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <Empty title="No vaccination schedule yet"
          body="Schedules are kept on Vaccination & Farm Activity Schedules: make a plan (or add the national schedule there), set each step's age, then assign it to a batch or flock. The dates appear here automatically, worked out from each flock's placement date and age."
          action={<Button asChild size="sm"><Link href="/poultry-lifecycle?tab=plans">Create vaccination schedule</Link></Button>} />
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        <div className="flex rounded-md border border-slate-200 p-0.5 text-xs">
          <button onClick={() => setView("list")} className={cn("flex items-center gap-1 rounded px-2.5 py-1", view === "list" ? "bg-slate-900 text-white" : "text-slate-600")}><List className="h-3.5 w-3.5" />List</button>
          <button onClick={() => setView("calendar")} className={cn("flex items-center gap-1 rounded px-2.5 py-1", view === "calendar" ? "bg-slate-900 text-white" : "text-slate-600")}><CalendarDays className="h-3.5 w-3.5" />Calendar</button>
        </div>
        <div className="relative min-w-[10rem] flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="h-9 pl-8" placeholder="Search vaccine, flock or plan" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="h-9 w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="open">Still to do</SelectItem>
            {["Overdue", "Due", "Upcoming", "Scheduled", "Completed", "Skipped"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
            <SelectItem value="all">Everything</SelectItem>
          </SelectContent>
        </Select>
        <Select value={batch} onValueChange={setBatch}>
          <SelectTrigger className="h-9 w-36"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All batches</SelectItem>{batches.map(([id, n]) => <SelectItem key={id} value={id}>{n}</SelectItem>)}</SelectContent>
        </Select>
        <Button asChild variant="outline" size="sm" className="h-9"><Link href="/poultry-lifecycle?tab=assignments">Plans & assignments</Link></Button>
        <Button variant="outline" size="sm" className="h-9" onClick={() => downloadCsv(`vaccination-schedule-${today}.csv`,
          ["Due", "Flock", "Batch", "Age", "Vaccination", "Plan", "Planned product", "Status", "Recorded as"],
          rows.map((r) => [r.duedate, r.flockname, r.batchcode, formatAgeDays(r.agedays), r.title, r.templatename, r.planneditemname, r.status, r.administrationno]))}>Export</Button>
      </div>

      {view === "list" ? (
        rows.length === 0 ? <Empty title="Nothing to show" body={status === "open" ? "No vaccinations are due or coming up for open flocks." : undefined} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50"><tr>
                <th className={th}>Due</th><th className={th}>Flock</th><th className={th}>Vaccination</th><th className={th}>Planned product</th><th className={th}>Status</th><th className={th} />
              </tr></thead>
              <tbody>
                {rows.map((r) => {
                  const item = vaccines.find((v) => v.itemid === r.planneditemid)
                  const short = item && item.usable <= 0
                  return (
                    <tr key={`${r.flockid}-${r.milestoneid}-${r.occurrence}`} className="border-t border-slate-100 hover:bg-slate-50/60">
                      <td className={td}>
                        <div className="tabular-nums">{r.duedate}</div>
                        <div className="text-xs text-slate-500">
                          {r.daysuntildue < 0 ? `${-r.daysuntildue} day${r.daysuntildue === -1 ? "" : "s"} late` : r.daysuntildue === 0 ? "today" : `in ${r.daysuntildue} day${r.daysuntildue === 1 ? "" : "s"}`}
                          {r.isestimated && " · start date estimated"}
                        </div>
                      </td>
                      <td className={td}><Link href={`/flocks/${r.flockid}`} className="font-medium hover:underline">{r.flockname}</Link><div className="text-xs text-slate-500">{r.batchcode ?? ""} · age {formatAgeDays(r.agedays)}</div></td>
                      <td className={td}><div>{r.title}</div><div className="text-xs text-slate-500">{r.templatename}{r.occurrence > 0 ? ` · repeat ${r.occurrence}` : ""}</div></td>
                      <td className={td}>
                        {canEdit ? (
                          <Select value={r.planneditemid ? String(r.planneditemid) : "none"} onValueChange={(v) => pickItem(r, v)}>
                            <SelectTrigger className="h-8 w-48 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">Not set</SelectItem>
                              {vaccines.map((v) => <SelectItem key={v.itemid} value={String(v.itemid)}>{v.itemname}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        ) : (r.planneditemname ?? <span className="text-slate-400">Not set</span>)}
                        {r.planneditemid != null && r.planneditemavailable != null && (
                          <div className={cn("mt-0.5 text-xs", short ? "text-rose-600" : "text-slate-500")}>
                            {short ? "None usable in stock" : `${fmtQ(r.planneditemavailable)} ${r.planneditemunit ?? ""} usable`}
                            {short && <> · <button type="button" className="underline" onClick={() => onBuy(r.planneditemid!)}>Buy</button></>}
                          </div>
                        )}
                      </td>
                      <td className={td}>
                        <Pill tone={planTone(r.status)}>{r.status}</Pill>
                        {r.administrationno && <div className="mt-0.5 text-xs text-slate-500">as {r.administrationno}</div>}
                        {r.status === "Skipped" && r.note && <div className="mt-0.5 text-xs text-slate-500">{r.note}</div>}
                      </td>
                      <td className={`${td} text-right`}>
                        {canCreate && (r.status === "Due" || r.status === "Overdue" || r.status === "Upcoming") && (
                          <Button size="sm" className="h-8" onClick={() => onRecord(r)}><Syringe className="mr-1 h-3.5 w-3.5" />Record</Button>
                        )}
                        {r.status === "Scheduled" && <span className="text-xs text-slate-400">opens {r.visiblefrom}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <MonthCalendar month={month} setMonth={setMonth} today={today} rows={rows} history={status === "all" || status === "Completed" ? history : []} />
      )}
    </div>
  )
}

function MonthCalendar({ month, setMonth, today, rows, history }: {
  month: string; setMonth: (m: string) => void; today: string
  rows: VaccinationPlanRow[]; history: VaccinationHistoryRow[]
}) {
  const [y, m] = month.split("-").map(Number)
  const first = new Date(Date.UTC(y, m - 1, 1))
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const lead = (first.getUTCDay() + 6) % 7 // Monday first
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)]
  const shift = (d: number) => { const t = new Date(Date.UTC(y, m - 1 + d, 1)); setMonth(t.toISOString().slice(0, 7)) }
  const byDay = new Map<string, { label: string; tone: ReturnType<typeof planTone> }[]>()
  rows.forEach((r) => { const k = r.duedate; byDay.set(k, [...(byDay.get(k) ?? []), { label: `${r.flockname}: ${r.title}`, tone: planTone(r.status) }]) })
  history.forEach((h) => { if (h.status !== "Completed") return; const k = h.administereddate ?? h.duedate; byDay.set(k, [...(byDay.get(k) ?? []), { label: `${h.flockname}: ${h.title}`, tone: "ok" }]) })

  return (
    <div className="p-3">
      <div className="mb-2 flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
        <div className="font-medium">{first.toLocaleString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })}</div>
        <Button variant="ghost" size="sm" onClick={() => shift(1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 text-xs">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="bg-slate-50 px-1 py-1 text-center font-medium text-slate-500">{d}</div>)}
        {cells.map((d, i) => (
          <div key={i} className={cn("min-h-[5.5rem] bg-white p-1", d === today && "ring-2 ring-inset ring-violet-400")}>
            {d && <div className="mb-0.5 text-[11px] text-slate-400">{Number(d.slice(8))}</div>}
            {d && (byDay.get(d) ?? []).slice(0, 3).map((e, j) => <div key={j} className="mb-0.5"><Pill tone={e.tone} className="max-w-full truncate">{e.label}</Pill></div>)}
            {d && (byDay.get(d)?.length ?? 0) > 3 && <div className="text-[11px] text-slate-500">+{(byDay.get(d)!.length - 3)} more</div>}
          </div>
        ))}
      </div>
    </div>
  )
}
