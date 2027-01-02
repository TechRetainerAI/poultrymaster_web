"use client"

// The look of a task board (761): coloured columns and cards that say at a glance who works on it and what sort of task it is.
// Used by the task board of Employee Management and by the Tasks page of a software company.

import { useState } from "react"
import { Ban, CalendarClock, CheckSquare, ClipboardCheck, Crown, Flame, GripVertical, Image as ImageIcon, Lightbulb, Link2, MessageSquareWarning, User, Users, type LucideIcon } from "lucide-react"
import { KindBadge } from "@/components/generic/software/work-bits"
import { barOf, Chip, Faces, LiveDot, type Tone } from "@/components/generic/work/work-ui"
import type { BoardItem } from "@/lib/api/generic-software-work"
import { inReview, sortOfTask, worksOnTask, type TaskSort } from "@/lib/generic/tasks"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export const SORT_LOOK: Record<TaskSort, { icon: LucideIcon; tone: Tone; card: string }> = {
  solo: { icon: User, tone: "sky", card: "from-sky-50 border-sky-200/80 hover:border-sky-400" },
  group: { icon: Users, tone: "violet", card: "from-violet-50 border-violet-200/80 hover:border-violet-400" },
  lead: { icon: Crown, tone: "amber", card: "from-amber-50 border-amber-300/80 hover:border-amber-500" },
  own: { icon: Lightbulb, tone: "teal", card: "from-teal-50 border-teal-200/80 hover:border-teal-400" },
}

function sortText(t: BoardItem, sort: TaskSort, me: number | null): string {
  const mine = worksOnTask(t, me)
  if (sort === "group") return `Group of ${t.people.length}`
  if (sort === "lead") return `You lead, group of ${t.people.length}`
  return sort === "own" ? (mine ? "My own idea" : "Own idea") : mine ? "Just me" : t.people.length ? "One person" : "Nobody yet"
}

export function TaskCard({ t, me, onOpen, draggable, dragged, onDragStart, onDragEnd }: {
  t: BoardItem; me: number | null; onOpen: () => void; draggable: boolean; dragged: boolean; onDragStart: () => void; onDragEnd: () => void
}) {
  const sort = sortOfTask(t, me), look = SORT_LOOK[sort], Icon = look.icon, names = t.people.map((p) => p.name ?? "?"), lead = t.people.find((p) => p.lead), closed = t.stage === "Done"
  const first = (n: string) => n.split(/\s+/)[0]
  return (
    <div role="button" tabIndex={0} data-task={t.itemId} data-sort={sort} aria-label={`${t.number}: ${t.title}, ${names.join(", ") || "nobody yet"}`} draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.number); onDragStart() }} onDragEnd={onDragEnd}
      onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen() } }}
      className={cn("group relative overflow-hidden rounded-2xl border bg-gradient-to-br to-white to-60% text-left shadow-sm outline-none transition hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-emerald-500 motion-reduce:hover:translate-y-0",
        look.card, draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer", dragged && "rotate-1 opacity-40", closed && "opacity-85")}>
      {/* One piece in the colour of each person: every group has its own pattern. */}
      <span className="flex h-1.5" aria-hidden>{names.length ? names.map((n, i) => <span key={i} className={cn("flex-1", barOf(n))} />) : <span className="flex-1 bg-slate-300" />}</span>
      <div className="space-y-2.5 p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip tone={look.tone}><Icon className="h-3 w-3" aria-hidden /> {sortText(t, sort, me)}</Chip>
          {t.priority === "Urgent" && <Chip tone="rose"><Flame className="h-3 w-3" aria-hidden /> Urgent</Chip>}{t.priority === "High" && <Chip tone="amber">High</Chip>}{t.kind !== "Task" && <KindBadge kind={t.kind} />}
          {draggable && <GripVertical className="ml-auto h-4 w-4 text-slate-300 transition group-hover:text-slate-500" aria-hidden />}
        </div>
        <div><p className="line-clamp-3 break-words text-[15px] font-semibold leading-snug text-slate-900">{t.title}</p><p className="mt-0.5 truncate text-xs text-slate-500">{[t.number, t.productName].filter(Boolean).join(", ")}</p></div>
        {t.blockedReason && <p className="flex items-start gap-1.5 rounded-lg bg-rose-100/80 px-2.5 py-1.5 text-xs font-medium text-rose-800"><Ban className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /><span className="line-clamp-2 min-w-0 break-words">{t.blockedReason}</span></p>}
        {t.sentBackNote && !closed && !inReview(t) && <p className="flex items-start gap-1.5 rounded-lg bg-amber-100/80 px-2.5 py-1.5 text-xs font-medium text-amber-900"><MessageSquareWarning className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /><span className="line-clamp-2 min-w-0 break-words">Sent back: {t.sentBackNote}</span></p>}
        {t.approval === "Pending" && <p className="text-xs font-medium text-teal-700">Waiting for a yes from a manager</p>}
        <div className="flex items-center gap-2 border-t border-slate-200/70 pt-2.5">
          {names.length ? <Faces names={names} /> : <span className="grid h-7 w-7 place-items-center rounded-full border border-dashed border-slate-400 text-xs text-slate-500" aria-hidden>?</span>}
          <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-slate-800">{names.length === 0 ? "Nobody yet" : names.length === 1 ? names[0] : names.map(first).join(", ")}</span>
            {names.length > 1 && lead && <span className="flex items-center gap-1 text-[11px] text-slate-500"><Crown className="h-3 w-3 text-amber-500" aria-hidden />{lead.staffId === me ? "You lead" : `${first(lead.name ?? "?")} leads`}</span>}</span>
          {t.stage === "InProgress" && !t.blockedReason && <LiveDot className="text-emerald-500" />}
        </div>
        {(t.dueDate || t.checksTotal > 0 || t.links.length > 0 || t.proof.length > 0 || t.report) && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          {t.dueDate && <span className={cn("inline-flex items-center gap-1", t.late && !closed && "font-semibold text-rose-700")}><CalendarClock className="h-3.5 w-3.5" aria-hidden />{t.late && !closed ? "Late, " : ""}{fmtBusinessDate(t.dueDate, { day: "numeric", month: "short" })}</span>}
          {t.checksTotal > 0 && <span className="inline-flex items-center gap-1"><CheckSquare className="h-3.5 w-3.5" aria-hidden />{t.checksDone}/{t.checksTotal}</span>}
          {t.links.length > 0 && <span className="inline-flex items-center gap-1" title="Code links"><Link2 className="h-3.5 w-3.5" aria-hidden />{t.links.length}</span>}
          {t.proof.length > 0 && <span className="inline-flex items-center gap-1" title="Pictures of the work"><ImageIcon className="h-3.5 w-3.5" aria-hidden />{t.proof.length}</span>}
          {t.report && <span className="inline-flex items-center gap-1 font-medium text-violet-700"><ClipboardCheck className="h-3.5 w-3.5" aria-hidden />Report</span>}</p>}
      </div>
    </div>
  )
}

