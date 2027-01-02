"use client"

// The top of Team tasks (760): how the team stands in one look, and the one button that matters.

import type { ReactNode } from "react"
import { APPEAR, Face } from "@/components/generic/work/work-ui"
import type { TeamPerson } from "@/lib/api/generic-tasks"
import { cn } from "@/lib/utils"

export interface TeamNumbers { open: number; working: number; waiting: number; late: number }

/** Four numbers. On white, or on the green of the hero. */
export function Numbers({ n, dark = false, id }: { n: TeamNumbers; dark?: boolean; id?: string }) {
  return (
    <dl id={id} className="grid grid-cols-4 gap-2 sm:gap-3">
      {([["Open", n.open, ""], ["Working", n.working, "text-emerald-700"], ["For you", n.waiting, n.waiting ? "text-violet-700" : ""], ["Late", n.late, n.late ? "text-rose-700" : ""]] as const).map(([label, x, tone]) => (
        <div key={label} className={cn("flex flex-col-reverse rounded-xl px-2 py-2.5 text-center", dark ? "bg-white/10 ring-1 ring-inset ring-white/15" : "bg-slate-50")}>
          <dt className={cn("text-xs", dark ? "text-emerald-50" : "text-slate-500")}>{label}</dt>
          <dd className={cn("text-2xl font-semibold tabular-nums", dark ? "text-white" : tone || "text-slate-900")}>{x}</dd>
        </div>))}
    </dl>
  )
}

/** Faces on top of each other, at most six. */
export function Faces({ people }: { people: TeamPerson[] }) {
  const first = people.slice(0, 6)
  return (
    <span className="flex items-center">{first.map((p, n) => <span key={p.staffId} title={p.name} className={cn("rounded-full ring-2 ring-emerald-700", n > 0 && "-ml-2.5")}><Face name={p.name} className="h-9 w-9 text-xs" /></span>)}
      {people.length > first.length && <span className="ml-2 text-sm text-emerald-50">and {people.length - first.length} more</span>}</span>
  )
}

export function TeamHero({ numbers, people, title, children }: { numbers: TeamNumbers; people: TeamPerson[]; title: string; children: ReactNode }) {
  return (
    <section className={cn("relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-800 via-emerald-700 to-emerald-600 p-5 text-white shadow-md sm:p-7", APPEAR)}>
      <span className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-white/10" aria-hidden /><span className="pointer-events-none absolute -bottom-32 right-32 h-56 w-56 rounded-full bg-white/5" aria-hidden />
      <div className="relative space-y-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1 basis-64 space-y-2"><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Team tasks</h1><p className="text-sm text-emerald-50">{title}</p>{people.length > 0 && <Faces people={people} />}</div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">{children}</div>
        </div>
        <Numbers id="team-counts" n={numbers} dark />
      </div>
    </section>
  )
}
