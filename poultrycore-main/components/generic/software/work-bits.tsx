"use client"

// Pieces of the Tasks pages that other pages show too (migration 737).

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Ban, CheckSquare, Image as ImageIcon, LifeBuoy, Link2, ThumbsUp, Undo2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Pill, PriorityBadge, useSoftwareRights } from "@/components/generic/software/software-shell"
import { getWorkLookups, type BoardItem, type WorkLookups } from "@/lib/api/generic-software-work"
import { ITEM_KINDS, itemStageOf, type ItemKind, type ItemStage } from "@/lib/generic/software-work"
import { getTaskRights } from "@/lib/api/generic-tasks"
import type { TaskRights } from "@/lib/generic/tasks"
import { useListsChanged } from "@/lib/generic/software-lists"
import { fmtBusinessDate } from "@/lib/regional/business-time"

/** Sprints and tasks, for the forms. Null for someone who may not see Tasks. */
export function useWorkLookups(): { work: WorkLookups | null; reload: () => void } {
  const [work, setWork] = useState<WorkLookups | null>(null)
  const { toast } = useToast()
  const { seeWork } = useSoftwareRights()
  const reload = useCallback(() => { if (seeWork) getWorkLookups().then(setWork).catch((e) => toast({ title: "Could not load the lists", description: e?.message, variant: "destructive" })) }, [toast, seeWork])
  useEffect(() => { reload() }, [reload])
  useListsChanged(reload)
  return { work, reload }
}

/** Who may approve, give and delete tasks (758). Null while it loads and when it could not be read; the server checks again. */
export function useTaskRights(): TaskRights | null {
  const [rights, setRights] = useState<TaskRights | null>(null)
  useEffect(() => { getTaskRights().then(setRights).catch(() => {}) }, [])
  return rights
}

export const KindBadge = ({ kind }: { kind: ItemKind }) => <Pill tone={ITEM_KINDS[kind].tone}>{ITEM_KINDS[kind].label}</Pill>
export const ItemStageBadge = ({ stage }: { stage: ItemStage }) => <Pill tone={itemStageOf(stage).tone}>{itemStageOf(stage).label}</Pill>

/** A rejected task is stored as Done without a date, so it must never be shown as Done. */
export const TaskStageBadge = ({ i }: { i: Pick<BoardItem, "stage" | "approval"> }) =>
  i.approval === "Rejected" ? <Pill tone="bg-slate-200 text-slate-700">Rejected</Pill> : <ItemStageBadge stage={i.stage} />

/** short: under a heading that already names the stage. */
export function TaskBadges({ i, short = false }: { i: Pick<BoardItem, "kind" | "stage" | "approval" | "priority" | "origin">; short?: boolean }) {
  return <>
    {(!short || i.kind !== "Task") && <KindBadge kind={i.kind} />}
    {(!short || i.approval === "Rejected") && <TaskStageBadge i={i} />}
    {(i.priority === "Urgent" || i.priority === "High") && <PriorityBadge priority={i.priority} />}
    {!short && i.origin === "Self" && <Pill tone="bg-teal-100 text-teal-800">{i.approval === "Pending" ? "Own idea, not decided yet" : "Own idea"}</Pill>}
  </>
}

/** The small facts under an item: due date, checklist, votes, tickets, version, block. */
export function ItemFacts({ i }: { i: BoardItem }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
      {i.blockedReason && <span className="inline-flex items-center gap-1 font-medium text-rose-700" title={i.blockedReason}><Ban className="h-3 w-3" /> Blocked</span>}
      {i.sentBackNote && i.approval !== "Rejected" && <span className="inline-flex items-center gap-1 font-medium text-amber-700" title={i.sentBackNote}><Undo2 className="h-3 w-3" /> Sent back</span>}
      {i.approval === "Pending" && <span className="font-medium text-teal-700">Own idea, not decided yet</span>}
      {i.decision && <span>Decision: {i.decision.toLowerCase()}</span>}
      {i.dueDate && <span className={i.late ? "font-medium text-rose-700" : undefined}>{i.late ? "Late, due" : "Due"} {fmtBusinessDate(i.dueDate)}</span>}
      {i.checksTotal > 0 && <span className="inline-flex items-center gap-1"><CheckSquare className="h-3 w-3" /> {i.checksDone}/{i.checksTotal}</span>}
      {i.votes > 0 && <span className="inline-flex items-center gap-1" title="Customers who asked"><ThumbsUp className="h-3 w-3" /> {i.votes}</span>}
      {i.tickets > 0 && <span className="inline-flex items-center gap-1" title="Support tickets"><LifeBuoy className="h-3 w-3" /> {i.tickets}</span>}
      {i.links?.length > 0 && <span className="inline-flex items-center gap-1" title="Code links"><Link2 className="h-3 w-3" /> {i.links.length}</span>}
      {i.proof?.length > 0 && <span className="inline-flex items-center gap-1" title="Pictures of the work"><ImageIcon className="h-3 w-3" /> {i.proof.length}</span>}
      {i.releaseVersion && <span>Version {i.releaseVersion}</span>}
    </span>
  )
}

/** link=false for people who may see that work exists but may not open Tasks. */
export function ItemRows({ items, empty, link = true, end }: { items: BoardItem[]; empty: string; link?: boolean; end?: (i: BoardItem) => React.ReactNode }) {
  if (items.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">{items.map((i) => (
      <li key={i.itemId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
        {link ? <Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/board/${i.itemId}`}>{i.number}</Link> : <span className="font-medium text-slate-700">{i.number}</span>}
        <span className="min-w-[160px] flex-1"><span className="break-words text-slate-800">{i.title}</span><ItemFacts i={i} /></span>
        <KindBadge kind={i.kind} />{(i.priority === "Urgent" || i.priority === "High") && <PriorityBadge priority={i.priority} />}<TaskStageBadge i={i} />{end?.(i)}
      </li>))}</ul>
  )
}
