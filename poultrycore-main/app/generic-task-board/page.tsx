"use client"

// The task board (761), for everybody. An employee sees their own tasks and those of their group, the lead of a software its tasks, the
// owner all of them: the server decides. ?person= shows the tasks of one person; names in the reports lead here.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { KanbanSquare, Power, RefreshCw, Rocket, Search, ShieldAlert, UserPlus, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/generic/garage/garage-shell"
import { AssignTaskDialog } from "@/components/generic/work/assign-task-dialog"
import { OpenTask } from "@/components/generic/work/open-task"
import { StartTaskDialog } from "@/components/generic/work/start-task-dialog"
import { SORT_LOOK, TaskColumns, type BoardColumn } from "@/components/generic/work/task-board"
import { TaskReportDialog } from "@/components/generic/work/task-report"
import { useTeamWork, WorkPage } from "@/components/generic/work/team-bits"
import { Bones, Empty, Face, GO, Panel } from "@/components/generic/work/work-ui"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useToast } from "@/hooks/use-toast"
import { getMyTasks, getTaskBoard, moveMyTask, moveTeamTask, type MyTasks, type TaskBoardData } from "@/lib/api/generic-tasks"
import type { BoardItem } from "@/lib/api/generic-software-work"
import { byPressing } from "@/lib/generic/software-work"
import { finishesTask, inReview, managesTask, sortOfTask, TASK_SORTS, worksOnTask, type TaskSort } from "@/lib/generic/tasks"
import { needsReport } from "@/lib/generic/task-report"
import { useAuthStore } from "@/lib/store/auth-store"
import { cn } from "@/lib/utils"

type Col = "ToDo" | "InProgress" | "Review" | "Done"

export default function TaskBoardPage() { return <Suspense fallback={null}><TaskBoard /></Suspense> }

