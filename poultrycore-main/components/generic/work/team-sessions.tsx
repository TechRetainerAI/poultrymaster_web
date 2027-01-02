"use client"

// Attendance page (757): who is working now, and everybody's sessions of the chosen day. Shown only while work
// sessions are on; the marks below it (Present, Absent, Late ...) are a separate record and stay as they were.

import { useCallback, useEffect, useState } from "react"
import { AlarmClock, CalendarClock, Loader2, Pencil, RefreshCw, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EndTimeForm } from "@/components/generic/work/end-time-form"
import { Chip, Empty, Face, LiveDot, Panel } from "@/components/generic/work/work-ui"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { fixSessionEnd, getTeamDay, type TeamDay, type WorkSession } from "@/lib/api/generic-work"
import { clockText, dayLine, durationText, minutesOf, sessionsOn } from "@/lib/generic/work"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export function TeamSessions({ day }: { day: string }) {
  const { workOn } = useGenericModules()
  const { can } = usePermissions()
  const { toast } = useToast()
  const mayFix = (can as (k: string) => boolean)("generic.attendance.edit")
  const [data, setData] = useState<TeamDay | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")
  const [now, setNow] = useState(() => Date.now())
  const [fix, setFix] = useState<{ name: string; s: WorkSession } | null>(null)

  const load = useCallback(async () => {
    if (!day) return
    setBusy(true)
    try { setData(await getTeamDay(day)); setProblem(""); setNow(Date.now()) } catch (e: any) { setProblem(e?.message ?? "Could not load the sessions.") } finally { setBusy(false) }
  }, [day])
  useEffect(() => { if (workOn) void load() }, [workOn, load])
  if (!workOn || (data && !sessionsOn(data.settings))) return null

  const people = data?.people ?? []
  const working = people.filter((p) => p.open && !p.open.forgotten)
  const forgot = people.filter((p) => p.open?.forgotten)
  const worked = people.filter((p) => p.sessions.length > 0)
  const noLogin = people.filter((p) => !p.hasLogin).length
  const total = (p: TeamDay["people"][number]) => p.sessions.reduce((t, s) => t + minutesOf(s, now), 0)
  const line = data ? dayLine(worked.map((p) => p.sessions), data.day, now) : null
  const hour = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:00`

  return (
    <div id="team-sessions" className="mb-4">
      <Panel icon={Users} title="Work sessions" hint={data ? fmtBusinessDate(data.day, { weekday: "long", day: "numeric", month: "long" }) : undefined}
        actions={<Button variant="outline" className="rounded-xl" onClick={load} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}<span className="sr-only sm:not-sr-only">Refresh</span></Button>}>
        {problem && <p role="alert" className="text-sm text-rose-700">{problem}</p>}
        {data && line && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {working.length === 0 ? <Chip className="py-1.5">Nobody is working right now</Chip>
                : <><span className="mr-1 inline-flex items-center gap-2 font-medium text-emerald-700"><LiveDot /> Working now</span>
                  {working.map((p) => <span key={p.staffId} className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 py-1 pl-1 pr-3"><Face name={p.name} className="h-7 w-7 text-xs" /><span className="font-medium text-slate-900">{p.name}</span><span className="text-slate-600">since {clockText(p.open!.startedAt)}</span></span>)}</>}
            </div>
            {forgot.map((p) => (
              <div key={p.staffId} className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                <AlarmClock className="h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 basis-52">{p.name} did not end the session of {fmtBusinessDate(p.open!.day, { weekday: "short", day: "numeric", month: "short" })}, {clockText(p.open!.startedAt)}.</span>
                {mayFix && <Button size="sm" variant="outline" className="rounded-lg bg-white" onClick={() => setFix({ name: p.name, s: p.open! })}>Set the end time</Button>}
              </div>
            ))}
            {worked.length === 0 ? <Empty icon={CalendarClock} title={`No sessions on ${fmtBusinessDate(data.day, { day: "numeric", month: "long" })}`}>They appear here as soon as somebody starts on My day.</Empty> : (
              <div>
                <div className="mb-1 hidden justify-between text-xs tabular-nums text-slate-500 md:ml-[248px] md:mr-28 md:flex" aria-hidden><span>{hour(line.start)}</span><span>{hour((line.start + line.end) / 2)}</span><span>{hour(line.end)}</span></div>
                <ul className="divide-y divide-slate-100">
                  {worked.map((p, n) => (
                    <li key={p.staffId} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-3 md:grid-cols-[232px_1fr_96px]">
                      <span className="flex min-w-0 items-center gap-3"><Face name={p.name} live={!!p.open && !p.open.forgotten} /><span className="min-w-0"><span className="block truncate text-sm font-medium text-slate-900">{p.name}</span>{p.role && <span className="block truncate text-xs text-slate-500">{p.role}</span>}</span></span>
                      <span className="text-right text-sm font-semibold tabular-nums text-slate-900 md:order-3">{durationText(total(p))}</span>
                      <div className="col-span-2 min-w-0 space-y-2 md:col-span-1">
                        <div className="relative h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden>{line.lines[n].map((s, i) => <span key={i} className={cn("absolute inset-y-0 rounded-full", p.sessions[i].endedAt ? "bg-emerald-400" : p.sessions[i].forgotten ? "bg-amber-400" : "bg-emerald-600")} style={{ left: `${s.left}%`, width: `${s.width}%` }} />)}</div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          {p.sessions.map((s) => (
                            <span key={s.sessionId} className="inline-flex flex-wrap items-center gap-1.5 tabular-nums">
                              {clockText(s.startedAt)} to {s.endedAt ? clockText(s.endedAt, s.day) : s.forgotten ? "not ended" : "now"}
                              {s.lateMinutes != null && <Chip tone="amber">{durationText(s.lateMinutes)} late</Chip>}
                              {s.correctedBy && <Chip>Corrected by {s.correctedBy}</Chip>}
                              {mayFix && s.endedAt && <button type="button" className="grid h-7 w-7 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-800" title="Correct the end time" aria-label={`Correct the end time of ${p.name}`} onClick={() => setFix({ name: p.name, s })}><Pencil className="h-3.5 w-3.5" /></button>}
                            </span>
                          ))}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {noLogin > 0 && <p className="text-xs text-slate-500">{noLogin === 1 ? "1 person has" : `${noLogin} people have`} no login connected on the Staff page, so they cannot start a session.</p>}
          </>
        )}
      </Panel>
      <Dialog open={fix !== null} onOpenChange={(o) => { if (!o) setFix(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>End time for {fix?.name}</DialogTitle></DialogHeader>
          {fix && <EndTimeForm key={fix.s.sessionId} id="fix-end" startedAt={fix.s.endedAt ?? fix.s.startedAt} label={`Started ${fmtBusinessDate(fix.s.day, { day: "numeric", month: "short" })} at ${clockText(fix.s.startedAt)}. Ended at`}
            onCancel={() => setFix(null)} onSave={async (at) => { await fixSessionEnd(fix.s.sessionId, at); setFix(null); toast({ title: "End time saved" }); await load() }} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}