export interface BoardColumn<K extends string> { key: K; label: string; hint: string; has: (t: BoardItem) => boolean; look: keyof typeof COLUMN }
const COLUMN = {
  slate: { head: "bg-slate-500", body: "bg-slate-100/80", over: "ring-slate-400" }, sky: { head: "bg-sky-600", body: "bg-sky-50/80", over: "ring-sky-400" }, emerald: { head: "bg-emerald-600", body: "bg-emerald-50/80", over: "ring-emerald-400" },
  violet: { head: "bg-violet-600", body: "bg-violet-50/80", over: "ring-violet-400" }, amber: { head: "bg-amber-600", body: "bg-amber-50/80", over: "ring-amber-400" }, teal: { head: "bg-teal-700", body: "bg-teal-50/80", over: "ring-teal-400" },
} as const

export function TaskColumns<K extends string>({ columns, items, me, mayMove, onMove, onOpen, className }: {
  columns: BoardColumn<K>[]; items: BoardItem[]; me: number | null; mayMove: (t: BoardItem) => boolean; onMove: (t: BoardItem, to: K) => void; onOpen: (t: BoardItem) => void
  /** How many columns fit side by side. */
  className: string
}) {
  const [drag, setDrag] = useState<BoardItem | null>(null)
  const [over, setOver] = useState<K | null>(null)
  // A phone shows one column at a time. It opens on the first one with something in it.
  const [chosen, setChosen] = useState<K | null>(null)
  const phone = chosen ?? columns.find((c) => items.some(c.has))?.key ?? columns[0].key
  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Columns" className="flex gap-1.5 overflow-x-auto pb-1 md:hidden">{columns.map((c) => { const on = c.key === phone; return <button key={c.key} type="button" role="tab" aria-selected={on} onClick={() => setChosen(c.key)} className={cn("min-h-10 shrink-0 rounded-xl px-3 text-sm font-medium transition", on ? cn(COLUMN[c.look].head, "text-white") : "bg-white text-slate-700 ring-1 ring-slate-200")}>{c.label} {items.filter(c.has).length}</button> })}</div>
      <div className={cn("grid items-stretch gap-4", className)}>
        {columns.map((c) => {
          const cards = items.filter(c.has), look = COLUMN[c.look], can = !!drag && !c.has(drag)
          return (
            <section key={c.key} aria-label={c.label} data-column={c.key} onDragOver={(e) => { if (can) { e.preventDefault(); if (over !== c.key) setOver(c.key) } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
              onDrop={(e) => { e.preventDefault(); const t = drag; setDrag(null); setOver(null); if (t && can) onMove(t, c.key) }}
              className={cn("min-w-0 flex-col overflow-hidden rounded-2xl transition md:flex md:min-h-[60vh]", c.key === phone ? "flex" : "hidden", look.body, can && "ring-2 ring-dashed", can && look.over, over === c.key && can && "scale-[1.01] shadow-lg")}>
              <div className={cn("flex items-center gap-2 px-4 py-3 text-white", look.head)}><div className="min-w-0 flex-1"><h2 className="truncate text-sm font-semibold">{c.label}</h2><p className="truncate text-xs text-white/90">{c.hint}</p></div><span className="grid h-7 min-w-7 place-items-center rounded-full bg-white/25 px-2 text-sm font-semibold tabular-nums">{cards.length}</span></div>
              <div className="flex-1 space-y-3 p-3">
                {cards.map((t) => <TaskCard key={t.itemId} t={t} me={me} onOpen={() => onOpen(t)} draggable={mayMove(t)} dragged={drag?.itemId === t.itemId} onDragStart={() => setDrag(t)} onDragEnd={() => { setDrag(null); setOver(null) }} />)}
                {cards.length === 0 && <p className="grid min-h-24 place-items-center rounded-2xl border-2 border-dashed border-slate-300/70 px-3 text-center text-sm text-slate-500">{can ? "Drop it here" : "Nothing here"}</p>}
              </div>
            </section>)
        })}
      </div>
    </div>
  )
}