function TaskBoard() {
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const { workTasks, leadsTeam, isLoading } = useGenericModules()
  const farm = useAuthStore((s) => s.activeFarmId)
  const { team, load: loadTeam } = useTeamWork(leadsTeam)
  const [data, setData] = useState<TaskBoardData | null>(null)
  const [problem, setProblem] = useState("")
  const [days, setDays] = useState("14")
  const [find, setFind] = useState("")
  const [software, setSoftware] = useState("")
  const [sort, setSort] = useState<TaskSort | "">("")
  const [open, setOpen] = useState<BoardItem | null>(null)
  const [giving, setGiving] = useState(false)
  const [starting, setStarting] = useState<MyTasks["products"] | null>(null)
  const [reporting, setReporting] = useState<{ t: BoardItem; done: boolean } | null>(null)
  const person = params.get("person") ?? ""
  const setPerson = (p: string) => router.replace(p ? `/generic-task-board?person=${p}` : "/generic-task-board", { scroll: false })

  const load = useCallback(async () => { try { setData(await getTaskBoard(Number(days))); setProblem("") } catch (e: any) { setProblem(e?.message ?? "Could not load the tasks.") } }, [days])
  useEffect(() => { void load() }, [load, farm])
  const reload = () => { void load(); if (leadsTeam) void loadTeam() }

  const r = data?.rights ?? null, me = r?.staffId ?? null, people = data?.people ?? [], chosen = people.find((p) => String(p.staffId) === person)
  const all = useMemo(() => (data?.tasks ?? []).filter((t) => t.approval !== "Rejected").sort(byPressing), [data])
  const near = useMemo(() => all.filter((t) => (!person || worksOnTask(t, Number(person))) && (!software || t.productName === software)
    && (!find.trim() || [t.title, t.number, t.productName, ...t.people.map((p) => p.name)].some((x) => x?.toLowerCase().includes(find.trim().toLowerCase())))), [all, person, software, find])
  const shown = sort ? near.filter((t) => sortOfTask(t, me) === sort) : near
  const products = useMemo(() => [...new Set(all.flatMap((t) => t.productName ?? []))].sort(), [all])
  const openOf = (id: number) => all.filter((t) => t.stage !== "Done" && worksOnTask(t, id)).length
  const columns: BoardColumn<Col>[] = [
    { key: "ToDo", label: "To do", hint: "Next to pick up", look: "sky", has: (t) => t.stage === "ToDo" || t.stage === "Backlog" },
    { key: "InProgress", label: "In progress", hint: "Somebody works on it", look: "amber", has: (t) => t.stage === "InProgress" },
    { key: "Review", label: "Review", hint: r?.approval ? "A manager looks at it" : "Somebody looks at it", look: "violet", has: inReview },
    { key: "Done", label: "Done", hint: `Last ${days} days`, look: "emerald", has: (t) => t.stage === "Done" },
  ]

  const move = async (t: BoardItem, to: Col) => {
    if (to === "Done" && r?.approval && !finishesTask(r, t)) { toast({ title: "A manager brings it to Done", description: "Drop it on Review when it is ready to be looked at." }); return }
    if ((to === "Review" || to === "Done") && !inReview(t) && t.stage !== "Done" && needsReport(r, t)) { setReporting({ t, done: to === "Done" }); return }
    setData((d) => d && { ...d, tasks: d.tasks.map((x) => (x.itemId === t.itemId ? { ...x, stage: to } : x)) })
    try { await (managesTask(r, t.productId) ? moveTeamTask : moveMyTask)(t.itemId, to); toast({ title: `${t.number} is in ${columns.find((c) => c.key === to)!.label} now` }) }
    catch (e: any) { toast({ title: "Not moved", description: e?.message, variant: "destructive" }) }
    reload()
  }
  const startOwn = async () => { try { setStarting((await getMyTasks()).products) } catch (e: any) { toast({ title: "Could not open it", description: e?.message, variant: "destructive" }) } }

  const title = chosen ? (chosen.isMe ? "My tasks" : `Tasks of ${chosen.name}`) : "Task board"
  const hint = chosen && !chosen.isMe ? (r?.isAdmin ? "Everything this person works on." : "What you may see of this person's work: the tasks you share, and those of software you lead.")
    : r?.isAdmin ? "Everybody's tasks. Drag a card to move it, open it for the rest." : leadsTeam ? "Your own tasks, and those of the software you lead. Drag a card to move it." : "Your tasks, and those of your group. Drag a card to move it, open it for the rest."
  return (
    <WorkPage wide title={title} hint={data ? hint : undefined} actions={r?.tasks && <div className="flex w-full flex-wrap gap-2 sm:w-auto">
      {r.self && r.staffId != null && <Button id="own-task" variant="outline" className="h-11 flex-1 rounded-xl bg-white sm:flex-none" onClick={startOwn}><Rocket className="h-4 w-4 text-teal-600" /> Start my own task</Button>}
      {team && <Button id="give-task" className={cn(GO, "h-11 flex-1 rounded-xl px-5 sm:flex-none")} onClick={() => setGiving(true)}><UserPlus className="h-4 w-4" /> Assign a task</Button>}</div>}>
      {!isLoading && !workTasks ? <Panel icon={Power} tone="slate" title="Tasks are switched off" hint="The owner or an admin can switch them on in Setup, Business features, under Employee Management." />
        : problem ? <Panel icon={ShieldAlert} tone="amber" title="The board could not be loaded" hint={<span role="alert">{problem}</span>} actions={<Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4" /> Try again</Button>} />
        : !data ? <Bones /> : (
          <>
            <section aria-label="Filter" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
              {people.length > 1 && <div id="board-people" role="group" aria-label="Person" className="flex gap-2 overflow-x-auto pb-1">
                <button type="button" aria-pressed={!person} onClick={() => setPerson("")} className={cn("flex min-h-12 shrink-0 items-center gap-2 rounded-full border-2 py-1 pl-1.5 pr-4 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500", !person ? "border-emerald-500 bg-emerald-50 text-emerald-900" : "border-slate-200 text-slate-700 hover:border-emerald-300")}><span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Users className="h-4 w-4" aria-hidden /></span> Everybody</button>
                {people.map((p) => { const on = person === String(p.staffId), n = openOf(p.staffId); return (
                  <button key={p.staffId} type="button" aria-pressed={on} onClick={() => setPerson(on ? "" : String(p.staffId))} className={cn("flex min-h-12 shrink-0 items-center gap-2 rounded-full border-2 py-1 pl-1.5 pr-3 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500", on ? "border-emerald-500 bg-emerald-50 font-semibold text-emerald-900" : "border-slate-200 text-slate-700 hover:border-emerald-300")}>
                    <Face name={p.name} className="h-9 w-9 text-xs" live={all.some((t) => t.stage === "InProgress" && worksOnTask(t, p.staffId))} /> {p.isMe ? "Me" : p.name} <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600" title="Open tasks">{n}</span></button>) })}
              </div>}
              <div className="flex flex-wrap items-center gap-2">
                <div id="board-sorts" role="group" aria-label="Sort of task" className="flex flex-wrap gap-1.5">{(Object.keys(TASK_SORTS) as TaskSort[]).map((k) => {
                  const n = near.filter((t) => sortOfTask(t, me) === k).length, Icon = SORT_LOOK[k].icon, on = sort === k
                  if (n === 0 && !on) return null
                  return <button key={k} type="button" aria-pressed={on} onClick={() => setSort(on ? "" : k)} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500", DOT[k], on ? "ring-2 ring-offset-1" : "hover:shadow-sm")}><Icon className="h-4 w-4" aria-hidden /> {r?.isAdmin || leadsTeam ? TASK_SORTS[k].label : TASK_SORTS[k].mine} <b className="tabular-nums">{n}</b>{on && <X className="h-3.5 w-3.5" aria-hidden />}</button> })}</div>
                <div className="relative min-w-44 flex-1 md:ml-auto md:max-w-72"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden /><Input aria-label="Find a task" placeholder="Find a task or a person" className="h-10 rounded-xl pl-9" value={find} onChange={(e) => setFind(e.target.value)} /></div>
                {products.length > 1 && <label className="min-w-32 flex-1 md:flex-none"><span className="sr-only">Software</span><NativeSelect className="h-10 rounded-xl" value={software} onChange={setSoftware}><option value="">All software</option>{products.map((p) => <option key={p}>{p}</option>)}</NativeSelect></label>}
                <label className="min-w-32 flex-1 md:flex-none"><span className="sr-only">Finished tasks</span><NativeSelect className="h-10 rounded-xl" value={days} onChange={setDays}><option value="14">Done: 2 weeks</option><option value="30">Done: 30 days</option><option value="90">Done: 90 days</option><option value="365">Done: a year</option></NativeSelect></label>
              </div>
            </section>
            {all.length === 0 ? <Empty icon={KanbanSquare} title={team ? "No tasks yet" : "You have no tasks yet"}>{team ? "Assign the first one. It appears here at once, for you and for whoever does it." : r?.staffId == null ? "Your login is not connected to your name on the Staff page yet." : "A task that is given to you appears here by itself."}</Empty>
              : <TaskColumns columns={columns} items={shown} me={me} className="md:grid-cols-2 xl:grid-cols-4" mayMove={(t) => worksOnTask(t, me) || managesTask(r, t.productId)} onMove={move} onOpen={setOpen} />}
          </>)}
      <OpenTask task={open} rights={r} team={team} onClose={() => setOpen(null)} onChanged={reload} />
      {team && <AssignTaskDialog open={giving} team={team} person={person ? Number(person) : null} onClose={() => setGiving(false)} onSaved={() => { setGiving(false); reload() }} />}
      <StartTaskDialog open={starting !== null} products={starting ?? []} approval={!!r?.approval} waiting={all.filter((t) => t.stage === "ToDo" && worksOnTask(t, me)).length} onClose={() => setStarting(null)} onStarted={() => { setStarting(null); reload() }} />
      {reporting && <TaskReportDialog open task={reporting.t} done={reporting.done} name={reporting.t.people.find((p) => p.staffId === me)?.name ?? null} onClose={() => setReporting(null)} onSent={() => { setReporting(null); reload() }} />}
    </WorkPage>
  )
}

const DOT: Record<TaskSort, string> = {
  solo: "border-sky-200 bg-sky-50 text-sky-800 ring-sky-400", group: "border-violet-200 bg-violet-50 text-violet-800 ring-violet-400",
  lead: "border-amber-300 bg-amber-50 text-amber-900 ring-amber-400", own: "border-teal-200 bg-teal-50 text-teal-800 ring-teal-400",
}
