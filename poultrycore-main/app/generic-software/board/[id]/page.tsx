"use client"

// One board item (migration 737): what to do, its checklist, comments, links, the tickets behind it,
// the clients who asked for it and the hours spent.

import { useCallback, useEffect, useState } from "react"
import { useAsked } from "@/hooks/use-asked"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Ban, Clock, Loader2, Pencil, Send, ThumbsUp, Trash2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, FileThumbs, fmtMoment, Loading, NativeSelect, PictureButton, PRIMARY, PriorityBadge, SoftwareShell, StageBadge, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { AskDialog, Failed, HistoryCard, type Ask } from "@/components/generic/software/lifecycle-bits"
import { ItemDialog } from "@/components/generic/software/item-dialog"
import { TimeDialog } from "@/components/generic/software/time-dialog"
import { ItemRows, ItemStageBadge, KindBadge, useWorkLookups } from "@/components/generic/software/work-bits"
import { blockBoardItem, commentBoardItem, deleteBoardItem, getBoardItem, linkBoardItem, moveBoardItem, saveTime, tickBoardItem, voteBoardItem, type BoardItemDetail } from "@/lib/api/generic-software-work"
import { SEVERITIES, hoursText, ITEM_STAGES, itemStageOf, SIZES } from "@/lib/generic/software-work"
import { wordFor } from "@/lib/generic/software"
import { fmtBusinessDate } from "@/lib/regional/business-time"

