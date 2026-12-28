"use client"

// Time log (migration 737): my week and timer, the team's weeks to approve, and what an hour costs
// and earns (only for people who may see pay).

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { Check, ChevronLeft, ChevronRight, Loader2, Pencil, Play, PlusCircle, Save, Send, Square, Trash2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, F, Loading, Pill, PRIMARY, SoftwareShell, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { ConnectMe } from "@/components/generic/software/quick-add"
import { AskDialog, Failed, Views, type Ask } from "@/components/generic/software/lifecycle-bits"
import { TimeDialog } from "@/components/generic/software/time-dialog"
import { useWorkLookups } from "@/components/generic/software/work-bits"
import { decideWeek, getTeamWeek, getTimeCosts, getTimeWeek, removeTime, runTimer, saveTeamTime, saveTime, saveTimeRate, submitWeek, type TeamWeek, type TimeCosts, type TimeEntry, type TimeWeek } from "@/lib/api/generic-software-work"
import { hoursText, minutesSince, SHEET_STAGES, weekDays, weekStartOf } from "@/lib/generic/software-work"
import { fmtMoney } from "@/lib/currency"
import { addDaysIso, companyMonthStart, companyToday, fmtBusinessDate } from "@/lib/regional/business-time"

const dayName = (d: string) => fmtBusinessDate(d, { weekday: "short", day: "numeric", month: "short" })
const sum = (l: TimeEntry[]) => l.reduce((a, e) => a + e.minutes, 0)
const what = (e: TimeEntry) => [e.itemNumber ?? e.ticketNumber ?? e.changeNumber ?? e.projectName, e.customerName, e.productName].filter(Boolean).join(", ")

export default function TimePage() {
  const rights = useSoftwareRights()
  const [tab, setTab] = useState<"mine" | "team" | "costs">("mine")
  const [day, setDay] = useState(companyToday())
  const views = [{ key: "mine" as const, label: "My hours" }, ...(rights.seeStaff ? [{ key: "team" as const, label: "Team" }] : []), ...(rights.seePay ? [{ key: "costs" as const, label: "Rates and costs" }] : [])]
  const week = weekStartOf(day)
  return (
    <SoftwareShell title="Time log" subtitle="Who worked how long, on what, and which hours a customer pays for.">
      <div className="flex flex-wrap items-center gap-3">
        {views.length > 1 && <Views value={tab} onChange={setTab} views={views} />}
        {tab !== "costs" && <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" aria-label="Week before" onClick={() => setDay(addDaysIso(week, -7))}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="px-1 text-sm text-slate-800">{fmtBusinessDate(week)} to {fmtBusinessDate(addDaysIso(week, 6))}</span>
          <Button size="icon" variant="outline" aria-label="Week after" disabled={week >= weekStartOf(companyToday())} onClick={() => setDay(addDaysIso(week, 7))}><ChevronRight className="h-4 w-4" /></Button>
        </div>}
      </div>
      {tab === "mine" ? <MyWeek day={week} /> : tab === "team" ? <Team day={week} goTo={setDay} /> : <Costs />}
    </SoftwareShell>
  )
}

function useRun(load: () => Promise<unknown>) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  return { busy, run }
}

