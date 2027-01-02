"use client"

// A task of the team, for who looks after it (760): the report, the links and pictures, and the decision.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Ban, CheckCircle2, ExternalLink, FileWarning, Loader2, Pencil, Trash2, Undo2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { FileThumbs } from "@/components/generic/software/software-shell"
import { TaskBadges } from "@/components/generic/software/work-bits"
import { AssignTaskDialog } from "@/components/generic/work/assign-task-dialog"
import { Steps } from "@/components/generic/work/my-task-dialog"
import { TaskReportCard } from "@/components/generic/work/task-report"
import { TaskTalk } from "@/components/generic/work/task-talk"
import { WorkProof } from "@/components/generic/work/work-proof"
import { TaskPeople } from "@/components/generic/work/task-people"
import { Markdown, MarkdownEditor } from "@/components/generic/work/markdown"
import { APPEAR, Bones, GO, WIDE } from "@/components/generic/work/work-ui"
import { commentTeamTask, decideTeamTask, deleteTeamTask, getTeamTask, type Decision, type MyTaskDetail, type TeamWork } from "@/lib/api/generic-tasks"
import { decidesTask, inReview } from "@/lib/generic/tasks"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export function TeamTaskDialog({ id, team, onClose, onChanged }: { id: number | null; team: TeamWork; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast()
  const { canOpen } = usePermissions()
  const [t, setT] = useState<MyTaskDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [why, setWhy] = useState<{ act: "back" | "reject"; note: string } | null>(null)
  const [changing, setChanging] = useState(false)
  const [removing, setRemoving] = useState(false)
  const load = useCallback(async () => {
    if (id == null) return
    try { setT(await getTeamTask(id)); setFailed("") } catch (e: any) { setFailed(e?.message ?? "Could not load the task.") }
  }, [id])
  useEffect(() => { setT(null); setFailed(""); setWhy(null); setChanging(false); void load() }, [load])
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); onChanged(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  const decide = (act: Decision, done: string, d?: { note: string }) => run(() => decideTeamTask(t!.itemId, act, d ?? {}), done)
  const r = team.rights, out = !!t && (t.releaseStage === "Released" || t.releaseStage === "Withdrawn")
  const decides = !!t && !out && decidesTask(r, t), rejected = t?.approval === "Rejected", checking = !!t && r.approval && inReview(t), idea = t?.approval === "Pending"
  const name = t?.staffName ?? "Nobody yet"

  return (
    <Dialog open={id != null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn("max-h-[92vh] overflow-y-auto", WIDE)} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader><DialogTitle className="break-words pr-6 text-left text-2xl">{t ? t.title : "Task"}</DialogTitle>
          <DialogDescription className="text-left">{t ? [t.number, t.productName, t.dueDate && `due ${fmtBusinessDate(t.dueDate)}`].filter(Boolean).join(", ") : "Loading"}</DialogDescription></DialogHeader>
        {failed ? <p role="alert" className="text-sm text-rose-700">{failed}</p> : !t ? <Bones /> : (
          <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
           <aside className="min-w-0 space-y-4 lg:order-2">
            <TaskPeople t={t} me={r.staffId} />
            {!rejected && <Steps stage={t.stage} approval={r.approval} />}
            <div className="flex flex-wrap items-center gap-2 empty:hidden"><TaskBadges i={t} short={!rejected} /></div>

            {t.sentBackNote && <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900"><Undo2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 whitespace-pre-wrap break-words"><b>{rejected ? "Rejected" : "Sent back"}:</b> {t.sentBackNote}</span></p>}
            {t.blockedReason && <p className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-800"><Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 break-words"><b>Blocked:</b> {t.blockedReason}</span></p>}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-slate-50 p-2">
              {!rejected && !out && t.stage !== "Done" && <Button id="team-change" variant="outline" className="rounded-xl" disabled={busy} onClick={() => setChanging(true)}><Pencil className="h-4 w-4" /> Change</Button>}
              {decides && !rejected && t.stage === "Done" && <Button id="team-reopen" variant="outline" className="rounded-xl" disabled={busy} onClick={() => setWhy({ act: "back", note: "" })}><Undo2 className="h-4 w-4" /> Send back</Button>}
              {canOpen("/generic-software/board") && <Button asChild variant="ghost" className="rounded-xl"><Link href={`/generic-software/board/${t.itemId}`}><ExternalLink className="h-4 w-4" /> Full page</Link></Button>}
              {!out && <Button id="team-delete" variant="ghost" className="ml-auto rounded-xl text-rose-700 hover:text-rose-800" disabled={busy} onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" /> Delete</Button>}
            </div>
           </aside>
           <div className="min-w-0 space-y-5">
            {decides && (checking || idea || rejected || why) && (
              <div id="team-decide" className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50 p-4">
                <p className="text-sm font-medium text-violet-900">{t.stage === "Done" && !rejected ? "This is finished. Send it back if something is missing." : rejected ? "This was rejected. Everything on it is kept." : checking ? `${name} says this is ready. Is it done?` : `${name} started this by themselves. Should it go on?`}</p>
                {why ? (
                  <div className={cn("space-y-2", APPEAR)}>
                    <MarkdownEditor id="team-why" rows={4} label={why.act === "back" ? "What has to change?" : "Why not?"} placeholder={why.act === "back" ? "What has to change?" : "Why not?"} value={why.note} onChange={(note) => setWhy({ ...why, note })} />
                    <div className="flex flex-wrap gap-2">
                      <Button id="team-why-go" className={why.act === "back" ? cn(GO, "rounded-xl") : "rounded-xl bg-rose-600 text-white hover:bg-rose-700"} disabled={busy || !why.note.trim()} onClick={async () => { if (await decide(why.act, why.act === "back" ? "Sent back" : "Rejected", { note: why.note.trim() })) setWhy(null) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {why.act === "back" ? "Send back" : "Reject"}</Button>
                      <Button variant="ghost" className="rounded-xl" onClick={() => setWhy(null)}>Cancel</Button></div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {checking && <Button id="team-approve" className={cn(GO, "rounded-xl")} disabled={busy} onClick={() => decide("approve", "Approved")}><CheckCircle2 className="h-4 w-4" /> Approve</Button>}
                    {rejected ? <Button id="team-restore" variant="outline" className="rounded-xl bg-white" disabled={busy} onClick={() => decide("accept", "Taken back, in progress")}>Take it back</Button>
                      : idea && !inReview(t) && <Button id="team-accept" className={cn(GO, "rounded-xl")} disabled={busy} onClick={() => decide("accept", "Accepted")}><CheckCircle2 className="h-4 w-4" /> Yes, go on</Button>}
                    {inReview(t) && <Button id="team-back" variant="outline" className="rounded-xl bg-white" disabled={busy} onClick={() => setWhy({ act: "back", note: "" })}><Undo2 className="h-4 w-4" /> Send back</Button>}
                    {idea && <Button id="team-reject" variant="outline" className="rounded-xl bg-white" disabled={busy} onClick={() => setWhy({ act: "reject", note: "" })}><XCircle className="h-4 w-4 text-rose-600" /> Reject</Button>}
                  </div>)}
              </div>)}
            {!decides && checking && <p className="rounded-xl bg-violet-50 px-3 py-2.5 text-sm text-violet-900">This is your own task, so somebody else has to approve it.</p>}

            {t.report ? <TaskReportCard report={t.report} task={t} old={!!t.sentBackNote && !rejected} />
              : r.report && inReview(t) && <p className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700"><FileWarning className="h-4 w-4 shrink-0" aria-hidden /> There is no task report on this one.</p>}
            {[t.description, t.steps, t.expected, t.actual].map((x, n) => x && <div key={n} className="space-y-1"><p className="text-sm font-semibold text-slate-900">{["What has to be done", "Steps to make it happen", "What should happen", "What happens"][n]}</p><Markdown text={x} /></div>)}
            <FileThumbs files={t.files} />
            <WorkProof task={t} rights={r} edit={false} attach={async () => false} />
            <TaskTalk comments={t.comments} busy={busy} onSend={(c) => run(() => commentTeamTask(t.itemId, c), "Comment added")} />
           </div>
            <AssignTaskDialog open={changing} team={team} task={t} onClose={() => setChanging(false)} onSaved={() => { setChanging(false); void load(); onChanged() }} />
            <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={t.number} onConfirm={async () => { await deleteTeamTask(t.itemId); onChanged(); onClose() }} />
          </div>)}
      </DialogContent>
    </Dialog>
  )
}
