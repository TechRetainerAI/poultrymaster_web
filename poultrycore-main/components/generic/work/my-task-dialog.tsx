"use client"

// One of my own tasks, opened from My day (758): what it is, the links and pictures, the talk about it, and what I
// can do next. People without the Projects permission have no other page for this.

import { useCallback, useEffect, useState } from "react"
import { Ban, Check, Eye, Play, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { NativeSelect } from "@/components/generic/garage/garage-shell"
import { TaskPeople } from "@/components/generic/work/task-people"
import { Markdown } from "@/components/generic/work/markdown"
import { APPEAR, Bones, GO, WIDE } from "@/components/generic/work/work-ui"
import { cn } from "@/lib/utils"
import { FileThumbs } from "@/components/generic/software/software-shell"
import { TaskBadges } from "@/components/generic/software/work-bits"
import { WorkProof } from "@/components/generic/work/work-proof"
import { TaskReportCard, TaskReportDialog } from "@/components/generic/work/task-report"
import { TaskTalk } from "@/components/generic/work/task-talk"
import { attachToMyTask, blockMyTask, commentMyTask, getMyTask, moveMyTask, tickMyTask, type MyTaskDetail } from "@/lib/api/generic-tasks"
import { BLOCK_TAGS, finishesTask, inReview, type TaskRights } from "@/lib/generic/tasks"
import { needsReport } from "@/lib/generic/task-report"
import { fmtBusinessDate } from "@/lib/regional/business-time"

export function MyTaskDialog({ id, rights, onClose, onChanged }: { id: number | null; rights: TaskRights; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast()
  const [t, setT] = useState<MyTaskDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [stuck, setStuck] = useState<{ tag: string; note: string } | null>(null)
  const [reporting, setReporting] = useState<"review" | "done" | null>(null)
  const load = useCallback(async () => {
    if (id == null) return
    try { setT(await getMyTask(id)); setFailed("") } catch (e: any) { setFailed(e?.message ?? "Could not load the task.") }
  }, [id])
  useEffect(() => { setT(null); setFailed(""); setStuck(null); setReporting(null); void load() }, [load])
  const run = async (go: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try { await go(); if (done) toast({ title: done }); await load(); onChanged(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  const closed = !!t && (t.stage === "Done" || t.approval === "Rejected"), edit = !!t && !closed
  const mayFinish = !!t && finishesTask(rights, t)
  const long: [string, string | null][] = !t ? [] : t.kind === "Bug" ? [["Steps to make it happen", t.steps], ["What should happen", t.expected], ["What happens", t.actual], ["Anything else", t.description]] : [["", t.description]]

  return (
    <Dialog open={id != null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn("max-h-[92vh] overflow-y-auto", WIDE)} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader><DialogTitle className="break-words pr-6 text-left text-2xl">{t ? t.title : "Task"}</DialogTitle>
          <DialogDescription className="text-left">{t ? [t.number, t.productName, t.dueDate && `due ${fmtBusinessDate(t.dueDate)}`].filter(Boolean).join(", ") : "Loading"}</DialogDescription></DialogHeader>
        {failed ? <p role="alert" className="text-sm text-rose-700">{failed}</p> : !t ? <Bones /> : (
          <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
           <aside className="min-w-0 space-y-4 lg:order-2">
            <TaskPeople t={t} me={rights.staffId} />
            {t.approval !== "Rejected" && <Steps stage={t.stage} approval={rights.approval} />}
            <div className="flex flex-wrap items-center gap-2 empty:hidden"><TaskBadges i={t} short={t.approval !== "Rejected"} />{t.approval === "Pending" && <span className="text-xs font-medium text-teal-700">Own idea, not decided yet</span>}</div>
            {t.sentBackNote && <p id="task-returned" className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900"><Undo2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 whitespace-pre-wrap break-words"><b>{t.approval === "Rejected" ? "Rejected" : "Sent back"}:</b> {t.sentBackNote}</span></p>}
            {t.blockedReason && <p className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-800"><Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 break-words"><b>Blocked:</b> {t.blockedReason}</span></p>}

            {edit && (
              <div className="flex flex-wrap gap-2">
                {t.stage !== "InProgress" && <Button id="task-start" className={cn(GO, "rounded-xl")} disabled={busy} onClick={() => run(() => moveMyTask(t.itemId, "InProgress"), "In progress")}><Play className="h-4 w-4" /> {inReview(t) ? "Work on it again" : "Start"}</Button>}
                {t.stage === "InProgress" && rights.approval && !t.blockedReason && <Button id="task-review" className={cn(GO, "rounded-xl")} disabled={busy} onClick={() => (rights.report ? setReporting("review") : run(() => moveMyTask(t.itemId, "Review"), "Ready for review"))}><Check className="h-4 w-4" /> Ready for review</Button>}
                {mayFinish && !t.blockedReason && <Button id="task-done" variant={rights.approval ? "outline" : "default"} className={cn("rounded-xl", !rights.approval && GO)} disabled={busy} onClick={() => (needsReport(rights, t) ? setReporting("done") : run(() => moveMyTask(t.itemId, "Done"), "Done"))}><Check className="h-4 w-4" /> Done</Button>}
                {t.stage === "InProgress" && <Button id="task-pause" variant="outline" className="rounded-xl" disabled={busy} onClick={() => run(() => moveMyTask(t.itemId, "ToDo"), "Back in To do")}>Back to To do</Button>}
                {t.blockedReason ? <Button id="task-unblock" variant="outline" className="rounded-xl" disabled={busy} onClick={() => run(() => blockMyTask(t.itemId, null, null), "It can go on")}>It can go on</Button>
                  : !stuck && <Button id="task-stuck" variant="outline" className="rounded-xl" disabled={busy} onClick={() => setStuck({ tag: "", note: "" })}><Ban className="h-4 w-4" /> I am stuck</Button>}
              </div>)}
            {inReview(t) && !mayFinish && <p className="flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-2.5 text-sm text-violet-900"><Eye className="h-4 w-4 shrink-0" aria-hidden /> A manager looks at it now. You can go on with something else.</p>}
            {stuck && (
              <div className={cn("space-y-2 rounded-xl bg-slate-50 p-3", APPEAR)}>
                <NativeSelect id="stuck-tag" value={stuck.tag} onChange={(tag) => setStuck({ ...stuck, tag })}><option value="">What is it waiting for?</option>{BLOCK_TAGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect>
                <Input id="stuck-note" aria-label="A few words" placeholder={stuck.tag === "Other" ? "Say what it is waiting for" : "A few words (optional)"} maxLength={200} value={stuck.note} onChange={(e) => setStuck({ ...stuck, note: e.target.value })} />
                <div className="flex gap-2"><Button id="stuck-go" size="sm" disabled={busy || !stuck.tag || (stuck.tag === "Other" && !stuck.note.trim())} onClick={async () => { if (await run(() => blockMyTask(t.itemId, stuck.tag, stuck.note || null), "Your manager can see it")) setStuck(null) }}>Save</Button><Button size="sm" variant="ghost" onClick={() => setStuck(null)}>Cancel</Button></div>
              </div>)}
           </aside>
           <div className="min-w-0 space-y-5">
            {t.report && <TaskReportCard report={t.report} task={t} old={!!t.sentBackNote && t.stage !== "Done"} onChange={rights.report && inReview(t) ? () => setReporting("review") : undefined} />}
            {long.map(([l, x], n) => x && <div key={n}>{l && <p className="text-xs font-medium text-slate-600">{l}</p>}<Markdown text={x} /></div>)}
            {!t.report && long.every(([, x]) => !x) && <p className="text-sm text-slate-500">No details were written down.</p>}
            <FileThumbs files={t.files} />
            {t.checklist.length > 0 && <ul className="space-y-2">{t.checklist.map((c, n) => <li key={n}><label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={c.done} disabled={!edit || busy} onCheckedChange={(v) => run(() => tickMyTask(t.itemId, n, !!v))} /><span className={c.done ? "text-slate-500 line-through" : "text-slate-800"}>{c.text}</span></label></li>)}</ul>}
            <WorkProof task={t} rights={rights} edit={edit} attach={(kind, change) => run(() => attachToMyTask(t.itemId, kind, change), "add" in change ? "Added" : "Taken off")} />

            <TaskTalk comments={t.comments} busy={busy} onSend={(c) => run(() => commentMyTask(t.itemId, c), "Comment added")} />
           </div>
          </div>)}
        {t && <TaskReportDialog open={reporting !== null} task={t} name={t.people.find((p) => p.staffId === rights.staffId)?.name ?? t.staffName} done={reporting === "done"} onClose={() => setReporting(null)} onSent={async () => { setReporting(null); await load(); onChanged() }} />}
      </DialogContent>
    </Dialog>
  )
}

/** How far the task is, in the words of the board. */
export function Steps({ stage, approval }: { stage: MyTaskDetail["stage"]; approval: boolean }) {
  const steps = ["To do", "In progress", approval ? "With a manager" : "In review", "Done"]
  const at = stage === "Done" ? 3 : inReview({ stage }) ? 2 : stage === "InProgress" ? 1 : 0
  return (
    <ol className="grid grid-cols-4 gap-1.5" aria-label={`Step ${at + 1} of 4: ${steps[at]}`}>
      {steps.map((name, n) => (
        <li key={name} className="space-y-1.5" aria-current={n === at ? "step" : undefined}>
          <span className={cn("block h-1.5 rounded-full transition-colors", n <= at ? "bg-emerald-500" : "bg-slate-200")} />
          <span className={cn("block text-xs", n === at ? "font-semibold text-emerald-800" : "text-slate-500")}>{name}</span>
        </li>))}
    </ol>
  )
}