/** One person's week, day by day. */
function WeekTable({ w, tools }: { w: TimeWeek; tools?: (e: TimeEntry) => React.ReactNode }) {
  if (w.entries.length === 0) return <p className="text-sm text-slate-500">No hours in this week.</p>
  return (
    <div className="space-y-3">
      {weekDays(w.weekStart.slice(0, 10)).map((d) => {
        const list = w.entries.filter((e) => e.date.slice(0, 10) === d)
        return list.length === 0 ? null : (
          <div key={d}><div className="flex justify-between border-b pb-1 text-xs font-medium text-slate-600"><span>{dayName(d)}</span><span className="tabular-nums">{hoursText(sum(list))}</span></div>
            <ul className="divide-y">{list.map((e) => <li key={e.timeId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-[160px] flex-1"><span className="break-words text-slate-800">{e.note || what(e) || "Work"}</span>{e.note && what(e) && <span className="block text-xs text-slate-500">{what(e)}</span>}</span>
              {e.billedChangeNumber ? <Pill tone="bg-emerald-100 text-emerald-800">On {e.billedChangeNumber}</Pill> : e.billable && <Pill tone="bg-violet-100 text-violet-800">Customer pays</Pill>}
              <span className="tabular-nums text-slate-800">{hoursText(e.minutes)}</span>{tools?.(e)}</li>)}</ul></div>)
      })}
      <div className="flex justify-between border-t pt-2 text-sm font-semibold"><span>Whole week</span><span className="tabular-nums">{hoursText(sum(w.entries))}</span></div>
    </div>
  )
}

function MyWeek({ day }: { day: string }) {
  const rights = useSoftwareRights()
  const { toast } = useToast()
  const { lookups } = useSoftwareLookups()
  const { work } = useWorkLookups()
  const [w, setW] = useState<TimeWeek | null>(null)
  const [failed, setFailed] = useState("")
  const [form, setForm] = useState<null | "hours" | "timer" | TimeEntry>(null)
  useKeptState("page:form", form, setForm)
  const [remove, setRemove] = useState<TimeEntry | null>(null)
  const [, tick] = useState(0)
  const load = useCallback(() => getTimeWeek(day).then((x) => { setW(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load your hours")), [day])
  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t) }, [])
  const { busy, run } = useRun(load)
  if (failed) return <Failed message={failed} onRetry={load} />
  if (!w) return <Loading />
  if (w.staffId == null) return <Card title="Who are you?"><div className="max-w-md"><ConnectMe staff={lookups?.staff ?? []} onDone={() => { void load(); if (rights.addWork) setForm("hours") }} /></div></Card>
  const locked = w.sheet?.stage === "Submitted" || w.sheet?.stage === "Approved", running = w.timer
  return (
    <>
      {w.sheet && <div className="flex flex-wrap items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm"><Pill tone={SHEET_STAGES[w.sheet.stage].tone}>{SHEET_STAGES[w.sheet.stage].label}</Pill><span className="text-slate-700">{w.sheet.stage === "Returned" ? <>{w.sheet.by ?? "The manager"} asks: <b>{w.sheet.note}</b></> : w.sheet.stage === "Approved" ? `Approved${w.sheet.by ? ` by ${w.sheet.by}` : ""}. These hours stay as they are.` : "The hours cannot change while someone checks them."}</span></div>}
      <div className="flex flex-wrap items-center gap-2">
        {rights.addWork && <>
          {running ? <span className="flex flex-wrap items-center gap-2 rounded-md border border-violet-200 bg-violet-50 px-3 py-1.5 text-sm text-violet-900"><span className="h-2 w-2 animate-pulse rounded-full bg-violet-600" /> Timer: <b className="tabular-nums">{hoursText(minutesSince(running.startedAt))}</b> {running.details.note}
            <Button id="tm-stop" size="sm" className={PRIMARY} disabled={busy} onClick={() => run(() => runTimer("stop"), "Hours written down")}><Square className="h-4 w-4" /> Stop and write down</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => runTimer("discard"), "Timer thrown away")}>Throw away</Button></span>
            : <Button id="tm-start" variant="outline" onClick={() => setForm("timer")}><Play className="h-4 w-4" /> Start a timer</Button>}
          {!locked && <Button id="tm-add" className={PRIMARY} onClick={() => setForm("hours")}><PlusCircle className="h-4 w-4" /> Write down hours</Button>}
          {!locked && w.entries.length > 0 && <Button id="tm-submit" variant="outline" disabled={busy} onClick={() => run(() => submitWeek(day), "Sent for approval")}><Send className="h-4 w-4" /> Send this week for approval</Button>}
        </>}
      </div>
      <Card title={w.staffName}><WeekTable w={w} tools={(e) => rights.editWork && !locked && !e.billedChangeId && <><Button size="icon" variant="ghost" aria-label="Change these hours" onClick={() => setForm(e)}><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label="Take these hours away" onClick={() => setRemove(e)}><Trash2 className="h-4 w-4 text-rose-600" /></Button></>} /></Card>
      <TimeDialog open={form !== null} mode={form === "timer" ? "timer" : "hours"} onClose={() => setForm(null)} lookups={lookups} work={work} entry={form && typeof form === "object" ? form : null} start={{ date: day <= companyToday() && companyToday() <= addDaysIso(day, 6) ? companyToday() : day }}
        go={async (d) => { if (form === "timer") await runTimer("start", d); else await saveTime(form && typeof form === "object" ? form.timeId : null, d); toast({ title: form === "timer" ? "Timer started" : "Hours written down" }); await load() }} />
      <ConfirmDeleteDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} itemLabel={remove ? `${hoursText(remove.minutes)} on ${dayName(remove.date)}` : ""} onConfirm={async () => { if (remove) { await removeTime(remove.timeId); await load() } }} />
    </>
  )
}

