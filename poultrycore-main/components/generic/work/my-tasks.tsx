"use client"

// My tasks on My day (758): what I am on, what comes next, what a manager is looking at, and what is behind me.

import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, ChevronDown, ChevronRight, Circle, Eye, KanbanSquare, ListTodo, Play, Rocket, StickyNote, Timer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import Link from "next/link"
import { ItemFacts, TaskBadges } from "@/components/generic/software/work-bits"
import { MyTaskDialog } from "@/components/generic/work/my-task-dialog"
import { StartTaskDialog } from "@/components/generic/work/start-task-dialog"
import { Bones, Chip, Empty, Faces, GO, Panel } from "@/components/generic/work/work-ui"
import { getMyTasks, moveMyTask, type MyTasks as Mine } from "@/lib/api/generic-tasks"
import { byPressing } from "@/lib/generic/software-work"
import { groupMine } from "@/lib/generic/tasks"
import type { MyDay } from "@/lib/api/generic-work"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const LOOK = {
  now: { icon: Timer, tone: "emerald", face: "bg-emerald-600 text-white", card: "border-emerald-200 bg-emerald-50/50" },
  next: { icon: Circle, tone: "slate", face: "bg-slate-100 text-slate-500", card: "border-slate-200 bg-white" },
  review: { icon: Eye, tone: "violet", face: "bg-violet-100 text-violet-700", card: "border-slate-200 bg-white" },
  finished: { icon: CheckCircle2, tone: "slate", face: "bg-emerald-50 text-emerald-600", card: "border-slate-200 bg-white" },
} as const

export function MyTasks({ left = [], onChanged }: {
  /** 759: what the person wrote about unfinished tasks in the last daily report. */
  left?: NonNullable<MyDay["report"]>["left"]
  onChanged?: () => void
}) {
  const { toast } = useToast()
  const [data, setData] = useState<Mine | null>(null)
  const [problem, setProblem] = useState("")
  const [open, setOpen] = useState<number | null>(null)
  const [starting, setStarting] = useState(false)
  const [behind, setBehind] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => { try { setData(await getMyTasks()); setProblem("") } catch (e: any) { setProblem(e?.message ?? "Could not load your tasks.") } }, [])
  useEffect(() => { void load() }, [load])
  const g = useMemo(() => groupMine([...(data?.tasks ?? [])].sort(byPressing)), [data])
  const begin = async (id: number) => {
    setBusy(true)
    try { await moveMyTask(id, "InProgress"); toast({ title: "In progress" }) } catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }) }
    await load(); onChanged?.(); setBusy(false)
  }
  if (problem) return <Panel icon={ListTodo} title="My tasks" hint={<span role="alert" className="text-rose-700">{problem}</span>} actions={<Button variant="outline" onClick={load}>Try again</Button>} />
  if (!data) return <Panel icon={ListTodo} title="My tasks"><Bones rows={2} /></Panel>
  if (!data.rights.tasks) return null
  const active = g.now.length + g.next.length
  const groups = [["now", "Working on"], ["next", "To do"], ["review", data.rights.approval ? "Waiting for a manager" : "In review"], ["finished", "Finished lately"]] as const

  return (
    <div id="my-tasks">
      <Panel icon={ListTodo} title="My tasks" hint={active === 0 ? "Nothing is waiting for you" : `${g.now.length} in progress, ${g.next.length} to do`}
        actions={<><Button asChild variant="ghost" className="rounded-xl"><Link id="to-board" href="/generic-task-board"><KanbanSquare className="h-4 w-4" /> Task board</Link></Button>{data.rights.self && <Button id="own-task" variant="outline" className="rounded-xl" onClick={() => setStarting(true)}><Rocket className="h-4 w-4 text-emerald-600" /> Start my own task</Button>}</>}>
        {active + g.review.length === 0 && <Empty icon={CheckCircle2} title="You are all caught up">{data.rights.self ? "Do you have an idea? Start your own task." : "New tasks appear here."}</Empty>}
        {groups.map(([k, name]) => {
          const list = g[k], look = LOOK[k], Icon = look.icon, folded = k === "finished" && !behind
          if (list.length === 0) return null
          const head = <><h3 className="text-sm font-semibold text-slate-700">{name}</h3><Chip tone={look.tone}>{list.length}</Chip></>
          return (
            <section key={k} aria-label={name} className="space-y-2">
              {k === "finished" ? <button type="button" aria-expanded={behind} className="flex min-h-9 w-full items-center gap-2 rounded-lg text-left" onClick={() => setBehind(!behind)}>{head}<ChevronDown className={cn("ml-auto h-4 w-4 text-slate-500 transition", behind && "rotate-180")} /></button> : <div className="flex items-center gap-2">{head}</div>}
              {!folded && <ul className="space-y-2">{list.map((t) => (
                <li key={t.itemId} className={cn("group flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border p-3 transition hover:border-emerald-300 hover:shadow-sm", look.card)}>
                  <button type="button" onClick={() => setOpen(t.itemId)} className="flex min-w-0 flex-1 basis-52 items-start gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                    <span className={cn("mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg", look.face)}><Icon className="h-4 w-4" aria-hidden /></span>
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="block break-words text-sm font-medium text-slate-900">{t.title}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">{t.number}{t.productName && <span>{t.productName}</span>}<ItemFacts i={t} /></span>
                      {t.stage === "InProgress" && left.filter((l) => l.itemId === t.itemId).map((l) => <span key={l.itemId} className="mt-1 flex items-start gap-1.5 break-words rounded-lg bg-white px-2.5 py-1.5 text-xs text-slate-700"><StickyNote className="mt-px h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden /><span>Where you left it on {fmtBusinessDate(l.day, { weekday: "long" })}: {l.note}</span></span>)}
                    </span>
                  </button>
                  <span className="flex items-center gap-1.5">{t.people.length > 1 && <Faces names={t.people.map((p) => p.name ?? "?")} />}<TaskBadges i={t} short /></span>
                  {k === "next" ? <Button size="sm" className={cn(GO, "h-9 rounded-lg")} disabled={busy} aria-label={`Start ${t.number}`} onClick={() => begin(t.itemId)}><Play className="h-3.5 w-3.5 fill-current" /> Start</Button>
                    : <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" aria-hidden />}
                </li>))}</ul>}
            </section>)
        })}
      </Panel>
      <MyTaskDialog id={open} rights={data.rights} onClose={() => setOpen(null)} onChanged={() => { void load(); onChanged?.() }} />
      <StartTaskDialog open={starting} onClose={() => setStarting(false)} onStarted={() => { setStarting(false); void load(); onChanged?.() }} products={data.products} approval={data.rights.approval} waiting={g.next.length} />
    </div>
  )
}
