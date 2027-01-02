"use client"

// Who does a task (761): one person, or a group with somebody who leads it.

import { Check, Crown } from "lucide-react"
import { Face } from "@/components/generic/work/work-ui"
import { cn } from "@/lib/utils"

export interface Picked { lead: number | null; others: number[] }
interface Person { staffId: number; name: string; isMe?: boolean }

export function PeoplePicker({ people, team = [], teamName, value, onChange, id = "give-faces" }: {
  people: Person[]
  /** The team of the chosen software: shown first. */
  team?: number[]; teamName?: string
  value: Picked; onChange: (v: Picked) => void; id?: string
}) {
  const all = [...(value.lead == null ? [] : [value.lead]), ...value.others], group = all.length > 1
  const toggle = (s: number) => {
    const left = all.includes(s) ? all.filter((x) => x !== s) : [...all, s], lead = value.lead != null && left.includes(value.lead) ? value.lead : left[0] ?? null
    onChange({ lead, others: left.filter((x) => x !== lead) })
  }
  const near = people.filter((p) => team.includes(p.staffId)), rest = people.filter((p) => !team.includes(p.staffId))
  const row = (p: Person) => {
    const on = all.includes(p.staffId), lead = group && value.lead === p.staffId
    return (
      <li key={p.staffId} className={cn("flex items-center gap-1 rounded-xl border-2 pr-2 transition", lead ? "border-amber-400 bg-amber-50" : on ? "border-emerald-500 bg-emerald-50" : "border-transparent bg-white hover:border-emerald-200")}>
        <button type="button" role="checkbox" aria-checked={on} aria-label={p.name} onClick={() => toggle(p.staffId)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
          <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-md border-2 transition", on ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white")}>{on && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />}</span>
          <Face name={p.name} className="h-8 w-8 text-xs" /><span className={cn("min-w-0 truncate", on ? "font-semibold text-slate-900" : "text-slate-700")}>{p.name}{p.isMe && " (me)"}</span>
        </button>
        {group && on && <button type="button" aria-pressed={lead} aria-label={lead ? `${p.name} leads the group` : `Let ${p.name} lead the group`} onClick={() => onChange({ lead: p.staffId, others: all.filter((x) => x !== p.staffId) })}
          className={cn("inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-amber-500", lead ? "bg-amber-400 text-amber-950" : "text-slate-600 ring-1 ring-slate-300 hover:bg-amber-50 hover:text-amber-900")}><Crown className="h-3.5 w-3.5" aria-hidden /> {lead ? "Leads" : "Lead"}</button>}
      </li>)
  }
  const list = (name: string | null, of: Person[]) => of.length > 0 && <>{name && <p className="px-1 pt-1 text-xs font-medium text-slate-500">{name}</p>}<ul className="space-y-1">{of.map(row)}</ul></>
  return (
    <div id={id} role="group" aria-label="Who will do it?" className="space-y-2">
      <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-50 p-2">
        {people.length === 0 ? <p className="p-3 text-sm text-slate-500">There is nobody on the Staff page yet.</p> : near.length > 0 && rest.length > 0 ? <>{list(teamName ? `Team of ${teamName}` : "The team", near)}{list("Others", rest)}</> : list(null, people)}
      </div>
      <p className="text-xs text-slate-500">{group ? `A group of ${all.length}. All of them see this task and its reports. The crown says who leads.` : "Choose more than one person to make it a group task."}</p>
    </div>
  )
}
