"use client"

// My day (757): a person's own work sessions. Start, end, as often as needed; no location, no "you are late"
// with flexible hours. Then their own tasks (758) and the daily report (759).

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, CloudOff, Link2Off, Power, RefreshCw } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { DailyReport } from "@/components/generic/work/daily-report"
import { MyHours } from "@/components/generic/work/my-hours"
import { MyTasks } from "@/components/generic/work/my-tasks"
import { SessionHero } from "@/components/generic/work/session-hero"
import { MyTeam } from "@/components/generic/work/team-bits"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { WorkTabs } from "@/components/generic/work/work-tabs"
import { Bones, Panel } from "@/components/generic/work/work-ui"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { endSession, getMyDay, startSession, type MyDay } from "@/lib/api/generic-work"
import { byDay, durationText, sessionsOn } from "@/lib/generic/work"
import { cn } from "@/lib/utils"

export default function MyDayPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const { canOpen } = usePermissions()
  const { leadsTeam } = useGenericModules()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const [data, setData] = useState<MyDay | null>(null)
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [changed, setChanged] = useState(0)
  // A final report may finish tasks, so the list of tasks is read again.
  const [sent, setSent] = useState(0)

  const load = useCallback(async () => {
    try { setData(await getMyDay()); setProblem(""); setNow(Date.now()); setChanged((n) => n + 1) } catch (e: any) { setProblem(e?.message ?? "Could not load your day.") }
  }, [])
  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    setData(null); void load()
  }, [activeFarmType, activeFarmId, load, router])
  // The clock on the screen; nothing is sent.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])

  // Required only reminds: the session has ended either way.
  const remind = data?.report?.mode === "Required" && !data.report.sentAt ? "Your final report is not sent yet. You find it on this page." : undefined
  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await what(); toast({ title: done, description: done === "Session ended" ? remind : undefined }) } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    await load(); setBusy(false)
  }
  const finishAt = async (at: string) => { await endSession(at); toast({ title: "Session ended", description: remind }); await load() }

  const today = useMemo(() => byDay(data?.sessions ?? [], now).find((d) => d.day === data?.today), [data, now])
  const open = data?.open ?? null
  const on = sessionsOn(data?.settings)
  const tasks = Boolean(data?.settings.isOn && data.settings.tasksOn)
  // With sessions off, only a company that has used them still sees them. Main switch off: only a running one, so it can be ended.
  const showSessions = on || open !== null || Boolean(data?.settings.isOn && data.sessions.length > 0)
  const report = data?.report ?? null
  const todayText = today ? `${durationText(today.minutes)}${today.sessions.length > 1 ? ` in ${today.sessions.length} sessions` : ""}` : ""
  const two = (tasks || report !== null) && showSessions

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className={cn("mx-auto space-y-5", two || leadsTeam ? "max-w-7xl" : "max-w-4xl")}>
            <WorkTabs />
            <div className="flex items-center gap-2">
              <button onClick={() => router.back()} className="grid h-9 w-9 place-items-center rounded-full transition hover:bg-slate-200" title="Go back"><ArrowLeft className="h-5 w-5 text-slate-600" /></button>
              <h1 className="text-xl font-semibold text-slate-900">My day</h1>
            </div>

            {problem ? (
              <Panel icon={CloudOff} tone="rose" title="Your day could not be loaded" hint={<span role="alert">{problem}</span>} actions={<Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4" /> Try again</Button>} />
            ) : !data ? (
              <Bones />
            ) : !showSessions && !tasks && !(data.settings.isOn && (data.settings.report ?? "Off") !== "Off") ? (
              <Panel icon={Power} tone="slate" title="Employee Management is switched off" hint="The owner or an admin can switch it on in Setup, Business features." />
            ) : !data.staff ? (
              <>
              {leadsTeam && <MyTeam key={`team-${activeFarmId}`} />}
              <Panel icon={Link2Off} tone="amber" title="Your login is not connected to your name yet" hint={leadsTeam ? "To record your own day here too, add yourself on the Staff page and connect your login to your name. It is done once." : "Sessions, tasks and reports belong to a person on the Staff page. Ask whoever looks after that page to connect your login to your name. It is done once."}
                actions={canOpen("/generic-staff") && <Button asChild variant="outline"><Link href="/generic-staff">Open the Staff page</Link></Button>} />
              </>
            ) : (
              <>
                <SessionHero name={data.staff.name} today={data.today} open={open} on={on} showSessions={showSessions} todayText={todayText} done={Boolean(report?.sentAt && report.day === data.today)}
                  hours={on && data.settings.hoursMode === "Fixed" ? `Working hours: ${data.settings.workStart} to ${data.settings.workEnd}` : null}
                  busy={busy} onStart={() => run(startSession, "Session started")} onEnd={() => run(() => endSession(), "Session ended")} onEndAt={finishAt} />
                {leadsTeam && <MyTeam key={`team-${activeFarmId}`} onChanged={load} />}
                <div className={cn("grid items-start gap-5", two && "lg:grid-cols-[minmax(0,1fr)_340px]")}>
                  {(tasks || report) && <div className="min-w-0 space-y-5">
                    {tasks && <MyTasks key={`${activeFarmId}-${sent}`} left={report?.left} onChanged={load} />}
                    {report && <DailyReport key={`report-${activeFarmId}`} state={report} name={data.staff.name} today={data.today} changed={changed} now={now} onSent={() => { setSent((n) => n + 1); return load() }} />}
                  </div>}
                  {showSessions && <MyHours key={`hours-${activeFarmId}`} sessions={data.sessions} today={data.today} now={now} />}
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
