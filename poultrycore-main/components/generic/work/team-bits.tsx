"use client"

// Shared by My day, Team tasks and Team reports (760): the page frame, a row of a task, and the team's part on My day.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, ClipboardCheck, Lightbulb, UserPlus, Users } from "lucide-react"
import { DashboardHeader } from "@/components/dashboard/header"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { Button } from "@/components/ui/button"
import { TaskBadges } from "@/components/generic/software/work-bits"
import { AssignTaskDialog } from "@/components/generic/work/assign-task-dialog"
import { TeamTaskDialog } from "@/components/generic/work/team-task-dialog"
import { Numbers } from "@/components/generic/work/team-hero"
import { WorkTabs } from "@/components/generic/work/work-tabs"
import { Bones, Chip, Faces, GO, Panel } from "@/components/generic/work/work-ui"
import { useLogout } from "@/hooks/use-logout"
import { getTeamWork, type TeamWork } from "@/lib/api/generic-tasks"
import type { BoardItem } from "@/lib/api/generic-software-work"
import { byPressing } from "@/lib/generic/software-work"
import { inReview, teamView } from "@/lib/generic/tasks"
import { useAuthStore } from "@/lib/store/auth-store"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export function WorkPage({ title, hint, actions, children, hero = false, wide = false }: { title: string; hint?: string; actions?: ReactNode; children: ReactNode; /** The page has its own big title. */ hero?: boolean; /** Uses the width of a big screen. */ wide?: boolean }) {
  const router = useRouter()
  const logout = useLogout()
  const type = useAuthStore((s) => s.activeFarmType)
  useEffect(() => { if (type && type !== "Generic") router.replace("/dashboard") }, [type, router])
  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className={cn("mx-auto space-y-5", wide ? "max-w-[1700px]" : "max-w-7xl")}>
            <WorkTabs />
            {!hero && <div className="flex flex-wrap items-center gap-3">
              <button onClick={() => router.back()} className="grid h-9 w-9 place-items-center rounded-full transition hover:bg-slate-200" title="Go back"><ArrowLeft className="h-5 w-5 text-slate-600" /></button>
              <div className="min-w-0 flex-1 basis-48"><h1 className="text-xl font-semibold text-slate-900">{title}</h1>{hint && <p className="text-sm text-slate-500">{hint}</p>}</div>
              {actions}
            </div>}
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}

/** Loads the team's tasks. `team` is null while loading; `problem` also says when somebody may not see them. */
export function useTeamWork(on = true) {
  const farm = useAuthStore((s) => s.activeFarmId)
  const [team, setTeam] = useState<TeamWork | null>(null)
  const [problem, setProblem] = useState("")
  const load = useCallback(async () => { try { setTeam(await getTeamWork()); setProblem("") } catch (e: any) { setProblem(e?.message ?? "Could not load the tasks of your team.") } }, [])
  useEffect(() => { setTeam(null); setProblem(""); if (on) void load() }, [on, farm, load])
  const sorted = useMemo(() => [...(team?.tasks ?? [])].sort(byPressing), [team])
  return { team, tasks: sorted, problem, load }
}

const stageOf = (t: BoardItem): [string, "emerald" | "slate" | "violet" | "rose" | "amber"] =>
  t.approval === "Rejected" ? ["Rejected", "slate"] : t.stage === "Done" ? ["Done", "emerald"] : t.blockedReason ? ["Stuck", "rose"] : inReview(t) ? ["To check", "violet"] : t.stage === "InProgress" ? ["Working on it", "emerald"] : ["To do", "slate"]

