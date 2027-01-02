"use client"

// The part of a daily report that fills itself in (759): sessions, tasks, links and pictures of one day. The employee
// and the manager look at the same thing.

import { Clock, ExternalLink } from "lucide-react"
import { FileThumbs } from "@/components/generic/software/software-shell"
import type { ReportFacts as Facts, ReportCarry } from "@/lib/api/generic-work"
import { didText } from "@/lib/generic/report"
import { linkName } from "@/lib/generic/tasks"
import { clockText, durationText, minutesOf } from "@/lib/generic/work"

export function ReportFacts({ facts, now, partly = false }: { facts: Facts; now: number; /** Read by a team lead: only their own software. */ partly?: boolean }) {
  const { sessions, tasks } = facts
  if (sessions.length === 0 && tasks.length === 0) return <p className="text-sm text-slate-500">{partly ? "No tasks of your software on this day." : "Nothing was written down for this day."}</p>
  return (
    <div className="space-y-3 text-sm">
      {sessions.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-slate-700"><Clock className="h-4 w-4 text-emerald-600" aria-hidden /><b className="mr-1 text-slate-900">{durationText(sessions.reduce((n, s) => n + minutesOf(s, now), 0))}</b>
          {sessions.map((s) => <span key={s.sessionId} className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs tabular-nums">{clockText(s.startedAt)} to {s.endedAt ? clockText(s.endedAt, s.day) : s.forgotten ? "not ended" : "now"}</span>)}</p>
      )}
      {tasks.length > 0 && (
        <ul className="space-y-2">
          {tasks.map((t) => (
            <li key={t.itemId} className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-3">
              <p className="break-words"><span className="font-medium text-slate-900">{t.title}</span> <span className="text-xs text-slate-500">{t.number}{t.productName && `, ${t.productName}`}</span></p>
              <p className="break-words text-slate-600">{didText(t)}</p>
              {t.links.length > 0 && <p className="flex flex-wrap gap-x-3 gap-y-1">{t.links.map((u) => <a key={u} className="inline-flex min-w-0 items-center gap-1 text-violet-700 hover:underline" href={/^https?:\/\//i.test(u) ? u : undefined} target="_blank" rel="noopener noreferrer" title={u}><ExternalLink className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{linkName(u)}</span></a>)}</p>}
              <FileThumbs files={t.proof} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function ReportCarryList({ carry }: { carry: ReportCarry[] }) {
  if (carry.length === 0) return null
  return (
    <div className="space-y-1 text-sm">
      <p className="text-xs font-medium text-slate-600">Still to finish</p>
      <ul className="space-y-1">{carry.map((c) => <li key={c.itemId} className="break-words text-slate-800">{c.title} <span className="text-xs text-slate-500">{c.number}</span>{c.note && <span className="text-slate-600">: {c.note}</span>}</li>)}</ul>
    </div>
  )
}
