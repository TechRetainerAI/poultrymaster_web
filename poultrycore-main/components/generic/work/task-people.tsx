"use client"

// Who works on a task, in the task windows (761).

import { Crown, Lightbulb, User, Users } from "lucide-react"
import { Chip, Face } from "@/components/generic/work/work-ui"
import type { BoardItem } from "@/lib/api/generic-software-work"

export function TaskPeople({ t, me }: { t: Pick<BoardItem, "people" | "origin">; me: number | null }) {
  const group = t.people.length > 1
  return (
    <section aria-label="Who works on it" className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
      <p className="flex items-center gap-2 text-xs font-medium text-slate-600">{group ? <Users className="h-4 w-4" aria-hidden /> : <User className="h-4 w-4" aria-hidden />}<span className="flex-1">{group ? `Group of ${t.people.length}` : "Who works on it"}</span>{t.origin === "Self" && <Chip tone="teal"><Lightbulb className="h-3 w-3" aria-hidden /> Own idea</Chip>}</p>
      {t.people.length === 0 && <p className="text-sm text-slate-500">Nobody yet</p>}
      <ul className="space-y-2">{t.people.map((p) => (
        <li key={p.staffId} className="flex items-center gap-2.5"><Face name={p.name ?? "?"} className="h-9 w-9 text-xs" /><span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">{p.name}{p.staffId === me && " (me)"}</span>
          {group && p.lead && <Chip tone="amber"><Crown className="h-3 w-3" aria-hidden /> Leads</Chip>}</li>))}</ul>
    </section>
  )
}