export function TeamTaskRow({ t, onOpen, face = false }: { t: BoardItem; onOpen: (id: number) => void; /** Say whose it is. */ face?: boolean }) {
  const [stage, tone] = stageOf(t), closed = t.stage === "Done"
  return (
    <li>
      <button type="button" onClick={() => onOpen(t.itemId)} className="group flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-slate-200 bg-white p-3 text-left outline-none transition hover:border-emerald-300 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-emerald-500">
        {(face || t.people.length > 1) && <Faces names={t.people.length ? t.people.map((p) => p.name ?? "?") : ["?"]} className="h-9 w-9 text-xs" />}
        <span className="min-w-0 flex-1 basis-40">
          <span className="block break-words text-sm font-medium text-slate-900">{t.title}</span>
          <span className="block text-xs text-slate-500">{[(face || t.people.length > 1) && (t.people.map((p) => p.name).join(", ") || "Nobody yet"), t.number, t.productName].filter(Boolean).join(", ")}{t.dueDate && !closed && <span className={t.late ? "font-medium text-rose-700" : undefined}>, {t.late ? "late, due" : "due"} {fmtBusinessDate(t.dueDate)}</span>}</span>
          {t.blockedReason && <span className="block break-words text-xs text-rose-700">{t.blockedReason}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-1.5">{t.approval === "Pending" && <Chip tone="amber"><Lightbulb className="h-3 w-3" aria-hidden /> Own idea</Chip>}{t.report && inReview(t) && <Chip tone="sky"><ClipboardCheck className="h-3 w-3" aria-hidden /> Report</Chip>}{!closed && <TaskBadges i={t} short />}<Chip tone={tone}>{stage}</Chip></span>
        <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" aria-hidden />
      </button>
    </li>
  )
}

/** On My day, for the owner, admins and team leads: who needs them, and a button to give out a task. */
export function MyTeam({ onChanged }: { onChanged?: () => void }) {
  const { team, tasks, problem, load } = useTeamWork()
  const [open, setOpen] = useState<number | null>(null)
  const [giving, setGiving] = useState(false)
  const v = useMemo(() => teamView(tasks, team?.rights ?? null), [tasks, team])
  const changed = () => { void load(); onChanged?.() }
  if (problem) return <Panel icon={Users} title="My team" hint={<span role="alert" className="text-rose-700">{problem}</span>} actions={<Button variant="outline" onClick={load}>Try again</Button>} />
  if (!team) return <Panel icon={Users} title="My team"><Bones rows={1} /></Panel>
  return (
    <Panel id="my-team" icon={Users} tone="violet" title="My team" hint="Give out tasks, and see what your people hand in."
      actions={<Button id="give-task" className={cn(GO, "rounded-xl")} onClick={() => setGiving(true)}><UserPlus className="h-4 w-4" /> Assign a task</Button>}>
      {v.open > 0 && <Numbers n={{ open: v.open, working: v.working, waiting: v.waiting.length, late: v.late }} />}
      {v.waiting.length === 0 ? <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> {v.open === 0 ? "Nobody has a task yet. Assign the first one." : "Nothing is waiting for you."}</p> : (
        <div className="space-y-2"><h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700">Waiting for you <Chip tone="violet">{v.waiting.length}</Chip></h3>
          <ul className="space-y-2">{v.waiting.slice(0, 3).map((t) => <TeamTaskRow key={t.itemId} t={t} face onOpen={setOpen} />)}</ul></div>)}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" className="rounded-xl"><Link href="/generic-team-tasks">{v.waiting.length > 3 ? `See all ${v.waiting.length}, and everybody's tasks` : "Everybody's tasks"} <ArrowRight className="h-4 w-4" /></Link></Button>
        <Button asChild variant="outline" className="rounded-xl"><Link href="/generic-task-board">Task board <ArrowRight className="h-4 w-4" /></Link></Button>
        <Button asChild variant="outline" className="rounded-xl"><Link href="/generic-team-reports">Team reports <ArrowRight className="h-4 w-4" /></Link></Button></div>
      <AssignTaskDialog open={giving} team={team} onClose={() => setGiving(false)} onSaved={() => { setGiving(false); changed() }} />
      <TeamTaskDialog id={open} team={team} onClose={() => setOpen(null)} onChanged={changed} />
    </Panel>
  )
}
