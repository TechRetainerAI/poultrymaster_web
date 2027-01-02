"use client"

// Team reports page (760): the task reports of the last days, newest first.

import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronDown, ClipboardCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { NativeSelect } from "@/components/generic/garage/garage-shell"
import { fmtMoment } from "@/components/generic/software/software-shell"
import { ReportChips, TaskReportCard } from "@/components/generic/work/task-report"
import { useTeamWork } from "@/components/generic/work/team-bits"
import { OpenTask } from "@/components/generic/work/open-task"
import { PersonLink } from "@/components/generic/work/team-reports"
import { useTaskRights } from "@/components/generic/software/work-bits"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { Bones, Chip, Empty, Face, Faces, Panel } from "@/components/generic/work/work-ui"
import { getTaskReports } from "@/lib/api/generic-tasks"
import type { TeamTaskReport } from "@/lib/generic/task-report"

const stateOf = (r: TeamTaskReport) => !r.latest ? <Chip>Earlier report</Chip> : r.approval === "Rejected" ? <Chip>Rejected</Chip> : r.stage === "Done" ? <Chip tone="emerald">Done</Chip>
  : r.stage === "Review" || r.stage === "Testing" ? <Chip tone="violet">To check</Chip> : <Chip tone="amber">Back at work</Chip>

export function TaskReports() {
  const { leadsTeam } = useGenericModules()
  const { team, load: loadTeam } = useTeamWork(leadsTeam)
  const rights = useTaskRights()
  const [list, setList] = useState<TeamTaskReport[] | null>(null)
  const [problem, setProblem] = useState("")
  const [days, setDays] = useState("30")
  const [who, setWho] = useState("")
  const [software, setSoftware] = useState("")
  const [open, setOpen] = useState<TeamTaskReport | null>(null)
  const load = useCallback(async () => { try { setList(await getTaskReports(Number(days))); setProblem("") } catch (e: any) { setProblem(e?.message ?? "Could not load the reports.") } }, [days])
  useEffect(() => { void load() }, [load])
  const people = useMemo(() => [...new Map((list ?? []).map((r) => [String(r.staffId), r.by ?? "?"]))].sort((a, b) => a[1].localeCompare(b[1])), [list])
  const products = useMemo(() => [...new Set((list ?? []).flatMap((r) => r.productName ?? []))].sort(), [list])
  const shown = (list ?? []).filter((r) => (!who || String(r.staffId) === who) && (!software || r.productName === software))

  return (
    <div id="task-reports">
      <Panel icon={ClipboardCheck} title="Task reports" hint="What was changed for each task: code, database and app settings."
        actions={<div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {people.length > 1 && <label className="min-w-32 flex-1"><span className="sr-only">Person</span><NativeSelect className="h-10 rounded-xl" value={who} onChange={setWho}><option value="">Everybody</option>{people.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</NativeSelect></label>}
          {products.length > 1 && <label className="min-w-32 flex-1"><span className="sr-only">Software</span><NativeSelect className="h-10 rounded-xl" value={software} onChange={setSoftware}><option value="">All software</option>{products.map((n) => <option key={n}>{n}</option>)}</NativeSelect></label>}
          <label className="min-w-32 flex-1"><span className="sr-only">Period</span><NativeSelect id="reports-days" className="h-10 rounded-xl" value={days} onChange={setDays}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option></NativeSelect></label></div>}>
        {problem ? <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-rose-700">{problem} <Button size="sm" variant="outline" onClick={load}>Try again</Button></p> : !list ? <Bones /> : shown.length === 0 ? <Empty icon={ClipboardCheck} title="No task reports yet">When somebody hands in a task, their report appears here.</Empty> : (
          <div className="space-y-3">{shown.map((r, n) => (
            <details key={r.reportId} className="group rounded-xl border border-slate-200 transition hover:border-emerald-300" open={n === 0}>
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 rounded-xl p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 [&::-webkit-details-marker]:hidden">
                <Face name={r.by ?? "?"} />
                <span className="min-w-0 flex-1 basis-44"><span className="block break-words font-medium text-slate-900">{r.title}</span><span className="block text-xs text-slate-500"><PersonLink id={r.staffId} name={r.by ?? "?"} className="font-medium text-slate-700" />, {[r.number, r.productName, fmtMoment(r.at)].filter(Boolean).join(", ")}</span></span>
                {r.people.length > 1 && <span className="flex items-center gap-1.5 text-xs text-violet-700"><Faces names={r.people.map((p) => p.name ?? "?")} /> Group</span>}
                <span className="flex flex-wrap items-center gap-1.5"><ReportChips report={r} />{stateOf(r)}</span>
                <ChevronDown className="h-4 w-4 text-slate-500 transition group-open:rotate-180" aria-hidden />
              </summary>
              <TaskReportCard report={r} task={r} bare actions={<Button size="sm" variant="outline" className="h-9 rounded-lg" onClick={() => setOpen(r)}>Open the task</Button>} />
            </details>))}</div>)}
      </Panel>
      <OpenTask task={open} rights={rights} team={team} onClose={() => setOpen(null)} onChanged={() => { void load(); if (leadsTeam) void loadTeam() }} />
    </div>
  )
}
