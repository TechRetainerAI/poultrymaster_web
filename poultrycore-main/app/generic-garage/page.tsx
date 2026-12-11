"use client"

// Garage -> Job board (migration 616): every vehicle in the workshop, one column per stage
// (Checked in -> Diagnosing -> Waiting for approval -> In repair -> Waiting for parts ->
// Quality check -> Ready), so the front desk sees the bottlenecks at a glance. A card shows the
// plate, the vehicle, the customer, days in the workshop, the mechanic, late / extra-work flags
// and the money. Search by plate, customer or job number; "List" also shows closed jobs.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { AlertTriangle, Bike, Car, ClipboardPlus, Loader2, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useGarageConfirm } from "@/components/generic/garage/garage-confirm"
import { GarageShell, StageBadge, useGarageSettings } from "@/components/generic/garage/garage-shell"
import { getGarageJobs, moveGarageJob, type GarageJobCard, type JobStatus } from "@/lib/api/generic-garage"
import { OPEN_STAGES, daysSince, isLate, nextStages, stageOf, vehicleTitle } from "@/lib/generic/garage"
import { fmtMoney } from "@/lib/currency"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

function JobTile({ j, today, onDrag }: { j: GarageJobCard; today: string; onDrag: (j: GarageJobCard | null) => void }) {
  const Icon = j.vehicleType === "Motorbike" ? Bike : Car
  const days = daysSince(j.checkinDate, today)
  return (
    <Link href={`/generic-garage/jobs/${j.jobId}`} data-testid="job-tile" data-job={j.jobId}
      draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(j.jobId)); e.dataTransfer.effectAllowed = "move"; onDrag(j) }}
      onDragEnd={() => onDrag(null)}
      className="block cursor-grab active:cursor-grabbing rounded-md border bg-white p-2.5 text-sm shadow-sm hover:border-teal-400 hover:shadow transition">
      <div className="flex items-center gap-1.5">
        <Icon className="h-4 w-4 text-slate-500 shrink-0" />
        <span className="font-semibold text-slate-900 truncate">{j.plateNumber}</span>
        <span className="ml-auto text-[11px] text-slate-400">{j.jobNumber}</span>
      </div>
      <div className="text-xs text-slate-600 truncate">{vehicleTitle(j)}</div>
      <div className="text-xs text-slate-500 truncate">{j.customerName}{j.customerPhone ? ` · ${j.customerPhone}` : ""}</div>
      <div className="mt-1 text-xs text-slate-700 line-clamp-2">{j.complaint}</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
        <span className={cn("rounded px-1.5 py-0.5", days >= 7 ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600")}>
          {days === 0 ? "In today" : `${days} day${days === 1 ? "" : "s"} in`}
        </span>
        {isLate(j, today) && <span className="rounded bg-rose-600 px-1.5 py-0.5 text-white">Late</span>}
        {j.extrasPending && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">Extra work to approve</span>}
        {j.isComeback && <span className="rounded bg-fuchsia-100 px-1.5 py-0.5 text-fuchsia-800">{j.isWarranty ? "Warranty" : "Comeback"}</span>}
        {j.billed && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-800">Billed</span>}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-xs">
        <span className="text-slate-500 truncate">{j.leadStaffName || "No mechanic yet"}</span>
        <span className="font-medium text-slate-800">{fmtMoney(j.totals.total)}</span>
      </div>
      {j.totals.balance > 0 && j.billed && <div className="text-right text-[11px] text-rose-600">Owes {fmtMoney(j.totals.balance)}</div>}
    </Link>
  )
}

export default function GarageBoardPage() {
  const { toast } = useToast()
  const [ask, confirmCard] = useGarageConfirm()
  const [jobs, setJobs] = useState<GarageJobCard[] | null>(null)
  const [q, setQ] = useState("")
  const [view, setView] = useState<"board" | "list">("board")
  const [showClosed, setShowClosed] = useState(false)
  const today = companyToday()
  const settings = useGarageSettings()
  // Drag and drop: a card may only be dropped on a stage the job can move to (same rules as the server).
  const [dragging, setDraggingState] = useState<GarageJobCard | null>(null)
  // The ref is read by the drop handlers: state set in dragstart is not rendered yet when the first dragover arrives.
  const dragRef = useRef<GarageJobCard | null>(null)
  const setDragging = (j: GarageJobCard | null) => { dragRef.current = j; setDraggingState(j) }
  const [over, setOver] = useState<JobStatus | null>(null)
  const allowedFor = (j: GarageJobCard) => nextStages(j.status, settings?.requireApproval ?? true, j.billed)
  const dropOn = async (j: GarageJobCard, to: JobStatus) => {
    setDragging(null); setOver(null)
    if (j.status === to) return
    if (!allowedFor(j).includes(to)) {
      const can = allowedFor(j).filter((s) => s !== "Cancelled").map((s) => stageOf(s).label)
      toast({ title: `${stageOf(j.status).label} cannot go straight to ${stageOf(to).label}`,
        description: can.length ? `From here it can go to: ${can.join(", ")}.` : "Open the job card to finish it (bill, payment, deliver).", variant: "destructive" })
      return
    }
    if (to === "InRepair" && j.status === "AwaitingApproval"
        && !(await ask({ tone: "success", title: "Did the customer approve the estimate?", confirmLabel: "Yes, start the repair", cancelLabel: "Not yet",
          message: <>{j.plateNumber} ({j.jobNumber}) moves to <b>In repair</b>. The estimate is recorded as approved, with today's date and your name.</>,
          facts: [{ label: "Customer", value: j.customerName ?? "—" }, { label: "Estimate", value: fmtMoney(j.totals.total) }] }))) return
    try {
      await moveGarageJob(j.jobId, to, null)
      toast({ title: `${j.plateNumber} moved to ${stageOf(to).label}` })
      load()
    } catch (e: any) {
      toast({ title: "Could not move the job", description: e?.message, variant: "destructive" })
    }
  }

  const load = useCallback(() => {
    getGarageJobs(false).then(setJobs)
      .catch((e) => { setJobs([]); toast({ title: "Could not load the job cards", description: e?.message, variant: "destructive" }) })
  }, [toast])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/[\s-]/g, "")
    return (jobs ?? []).filter((j) => !s || [j.plateNumber, j.jobNumber, j.customerName, j.customerPhone, j.make, j.model]
      .some((x) => (x ?? "").toLowerCase().replace(/[\s-]/g, "").includes(s)))
  }, [jobs, q])
  const open = shown.filter((j) => j.status !== "Delivered" && j.status !== "Cancelled")
  const listed = showClosed ? shown : open

  const late = open.filter((j) => isLate(j, today)).length
  const ready = open.filter((j) => j.status === "Ready").length
  const waiting = open.filter((j) => j.status === "AwaitingApproval" || j.extrasPending).length

  return (
    <GarageShell title="Job board" subtitle="Every vehicle in the workshop, by stage"
      actions={<>
        <Button variant="outline" size="sm" onClick={load} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
        <Button asChild size="sm" className="bg-teal-600 hover:bg-teal-700">
          <Link href="/generic-garage/new"><ClipboardPlus className="h-4 w-4" /> Check in a vehicle</Link>
        </Button>
      </>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ["In the workshop", open.length, "text-slate-900"],
          ["Waiting for the customer", waiting, "text-amber-700"],
          ["Ready for pickup", ready, "text-emerald-700"],
          ["Past promised date", late, late ? "text-rose-700" : "text-slate-900"],
        ].map(([l, n, c]) => (
          <div key={l as string} className="rounded-lg border bg-white px-3 py-2">
            <div className="text-xs text-slate-500">{l}</div>
            <div className={cn("text-xl font-semibold", c as string)}>{n as number}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input id="garage-search" className="pl-8" placeholder="Plate, customer, phone or job number" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex rounded-md border bg-white p-0.5 text-sm">
          {(["board", "list"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)}
              className={cn("rounded px-3 py-1", view === v ? "bg-teal-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
              {v === "board" ? "Board" : "List"}
            </button>
          ))}
        </div>
        {view === "list" && (
          <label className="flex items-center gap-1.5 text-sm text-slate-600">
            <input type="checkbox" className="accent-teal-600" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show delivered & cancelled
          </label>
        )}
      </div>

      {jobs === null ? (
        <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : view === "board" ? (
        open.length === 0 ? (
          <div className="rounded-lg border border-dashed bg-white p-8 text-center text-sm text-slate-500">
            {q ? "No open job matches your search." : "No vehicle in the workshop. Use “Check in a vehicle” when one arrives."}
          </div>
        ) : (
          <>
          <p className="text-xs text-slate-500">
            Drag a card to its next stage (the stages it can go to light up), or tap it to open the job card with all its buttons.
            On a phone, open the card and use the buttons.
          </p>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {OPEN_STAGES.map((s) => {
              const col = open.filter((j) => j.status === s.value)
              const ok = dragging ? (dragging.status === s.value || allowedFor(dragging).includes(s.value)) : true
              const okFor = (d: GarageJobCard) => d.status === s.value || allowedFor(d).includes(s.value)
              return (
                <div key={s.value} data-stage={s.value}
                  onDragOver={(e) => { const d = dragRef.current; if (d) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (okFor(d) && over !== s.value) setOver(s.value) } }}
                  onDragLeave={() => setOver((o) => (o === s.value ? null : o))}
                  onDrop={(e) => { e.preventDefault(); const d = dragRef.current; if (d) dropOn(d, s.value) }}
                  className={cn("w-64 shrink-0 rounded-lg bg-slate-100 p-2 space-y-2 transition",
                    dragging && !ok && "opacity-40",
                    dragging && ok && dragging.status !== s.value && "ring-2 ring-teal-300",
                    over === s.value && dragging?.status !== s.value && "bg-teal-50 ring-teal-500")}>
                  <div className="flex items-center gap-2 px-1">
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", s.tone)}>{s.label}</span>
                    <span className="ml-auto text-xs text-slate-500">{col.length}</span>
                  </div>
                  <div className="px-1 text-[11px] text-slate-400">{s.hint}</div>
                  {col.map((j) => <JobTile key={j.jobId} j={j} today={today} onDrag={setDragging} />)}
                </div>
              )
            })}
          </div>
          </>
        )
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr><th className="p-2">Job</th><th className="p-2">Vehicle</th><th className="p-2">Customer</th><th className="p-2">Stage</th>
                <th className="p-2">In</th><th className="p-2">Mechanic</th><th className="p-2 text-right">Total</th><th className="p-2 text-right">Owes</th></tr>
            </thead>
            <tbody>
              {listed.map((j) => (
                <tr key={j.jobId} className="border-t hover:bg-slate-50">
                  <td className="p-2"><Link className="font-medium text-teal-700 hover:underline" href={`/generic-garage/jobs/${j.jobId}`}>{j.jobNumber}</Link>
                    {isLate(j, today) && <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-rose-600" />}</td>
                  <td className="p-2"><div className="font-medium">{j.plateNumber}</div><div className="text-xs text-slate-500">{vehicleTitle(j)}</div></td>
                  <td className="p-2">{j.customerName}<div className="text-xs text-slate-500">{j.customerPhone}</div></td>
                  <td className="p-2"><StageBadge status={j.status} /></td>
                  <td className="p-2 whitespace-nowrap">{fmtBusinessDate(j.checkinDate)}</td>
                  <td className="p-2">{j.leadStaffName ?? ""}</td>
                  <td className="p-2 text-right">{fmtMoney(j.totals.total)}</td>
                  <td className={cn("p-2 text-right", j.totals.balance > 0 && j.billed ? "text-rose-600" : "text-slate-400")}>
                    {j.billed ? fmtMoney(j.totals.balance) : "—"}</td>
                </tr>
              ))}
              {listed.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-500">No job cards.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    {confirmCard}
    </GarageShell>
  )
}
