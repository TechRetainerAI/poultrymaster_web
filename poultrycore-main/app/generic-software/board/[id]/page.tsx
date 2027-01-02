"use client"

// One task (migration 737): what to do, its checklist, comments, links, the tickets behind it and the
// customers who asked for it.

import { useCallback, useEffect, useRef, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Ban, CheckCircle2, Loader2, Pencil, Send, ThumbsUp, Trash2, Undo2, Unlink, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, FileThumbs, fmtMoment, Loading, NativeSelect, PictureButton, PRIMARY, SoftwareShell, StageBadge, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { AskDialog, Failed, HistoryCard, type Ask } from "@/components/generic/software/lifecycle-bits"
import { ItemDialog } from "@/components/generic/software/item-dialog"
import { ItemRows, TaskBadges, useTaskRights, useWorkLookups } from "@/components/generic/software/work-bits"
import { WorkProof } from "@/components/generic/work/work-proof"
import { TaskReportCard, TaskReportDialog } from "@/components/generic/work/task-report"
import { Markdown } from "@/components/generic/work/markdown"
import { Face } from "@/components/generic/work/work-ui"
import { usePastedPictures } from "@/components/generic/work/paste-pictures"
import { attachToTask, decideTask, type Decision } from "@/lib/api/generic-tasks"
import { BLOCK_TAGS, decidesTask, finishesTask, inReview, managesTask, worksOnTask } from "@/lib/generic/tasks"
import { needsReport } from "@/lib/generic/task-report"
import { blockBoardItem, commentBoardItem, deleteBoardItem, getBoardItem, linkBoardItem, moveBoardItem, tickBoardItem, voteBoardItem, type BoardItemDetail } from "@/lib/api/generic-software-work"
import { SEVERITIES, ITEM_STAGES, itemStageOf, SIZES } from "@/lib/generic/software-work"
import { wordFor } from "@/lib/generic/software"
import { fmtBusinessDate } from "@/lib/regional/business-time"

export default function BoardItemPage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const may = useTaskRights()
  const { lookups } = useSoftwareLookups()
  const { work, reload: reloadWork } = useWorkLookups()
  const [i, setI] = useState<BoardItemDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [removing, setRemoving] = useState(false)
  const [reporting, setReporting] = useState<"review" | "done" | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [body, setBody] = useState("")
  useKeptState("comment", body, setBody)
  const [files, setFiles] = useState<string[]>([])
  useKeptState("page:files", files, setFiles)
  const talk = useRef<HTMLDivElement>(null)
  usePastedPictures(talk, true, (p) => setFiles((x) => [...x, ...p].slice(0, 10)))
  const [other, setOther] = useState("")
  const [vote, setVote] = useState({ customerId: "", note: "" })
  useKeptState("vote", vote, setVote)
  const load = useCallback(() => getBoardItem(id).then((x) => { setI(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the task")), [id])
  useEffect(() => { load() }, [load])
  useAsked("edit", !!i && rights.editWork, () => setEditing(true))
  const run = async (go: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try { await go(); if (done) toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Task"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!i) return <SoftwareShell title="Task"><Loading /></SoftwareShell>

  const out = i.releaseStage === "Released" || i.releaseStage === "Withdrawn"
  const rejected = i.approval === "Rejected"
  const edit = rights.editWork && !rejected
  // 758: with approval on, only a manager brings a task to Done or out of it.
  const decides = !!may?.tasks && rights.editWork && !out && decidesTask(may, i), finishes = finishesTask(may, i)
  const settled = i.stage === "Done" && !finishes
  const decide = (act: Decision, title: string, text: string, button: string, done: string, danger = false) => setAsk({ title, text, icon: act === "back" ? Undo2 : act === "reject" ? XCircle : CheckCircle2, button, danger,
    fields: act === "back" || act === "reject" ? [{ key: "note", label: act === "back" ? "What has to change?" : "Why not?", type: "long" }, { key: "files", label: "Pictures (you can paste a screenshot)", type: "files" }] : [{ key: "note", label: "A few words (optional)", optional: true }],
    go: (v) => run(() => decideTask(id, act, { note: v.note || null, files: v.files ?? [] }), done) })
  const facts: [string, React.ReactNode][] = [
    ["Who", i.people.length > 1 ? i.people.map((p) => (p.lead ? `${p.name} (leads)` : p.name)).join(", ") : i.staffName ?? "Nobody yet"], ["Product", i.productName ? [i.productName, i.moduleName].filter(Boolean).join(", ") : null], ["Sprint", i.sprintName],
    ["Due", i.dueDate ? <span key="d" className={i.late ? "font-medium text-rose-700" : undefined}>{fmtBusinessDate(i.dueDate)}{i.late ? ", late" : ""}</span> : null], ["Size", wordFor(SIZES, i.size)], ["Labels", i.labels.join(", ")],
    ["Added", `${fmtMoment(i.createdAt)}${i.createdBy ? ` by ${i.createdBy}` : ""}`],
  ]
  const long: [string, string | null][] = i.kind === "Bug" ? [["Steps to make it happen", i.steps], ["What should happen", i.expected], ["What happens", i.actual], ["Anything else", i.description]] : [["Details", i.description]]

  return (
    <SoftwareShell title={`${i.number}: ${i.title}`} subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><TaskBadges i={i} />{i.severity && <span>{wordFor(SEVERITIES, i.severity).split(":")[0]} bug</span>}</span>}
      actions={<>
        {edit && <Button id="it-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.deleteWork && !out && (!may?.tasks || managesTask(may, i.productId)) && <Button variant="outline" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4 text-rose-600" /> Delete</Button>}
      </>}>
      {rejected ? <div id="it-rejected" className="flex flex-wrap items-center gap-3 rounded-md border bg-white px-3 py-2 text-sm text-slate-800"><span className="min-w-[200px] flex-1"><b>Rejected:</b> {i.sentBackNote} The task and everything on it is kept.</span>{decides && <Button id="it-restore" size="sm" variant="outline" disabled={busy} onClick={() => run(() => decideTask(id, "accept"), "Taken back, in progress")}>Take it back</Button>}</div>
        : i.sentBackNote && <p className="whitespace-pre-wrap rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><b>Sent back:</b> {i.sentBackNote}</p>}
      {!rejected && may?.tasks && (i.approval === "Pending" || (may.approval && inReview(i))) && (decides ? (
        <div id="it-decide" className="flex flex-wrap items-center gap-2 rounded-2xl border border-violet-200 bg-violet-50 p-4 text-sm font-medium text-violet-900"><Face name={i.staffName ?? "?"} />
          <span className="min-w-[200px] flex-1">{may.approval && inReview(i) ? `${i.staffName ?? "Somebody"} says this is ready. Is it done?` : `${i.staffName ?? "Somebody"} started this by themselves. Should it go on?`}</span>
          {may.approval && inReview(i) && <Button id="it-approve" size="sm" className={PRIMARY} disabled={busy} onClick={() => decide("approve", `Approve ${i.number}`, "It goes to Done.", "Approve", "Approved")}><CheckCircle2 className="h-4 w-4" /> Approve</Button>}
          {!inReview(i) && <Button id="it-accept" size="sm" className={PRIMARY} disabled={busy} onClick={() => decide("accept", `Say yes to ${i.number}`, "It becomes a normal task and goes on.", "Yes, go on", "Accepted")}><CheckCircle2 className="h-4 w-4" /> Yes, go on</Button>}
          {inReview(i) && <Button id="it-back" size="sm" variant="outline" disabled={busy} onClick={() => decide("back", `Send ${i.number} back`, "It goes back to In progress, with your words on it.", "Send back", "Sent back")}><Undo2 className="h-4 w-4" /> Send back</Button>}
          {i.approval === "Pending" && <Button id="it-reject" size="sm" variant="outline" disabled={busy} onClick={() => decide("reject", `Reject ${i.number}`, "The work stops. The task, its time, links and pictures are kept.", "Reject", "Rejected", true)}><XCircle className="h-4 w-4 text-rose-600" /> Reject</Button>}
        </div>) : <p className="rounded-md border bg-white px-3 py-2 text-sm text-slate-700">{worksOnTask(i, may.staffId) && managesTask(may, i.productId) ? "This is your own task, so somebody else has to approve it." : "Waiting for a manager: the owner, an admin, or the lead of this software."}</p>)}
      {i.blockedReason && <div className="flex flex-wrap items-center gap-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><Ban className="h-4 w-4" /><span className="flex-1"><b>Blocked:</b> {i.blockedReason}</span>{edit && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => blockBoardItem(id, null, null), "It can go on")}>It can go on</Button>}</div>}
      {out ? <p className="rounded-md border bg-white px-3 py-2 text-sm text-slate-700">This went out in version {i.releaseVersion}, so it stays as it is. If the problem came back, add a new task and link it to this one.</p>
        : edit && !settled && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Move to">
          {ITEM_STAGES.filter((s) => s.key !== "Done" || finishes).map((s) => <Button key={s.key} size="sm" variant="outline" aria-pressed={s.key === i.stage} disabled={busy || s.key === i.stage} className={s.key === i.stage ? "border-violet-600 bg-violet-600 text-white disabled:opacity-100" : ""} onClick={() => (["Review", "Testing", "Done"].includes(s.key) && !inReview(i) && needsReport(may, i) ? setReporting(s.key === "Done" ? "done" : "review") : run(() => moveBoardItem(id, s.key), `Now in ${itemStageOf(s.key).label}`))}>{s.label}</Button>)}
          {!i.blockedReason && i.stage !== "Done" && <Button size="sm" variant="ghost" id="it-block" onClick={() => setAsk({ title: `${i.number} is blocked`, text: "Say what it is waiting for, so someone can help.", icon: Ban, button: "Mark as blocked", fields: [{ key: "tag", label: "What is it waiting for?", type: "select", options: BLOCK_TAGS }, { key: "reason", label: "A few words", optional: true, placeholder: "e.g. Test account from the bank" }], go: (v) => run(() => blockBoardItem(id, v.tag, v.reason || null), "Marked as blocked") })}><Ban className="h-4 w-4" /> Blocked</Button>}
        </div>}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <Card title="What it is about">
            {long.every(([, t]) => !t) && <p className="text-sm text-slate-500">No details were written down.</p>}
            {long.map(([l, t]) => t && <div key={l}>{i.kind === "Bug" && <p className="text-xs font-medium text-slate-600">{l}</p>}<Markdown text={t} /></div>)}
            {i.kind === "Bug" && (i.versionFound || i.versionFixed) && <p className="text-sm text-slate-600">{i.versionFound ? `Found in version ${i.versionFound}. ` : ""}{i.versionFixed ? `Fixed in version ${i.versionFixed}.` : ""}</p>}
            {i.decision && <p className="text-sm text-slate-800"><b>Decision: {i.decision.toLowerCase()}.</b> {i.decisionReason}</p>}
            <FileThumbs files={i.files} />
            <WorkProof task={i} rights={may} edit={edit && !settled} attach={(kind, change) => run(() => attachToTask(id, kind, change), "add" in change ? "Added" : "Taken off")} />
          </Card>
          {i.report && <div className="bg-white"><TaskReportCard report={i.report} task={i} old={!!i.sentBackNote && !rejected} /></div>}
          {i.checklist.length > 0 && <Card title={`Checklist (${i.checksDone} of ${i.checksTotal})`}><ul className="space-y-2">{i.checklist.map((c, n) => <li key={n}><label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={c.done} disabled={!edit || busy} onCheckedChange={(v) => run(() => tickBoardItem(id, n, !!v))} /><span className={c.done ? "text-slate-500 line-through" : "text-slate-800"}>{c.text}</span></label></li>)}</ul></Card>}
          <Card title="Comments">
            {i.comments.length === 0 && <p className="text-sm text-slate-500">Nothing yet.</p>}
            <ol className="space-y-2">{i.comments.map((c) => <li key={c.commentId} className="space-y-1.5 rounded-md border p-3 text-sm"><div className="flex flex-wrap gap-x-2 text-xs text-slate-600"><b>{c.by ?? "Team"}</b><span className="ml-auto">{fmtMoment(c.at)}</span></div><Markdown text={c.body} /><FileThumbs files={c.files} /></li>)}</ol>
            {edit && <div ref={talk} data-paste className="space-y-2 border-t pt-3">
              <Textarea id="it-comment" aria-label="Comment" rows={3} placeholder="For your team" value={body} onChange={(e) => setBody(e.target.value)} />
              <FileThumbs files={files} onRemove={(p) => setFiles(files.filter((x) => x !== p))} />
              <div className="flex flex-wrap gap-2"><Button id="it-comment-go" className={PRIMARY} disabled={busy || !body.trim()} onClick={async () => { if (await run(() => commentBoardItem(id, { body: body.trim(), files }), "Comment added")) { setBody(""); setFiles([]) } }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Add</Button><PictureButton pdf label="Add pictures or a PDF" onAdded={(p) => setFiles((x) => [...x, ...p].slice(0, 10))} /></div>
            </div>}
          </Card>
          <HistoryCard lines={i.history} />
        </div>

        <div className="min-w-0 space-y-4">
          <Card title="Facts"><dl className="space-y-2 text-sm">{facts.map(([l, v]) => v ? <div key={l} className="flex justify-between gap-3"><dt className="text-slate-500">{l}</dt><dd className="min-w-0 break-words text-right text-slate-800">{v}</dd></div> : null)}</dl></Card>
          <Card title="Support tickets">
            {i.ticketList.length === 0 ? <p className="text-sm text-slate-500">No ticket is waiting for this.</p> : <ul className="space-y-2 text-sm">{i.ticketList.map((t) => <li key={t.ticketId} className="flex items-start gap-2"><span className="min-w-0 flex-1"><Link className="text-violet-700 hover:underline" href={`/generic-software/tickets/${t.ticketId}`}>{t.number} {t.subject}</Link><span className="block text-xs text-slate-500">{t.customerName}</span></span><StageBadge stage={t.stage} /></li>)}</ul>}
            {i.ticketList.length > 0 && <p className="text-xs text-slate-500">When this is done, a private note goes on each open ticket.</p>}
          </Card>
          {i.kind === "Feature" && <Card title={`Customers who asked (${i.votes})`}>
            <ul className="space-y-1 text-sm">{i.askedBy.map((a) => <li key={a.customerId} className="flex items-start gap-1"><span className="min-w-0 flex-1 text-slate-800">{a.name}{a.note && <span className="block text-xs text-slate-500">{a.note}</span>}</span>{edit && <Button size="icon" variant="ghost" aria-label={`Remove ${a.name}`} disabled={busy} onClick={() => run(() => voteBoardItem(id, a.customerId, false), "Removed")}><Unlink className="h-4 w-4" /></Button>}</li>)}</ul>
            {edit && <div className="space-y-2"><AddSelect add="customer" id="it-vote" value={vote.customerId} onChange={(customerId) => setVote({ ...vote, customerId })}><option value="">Add a customer who wants it</option>{lookups?.clients.filter((c) => !i.askedBy.some((a) => a.customerId === c.customerId)).map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect>
              {vote.customerId && <><Input placeholder="What they said (optional)" value={vote.note} onChange={(e) => setVote({ ...vote, note: e.target.value })} /><Button size="sm" id="it-vote-go" className={PRIMARY} disabled={busy} onClick={async () => { if (await run(() => voteBoardItem(id, Number(vote.customerId), true, vote.note || null), "Added")) setVote({ customerId: "", note: "" }) }}><ThumbsUp className="h-4 w-4" /> Add</Button></>}</div>}
          </Card>}
          <Card title="Linked tasks">
            <ItemRows items={i.linked} empty="Nothing is linked." end={edit ? (o) => <Button size="icon" variant="ghost" aria-label={`Unlink ${o.number}`} disabled={busy} onClick={() => run(() => linkBoardItem(id, o.itemId, false), "Link removed")}><Unlink className="h-4 w-4" /></Button> : undefined} />
            {edit && <NativeSelect id="it-link" value={other} disabled={busy} onChange={async (v) => { if (!v) return; setOther(v); await run(() => linkBoardItem(id, Number(v), true), "Linked"); setOther("") }}><option value="">Link another task</option>{work?.items.filter((o) => o.itemId !== id && !i.linked.some((l) => l.itemId === o.itemId)).map((o) => <option key={o.itemId} value={o.itemId}>{o.number} {o.title}</option>)}</NativeSelect>}
          </Card>
        </div>
      </div>
      <ItemDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} work={work} item={i} onSaved={() => { setEditing(false); load(); reloadWork() }} />
      <TaskReportDialog open={reporting !== null} task={i} name={i.people.find((p) => p.staffId === may?.staffId)?.name ?? i.staffName} done={reporting === "done"} onClose={() => setReporting(null)} onSent={() => { setReporting(null); load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={i.number} onConfirm={async () => { await deleteBoardItem(id); router.replace("/generic-software/board") }} />
    </SoftwareShell>
  )
}
