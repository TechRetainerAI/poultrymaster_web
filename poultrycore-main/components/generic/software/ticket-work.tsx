"use client"

// On a ticket: the tasks that came from it, and the buttons to make one or to quote the customer for paid extra work
// (migration 737; paid work is a quote since 30 Dec 2026).

import { useCallback, useEffect, useState } from "react"
import { useKeptState } from "@/lib/generic/form-return"
import { useRouter } from "next/navigation"
import { FileText, KanbanSquare, Loader2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, F, NativeSelect, PRIMARY, useSoftwareRights } from "@/components/generic/software/software-shell"
import { QuoteDialog } from "@/components/generic/software/quote-dialog"
import { useSalesLookups } from "@/components/generic/software/sales-bits"
import { ItemRows } from "@/components/generic/software/work-bits"
import type { SoftwareLookups, SoftwareTicket } from "@/lib/api/generic-software"
import { getTicketWork, joinItemToTicket, makeItemFromTicket, type TicketWork } from "@/lib/api/generic-software-work"
import { ITEM_KINDS, SEVERITIES, type ItemKind } from "@/lib/generic/software-work"
import { cn } from "@/lib/utils"

export function TicketWorkCard({ t, lookups, onChanged }: { t: SoftwareTicket; lookups: SoftwareLookups | null; onChanged: () => void }) {
  const router = useRouter()
  const { toast } = useToast()
  const rights = useSoftwareRights()
  const { sales } = useSalesLookups()
  const [w, setW] = useState<TicketWork | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [make, setMake] = useState<null | { kind: ItemKind; title: string; steps: string; severity: string }>(null)
  const [paid, setPaid] = useState(false)
  useKeptState("page:paid", paid, setPaid)
  const load = useCallback(() => getTicketWork(t.ticketId).then((x) => { setW(x); setFailed(false) }).catch(() => setFailed(true)), [t.ticketId])
  useEffect(() => { load() }, [load])
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await go(); toast({ title: done }); await load(); onChanged(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  const edit = rights.editClients && !t.duplicateOfId
  return (
    <Card title="Work on this">
      {failed ? <Button size="sm" variant="outline" onClick={load}>Could not load. Try again</Button> : !w ? <p className="text-sm text-slate-500">Loading…</p> : <>
        <ItemRows items={w.items} link={rights.seeWork} empty="No task was made from this ticket." end={edit ? (i) => <Button size="icon" variant="ghost" aria-label={`Unlink ${i.number}`} disabled={busy} onClick={() => run(() => joinItemToTicket(t.ticketId, i.itemId, false), "Link removed")}><Unlink className="h-4 w-4" /></Button> : undefined} />
        {edit && <div className="flex flex-wrap gap-2">
          {rights.addClients && <Button id="tk-make" size="sm" variant="outline" onClick={() => setMake({ kind: t.type === "Bug" ? "Bug" : /feature/i.test(t.type) ? "Feature" : "Task", title: t.subject, steps: t.description ?? "", severity: t.priority === "Urgent" ? "Critical" : "Major" })}><KanbanSquare className="h-4 w-4" /> Give to the developers</Button>}
          {rights.addClients && <Button id="tk-paid" size="sm" variant="outline" onClick={() => setPaid(true)}><FileText className="h-4 w-4" /> Quote it as paid work</Button>}
        </div>}
        {edit && w.open.length > 0 && <NativeSelect id="tk-join" value="" disabled={busy} onChange={(v) => { if (v) run(() => joinItemToTicket(t.ticketId, Number(v), true), "Linked") }}><option value="">Already in Tasks? Choose it</option>{w.open.map((i) => <option key={i.itemId} value={i.itemId}>{i.number} {i.title}</option>)}</NativeSelect>}
      </>}
      <Dialog open={!!make} onOpenChange={(o) => !o && !busy && setMake(null)}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
          <DialogHeader><FormDialogTitle icon={KanbanSquare} color="purple">Give to the developers</FormDialogTitle><DialogDescription>It becomes a task. This ticket gets a private note when it is done.</DialogDescription></DialogHeader>
          {make && <div className="space-y-3">
            <F label="Type"><NativeSelect id="tw-kind" value={make.kind} onChange={(k) => setMake({ ...make, kind: k as ItemKind })}>{(Object.keys(ITEM_KINDS) as ItemKind[]).map((k) => <option key={k} value={k}>{ITEM_KINDS[k].label}</option>)}</NativeSelect></F>
            <F label="Title"><Input id="tw-title" value={make.title} onChange={(e) => setMake({ ...make, title: e.target.value })} /></F>
            {make.kind === "Bug" && <><F label="Steps to make it happen"><Textarea rows={4} value={make.steps} onChange={(e) => setMake({ ...make, steps: e.target.value })} /></F>
              <F label="How serious"><NativeSelect value={make.severity} onChange={(severity) => setMake({ ...make, severity })}>{SEVERITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F></>}
          </div>}
          <FormDialogFooter onCancel={() => setMake(null)} cancelDisabled={busy}><Button id="tw-save" className={PRIMARY} disabled={busy || !make?.title.trim()} onClick={async () => { if (make && await run(() => makeItemFromTicket(t.ticketId, make), "Added to Tasks")) setMake(null) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Make the task</Button></FormDialogFooter>
        </DialogContent>
      </Dialog>
      <QuoteDialog open={paid} onClose={() => setPaid(false)} lookups={lookups} sales={sales} start={{ customerId: t.customerId, name: t.customerName ?? "this customer", productId: t.productId, extra: { title: t.subject, notes: `About your support ticket ${t.ticketNumber}.` } }} onSaved={(id) => { setPaid(false); router.push(`/generic-software/quotes/${id}`) }} />
    </Card>
  )
}
