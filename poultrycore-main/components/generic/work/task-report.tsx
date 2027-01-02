"use client"

// The task report (760): who, code changes, database changes, app settings changes. Written when a task is handed in, and
// read by whoever checks it.

import { useEffect, useState, type ReactNode } from "react"
import { ClipboardCheck, Copy, Loader2, Pencil, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { fmtMoment } from "@/components/generic/software/software-shell"
import { Answers, Developer, dropDraft, keptDraft, PART_LOOK, ReportForm, useKeepDraft } from "@/components/generic/work/report-form"
import { Chip, Face, GO, WIDE } from "@/components/generic/work/work-ui"
import { sendTaskReport } from "@/lib/api/generic-tasks"
import { draftOf, REPORT_PARTS, reportMissing, reportText, type ReportAnswers, type ReportDraft, type TaskReport } from "@/lib/generic/task-report"
import { cn } from "@/lib/utils"

/** What changed, at a glance: "Code", "Database". */
export const ReportChips = ({ report }: { report: ReportAnswers }) => {
  const on = REPORT_PARTS.filter((p) => report[p.on])
  return on.length === 0 ? <Chip>No code</Chip> : <>{on.map((p) => { const { icon: Icon, tone } = PART_LOOK[p.on]; return <Chip key={p.on} tone={tone}><Icon className="h-3 w-3" aria-hidden /> {p.short}</Chip> })}</>
}

export function CopyReport({ text, className }: { text: () => string; className?: string }) {
  const { toast } = useToast()
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); toast({ title: "Copied" }) }
    catch { toast({ title: "Not copied", description: "Your browser did not allow it.", variant: "destructive" }) }
  }
  return <Button size="sm" variant="ghost" className={cn("h-9 rounded-lg", className)} onClick={copy}><Copy className="h-4 w-4" /> Copy</Button>
}

export function TaskReportCard({ report, task, old = false, onChange, bare, actions }: {
  report: TaskReport; task: { number: string; title: string }
  /** It was sent back after this report, so a new one is coming. */
  old?: boolean
  onChange?: () => void
  /** Who and when are already said above it. */
  bare?: boolean
  actions?: ReactNode
}) {
  return (
    <section data-task-report aria-label="Task report" className={cn("overflow-hidden", bare ? "border-t border-slate-100" : "rounded-2xl border border-slate-200 bg-white")}>
      {!bare && <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3">
        <Face name={report.by ?? "?"} className="h-9 w-9 text-xs" />
        <div className="min-w-0 flex-1 basis-32"><p className="text-sm font-semibold text-slate-900">Task report{old && <span className="font-normal text-amber-800">, before it was sent back</span>}</p><p className="text-xs text-slate-500">Developer: {report.by}, {fmtMoment(report.at)}</p></div>
        {onChange && <Button id="report-change" size="sm" variant="ghost" onClick={onChange}><Pencil className="h-4 w-4" /> Change</Button>}
        <CopyReport text={() => reportText(report, task)} />
      </div>}
      <Answers r={report} />
      {bare && <div className="flex flex-wrap gap-2 border-t border-slate-100 px-4 py-3">{actions}<CopyReport text={() => reportText(report, task)} /></div>}
    </section>
  )
}

export function TaskReportDialog({ open, task, name, done, onClose, onSent }: {
  open: boolean; task: { itemId: number; number: string; title: string; report: TaskReport | null }; name: string | null
  /** Straight to Done, for who may do that. */
  done: boolean
  onClose: () => void; onSent: () => void
}) {
  const { toast } = useToast()
  const [d, setD] = useState<ReportDraft>(() => draftOf(task.report))
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const kept = `task-${task.itemId}`
  // Only when it opens: a reload of the task behind it must not wipe the words.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setD(keptDraft(kept) ?? draftOf(task.report)); setTouched(false) } }, [open])
  useKeepDraft(kept, d, open && touched)
  const missing = reportMissing(d)
  const go = async () => {
    setBusy(true)
    try { await sendTaskReport(task.itemId, { ...d, done }); setTouched(false); dropDraft(kept); toast({ title: done ? "Done, with your report" : "Report sent", description: done ? undefined : "A manager looks at it now." }); onSent() }
    catch (e: any) { toast({ title: "Not sent", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, WIDE)} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader><FormDialogTitle icon={ClipboardCheck} color="green">Task report</FormDialogTitle><DialogDescription>{task.number}: {task.title}</DialogDescription></DialogHeader>
        <div className="min-w-0 space-y-3"><Developer name={name} /><ReportForm d={d} onChange={(x) => { setD(x); setTouched(true) }} busy={busy} noteId="taskreport-note" /></div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          {missing && <span id="taskreport-missing" className="mr-auto self-center text-sm text-slate-500">{missing}</span>}
          <Button id="taskreport-go" className={cn(GO, "h-11 rounded-xl px-6")} disabled={busy || !!missing} onClick={go}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {done ? "Send and finish" : "Send report"}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