function Team({ day, goTo }: { day: string; goTo: (d: string) => void }) {
  const rights = useSoftwareRights()
  const { toast } = useToast()
  const { lookups } = useSoftwareLookups()
  const { work } = useWorkLookups()
  const [t, setT] = useState<TeamWeek | null>(null)
  const [failed, setFailed] = useState("")
  const [person, setPerson] = useState<TimeWeek | null>(null)
  useKeptState("page:person", person, setPerson)
  const [ask, setAsk] = useState<Ask | null>(null)
  const load = useCallback(() => getTeamWeek(day).then((x) => { setT(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the team")), [day])
  useEffect(() => { load() }, [load])
  const { busy, run } = useRun(load)
  if (failed) return <Failed message={failed} onRetry={load} />
  if (!t) return <Loading />
  const back = (p: TimeWeek) => setAsk({ title: `Send back ${p.staffName}'s week`, text: "Their hours open again so they can correct them.", icon: Undo2, button: "Send back", fields: [{ key: "note", label: "What has to change?", type: "long" }], go: (v) => run(() => decideWeek(p.staffId!, day, "return", v.note), "Sent back") })
  return (
    <>
      {t.waiting.length > 0 && <Card title={`Waiting for approval (${t.waiting.length})`}><div className="flex flex-wrap gap-2">{t.waiting.map((x) => <Button key={`${x.staffId}${x.weekStart}`} size="sm" variant="outline" onClick={() => goTo(x.weekStart.slice(0, 10))}>{x.staffName}, week of {fmtBusinessDate(x.weekStart)}</Button>)}</div></Card>}
      {t.people.length === 0 && <Card><p className="text-sm text-slate-500">Nobody is on the Staff page yet.</p></Card>}
      {t.people.map((p) => { const s = p.sheet?.stage
        return <Card key={p.staffId} title={<span className="flex flex-wrap items-center gap-2">{p.staffName}{p.sheet && <Pill tone={SHEET_STAGES[p.sheet.stage].tone}>{SHEET_STAGES[p.sheet.stage].label}</Pill>}<span className="font-normal text-slate-500">{hoursText(sum(p.entries))}</span></span>} actions={rights.editStaff && <>
          {s === "Submitted" && <Button size="sm" className={PRIMARY} disabled={busy} onClick={() => run(() => decideWeek(p.staffId!, day, "approve"), "Approved")}><Check className="h-4 w-4" /> Approve</Button>}
          {(s === "Submitted" || s === "Approved") && <Button size="sm" variant="outline" disabled={busy} onClick={() => back(p)}><Undo2 className="h-4 w-4" /> Send back</Button>}
          {s !== "Submitted" && s !== "Approved" && <Button size="sm" variant="ghost" onClick={() => setPerson(p)}><PlusCircle className="h-4 w-4" /> Add hours</Button>}
        </>}>{p.entries.length > 0 && <WeekTable w={p} />}</Card> })}
      <TimeDialog open={!!person} person={person?.staffName} onClose={() => setPerson(null)} lookups={lookups} work={work} start={{ date: day }} go={async (d) => { await saveTeamTime(person!.staffId!, d); toast({ title: "Hours written down" }); await load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
    </>
  )
}

function Costs() {
  const rights = useSoftwareRights()
  const [from, setFrom] = useState(companyMonthStart())
  const [to, setTo] = useState(companyToday())
  const [c, setC] = useState<TimeCosts | null>(null)
  const [failed, setFailed] = useState("")
  const [rates, setRates] = useState<Record<number, { bill: string; cost: string }>>({})
  const load = useCallback(async () => {
    if (!from || !to) return
    try {
      const x = await getTimeCosts(from, to), s = (n: number | null) => (n == null ? "" : String(n))
      setC(x); setFailed("")
      setRates(Object.fromEntries([[0, { bill: s(x.usual.billRate), cost: s(x.usual.costRate) }], ...x.people.map((p) => [p.staffId, { bill: s(p.billRate), cost: s(p.costRate) }])]))
    } catch (e: any) { setFailed(e?.message ?? "Could not load the rates") }
  }, [from, to])
  useEffect(() => { load() }, [load])
  const { busy, run } = useRun(load)
  if (failed) return <Failed message={failed} onRetry={load} />
  if (!c) return <Loading />
  const n = (x: string) => (x === "" ? null : Number(x))
  const row = (id: number, name: string, was: { billRate: number | null; costRate: number | null }) => {
    const v = rates[id] ?? { bill: "", cost: "" }, changed = n(v.bill) !== was.billRate || n(v.cost) !== was.costRate
    const cell = (k: "bill" | "cost", l: string) => <Input aria-label={`${l} for ${name}`} type="number" min="0" step="0.01" className="w-28" disabled={!rights.editPay} placeholder={id ? "Usual" : ""} value={v[k]} onChange={(e) => setRates({ ...rates, [id]: { ...v, [k]: e.target.value } })} />
    return <><td className="py-2 pr-3 text-slate-800">{name}</td><td className="pr-3">{cell("bill", "Customer pays")}</td><td className="pr-3">{cell("cost", "Costs you")}</td><td className="pr-3">{changed && rights.editPay && <Button size="sm" className={PRIMARY} disabled={busy} onClick={() => run(() => saveTimeRate(id, { billRate: n(v.bill), costRate: n(v.cost) }), "Rate saved")}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>}</td></>
  }
  const money = (x: number | null) => (x == null ? "No rate" : fmtMoney(x))
  return (
    <>
      <Card title="What one hour costs"><p className="text-sm text-slate-500">Only people who may see pay can open this. Leave a person empty to use the usual rate.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="pr-3">Person</th><th className="pr-3">Customer pays</th><th className="pr-3">Costs you</th><th /></tr></thead><tbody><tr className="border-t font-medium">{row(0, "Usual rate", c.usual)}</tr>{c.people.map((p) => <tr key={p.staffId} className="border-t">{row(p.staffId, p.staffName ?? "", p)}</tr>)}</tbody></table></div></Card>
      <Card title="Hours and cost" actions={<div className="flex flex-wrap gap-2"><F label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></F><F label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></F></div>}>
        <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1 pr-3">Person</th><th className="pr-3 text-right">Hours</th><th className="pr-3 text-right">Customer pays for</th><th className="pr-3 text-right">Cost to you</th><th className="text-right">Worth to charge</th></tr></thead>
          <tbody>{c.people.filter((p) => p.minutes > 0).map((p) => <tr key={p.staffId} className="border-t tabular-nums"><td className="py-2 pr-3">{p.staffName}</td><td className="pr-3 text-right">{hoursText(p.minutes)}</td><td className="pr-3 text-right">{hoursText(p.billableMinutes)}</td><td className="pr-3 text-right">{money(p.cost)}</td><td className="text-right">{money(p.worth)}</td></tr>)}</tbody></table>
          {c.people.every((p) => p.minutes === 0) && <p className="py-3 text-sm text-slate-500">No hours between these days.</p>}</div>
      </Card>
    </>
  )
}
