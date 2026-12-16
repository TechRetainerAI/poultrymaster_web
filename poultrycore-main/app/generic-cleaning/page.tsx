"use client"

// Cleaning -> Schedule (migration 678): the week at a glance. One column per day with each job's
// time, client, place, services, crew, checklist progress and money; jobs from earlier days that
// were never finished sit on top so nothing is forgotten. Week / day switch, previous / next week.
// A job card opens the job page (start, checklist, extras, finish & bill, payments).

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, ListChecks, Loader2, MapPin, RefreshCw, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { CleaningShell, StatusBadge } from "@/components/generic/cleaning/cleaning-shell"
import { getCleanJobs, type CleanJobCard } from "@/lib/api/generic-cleaning"
import { addDays, crewNames, dayLabel, timeRange, weekStart } from "@/lib/generic/cleaning"
import { companyToday } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

function JobTile({ j, today }: { j: CleanJobCard; today: string }) {
  const late = (j.status === "Booked" || j.status === "InProgress") && j.scheduledDate < today
  return (
    <Link href={`/generic-cleaning/jobs/${j.jobId}`} data-testid="job-tile"
      className={cn("block rounded-md border bg-white p-2 text-xs space-y-1 hover:border-teal-400 hover:shadow-sm transition",
        j.status === "Cancelled" && "opacity-60", late && "border-amber-300")}>
      <div className="flex items-center gap-1">
        <span className="font-semibold text-slate-800">{timeRange(j) || "Any time"}</span>
        <span className="flex-1" />
        <StatusBadge status={j.status} />
      </div>
      <div className="font-medium text-slate-900 truncate">{j.customerName}</div>
      {j.siteName && <div className="flex items-center gap-1 text-slate-500 truncate"><MapPin className="h-3 w-3 shrink-0" />{j.siteName}</div>}
      {j.services && <div className="text-slate-600 line-clamp-2">{j.isReclean ? "Re-clean: " : ""}{j.services}</div>}
      <div className={cn("flex items-center gap-1 truncate", j.crew.length ? "text-slate-500" : "text-rose-600")}>
        <Users className="h-3 w-3 shrink-0" />{j.crew.length ? crewNames(j) : "No crew yet"}
      </div>
      <div className="flex items-center gap-2 text-slate-500">
        {j.tasksTotal > 0 && <span className="flex items-center gap-0.5"><ListChecks className="h-3 w-3" />{j.tasksDone}/{j.tasksTotal}</span>}
        <span className="flex-1" />
        {j.subscriptionId && <span className="rounded bg-violet-50 px-1 text-violet-700">contract</span>}
        <span className="font-medium text-slate-700">{fmtMoney(j.totals.total)}</span>
      </div>
      {j.status === "Completed" && j.totals.balance > 0 && <div className="text-rose-600">Owes {fmtMoney(j.totals.balance)}</div>}
      {late && <div className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3 w-3" /> from {dayLabel(j.scheduledDate)}, not finished</div>}
    </Link>
  )
}

export default function CleaningSchedulePage() {
  const { toast } = useToast()
  const today = companyToday()
  const [mode, setMode] = useState<"week" | "day">("week")
  const [anchor, setAnchor] = useState(today)
  const [jobs, setJobs] = useState<CleanJobCard[] | null>(null)

  const from = mode === "week" ? weekStart(anchor) : anchor
  const to = mode === "week" ? addDays(from, 6) : anchor
  const days = useMemo(() => Array.from({ length: mode === "week" ? 7 : 1 }, (_, i) => addDays(from, i)), [from, mode])

  const load = useCallback(() => {
    setJobs(null)
    getCleanJobs(from, to).then(setJobs).catch((e) => { setJobs([]); toast({ title: "Could not load the schedule", description: e?.message, variant: "destructive" }) })
  }, [from, to, toast])
  useEffect(() => { load() }, [load])

  const earlier = (jobs ?? []).filter((j) => j.scheduledDate < from)
  const inRange = (jobs ?? []).filter((j) => j.scheduledDate >= from)
  const live = inRange.filter((j) => j.status !== "Cancelled")
  const toBill = live.filter((j) => j.status !== "Completed").reduce((s, j) => s + j.totals.total, 0)
  const billed = live.filter((j) => j.status === "Completed").reduce((s, j) => s + j.totals.total, 0)
  const owed = live.filter((j) => j.status === "Completed").reduce((s, j) => s + j.totals.balance, 0)
  const noCrew = live.filter((j) => j.status === "Booked" && j.crew.length === 0).length

  return (
    <CleaningShell title="Cleaning schedule" subtitle="Bookings by day: who goes where, and what is left to finish"
      actions={<Link href="/generic-cleaning/new"><Button id="cl-new" className="bg-teal-600 hover:bg-teal-700"><CalendarPlus className="h-4 w-4" /> New booking</Button></Link>}>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-white p-2">
        <Button size="sm" variant="outline" onClick={() => setAnchor(addDays(anchor, mode === "week" ? -7 : -1))}><ChevronLeft className="h-4 w-4" /></Button>
        <Button size="sm" variant="outline" onClick={() => setAnchor(today)}>Today</Button>
        <Button size="sm" variant="outline" onClick={() => setAnchor(addDays(anchor, mode === "week" ? 7 : 1))}><ChevronRight className="h-4 w-4" /></Button>
        <span className="text-sm font-medium text-slate-700">{mode === "week" ? `${dayLabel(from)} – ${dayLabel(to)}` : dayLabel(from)}</span>
        <span className="flex-1" />
        <div className="flex rounded-md border p-0.5 text-sm">
          {(["week", "day"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={cn("rounded px-3 py-1", mode === m ? "bg-teal-600 text-white" : "text-slate-600")}>{m === "week" ? "Week" : "Day"}</button>
          ))}
        </div>
        <Button size="sm" variant="ghost" onClick={load} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
      </div>

      <div className="grid gap-2 grid-cols-2 md:grid-cols-4">
        {[
          { label: "Jobs", value: String(live.length) },
          { label: "Still to finish", value: fmtMoney(toBill) },
          { label: "Finished and billed", value: fmtMoney(billed) },
          { label: "Owed on finished jobs", value: fmtMoney(owed), warn: owed > 0 },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border bg-white p-3">
            <div className="text-xs text-slate-500">{k.label}</div>
            <div className={cn("text-lg font-semibold", k.warn ? "text-rose-600" : "text-slate-900")}>{k.value}</div>
          </div>
        ))}
      </div>
      {noCrew > 0 && <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{noCrew} booked job(s) have no cleaner yet.</div>}

      {jobs === null ? (
        <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : (
        <>
          {earlier.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <div className="text-sm font-medium text-amber-800">Not finished from earlier days ({earlier.length})</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{earlier.map((j) => <JobTile key={j.jobId} j={j} today={today} />)}</div>
            </div>
          )}
          <div className={cn("grid gap-2", mode === "week" ? "md:grid-cols-7" : "")}>
            {days.map((d) => {
              const list = inRange.filter((j) => j.scheduledDate === d)
              return (
                <div key={d} className={cn("rounded-lg border bg-slate-100/60 p-2 space-y-2 min-h-[6rem]", d === today && "ring-2 ring-teal-400")}>
                  <div className="flex items-center gap-1">
                    <span className={cn("text-xs font-semibold", d === today ? "text-teal-700" : "text-slate-600")}>{dayLabel(d)}</span>
                    <span className="flex-1" />
                    <Link href={`/generic-cleaning/new?date=${d}`} className="text-xs text-teal-700 hover:underline" title="Book on this day">+</Link>
                  </div>
                  {list.length === 0 ? <div className="text-xs text-slate-400">No jobs</div>
                    : <div className={cn(mode === "day" ? "grid gap-2 sm:grid-cols-2 lg:grid-cols-3" : "space-y-2")}>{list.map((j) => <JobTile key={j.jobId} j={j} today={today} />)}</div>}
                </div>
              )
            })}
          </div>
        </>
      )}
    </CleaningShell>
  )
}
