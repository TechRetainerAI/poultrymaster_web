"use client"

// Business features: the main switch of Employee Management (757), the three presets and the hours.
// The main switch saves at once, like the other features on the page; the rest saves with its button.

import { useEffect, useState } from "react"
import { Check, ClipboardCheck, ClipboardList, Clock, Code2, ImageIcon, Lightbulb, ListTodo, Loader2, ShieldCheck, Store, Users, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { APPEAR, Chip, Choice, GO, Panel, SwitchRow } from "@/components/generic/work/work-ui"
import { useToast } from "@/hooks/use-toast"
import { invalidateGenericModules } from "@/hooks/use-generic-modules"
import { getWorkSettings, saveWorkSettings } from "@/lib/api/generic-work"
import { suggestedPreset, WEEK_DAYS, withPreset, WORK_PRESETS, type WorkSettings } from "@/lib/generic/work"
import { REPORT_MODES } from "@/lib/generic/report"
import { cn } from "@/lib/utils"

const TASK_SWITCHES = [
  ["selfTasks", Lightbulb, "Own tasks", "Employees may start something themselves: what, why and the result. A manager sees it."],
  ["approval", ShieldCheck, "Manager approval", "Only a manager can say a task is done: the owner, an admin, or the lead of that software. A manager can also send it back."],
  ["codeLinks", Code2, "Code links", "Links to pull requests, commits and branches on a task."],
  ["taskReport", ClipboardCheck, "Task report", "Who did a task hands it in with a short report: code changes, database changes and app settings changes, yes or no, and what changed."],
  ["proof", ImageIcon, "Pictures of the work", "Add or paste screenshots on a task."],
] as const
const PRESET_ICON = { SoftwareTeam: Code2, ServiceShop: Wrench, RetailDesk: Store }
const BOX = "space-y-4 rounded-xl border border-slate-200 p-4"

export function EmployeeManagementCard({ industry }: { industry?: string | null }) {
  const software = industry === "SaaS"
  const { toast } = useToast()
  const [saved, setSaved] = useState<WorkSettings | null>(null)
  const [s, setS] = useState<WorkSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")

  useEffect(() => { getWorkSettings().then((x) => { setSaved(x); setS(x) }).catch((e) => setProblem(e?.message ?? "Could not load Employee Management.")) }, [])

  // From the menu (#employee-management): the card is drawn after the page, so the browser cannot find it by itself.
  const loaded = saved !== null
  useEffect(() => { if (loaded && window.location.hash === "#employee-management") document.getElementById("employee-management")?.scrollIntoView({ block: "start" }) }, [loaded])

  const save = async (next: WorkSettings) => {
    setBusy(true); setProblem("")
    try {
      await saveWorkSettings(next)
      const x = { ...next, saved: true }
      setSaved(x); setS(x); invalidateGenericModules(); toast({ title: "Saved" })
    } catch (e: any) { setProblem(e?.message ?? "It was not saved.") } finally { setBusy(false) }
  }
  // The first time, the preset that fits the business type is filled in.
  const flip = () => { if (saved) void save(saved.saved ? { ...saved, isOn: !saved.isOn } : withPreset({ ...saved, isOn: true }, suggestedPreset(industry), software)) }
  const set = (p: Partial<WorkSettings>) => setS((x) => (x ? { ...x, ...p } : x))
  const changed = s !== null && saved !== null && JSON.stringify(s) !== JSON.stringify(saved)

  return (
    <Panel id="employee-management" icon={Users} title="Employee Management" hint="One place for your team: their day, their tasks and their reports. When it is on, you find it in the menu under Employees, Employee Management. No location is ever recorded."
      actions={saved ? <Switch id="work-main" aria-label="Employee Management" className="data-[state=checked]:bg-emerald-600" checked={saved.isOn} disabled={busy} onCheckedChange={flip} /> : !problem && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}>
      {(problem || (saved?.isOn && s)) && (
        <>
          {problem && <p role="alert" className="text-sm text-rose-700">{problem}</p>}
          {saved?.isOn && s && (
            <div className={cn("space-y-4", APPEAR)}>
              <div>
                <p className="mb-2 text-sm font-semibold text-slate-800">What kind of team is it?</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  {WORK_PRESETS.map((p) => {
                    const Icon = PRESET_ICON[p.key], on = s.preset === p.key
                    return (
                      <button key={p.key} type="button" aria-pressed={on} disabled={busy} onClick={() => setS(withPreset(s, p.key, software))}
                        className={cn("relative flex flex-col items-start rounded-xl border-2 p-4 text-left outline-none transition hover:shadow-sm focus-visible:ring-2 focus-visible:ring-emerald-500", on ? "border-emerald-500 bg-emerald-50/60" : "border-slate-200 bg-white hover:border-emerald-300")}>
                        <span className={cn("mb-3 grid h-10 w-10 place-items-center rounded-xl", on ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600")}><Icon className="h-5 w-5" aria-hidden /></span>
                        {on && <Check className="absolute right-3 top-3 h-5 w-5 text-emerald-600" aria-hidden />}
                        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">{p.label}{p.key === suggestedPreset(industry) && <Chip tone="emerald">Fits you</Chip>}</span>
                        <span className="mt-1 text-xs text-slate-600">{p.hint}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <div className="space-y-4">
                  <div className={BOX}>
                    <SwitchRow id="work-attendance" icon={Clock} label="Work sessions" hint="Start and end on My day." checked={s.attendanceOn} disabled={busy} onChange={(v) => set({ attendanceOn: v })} />
                    {s.attendanceOn && (
                      <div className="space-y-3 border-t border-slate-100 pt-4">
                        <Choice label="Hours" value={s.hoursMode} disabled={busy} onChange={(k) => set({ hoursMode: k })} options={[["Flexible", "Flexible hours"], ["Fixed", "Fixed hours"]]} />
                        {s.hoursMode === "Flexible" ? <p className="text-xs text-slate-500">Any time, any number of sessions a day. Nobody is marked late.</p> : (
                          <>
                            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Working days">
                              {WEEK_DAYS.map(([n, label]) => { const on = s.workDays.includes(n); return (
                                <button key={n} type="button" aria-pressed={on} disabled={busy} onClick={() => set({ workDays: on ? s.workDays.filter((d) => d !== n) : [...s.workDays, n].sort() })}
                                  className={cn("h-10 w-11 rounded-xl text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500", on ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>{label}</button>) })}
                            </div>
                            <div className="flex flex-wrap items-end gap-3">
                              <label className="space-y-1 text-xs text-slate-600"><span className="block">Start</span><Input id="work-start" type="time" className="h-10 w-32 rounded-xl" value={s.workStart} onChange={(e) => set({ workStart: e.target.value })} /></label>
                              <label className="space-y-1 text-xs text-slate-600"><span className="block">End</span><Input id="work-end" type="time" className="h-10 w-32 rounded-xl" value={s.workEnd} onChange={(e) => set({ workEnd: e.target.value })} /></label>
                              <label className="space-y-1 text-xs text-slate-600"><span className="block">Late after (minutes)</span><Input id="work-late" type="number" min={0} max={240} className="h-10 w-32 rounded-xl" value={s.lateAfter} onChange={(e) => set({ lateAfter: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></label>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <div className={BOX}>
                    <div className="flex items-center gap-3"><span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", s.report === "Off" ? "bg-slate-100 text-slate-600" : "bg-emerald-50 text-emerald-700")}><ClipboardList className="h-4 w-4" aria-hidden /></span>
                      <p className="text-sm font-medium text-slate-900">Final report of the day<span className="block text-xs font-normal text-slate-500">Code, database and app settings changes. The sessions and tasks are added by themselves.</span></p></div>
                    <Choice label="Final report of the day" value={s.report} disabled={busy} idFor={(k) => `work-report-${k}`} onChange={(report) => set({ report })} options={REPORT_MODES.map(([k, label]) => [k, label] as const)} />
                    <p className="text-xs text-slate-500">{REPORT_MODES.find(([k]) => k === s.report)?.[2]}{s.report !== "Off" && " You read them in Team reports."}</p>
                  </div>
                </div>
                {(software || s.tasksOn) && (
                  <div className={BOX}>
                    <SwitchRow id="work-tasks" icon={ListTodo} label="Tasks" hint="Each person sees their own work on My day." checked={s.tasksOn} disabled={busy} onChange={(v) => set({ tasksOn: v })} />
                    {s.tasksOn && <div className="space-y-4 border-t border-slate-100 pt-4">{TASK_SWITCHES.map(([key, Icon, label, hint]) => <SwitchRow key={key} id={`work-${key}`} icon={Icon} label={label} hint={hint} checked={s[key]} disabled={busy} onChange={(v) => set({ [key]: v })} />)}</div>}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button id="work-save" type="button" className={cn(GO, "rounded-xl px-6")} disabled={busy || !changed} onClick={() => save(s)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save</Button>
                {changed && <><Button type="button" variant="ghost" className="rounded-xl" disabled={busy} onClick={() => setS(saved)}>Undo</Button><span className="text-sm text-amber-800">You have changes that are not saved.</span></>}
              </div>
            </div>
          )}
        </>
      )}
    </Panel>
  )
}