export default function BoardItemPage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const { work, reload: reloadWork } = useWorkLookups()
  const [i, setI] = useState<BoardItemDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [hours, setHours] = useState(false)
  useKeptState("page:hours", hours, setHours)
  const [removing, setRemoving] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [body, setBody] = useState("")
  useKeptState("comment", body, setBody)
  const [files, setFiles] = useState<string[]>([])
  useKeptState("page:files", files, setFiles)
  const [other, setOther] = useState("")
  const [vote, setVote] = useState({ customerId: "", note: "" })
  useKeptState("vote", vote, setVote)
  const load = useCallback(() => getBoardItem(id).then((x) => { setI(x); setFailed("") }).catch((e) => setFailed(e?.message ?? "Could not load the item")), [id])
  useEffect(() => { load() }, [load])
  useAsked("edit", !!i && rights.editWork, () => setEditing(true))
  const run = async (go: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try { await go(); if (done) toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Board item"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!i) return <SoftwareShell title="Board item"><Loading /></SoftwareShell>

  const out = i.releaseStage === "Released" || i.releaseStage === "Withdrawn"
  const edit = rights.editWork
  const facts: [string, React.ReactNode][] = [
    ["Who", i.staffName ?? "Nobody yet"], ["Product", i.productName ? [i.productName, i.moduleName].filter(Boolean).join(", ") : null], ["Sprint", i.sprintName],
    ["Version", i.releaseId ? <Link key="r" className="text-violet-700 hover:underline" href={`/generic-software/releases/${i.releaseId}`}>{i.releaseVersion}</Link> : null],
    ["Change request", i.changeId ? rights.seeClients ? <Link key="c" className="text-violet-700 hover:underline" href={`/generic-software/changes/${i.changeId}`}>{i.changeNumber}</Link> : i.changeNumber : null],
    ["Due", i.dueDate ? <span key="d" className={i.late ? "font-medium text-rose-700" : undefined}>{fmtBusinessDate(i.dueDate)}{i.late ? ", late" : ""}</span> : null], ["Size", wordFor(SIZES, i.size)], ["Labels", i.labels.join(", ")],
    ["Time spent", i.minutes > 0 ? hoursText(i.minutes) : null], ["Added", `${fmtMoment(i.createdAt)}${i.createdBy ? ` by ${i.createdBy}` : ""}`],
  ]
  const long: [string, string | null][] = i.kind === "Bug" ? [["Steps to make it happen", i.steps], ["What should happen", i.expected], ["What happens", i.actual], ["Anything else", i.description]] : [["Details", i.description]]

  return (
    <SoftwareShell title={`${i.number}: ${i.title}`} subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><KindBadge kind={i.kind} /><ItemStageBadge stage={i.stage} /><PriorityBadge priority={i.priority} />{i.severity && <span>{wordFor(SEVERITIES, i.severity).split(":")[0]} bug</span>}</span>}
      actions={<>
        {rights.addWork && <Button id="it-hours" variant="outline" onClick={() => setHours(true)}><Clock className="h-4 w-4" /> Write down hours</Button>}
        {edit && <Button id="it-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.deleteWork && !out && <Button variant="outline" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4 text-rose-600" /> Delete</Button>}
      </>}>
      {i.blockedReason && <div className="flex flex-wrap items-center gap-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><Ban className="h-4 w-4" /><span className="flex-1"><b>Blocked:</b> {i.blockedReason}</span>{edit && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => blockBoardItem(id, null), "It can go on")}>It can go on</Button>}</div>}
      {out ? <p className="rounded-md border bg-white px-3 py-2 text-sm text-slate-700">This went out in version {i.releaseVersion}, so it stays as it is. If the problem came back, add a new item and link it to this one.</p>
        : edit && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Move to">
          {ITEM_STAGES.map((s) => <Button key={s.key} size="sm" variant="outline" aria-pressed={s.key === i.stage} disabled={busy || s.key === i.stage} className={s.key === i.stage ? "border-violet-600 bg-violet-600 text-white disabled:opacity-100" : ""} onClick={() => run(() => moveBoardItem(id, s.key), `Now in ${itemStageOf(s.key).label}`)}>{s.label}</Button>)}
          {!i.blockedReason && i.stage !== "Done" && <Button size="sm" variant="ghost" id="it-block" onClick={() => setAsk({ title: `${i.number} is blocked`, text: "Say what it is waiting for, so someone can help.", icon: Ban, button: "Mark as blocked", fields: [{ key: "reason", label: "What is it waiting for?", placeholder: "e.g. Test account from the bank" }], go: (v) => run(() => blockBoardItem(id, v.reason), "Marked as blocked") })}><Ban className="h-4 w-4" /> Blocked</Button>}
        </div>}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <Card title="What it is about">
            {long.every(([, t]) => !t) && <p className="text-sm text-slate-500">No details were written down.</p>}
            {long.map(([l, t]) => t && <div key={l}>{i.kind === "Bug" && <p className="text-xs font-medium text-slate-600">{l}</p>}<p className="whitespace-pre-wrap break-words text-sm text-slate-800">{t}</p></div>)}
            {i.kind === "Bug" && (i.versionFound || i.versionFixed) && <p className="text-sm text-slate-600">{i.versionFound ? `Found in version ${i.versionFound}. ` : ""}{i.versionFixed ? `Fixed in version ${i.versionFixed}.` : ""}</p>}
            {i.decision && <p className="text-sm text-slate-800"><b>Decision: {i.decision.toLowerCase()}.</b> {i.decisionReason}</p>}
            <FileThumbs files={i.files} />
          </Card>
          {i.checklist.length > 0 && <Card title={`Checklist (${i.checksDone} of ${i.checksTotal})`}><ul className="space-y-2">{i.checklist.map((c, n) => <li key={n}><label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={c.done} disabled={!edit || busy} onCheckedChange={(v) => run(() => tickBoardItem(id, n, !!v))} /><span className={c.done ? "text-slate-500 line-through" : "text-slate-800"}>{c.text}</span></label></li>)}</ul></Card>}
          <Card title="Comments">
            {i.comments.length === 0 && <p className="text-sm text-slate-500">Nothing yet.</p>}
            <ol className="space-y-2">{i.comments.map((c) => <li key={c.commentId} className="space-y-1.5 rounded-md border p-3 text-sm"><div className="flex flex-wrap gap-x-2 text-xs text-slate-600"><b>{c.by ?? "Team"}</b><span className="ml-auto">{fmtMoment(c.at)}</span></div><p className="whitespace-pre-wrap break-words text-slate-900">{c.body}</p><FileThumbs files={c.files} /></li>)}</ol>
            {edit && <div className="space-y-2 border-t pt-3">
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
            {i.ticketList.length > 0 && <p className="text-xs text-slate-500">When this is done or released, a private note goes on each open ticket.</p>}
          </Card>
          {i.kind === "Feature" && <Card title={`Customers who asked (${i.votes})`}>
            <ul className="space-y-1 text-sm">{i.askedBy.map((a) => <li key={a.customerId} className="flex items-start gap-1"><span className="min-w-0 flex-1 text-slate-800">{a.name}{a.note && <span className="block text-xs text-slate-500">{a.note}</span>}</span>{edit && <Button size="icon" variant="ghost" aria-label={`Remove ${a.name}`} disabled={busy} onClick={() => run(() => voteBoardItem(id, a.customerId, false), "Removed")}><Unlink className="h-4 w-4" /></Button>}</li>)}</ul>
            {edit && <div className="space-y-2"><AddSelect add="customer" id="it-vote" value={vote.customerId} onChange={(customerId) => setVote({ ...vote, customerId })}><option value="">Add a customer who wants it</option>{lookups?.clients.filter((c) => !i.askedBy.some((a) => a.customerId === c.customerId)).map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect>
              {vote.customerId && <><Input placeholder="What they said (optional)" value={vote.note} onChange={(e) => setVote({ ...vote, note: e.target.value })} /><Button size="sm" id="it-vote-go" className={PRIMARY} disabled={busy} onClick={async () => { if (await run(() => voteBoardItem(id, Number(vote.customerId), true, vote.note || null), "Added")) setVote({ customerId: "", note: "" }) }}><ThumbsUp className="h-4 w-4" /> Add</Button></>}</div>}
          </Card>}
          <Card title="Linked items">
            <ItemRows items={i.linked} empty="Nothing is linked." end={edit ? (o) => <Button size="icon" variant="ghost" aria-label={`Unlink ${o.number}`} disabled={busy} onClick={() => run(() => linkBoardItem(id, o.itemId, false), "Link removed")}><Unlink className="h-4 w-4" /></Button> : undefined} />
            {edit && <NativeSelect id="it-link" value={other} disabled={busy} onChange={async (v) => { if (!v) return; setOther(v); await run(() => linkBoardItem(id, Number(v), true), "Linked"); setOther("") }}><option value="">Link another item</option>{work?.items.filter((o) => o.itemId !== id && !i.linked.some((l) => l.itemId === o.itemId)).map((o) => <option key={o.itemId} value={o.itemId}>{o.number} {o.title}</option>)}</NativeSelect>}
          </Card>
        </div>
      </div>
      <ItemDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} work={work} item={i} onSaved={() => { setEditing(false); load(); reloadWork() }} />
      <TimeDialog open={hours} onClose={() => setHours(false)} lookups={lookups} work={work} start={{ itemId: id, ticketLabel: `${i.number} ${i.title}`, productId: i.productId }} go={async (d) => { await saveTime(null, d); toast({ title: "Hours written down" }); await load() }} />
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={i.number} onConfirm={async () => { await deleteBoardItem(id); router.replace("/generic-software/board") }} />
    </SoftwareShell>
  )
}
