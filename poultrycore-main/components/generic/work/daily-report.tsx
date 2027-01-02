"use client"

// My day: the final report (759, 761). One button at the end of the day. The day itself (sessions, tasks, links, pictures) fills in
// by itself; the person says what changed in the code, the database and the app settings, and which tasks are finished: those go straight
// to Done. Required only reminds.

import { useCallback, useEffect, useState } from "react"
import { Check, CheckCircle2, FileText, Loader2, PenLine, Send, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Developer, dropDraft, keptDraft, NoteBox, ReportForm, useKeepDraft } from "@/components/generic/work/report-form"
import { ReportFacts } from "@/components/generic/work/report-facts"
import { Bones, Chip, GO, Panel, WIDE } from "@/components/generic/work/work-ui"
import { getMyReport, sendMyReport, type MyDay, type MyReport } from "@/lib/api/generic-work"
import { itemStageOf } from "@/lib/generic/software-work"
import { draftOf, draftOfDay, finishedAtFirst, reportMissing, type ReportDraft } from "@/lib/generic/task-report"
import { clockText } from "@/lib/generic/work"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const dayName = (d: string) => fmtBusinessDate(d, { weekday: "long", day: "numeric", month: "short" })

export function DailyReport({ state, name, today, changed, now, onSent }: {
  state: NonNullable<MyDay["report"]>; name: string; today: string
  /** Goes up when a session or a task changed, so the open report reads the day again. */
  changed: number
  now: number; onSent: () => Promise<unknown>
}) {
  const { toast } = useToast()
  const [day, setDay] = useState<string | null>(null)
  const [r, setR] = useState<MyReport | null>(null)
  const [d, setD] = useState<ReportDraft>(() => draftOf(null))
  const [touched, setTouched] = useState(false)
  const [filled, setFilled] = useState(0)
  const [finished, setFinished] = useState<number[]>([])
  const [words, setWords] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")
  useKeepDraft(`day-${day}`, d, touched && day !== null)

  // What the person is typing stays when the day is read again; only another day starts afresh.
  const read = useCallback(async (at: string, fresh: boolean) => {
    try {
      const x = await getMyReport(at)
      setR(x); setProblem("")
      if (!x) return
      // After the report was sent only a tap finishes a task: changing a word must not.
      if (fresh) setFinished(x.sentAt ? [] : finishedAtFirst(x.open)); else setFinished((o) => o.filter((id) => x.open.some((t) => t.itemId === id)))
      if (fresh) {
        const kept = keptDraft(`day-${at}`), fromTasks = !x.sentAt && x.asks && x.handedIn.length > 0
        setD(kept ?? (fromTasks ? draftOfDay(x.handedIn) : draftOf(x))); setFilled(!kept && fromTasks ? x.handedIn.length : 0)
      }
      setWords((o) => Object.fromEntries(x.carry.map((c) => [c.itemId, (fresh ? undefined : o[c.itemId]) ?? c.note ?? ""])))
    } catch (e: any) { setProblem(e?.message ?? "Could not load the report.") }
  }, [])
  const open = (at: string) => { setDay(at); setR(null); setTouched(false); setProblem(""); void read(at, true) }
  const close = () => { setDay(null); setR(null); setTouched(false); setProblem("") }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (changed > 0 && day) void read(day, false) }, [changed])

  const write = (x: ReportDraft) => { setD(x); setTouched(true) }
  const missing = r?.asks ? reportMissing(d) : null
  const send = async () => {
    if (!day || !r) return
    setBusy(true); setProblem("")
    try {
      await sendMyReport({ day, ...d, finished, carry: r.carry.filter((c) => !finished.includes(c.itemId)).map((c) => ({ itemId: c.itemId, note: words[c.itemId] ?? "" })) })
      dropDraft(`day-${day}`); toast({ title: "Final report sent", description: finished.length === 0 ? undefined : finished.length === 1 ? "Your task is in Done now." : `${finished.length} tasks are in Done now.` }); close(); await onSent()
    } catch (e: any) { setProblem(e?.message ?? "It was not sent.") } finally { setBusy(false) }
  }
  const required = state.mode === "Required", late = required && state.missing.length > 0
  const which = (x: string) => (x === today ? "today" : dayName(x))

  return (
    <div id="daily-report">
      <Panel icon={FileText} tone={late ? "amber" : "emerald"} title="Final report" className={late ? "border-amber-300" : undefined}
        hint={state.sentAt ? undefined : "At the end of your day: what you changed, in one report. Your sessions and tasks are added by themselves."}
        actions={<>
          {state.sentAt && <Chip id="report-sent" tone="emerald" className="py-1"><CheckCircle2 className="h-3.5 w-3.5" /> Sent {which(state.day)} at {clockText(state.sentAt)}</Chip>}
          <Button id="report-open" variant={state.sentAt || !state.active ? "outline" : "default"} className={cn("h-11 rounded-xl px-5", !state.sentAt && state.active && GO)} onClick={() => open(state.day)}><PenLine className="h-4 w-4" /> {state.sentAt ? "Read or change it" : state.day === today ? "Final report" : `Final report of ${dayName(state.day)}`}</Button></>}>
        {state.missing.length > 0 && (
          <div className={cn("flex flex-wrap items-center gap-2 rounded-xl px-3 py-2.5 text-sm", required ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-600")}>
            <span>{required ? "Not sent yet:" : "Earlier days without a report:"}</span>
            {state.missing.map((x) => <Button key={x} size="sm" variant="outline" className="rounded-lg bg-white" onClick={() => open(x)}>{dayName(x)}</Button>)}
          </div>)}
      </Panel>

      <Dialog open={day !== null} onOpenChange={(o) => !o && !busy && close()}>
        <DialogContent id="final-report" className={cn(FORM_DIALOG_CONTENT, WIDE)} onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader><FormDialogTitle icon={FileText} color="green">Final report</FormDialogTitle><DialogDescription>{day && fmtBusinessDate(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</DialogDescription></DialogHeader>
          {!r ? (problem ? <p role="alert" className="text-sm text-rose-700">{problem}</p> : <Bones />) : (
            <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_350px]">
              <div className="min-w-0 space-y-3">
                <Developer name={name} />
                {filled > 0 && <p id="report-filled" className="flex items-start gap-2 rounded-xl bg-sky-50 px-3 py-2.5 text-sm text-sky-900"><Sparkles className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Filled in from {filled === 1 ? "the task report" : `the ${filled} task reports`} you sent that day. Change or add what you like.</p>}
                {r.asks ? <ReportForm d={d} onChange={write} busy={busy} noteId="report-note" /> : <NoteBox id="report-note" busy={busy} title="Anything to add? (optional)" example="e.g. Two customers asked for a discount" value={d.note} onChange={(note) => write({ ...d, note })} />}
              </div>
              <aside aria-label="Your day" className="min-w-0 space-y-4 self-start rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <div><p className="text-sm font-semibold text-slate-900">Your day</p><p className="text-xs text-slate-500">Filled in by itself and sent with the report.</p></div>
                <ReportFacts facts={r.facts} now={now} />
                {(r.open.length > 0 || r.carry.length > 0) && <div id="report-tasks" className="space-y-2 border-t border-slate-200 pt-4"><div><p className="text-sm font-semibold text-slate-900">Which tasks are finished?</p><p className="text-xs text-slate-500">Finished tasks go straight to Done when you send the report.</p></div>
                  {[...r.open, ...r.carry.filter((c) => !r.open.some((t) => t.itemId === c.itemId)).map((c) => ({ ...c, stage: null, blocked: false }))].map((t) => { const on = finished.includes(t.itemId), left = !on && r.carry.some((c) => c.itemId === t.itemId); return (
                    <div key={t.itemId} className={cn("space-y-2 rounded-xl border-2 bg-white p-2.5 transition", on ? "border-emerald-500 bg-emerald-50" : "border-slate-200")}>
                      <button type="button" role="checkbox" aria-checked={on} id={`finish-${t.itemId}`} disabled={busy || t.stage === null} onClick={() => setFinished(on ? finished.filter((x) => x !== t.itemId) : [...finished, t.itemId])} className="flex w-full items-start gap-2.5 rounded-lg text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                        <span className={cn("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border-2", on ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white")}>{on && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />}</span>
                        <span className="min-w-0 flex-1"><span className="block break-words font-medium text-slate-900">{t.title}</span><span className="block text-xs text-slate-500">{t.number}{t.stage && `, ${on ? "goes to Done" : t.blocked ? "stuck" : itemStageOf(t.stage).label.toLowerCase()}`}</span></span></button>
                      {left && <Input id={`left-${t.itemId}`} aria-label={`Where did you leave ${t.number}?`} maxLength={500} className="h-9 rounded-lg bg-white" placeholder="Where did you leave it? (optional)" value={words[t.itemId] ?? ""} onChange={(e) => setWords((o) => ({ ...o, [t.itemId]: e.target.value }))} />}
                    </div>) })}</div>}
              </aside>
            </div>)}
          <FormDialogFooter onCancel={close} cancelDisabled={busy}>
            <span className={cn("mr-auto self-center text-sm", r && problem ? "text-rose-700" : "text-slate-500")} role={r && problem ? "alert" : undefined}>{r ? problem || missing || "Your manager reads it after you send it." : ""}</span>
            {r ? <Button id="report-send" className={cn(GO, "h-11 rounded-xl px-6")} disabled={busy || !!missing} onClick={send}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {r.sentAt ? "Send again" : "Send"}{finished.length > 0 && ` and finish ${finished.length === 1 ? "1 task" : `${finished.length} tasks`}`}</Button>
              : problem && day && <Button variant="outline" onClick={() => open(day)}>Try again</Button>}
          </FormDialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
