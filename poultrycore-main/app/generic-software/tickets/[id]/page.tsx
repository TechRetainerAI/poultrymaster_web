"use client"

// One ticket (migration 735): the conversation (replies to the client kept apart from private
// notes), the stage buttons, the target times, and the tickets about the same problem.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams, useSearchParams } from "next/navigation"
import { Bookmark, Link2, Loader2, Lock, Merge, MessageSquare, Pencil, Phone, Send, Star, Trash2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, F, FileThumbs, fmtMoment, Loading, NativeSelect, PictureButton, PRIMARY, PriorityBadge, SoftwareShell, StageBadge, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { AddSelect } from "@/components/generic/software/quick-add"
import { RunningCard } from "@/components/generic/software/running-bits"
import { TicketDialog } from "@/components/generic/software/ticket-dialog"
import { TicketWorkCard } from "@/components/generic/software/ticket-work"
import {
  addTicketMessage, deleteTicketAnswer, getSoftwareTicket, getSoftwareTickets, linkSoftwareTicket, mergeSoftwareTicket, moveSoftwareTicket, rateSoftwareTicket,
  saveSoftwareTicket, saveTicketAnswer, type MessageKind, type SoftwareTicket, type SoftwareTicketCard,
} from "@/lib/api/generic-software"
import { CLOCK, stageOf, timeAway, type Clock, type TicketStage } from "@/lib/generic/software"
import { cn } from "@/lib/utils"

const KINDS: { key: MessageKind; label: string; hint: string; tone: string }[] = [
  { key: "Reply",      label: "Reply to customer", hint: "What you told the customer. It is recorded here; it is not sent for you.", tone: "border-violet-200 bg-violet-50" },
  { key: "FromClient", label: "Customer said",     hint: "What the customer answered.", tone: "border-slate-200 bg-white" },
  { key: "Private",    label: "Private note",    hint: "For your team only.", tone: "border-amber-200 bg-amber-50" },
]
/** What the button for each stage says. */
const ACTION: Record<TicketStage, string> = {
  New: "New", InProgress: "Work on it", Waiting: "Wait for the customer", Solved: "Mark as solved", Closed: "Close it", Reopened: "Open it again",
}

function Target({ label, clock, due, done, hours }: { label: string; clock: Clock; due: string | null; done: string | null; hours: number }) {
  return (
    <div className="text-sm">
      <div className="flex justify-between gap-2"><span className="text-slate-600">{label}</span><span className={CLOCK[clock].tone}>{CLOCK[clock].label}</span></div>
      {due && <div className="text-xs text-slate-500">{done ? `Done ${fmtMoment(done)}, target ${fmtMoment(due)}` : clock === "Paused" ? "Starts again when the customer answers" : `Target ${fmtMoment(due)} (${timeAway(due)})`}. {hours} working hour{hours === 1 ? "" : "s"}</div>}
    </div>
  )
}

export default function TicketPage() {
  const id = Number(useParams<{ id: string }>().id)
  const wantsReopen = useSearchParams().get("reopen") === "1"
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups, reload: reloadLookups } = useSoftwareLookups()
  const [t, setT] = useState<SoftwareTicket | null>(null)
  const [failed, setFailed] = useState("")
  const [kind, setKind] = useState<MessageKind>("Reply")
  const [body, setBody] = useState("")
  useKeptState("reply", body, setBody)
  const [files, setFiles] = useState<string[]>([])
  useKeptState("page:files", files, setFiles)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [reopen, setReopen] = useState<string | null>(null)
  const [picking, setPicking] = useState<null | "link" | "merge">(null)
  const [others, setOthers] = useState<SoftwareTicketCard[]>([])
  const [other, setOther] = useState("")
  const [answerTitle, setAnswerTitle] = useState<string | null>(null)
  const [stars, setStars] = useState(0)
  const [starNote, setStarNote] = useState("")

  const load = useCallback(() => getSoftwareTicket(id).then((x) => { setT(x); setStars(x.rating ?? 0); setStarNote(x.ratingNote ?? ""); setFailed("") })
    .catch((e) => setFailed(e?.message ?? "Could not load the ticket")), [id])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (wantsReopen) setReopen("") }, [wantsReopen])
  useEffect(() => {
    if (!picking) return
    setOther("")
    getSoftwareTickets(365).then((x) => setOthers(x.filter((o) => o.ticketId !== id))).catch(() => setOthers([]))
  }, [picking, id])

  /** Runs one change, then shows the ticket as the server has it. */
  const run = async (action: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true)
    try { await action(); toast({ title: done }); await load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }

  if (failed) return <SoftwareShell title="Ticket"><Card><p className="text-sm text-rose-700">{failed}</p><Button variant="outline" onClick={load}>Try again</Button></Card></SoftwareShell>
  if (!t) return <SoftwareShell title="Ticket"><Loading /></SoftwareShell>

  const canWrite = rights.editClients
  const move = (to: TicketStage) => to === "Reopened" ? setReopen("") : run(() => moveSoftwareTicket(id, to), `Now ${stageOf(to).label.toLowerCase()}`)
  const say = async (thenStage?: TicketStage) => {
    if (await run(() => addTicketMessage(id, { kind, body: body.trim(), files, thenStage }), "Added")) { setBody(""); setFiles([]) }
  }
  const assign = (staffId: number | null) => run(() => saveSoftwareTicket(id, {
    customerId: t.customerId, contactId: t.contactId, productId: t.productId, moduleId: t.moduleId, version: t.version, subject: t.subject,
    description: t.description, type: t.type, priority: t.priority, channel: t.channel, staffId }), staffId ? "Ticket given out" : "Nobody has it now")
  const mergeable = others.filter((o) => o.customerId === t.customerId && !o.duplicateOfId)
  const linkable = others.filter((o) => !t.linked.some((l) => l.ticketId === o.ticketId))
  const phone = t.contact?.phone || t.customerPhone
  const k = KINDS.find((x) => x.key === kind)!

  return (
    <SoftwareShell title={`${t.ticketNumber}: ${t.subject}`}
      subtitle={<span className="flex flex-wrap items-center gap-2 pt-1"><StageBadge stage={t.stage} /><PriorityBadge priority={t.priority} /><span>{t.type}</span><span>Opened {fmtMoment(t.openedAt)}{t.createdBy ? ` by ${t.createdBy}` : ""}</span></span>}
      actions={canWrite && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}>

      {t.duplicateOfId && (
        <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
          This is a duplicate. The work goes on in <Link className="text-violet-700 underline" href={`/generic-software/tickets/${t.duplicateOfId}`}>{t.duplicateOfNumber}</Link>.
        </div>
      )}

      {canWrite && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Move the ticket on">
          {t.nextStages.map((s) => (
            <Button key={s} disabled={busy} variant={s === "Solved" || s === "Closed" ? "default" : "outline"} className={cn(s === "Solved" || s === "Closed" ? "bg-emerald-600 text-white hover:bg-emerald-700" : "")} onClick={() => move(s)}>{ACTION[s]}</Button>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <Card title="The problem">
            <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{t.description || "No details were written down."}</p>
            <FileThumbs files={t.files} />
          </Card>

          <Card title="Conversation">
            {t.messages.length === 0 && <p className="text-sm text-slate-500">Nothing yet. The first reply to the customer stops the reply clock.</p>}
            <ol className="space-y-2">
              {t.messages.map((m) => {
                const mk = KINDS.find((x) => x.key === m.kind)!
                return (
                  <li key={m.messageId} className={cn("space-y-1.5 rounded-md border p-3 text-sm", mk.tone, m.kind === "Reply" && "sm:ml-8", m.kind === "FromClient" && "sm:mr-8")}>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
                      {m.kind === "Private" ? <Lock className="h-3.5 w-3.5" /> : <MessageSquare className="h-3.5 w-3.5" />}
                      <b>{m.kind === "FromClient" ? (t.contact?.name ?? t.customerName) : m.by ?? "Team"}</b>
                      {m.kind === "Private" && <span>Private note</span>}
                      <span className="ml-auto">{fmtMoment(m.at)}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-slate-900">{m.body}</p>
                    <FileThumbs files={m.files} />
                  </li>
                )
              })}
            </ol>

            {canWrite && (
              <div className="space-y-2 border-t pt-3">
                <div className="flex flex-wrap gap-1" role="group" aria-label="Kind of message">
                  {KINDS.map((x) => (
                    <button key={x.key} onClick={() => setKind(x.key)} aria-pressed={kind === x.key}
                      className={cn("rounded-md border px-3 py-1.5 text-sm", kind === x.key ? "border-slate-800 bg-slate-800 text-white" : "bg-white text-slate-600 hover:bg-slate-50")}>{x.label}</button>
                  ))}
                </div>
                {kind === "Reply" && (lookups?.answers.length ?? 0) > 0 && (
                  <NativeSelect value="" onChange={(v) => { const a = lookups?.answers.find((x) => String(x.answerId) === v); if (a) setBody((b) => (b.trim() ? `${b.trim()}\n\n${a.body}` : a.body)) }}>
                    <option value="">Use a saved answer…</option>
                    {lookups?.answers.map((a) => <option key={a.answerId} value={a.answerId}>{a.title}</option>)}
                  </NativeSelect>
                )}
                <Textarea id="tk-message" aria-label={k.label} rows={4} value={body} placeholder={k.hint} onChange={(e) => setBody(e.target.value)} />
                <FileThumbs files={files} onRemove={(p) => setFiles(files.filter((x) => x !== p))} />
                <div className="flex flex-wrap items-center gap-2">
                  <Button id="tk-send" className={PRIMARY} disabled={busy || !body.trim()} onClick={() => say()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Add</Button>
                  {kind === "Reply" && t.nextStages.includes("Waiting") && <Button variant="outline" disabled={busy || !body.trim()} onClick={() => say("Waiting")}>Add and wait for the customer</Button>}
                  {kind === "Reply" && t.nextStages.includes("Solved") && <Button variant="outline" disabled={busy || !body.trim()} onClick={() => say("Solved")}>Add and mark as solved</Button>}
                  <PictureButton onAdded={(p) => setFiles((x) => [...x, ...p].slice(0, 10))} />
                  {kind === "Reply" && body.trim() && <Button variant="ghost" onClick={() => setAnswerTitle("")}><Bookmark className="h-4 w-4" /> Keep as a saved answer</Button>}
                </div>
              </div>
            )}
          </Card>

          <Card title="What happened">
            <ul className="space-y-1.5 text-sm">
              {t.history.map((h, i) => (
                <li key={i} className="flex flex-wrap gap-x-2 text-slate-700">
                  <span className="text-xs leading-5 text-slate-500">{fmtMoment(h.at)}</span>
                  <span className="min-w-0 break-words">{h.from && h.to ? `${stageOf(h.from).label} to ${stageOf(h.to).label}` : ""}{h.from && h.to && h.note ? ": " : ""}{h.note}</span>
                  {h.by && <span className="text-xs leading-5 text-slate-500">{h.by}</span>}
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Target times">
            <Target label="First reply" clock={t.replyClock} due={t.replyDueAt} done={t.firstReplyAt} hours={t.replyHours} />
            <Target label="Fixed" clock={t.fixClock} due={t.fixDueAt} done={t.solvedAt} hours={t.fixHours} />
            {t.reopenCount > 0 && <p className="text-xs text-slate-500">Opened again {t.reopenCount === 1 ? "once" : `${t.reopenCount} times`}. The fix time started over.</p>}
          </Card>

          <Card title="Who has it">
            <AddSelect add="staff" id="tk-assign" value={String(t.staffId ?? "")} disabled={!canWrite || busy} onChange={(v) => assign(v ? Number(v) : null)}>
              <option value="">Nobody yet</option>
              {t.staffId && !lookups?.staff.some((s) => s.staffId === t.staffId) && <option value={t.staffId}>{t.staffName}</option>}
              {lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}{s.isMe ? " (me)" : ""}</option>)}
            </AddSelect>
          </Card>

          <Card title="Customer">
            <div className="space-y-1 text-sm text-slate-700">
              <Link className="font-medium text-violet-700 hover:underline" href={`/generic-software/clients/${t.customerId}`}>{t.customerName}</Link>
              {t.contact && <div>{t.contact.name}</div>}
              {phone && <a className="flex items-center gap-1.5 text-violet-700" href={`tel:${phone}`}><Phone className="h-3.5 w-3.5" /> {phone}</a>}
              {t.contact?.email && <a className="block break-all text-violet-700" href={`mailto:${t.contact.email}`}>{t.contact.email}</a>}
              <div className="pt-1 text-slate-500">Came in by {t.channel === "Other" ? "another way" : t.channel}</div>
              {t.productId && <div><Link className="text-violet-700 hover:underline" href={`/generic-software/products/${t.productId}`}>{t.productName}</Link>{t.moduleName ? `, ${t.moduleName}` : ""}{t.version ? `, version ${t.version}` : ""}</div>}
            </div>
          </Card>

          {!t.duplicateOfId && (t.stage === "Solved" || t.stage === "Closed") && (
            <Card title="How did the customer find it?">
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} disabled={!canWrite} onClick={() => setStars(n)} aria-label={`${n} of 5`} aria-pressed={stars === n} className="p-1"><Star className={cn("h-6 w-6", n <= stars ? "fill-amber-400 text-amber-500" : "text-slate-300")} /></button>
                ))}
              </div>
              {canWrite && <>
                <Input value={starNote} placeholder="What they said (optional)" onChange={(e) => setStarNote(e.target.value)} />
                <Button variant="outline" disabled={busy || !stars || (stars === t.rating && starNote === (t.ratingNote ?? ""))} onClick={() => run(() => rateSoftwareTicket(id, stars, starNote || null), "Rating saved")}>Save the rating</Button>
              </>}
            </Card>
          )}

          <TicketWorkCard t={t} lookups={lookups} onChanged={load} />

          <RunningCard kind="ticket" id={id} />

          <Card title="Same problem">
            {t.linked.length === 0 && t.duplicates.length === 0 && <p className="text-sm text-slate-500">No other ticket is linked.</p>}
            <ul className="space-y-2 text-sm">
              {t.linked.map((o) => (
                <li key={o.ticketId} className="flex items-start gap-1">
                  <Link className="min-w-0 flex-1 text-violet-700 hover:underline" href={`/generic-software/tickets/${o.ticketId}`}>{o.ticketNumber} {o.subject}<span className="block text-xs text-slate-500">{o.customerName}, {stageOf(o.stage).label.toLowerCase()}</span></Link>
                  {canWrite && <Button size="icon" variant="ghost" title="Remove the link" onClick={() => run(() => linkSoftwareTicket(id, o.ticketId, false), "Link removed")}><Unlink className="h-4 w-4" /></Button>}
                </li>
              ))}
              {t.duplicates.map((d) => <li key={d.ticketId}><Link className="text-violet-700 hover:underline" href={`/generic-software/tickets/${d.ticketId}`}>{d.ticketNumber} {d.subject}</Link><span className="block text-xs text-slate-500">Merged into this one</span></li>)}
            </ul>
            {canWrite && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setPicking("link")}><Link2 className="h-4 w-4" /> Link a ticket</Button>
                {t.stage !== "Solved" && t.stage !== "Closed" && <Button size="sm" variant="outline" onClick={() => setPicking("merge")}><Merge className="h-4 w-4" /> It is a duplicate</Button>}
              </div>
            )}
          </Card>
        </div>
      </div>

      <TicketDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} ticket={t} onSaved={() => { setEditing(false); load() }} />

      <Dialog open={reopen !== null} onOpenChange={(o) => !o && setReopen(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={MessageSquare} color="rose">Open {t.ticketNumber} again</FormDialogTitle><DialogDescription>The time to fix it starts over.</DialogDescription></DialogHeader>
          <F label="Why?"><Textarea id="tk-reopen" rows={3} value={reopen ?? ""} placeholder="e.g. It happened again this morning" onChange={(e) => setReopen(e.target.value)} /></F>
          <FormDialogFooter onCancel={() => setReopen(null)}>
            <Button className={PRIMARY} disabled={busy || !reopen?.trim()} onClick={async () => { if (await run(() => moveSoftwareTicket(id, "Reopened", reopen), "Opened again")) setReopen(null) }}>Open again</Button>
          </FormDialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={picking !== null} onOpenChange={(o) => !o && setPicking(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader>
            <FormDialogTitle icon={picking === "merge" ? Merge : Link2} color="purple">{picking === "merge" ? "Merge into another ticket" : "Link a ticket"}</FormDialogTitle>
            <DialogDescription>{picking === "merge"
              ? `${t.ticketNumber} is closed as a duplicate, and its details are copied into the ticket you choose. Only this customer's tickets are listed.`
              : "For the same problem reported by different customers. Both tickets stay open."}</DialogDescription>
          </DialogHeader>
          <F label="Ticket">
            <NativeSelect id="tk-other" value={other} onChange={setOther}>
              <option value="">Choose a ticket</option>
              {(picking === "merge" ? mergeable : linkable).map((o) => <option key={o.ticketId} value={o.ticketId}>{o.ticketNumber} {o.subject} ({o.customerName})</option>)}
            </NativeSelect>
          </F>
          <FormDialogFooter onCancel={() => setPicking(null)}>
            <Button className={PRIMARY} disabled={busy || !other} onClick={async () => {
              if (await run(() => picking === "merge" ? mergeSoftwareTicket(id, Number(other)) : linkSoftwareTicket(id, Number(other), true), picking === "merge" ? "Merged" : "Linked")) setPicking(null)
            }}>{picking === "merge" ? "Merge" : "Link"}</Button>
          </FormDialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={answerTitle !== null} onOpenChange={(o) => !o && setAnswerTitle(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={Bookmark} color="purple">Saved answers</FormDialogTitle><DialogDescription>Keep this reply so anyone can use it on the next ticket.</DialogDescription></DialogHeader>
          <F label="Name it"><Input value={answerTitle ?? ""} placeholder="e.g. How to reset a password" onChange={(e) => setAnswerTitle(e.target.value)} /></F>
          {(lookups?.answers.length ?? 0) > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-600">Already saved</p>
              {lookups?.answers.map((a) => (
                <div key={a.answerId} className="flex items-center gap-2 text-sm"><span className="flex-1">{a.title}</span>
                  {rights.deleteClients && <Button size="icon" variant="ghost" title={`Delete ${a.title}`} onClick={() => run(() => deleteTicketAnswer(a.answerId), "Answer deleted").then(reloadLookups)}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
                </div>
              ))}
            </div>
          )}
          <FormDialogFooter onCancel={() => setAnswerTitle(null)}>
            <Button className={PRIMARY} disabled={busy || !answerTitle?.trim()} onClick={async () => { if (await run(() => saveTicketAnswer({ title: answerTitle!.trim(), body: body.trim() }), "Answer saved")) { setAnswerTitle(null); reloadLookups() } }}>Save</Button>
          </FormDialogFooter>
        </DialogContent>
      </Dialog>
    </SoftwareShell>
  )
}
