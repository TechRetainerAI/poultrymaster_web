"use client"

// The top of My day: a greeting and the one button that matters now. White while resting, green while working,
// amber when the last session was never ended.

import { useEffect, useState, type ReactNode } from "react"
import { AlarmClock, CheckCircle2, Coffee, Loader2, Play, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EndTimeForm } from "@/components/generic/work/end-time-form"
import { APPEAR, GO, LiveDot } from "@/components/generic/work/work-ui"
import type { WorkSession } from "@/lib/api/generic-work"
import { clockText, runningClock } from "@/lib/generic/work"
import { fmtBusinessDate, zonedParts } from "@/lib/regional/business-time"
import { currentCompanyTimeZone } from "@/lib/utils/company-datetime"
import { cn } from "@/lib/utils"

/** Ticks by itself, so the page around it does not draw again every second. Nothing is sent. */
function BigClock({ from }: { from: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  return <p id="running" role="timer" className="text-5xl font-semibold tabular-nums tracking-tight sm:text-6xl">{runningClock(from, now)}</p>
}

const greeting = () => { const h = zonedParts(currentCompanyTimeZone(), new Date()).hour; return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening" }

export function SessionHero({ name, today, open, on, showSessions, todayText, hours, done, busy, onStart, onEnd, onEndAt }: {
  name: string; today: string; open: WorkSession | null
  /** Sessions can be started. */
  on: boolean
  showSessions: boolean
  /** "2 h 10 min in 2 sessions", empty before the first one. */
  todayText: string
  /** Fixed hours, as a line of text. */
  hours: string | null
  /** The report of today is sent. */
  done: boolean
  busy: boolean; onStart: () => void; onEnd: () => void; onEndAt: (at: string) => Promise<void>
}) {
  const [earlier, setEarlier] = useState(false)
  useEffect(() => { if (!open) setEarlier(false) }, [open])
  const first = name.trim().split(/\s+/)[0], date = fmtBusinessDate(today, { weekday: "long", day: "numeric", month: "long" })
  const live = !!open && !open.forgotten
  const hello = (main: ReactNode, sub: ReactNode) => (
    <div className="min-w-0 flex-1 basis-64 space-y-1">
      <p className={cn("text-sm font-medium", live ? "text-emerald-100" : "text-slate-500")}>{date}</p>
      {main}
      <div className={cn("text-sm", live ? "text-emerald-50" : "text-slate-600")}>{sub}</div>
    </div>
  )
  const title = (t: string) => <p className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">{t}</p>

  if (open?.forgotten) return (
    <section className={cn("rounded-2xl border border-amber-300 bg-amber-50 p-5 shadow-sm sm:p-6", APPEAR)}>
      <div className="flex flex-wrap items-start gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-amber-200 text-amber-900"><AlarmClock className="h-6 w-6" aria-hidden /></span>
        <div className="min-w-0 flex-1 basis-64 space-y-3">
          <div><p className="text-xl font-semibold text-slate-900">You did not end your last session</p>
            <p className="text-sm text-slate-700">It started on {fmtBusinessDate(open.day, { weekday: "long", day: "numeric", month: "long" })} at {clockText(open.startedAt)}. Save the end time, then you can start a new one.</p></div>
          <EndTimeForm key={open.sessionId} id="forgot-end" startedAt={open.startedAt} label="When did you finish?" onSave={onEndAt} />
        </div>
      </div>
    </section>
  )
  if (live) return (
    <section className={cn("rounded-2xl bg-gradient-to-br from-emerald-700 to-emerald-600 p-5 text-white shadow-md sm:p-7", APPEAR)}>
      <div className="flex flex-wrap items-center gap-5">
        {hello(<BigClock from={open.startedAt} />, <span className="inline-flex flex-wrap items-center gap-2"><LiveDot className="text-emerald-200" /> Working since {clockText(open.startedAt)}{open.day !== today ? ` (${fmtBusinessDate(open.day, { weekday: "long" })})` : ""}{todayText && `, today ${todayText}`}</span>)}
        <div className="flex w-full flex-col items-stretch gap-1 sm:w-auto sm:items-center">
          <Button id="end-session" className="h-14 rounded-xl bg-white px-8 text-base font-semibold text-emerald-800 shadow-sm transition hover:bg-emerald-50 active:scale-[0.98]" disabled={busy} onClick={onEnd}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Square className="h-4 w-4 fill-current" />} End session</Button>
          {!earlier && <button type="button" id="finished-earlier" className="min-h-9 rounded-lg px-3 text-sm text-emerald-50 underline-offset-4 hover:underline" onClick={() => setEarlier(true)}>I finished earlier</button>}
        </div>
      </div>
      {earlier && <div className={cn("mt-4 rounded-xl bg-white p-4", APPEAR)}><EndTimeForm id="earlier-end" startedAt={open.startedAt} label="When did you finish?" onSave={onEndAt} onCancel={() => setEarlier(false)} /></div>}
    </section>
  )
  return (
    <section className={cn("rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-5 shadow-sm sm:p-7", APPEAR)}>
      <div className="flex flex-wrap items-center gap-5">
        {hello(title(done ? `Well done today, ${first}` : `${greeting()}, ${first}`), !showSessions ? "Here is your day."
          : !on ? "Work sessions are switched off now. What you did before is under My hours."
          : <>{done ? <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> Your report is sent.{todayText && ` You worked ${todayText}.`}</span>
            : todayText ? <span className="inline-flex items-center gap-1.5"><Coffee className="h-4 w-4 text-emerald-600" /> On a break. So far today: {todayText}.</span>
            : "Ready when you are. Stop and start again as often as you need."}{hours && <span className="block text-slate-500">{hours}</span>}</>)}
        {on && <Button id="start-session" className={cn(GO, "h-14 w-full rounded-xl px-8 text-base font-semibold sm:w-auto")} disabled={busy} onClick={onStart}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-5 w-5 fill-current" />} {todayText ? "Start again" : "Start working"}</Button>}
      </div>
    </section>
  )
}
