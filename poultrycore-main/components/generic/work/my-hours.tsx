"use client"

// My day: the week as seven bars. A bar opens its day, so two weeks of sessions fit in one small panel.

import { useMemo, useState } from "react"
import { Clock } from "lucide-react"
import { Chip, Choice, LiveDot, Panel } from "@/components/generic/work/work-ui"
import type { WorkSession } from "@/lib/api/generic-work"
import { byDay, clockText, durationText, minutesOf, weekOf } from "@/lib/generic/work"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export function MyHours({ sessions, today, now }: { sessions: WorkSession[]; today: string; now: number }) {
  const [week, setWeek] = useState<"this" | "last">("this")
  const [picked, setPicked] = useState<string | null>(null)
  const days = useMemo(() => new Map(byDay(sessions, now).map((d) => [d.day, d])), [sessions, now])
  const line = weekOf(today, week === "this" ? 0 : 1)
  const minutes = line.map((d) => days.get(d)?.minutes ?? 0), total = minutes.reduce((a, b) => a + b, 0), most = Math.max(60, ...minutes)
  // Without a choice: today, or the last day that was worked in the week before.
  const day = picked && line.includes(picked) ? picked : week === "this" ? today : [...line].reverse().find((d) => days.has(d)) ?? line[4]
  const shown = days.get(day)

  return (
    <Panel id="my-hours" icon={Clock} title="My hours" hint={<><span className="font-semibold tabular-nums text-slate-800">{durationText(total)}</span> {week === "this" ? "this week" : "last week"}</>}>
      <Choice label="Week" value={week} onChange={(w) => { setWeek(w); setPicked(null) }} options={[["this", "This week"], ["last", "Last week"]]} />
      <div className="grid grid-cols-7 gap-1.5">
        {line.map((d, i) => {
          const on = d === day, ahead = d > today
          return (
            <button key={d} type="button" disabled={ahead} aria-pressed={on} aria-label={`${fmtBusinessDate(d, { weekday: "long", day: "numeric", month: "long" })}: ${durationText(minutes[i])}`} onClick={() => setPicked(d)}
              className={cn("group flex flex-col items-center gap-1.5 rounded-lg pb-1.5 pt-2 outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500", on ? "bg-emerald-50" : !ahead && "hover:bg-slate-50")}>
              <span className="flex h-20 w-full items-end justify-center"><span className={cn("w-5 rounded-md transition-all duration-500 motion-reduce:transition-none", minutes[i] === 0 ? "bg-slate-200" : on ? "bg-emerald-600" : "bg-emerald-300 group-hover:bg-emerald-400")} style={{ height: minutes[i] === 0 ? 4 : `${Math.max(8, (minutes[i] / most) * 100)}%` }} /></span>
              <span className={cn("text-xs", on ? "font-semibold text-emerald-800" : ahead ? "text-slate-400" : "text-slate-600")}>{fmtBusinessDate(d, { weekday: "short" })}</span>
            </button>
          )
        })}
      </div>
      <div className="border-t border-slate-100 pt-4">
        <p className="flex items-baseline justify-between gap-2 text-sm font-medium text-slate-900"><span>{day === today ? "Today" : fmtBusinessDate(day, { weekday: "long", day: "numeric", month: "short" })}</span><span id="today-total" className="tabular-nums">{durationText(shown?.minutes ?? 0)}</span></p>
        {!shown ? <p className="mt-1 text-sm text-slate-500">{day === today ? "No sessions yet." : "No sessions."}</p> : (
          <ol className="mt-3 space-y-3 border-l-2 border-slate-200 pl-4">
            {shown.sessions.map((s) => (
              <li key={s.sessionId} className="relative text-sm">
                <span className={cn("absolute -left-[22px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white", s.endedAt ? "bg-emerald-300" : "bg-emerald-600")} aria-hidden />
                <div className="flex justify-between gap-2"><span className="tabular-nums text-slate-800">{clockText(s.startedAt)} to {s.endedAt ? clockText(s.endedAt, s.day) : s.forgotten ? "not ended" : "now"}</span><span className="tabular-nums text-slate-500">{durationText(minutesOf(s, now))}</span></div>
                {(s.lateMinutes != null || s.correctedBy || !s.endedAt) && <div className="mt-1 flex flex-wrap gap-1.5">
                  {!s.endedAt && !s.forgotten && <Chip tone="emerald"><LiveDot className="scale-75" /> Working</Chip>}
                  {s.lateMinutes != null && <Chip tone="amber">{durationText(s.lateMinutes)} late</Chip>}
                  {s.correctedBy && <Chip title={`End time typed in by ${s.correctedBy}`}>Corrected</Chip>}</div>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </Panel>
  )
}
