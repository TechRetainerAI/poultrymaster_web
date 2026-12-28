"use client"

// Pieces shared by the development board, releases, time log and change requests (migration 737).

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Ban, CheckSquare, LifeBuoy, ThumbsUp } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Pill, PriorityBadge, useSoftwareRights } from "@/components/generic/software/software-shell"
import { getWorkLookups, type BoardItem, type ChangeRequest, type WorkLookups } from "@/lib/api/generic-software-work"
import { CHANGE_STAGES, ITEM_KINDS, itemStageOf, type ChangeStage, type ItemKind, type ItemStage } from "@/lib/generic/software-work"
import { useListsChanged } from "@/lib/generic/software-lists"
import { fmtMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"

/** Sprints, versions, projects, board items and open change requests, for the forms. Null for someone
 *  who may not see the board: a support person can still make a change request without them. */
export function useWorkLookups(): { work: WorkLookups | null; reload: () => void } {
  const [work, setWork] = useState<WorkLookups | null>(null)
  const { toast } = useToast()
  const { seeWork } = useSoftwareRights()
  const reload = useCallback(() => { if (seeWork) getWorkLookups().then(setWork).catch((e) => toast({ title: "Could not load the lists", description: e?.message, variant: "destructive" })) }, [toast, seeWork])
  useEffect(() => { reload() }, [reload])
  useListsChanged(reload)
  return { work, reload }
}

export const KindBadge = ({ kind }: { kind: ItemKind }) => <Pill tone={ITEM_KINDS[kind].tone}>{ITEM_KINDS[kind].label}</Pill>
export const ItemStageBadge = ({ stage }: { stage: ItemStage }) => <Pill tone={itemStageOf(stage).tone}>{itemStageOf(stage).label}</Pill>
export const ChangeBadge = ({ stage }: { stage: ChangeStage }) => <Pill tone={CHANGE_STAGES[stage].tone}>{CHANGE_STAGES[stage].label}</Pill>

/** The small facts under an item: due date, checklist, votes, tickets, version, block. */
export function ItemFacts({ i }: { i: BoardItem }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
      {i.blockedReason && <span className="inline-flex items-center gap-1 font-medium text-rose-700" title={i.blockedReason}><Ban className="h-3 w-3" /> Blocked</span>}
      {i.decision && <span>Decision: {i.decision.toLowerCase()}</span>}
      {i.dueDate && <span className={i.late ? "font-medium text-rose-700" : undefined}>{i.late ? "Late, due" : "Due"} {fmtBusinessDate(i.dueDate)}</span>}
      {i.checksTotal > 0 && <span className="inline-flex items-center gap-1"><CheckSquare className="h-3 w-3" /> {i.checksDone}/{i.checksTotal}</span>}
      {i.votes > 0 && <span className="inline-flex items-center gap-1" title="Customers who asked"><ThumbsUp className="h-3 w-3" /> {i.votes}</span>}
      {i.tickets > 0 && <span className="inline-flex items-center gap-1" title="Support tickets"><LifeBuoy className="h-3 w-3" /> {i.tickets}</span>}
      {i.releaseVersion && <span>Version {i.releaseVersion}</span>}
      {i.changeNumber && <span>{i.changeNumber}</span>}
    </span>
  )
}

/** link=false for people who may see that work exists but may not open the board. */
export function ItemRows({ items, empty, link = true, end }: { items: BoardItem[]; empty: string; link?: boolean; end?: (i: BoardItem) => React.ReactNode }) {
  if (items.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">{items.map((i) => (
      <li key={i.itemId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
        {link ? <Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/board/${i.itemId}`}>{i.number}</Link> : <span className="font-medium text-slate-700">{i.number}</span>}
        <span className="min-w-[160px] flex-1"><span className="break-words text-slate-800">{i.title}</span><ItemFacts i={i} /></span>
        <KindBadge kind={i.kind} />{(i.priority === "Urgent" || i.priority === "High") && <PriorityBadge priority={i.priority} />}<ItemStageBadge stage={i.stage} />{end?.(i)}
      </li>))}</ul>
  )
}

export function ChangeRows({ list, empty, showClient = true }: { list: ChangeRequest[]; empty: string; showClient?: boolean }) {
  if (list.length === 0) return <p className="text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y">{list.map((c) => (
      <li key={c.changeId}><Link href={`/generic-software/changes/${c.changeId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm hover:bg-slate-50">
        <span className="font-medium text-violet-700">{c.number}</span>
        <span className="min-w-[160px] flex-1"><span className="break-words text-slate-900">{c.title}</span><span className="block text-xs text-slate-500">{[showClient && c.customerName, c.productName, c.projectName, c.items > 0 && `${c.done} of ${c.items} done`].filter(Boolean).join(", ")}</span></span>
        <span className="text-right tabular-nums">{c.price == null ? <span className="text-slate-500">No price yet</span> : fmtMoney(c.total)}{c.stage === "Billed" && <span className="block text-xs text-slate-500">{(c.balance ?? 0) > 0 ? `${fmtMoney(c.balance!)} owed` : "Paid"}</span>}</span>
        <ChangeBadge stage={c.stage} />
      </Link></li>))}</ul>
  )
}
