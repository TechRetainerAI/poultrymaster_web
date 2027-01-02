"use client"

// Team tasks (760): the owner, admins and team leads give out tasks, see who works on what, and check what is handed in.

import { useMemo, useState } from "react"
import { CheckCircle2, ChevronDown, ClipboardCheck, Plus, Power, RefreshCw, ShieldAlert, UserPlus, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { NativeSelect } from "@/components/generic/garage/garage-shell"
import { AssignTaskDialog } from "@/components/generic/work/assign-task-dialog"
import { TeamTaskRow, useTeamWork, WorkPage } from "@/components/generic/work/team-bits"
import { TeamLeads } from "@/components/generic/work/team-leads"
import { TeamTaskDialog } from "@/components/generic/work/team-task-dialog"
import { TeamHero } from "@/components/generic/work/team-hero"
import { Bones, Chip, Empty, Face, Panel } from "@/components/generic/work/work-ui"
import type { BoardItem } from "@/lib/api/generic-software-work"
import { inReview, teamView } from "@/lib/generic/tasks"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { cn } from "@/lib/utils"

export default function TeamTasksPage() {
  const { team, tasks, problem, load } = useTeamWork()
  const { workTasks, isLoading } = useGenericModules()
  const [open, setOpen] = useState<number | null>(null)
  const [giving, setGiving] = useState<{ person: number | null } | null>(null)
  const [software, setSoftware] = useState("")
  const [behind, setBehind] = useState(false)
  const shown = useMemo(() => (software ? tasks.filter((t) => String(t.productId) === software) : tasks), [tasks, software])
  const v = useMemo(() => teamView(shown, team?.rights ?? null), [shown, team])

  const people = team?.people ?? [], busyPeople = people.filter((p) => v.of(p.staffId).length > 0), free = people.filter((p) => !busyPeople.includes(p)), nobody = v.of(null)
  return (
    <WorkPage title="Team tasks" hero={team !== null && !problem}>
      {problem && !isLoading && !workTasks ? <Panel icon={Power} tone="slate" title="Tasks are switched off" hint="The owner or an admin can switch them on in Setup, Business features, under Employee Management." /> : problem ? <Panel icon={ShieldAlert} tone="amber" title="You cannot see this" hint={<span role="alert">{problem}</span>} actions={<Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4" /> Try again</Button>} /> : !team ? <Bones /> : (
        <>
          <TeamHero numbers={{ open: v.open, working: v.working, waiting: v.waiting.length, late: v.late }} people={busyPeople}
            title={v.waiting.length === 1 ? "One thing is waiting for you." : v.waiting.length > 1 ? `${v.waiting.length} things are waiting for you.` : v.open === 0 ? "Nobody has a task yet. Assign the first one." : "All good. Nothing is waiting for you."}>
            {team.products.length > 1 && <label className="min-w-40 flex-1 sm:flex-none"><span className="sr-only">Software</span><NativeSelect id="team-software" className="h-12 rounded-xl border-white/20 text-slate-900" value={software} onChange={setSoftware}><option value="">All software</option>{team.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect></label>}
            <Button id="give-task" className="h-12 flex-1 rounded-xl bg-white px-6 text-base font-semibold text-emerald-800 shadow-sm transition hover:bg-emerald-50 active:scale-[0.98] sm:flex-none" onClick={() => setGiving({ person: null })}><UserPlus className="h-5 w-5" /> Assign a task</Button>
          </TeamHero>

          <Panel id="team-waiting" icon={ClipboardCheck} tone="violet" title="Waiting for you" hint={v.waiting.length ? "Open one to read the report, then approve it or send it back." : undefined}>
            {v.waiting.length === 0 ? <Empty icon={CheckCircle2} title="Nothing is waiting for you">What people hand in, their own ideas and who is stuck appear here.</Empty> : <ul className="space-y-2">{v.waiting.map((t) => <TeamTaskRow key={t.itemId} t={t} face onOpen={setOpen} />)}</ul>}
          </Panel>

          <Panel id="team-people" icon={Users} title="Who works on what">
            {people.length === 0 ? <Empty icon={Users} title="There is nobody on the Staff page yet">Add your employees there first. Then you can give them tasks.</Empty> : <>
              {busyPeople.length === 0 && nobody.length === 0 && <Empty icon={UserPlus} title="Nobody has a task yet"><Button variant="outline" className="mt-2 rounded-xl" onClick={() => setGiving({ person: null })}>Assign the first one</Button></Empty>}
              <div className={cn("grid items-start gap-4", busyPeople.length + (nobody.length ? 1 : 0) > 1 && "lg:grid-cols-2")}>
                {[...busyPeople.map((p) => ({ id: p.staffId as number | null, name: p.name, me: p.isMe, login: p.hasLogin })), ...(nobody.length ? [{ id: null, name: "Nobody yet", me: false, login: true }] : [])].map((p) => {
                  const list = v.of(p.id)
                  return (
                    <section key={p.id ?? "none"} aria-label={p.name} className="rounded-2xl bg-slate-50 p-3">
                      <div className="mb-3 flex items-center gap-3"><Face name={p.name} live={list.some((t) => t.stage === "InProgress")} />
                        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-slate-900">{p.name}{p.me && " (me)"}</p><p className="text-xs text-slate-500">{list.length === 1 ? "1 open task" : `${list.length} open tasks`}{!p.login && ", no login yet"}</p></div>
                        {p.id != null && <Button size="sm" variant="outline" className="rounded-lg bg-white" aria-label={`Assign a task to ${p.name}`} onClick={() => setGiving({ person: p.id })}><Plus className="h-4 w-4" /> Task</Button>}</div>
                      <Flow list={list} />
                      <ul className="space-y-2">{list.map((t) => <TeamTaskRow key={t.itemId} t={t} onOpen={setOpen} />)}</ul>
                    </section>)
                })}
              </div>
              {free.length > 0 && (
                <div className="space-y-2"><p className="text-sm font-semibold text-slate-700">No task now</p>
                  <div className="flex flex-wrap gap-2">{free.map((p) => <button key={p.staffId} type="button" title={`Assign a task to ${p.name}`} onClick={() => setGiving({ person: p.staffId })} className="flex min-h-11 items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-3 text-sm text-slate-700 outline-none transition hover:border-emerald-300 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-emerald-500"><Face name={p.name} className="h-8 w-8 text-xs" /> {p.name}{p.isMe && " (me)"} <Plus className="h-4 w-4 text-emerald-600" aria-hidden /></button>)}</div></div>)}
              {v.closed.length > 0 && (
                <div className="space-y-2">
                  <button id="team-closed" type="button" aria-expanded={behind} className="flex min-h-9 w-full items-center gap-2 text-left text-sm font-semibold text-slate-700" onClick={() => setBehind(!behind)}>Finished in the last two weeks <Chip>{v.closed.length}</Chip><ChevronDown className={cn("ml-auto h-4 w-4 text-slate-500 transition", behind && "rotate-180")} /></button>
                  {behind && <ul className="space-y-2">{v.closed.map((t) => <TeamTaskRow key={t.itemId} t={t} face onOpen={setOpen} />)}</ul>}
                </div>)}
            </>}
          </Panel>
          {team.rights.isAdmin && <TeamLeads team={team} onChanged={load} />}
          <AssignTaskDialog open={giving !== null} person={giving?.person} team={team} onClose={() => setGiving(null)} onSaved={() => { setGiving(null); void load() }} />
          <TeamTaskDialog id={open} team={team} onClose={() => setOpen(null)} onChanged={load} />
        </>)}
    </WorkPage>
  )
}

/** To do, working, to check, stuck: one thin line, so a glance says where somebody's work stands. */
function Flow({ list }: { list: BoardItem[] }) {
  const stuck = list.filter((t) => t.blockedReason).length, check = list.filter((t) => !t.blockedReason && inReview(t)).length, work = list.filter((t) => !t.blockedReason && t.stage === "InProgress").length
  const parts = ([["to check", check, "bg-violet-500"], ["working", work, "bg-emerald-500"], ["to do", list.length - stuck - check - work, "bg-slate-300"], ["stuck", stuck, "bg-rose-500"]] as const).filter(([, n]) => n > 0)
  return (
    <div className="mb-3 space-y-1.5">
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>{parts.map(([l, n, c]) => <span key={l} className={cn("rounded-full", c)} style={{ flexGrow: n }} />)}</div>
      <p className="flex flex-wrap gap-x-3 text-xs text-slate-600">{parts.map(([l, n, c]) => <span key={l} className="inline-flex items-center gap-1.5"><span className={cn("h-2 w-2 rounded-full", c)} aria-hidden />{n} {l}</span>)}</p>
    </div>
  )
}
