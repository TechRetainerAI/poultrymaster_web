"use client"

// Reports (760, 761): the final report of each day, all of them together for who leads, and the report of each finished task. Everybody may
// open it: an employee finds only their own reports and those of the tasks they share.

import { useState } from "react"
import { Power } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TaskReports } from "@/components/generic/work/task-reports"
import { WorkPage } from "@/components/generic/work/team-bits"
import { TeamReports } from "@/components/generic/work/team-reports"
import { Bones, Choice, Panel } from "@/components/generic/work/work-ui"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { companyToday } from "@/lib/regional/business-time"

type View = "daily" | "overview" | "task"

export default function TeamReportsPage() {
  const { leadsTeam, workOn, workTasks, isLoading } = useGenericModules()
  const [view, setView] = useState<View>("daily")
  const [day, setDay] = useState(() => companyToday())
  // Without tasks (a garage, a shop) there are only final reports.
  const views: [View, string][] = [["daily", "Final reports"], ...(leadsTeam ? [["overview", "Overview"] as [View, string]] : []), ...(workTasks ? [["task", "Task reports"] as [View, string]] : [])]
  return (
    <WorkPage wide title={leadsTeam ? "Team reports" : "Reports"} hint={leadsTeam ? "How everybody's day ended, and what was done for each task. Click a name to see that person's tasks." : "Your own reports, and those of the tasks you share with your group."}
      actions={views.length > 1 && <Choice label="Reports" value={view} onChange={setView} idFor={(k) => `reports-${k}`} options={views} />}>
      {isLoading ? <Bones /> : !workOn ? <Panel icon={Power} tone="slate" title="Employee Management is switched off" hint="The owner or an admin can switch it on in Setup, Business features." /> : view === "task" ? <TaskReports /> : (
        <>
          <div className="flex items-end gap-2"><label className="space-y-1 text-xs font-medium text-slate-600"><span className="block">Day</span><Input id="reports-day" type="date" className="h-10 w-44 rounded-xl bg-white" value={day} max={companyToday()} onChange={(e) => e.target.value && setDay(e.target.value)} /></label><Button variant="outline" className="h-10 rounded-xl" onClick={() => setDay(companyToday())}>Today</Button></div>
          <TeamReports day={day} overview={view === "overview"} />
        </>)}
    </WorkPage>
  )
}
