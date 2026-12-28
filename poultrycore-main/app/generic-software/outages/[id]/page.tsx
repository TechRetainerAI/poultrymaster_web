"use client"

// One outage (migration 739): what we know, who is hit, the linked tickets, and the next update.

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Loader2, Pencil, Send, Trash2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, F, fmtMoment, Loading, NativeSelect, PRIMARY, SoftwareShell, StageBadge, useSoftwareLookups, useSoftwareRights } from "@/components/generic/software/software-shell"
import { Failed } from "@/components/generic/software/lifecycle-bits"
import { OutageDialog } from "@/components/generic/software/outage-dialog"
import { OutageBadge, SeriousBadge } from "@/components/generic/software/running-bits"
import { deleteOutage, getOutage, linkOutageTicket, updateOutage, type OutageDetail } from "@/lib/api/generic-software-running"
import { longText, OUTAGE_STAGES, type OutageStage } from "@/lib/generic/software-running"
import { companyLocalDateTimeInput, companyToday } from "@/lib/regional/business-time"

export default function OutagePage() {
  const id = Number(useParams<{ id: string }>().id)
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { lookups } = useSoftwareLookups()
  const [o, setO] = useState<OutageDetail | null>(null)
  const [failed, setFailed] = useState("")
  const [editing, setEditing] = useState(false)
  useKeptState("page:editing", editing, setEditing)
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [u, setU] = useState({ stage: "Looking" as OutageStage, body: "", endDate: "", endTime: "", fix: "" })
  const [ticket, setTicket] = useState("")
  const load = useCallback(() => getOutage(id).then((x) => { setO(x); setFailed(""); setU({ stage: x.stage, body: "", endDate: "", endTime: "", fix: x.fix ?? "" }) }).catch((e) => setFailed(e?.message ?? "Could not load it")), [id])
  useEffect(() => { load() }, [load])
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load() }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  if (failed) return <SoftwareShell title="Outage"><Failed message={failed} onRetry={load} /></SoftwareShell>
  if (!o) return <SoftwareShell title="Outage"><Loading /></SoftwareShell>
  const solving = u.stage === "Solved" && o.stage !== "Solved"
  const pickStage = (stage: string) => { const [endDate, endTime] = companyLocalDateTimeInput().split("T"); setU({ ...u, stage: stage as OutageStage, endDate, endTime: endTime.slice(0, 5) }) }
  const send = () => {
    const [d, t] = companyLocalDateTimeInput().split("T"), now = u.endDate === d && u.endTime === t.slice(0, 5)
    return run(() => updateOutage(id, { stage: u.stage, body: u.body, ...(solving ? { fix: u.fix, ...(now ? {} : { endDate: u.endDate, endTime: u.endTime }) } : {}) }), solving ? "Solved" : "Update saved")
  }
  const after: [string, string | null][] = [["Why it happened", o.cause], ["How it was fixed", o.fix], ["How to stop it happening again", o.prevention]]
  return (
    <SoftwareShell title={<span className="flex flex-wrap items-center gap-2">{o.number}: {o.title} <SeriousBadge s={o.seriousness} /><OutageBadge stage={o.stage} /></span>}
      subtitle={`${fmtMoment(o.startedAt)}${o.endedAt ? ` to ${fmtMoment(o.endedAt)}, lasted ${longText(o.minutes)}` : `, for ${longText(o.minutes)} now`}`}
      actions={<>
        {rights.editClients && <Button id="ot-edit" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</Button>}
        {rights.deleteClients && <Button variant="outline" className="text-rose-700" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" /> Delete</Button>}
      </>}>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          <Card title="Updates">
            {rights.editClients && <div className="space-y-3 rounded-md border bg-slate-50 p-3">
              <div className="grid gap-3 sm:grid-cols-2"><F label="Now"><NativeSelect id="up-stage" value={u.stage} onChange={pickStage}>{OUTAGE_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</NativeSelect></F>
                {solving && <div className="grid grid-cols-2 gap-2"><F label="Working again on"><Input type="date" min={o.startDate} max={companyToday()} value={u.endDate} onChange={(e) => setU({ ...u, endDate: e.target.value })} /></F><F label="At"><Input type="time" value={u.endTime} onChange={(e) => setU({ ...u, endTime: e.target.value })} /></F></div>}</div>
              <F label={o.stage === "Solved" && u.stage !== "Solved" ? "Why is it open again?" : "What is new"}><Textarea id="up-body" rows={2} value={u.body} onChange={(e) => setU({ ...u, body: e.target.value })} /></F>
              {solving && <F label="How it was fixed"><Textarea id="up-fix" rows={2} value={u.fix} onChange={(e) => setU({ ...u, fix: e.target.value })} /></F>}
              {solving && o.tickets > 0 && <p className="text-xs text-slate-600">Every open linked ticket gets a private note, so its owner can tell the customer.</p>}
              <Button id="up-go" className={PRIMARY} disabled={busy || (u.stage === o.stage && !u.body.trim())} onClick={send}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {solving ? "Mark as solved" : "Add update"}</Button>
            </div>}
            <ul className="divide-y text-sm">{o.updates.map((x, i) => <li key={i} className="py-2.5"><div className="flex flex-wrap items-center gap-2"><OutageBadge stage={x.stage} /><span className="text-xs text-slate-500">{fmtMoment(x.at)}{x.by ? `, ${x.by}` : ""}</span></div>{x.body && <p className="mt-1 whitespace-pre-wrap break-words text-slate-800">{x.body}</p>}</li>)}</ul>
          </Card>
          <Card title="Afterwards">{after.every(([, v]) => !v) ? <p className="text-sm text-slate-500">Write down the cause and how to stop it happening again, with Change.</p> : <dl className="space-y-3 text-sm">{after.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="whitespace-pre-wrap break-words text-slate-900">{v}</dd></div>)}</dl>}</Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="What is hit"><ul className="space-y-1 text-sm">{o.products.map((p) => <li key={p.productId}><Link className="text-violet-700 hover:underline" href={`/generic-software/products/${p.productId}`}>{p.name}</Link></li>)}
            {o.hostingName && <li className="text-slate-700">{rights.seeCosts ? <Link className="text-violet-700 hover:underline" href={`/generic-software/hosting/${o.hostingId}`}>{o.hostingName}</Link> : o.hostingName}</li>}</ul></Card>
          <Card title={`Customers (${o.clientList.length})`}>{o.clientList.length === 0 ? <p className="text-sm text-slate-500">No customer uses this yet.</p> : <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">{o.clientList.map((c) => <li key={c.customerId} className="flex justify-between gap-2"><Link className="min-w-0 break-words text-violet-700 hover:underline" href={`/generic-software/clients/${c.customerId}`}>{c.name}</Link>{c.phone && <a className="whitespace-nowrap text-slate-600 hover:underline" href={`tel:${c.phone}`}>{c.phone}</a>}</li>)}</ul>}
            {o.allClients && <p className="text-xs text-slate-500">Everybody who uses it.</p>}</Card>
          <Card title="Tickets about it">
            {o.ticketList.length === 0 && <p className="text-sm text-slate-500">No ticket is linked.</p>}
            <ul className="space-y-2 text-sm">{o.ticketList.map((t) => <li key={t.ticketId} className="flex items-start gap-1"><Link className="min-w-0 flex-1 text-violet-700 hover:underline" href={`/generic-software/tickets/${t.ticketId}`}>{t.ticketNumber} {t.subject}<span className="block text-xs text-slate-500">{t.customerName}</span></Link><StageBadge stage={t.stage} />
              {rights.editClients && <Button size="icon" variant="ghost" title={`Remove ${t.ticketNumber}`} disabled={busy} onClick={() => run(() => linkOutageTicket(id, t.ticketId, false), "Link removed")}><Unlink className="h-4 w-4" /></Button>}</li>)}</ul>
            {rights.editClients && o.maybe.length > 0 && <div className="space-y-2"><F label="Maybe about this too"><NativeSelect id="ot-ticket" value={ticket} onChange={setTicket}><option value="">Choose a ticket</option>{o.maybe.map((t) => <option key={t.ticketId} value={t.ticketId}>{t.ticketNumber} {t.subject} ({t.customerName})</option>)}</NativeSelect></F>
              <Button id="ot-link" size="sm" variant="outline" disabled={busy || !ticket} onClick={() => run(() => linkOutageTicket(id, Number(ticket), true), "Ticket linked").then(() => setTicket(""))}>Link it</Button></div>}
          </Card>
        </div>
      </div>
      <OutageDialog open={editing} onClose={() => setEditing(false)} lookups={lookups} outage={o} onSaved={() => { setEditing(false); load() }} />
      <ConfirmDeleteDialog open={removing} onOpenChange={setRemoving} itemLabel={`${o.number}, ${o.title}`} onConfirm={async () => { await deleteOutage(id); router.push("/generic-software/outages") }} />
    </SoftwareShell>
  )
}
