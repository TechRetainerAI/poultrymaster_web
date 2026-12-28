"use client"

// Write down hours, change them, or say what the timer is for (migration 737). One "Work" list names
// a board item, ticket, change request or project; the server fills in the client from it.

import { useEffect, useMemo, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Loader2, Save, Timer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import { getSoftwareTickets, type SoftwareLookups, type SoftwareTicketCard } from "@/lib/api/generic-software"
import type { TimeEntry, WorkLookups } from "@/lib/api/generic-software-work"
import { hoursText, parseHours } from "@/lib/generic/software-work"
import { companyToday } from "@/lib/regional/business-time"
import { AddSelect, ConnectMe } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

export interface TimeStart { date?: string; itemId?: number; ticketId?: number; ticketLabel?: string; changeId?: number; customerId?: number | null; productId?: number | null; billable?: boolean }
/** mode "timer" leaves out the day and the hours. person: shown when a manager writes for someone else. */
export function TimeDialog({ open, onClose, go, mode = "hours", person, lookups, work, entry, start }: {
  open: boolean; onClose: () => void; go: (data: object) => Promise<unknown>; mode?: "hours" | "timer"; person?: string | null; lookups: SoftwareLookups | null; work: WorkLookups | null; entry?: TimeEntry | null; start?: TimeStart
}) {
  const { toast } = useToast()
  const [f, setF] = useState({ date: "", hours: "", note: "", work: "", customerId: "", productId: "", billable: false })
  const [tickets, setTickets] = useState<SoftwareTicketCard[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const e = entry ?? start ?? {}, id = e.itemId ? `i${e.itemId}` : e.ticketId ? `t${e.ticketId}` : e.changeId ? `c${e.changeId}` : entry?.projectId ? `p${entry.projectId}` : ""
    setF({ date: (e.date ?? companyToday()).slice(0, 10), hours: entry ? `${Math.floor(entry.minutes / 60)}:${String(entry.minutes % 60).padStart(2, "0")}` : "", note: entry?.note ?? "", work: id, customerId: String(e.customerId ?? ""), productId: String(e.productId ?? ""), billable: e.billable ?? false })
    // Someone who may not see tickets simply has none to choose.
    getSoftwareTickets(30).then(setTickets).catch(() => setTickets([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("time log entry", open, f, setF)
  // Someone else's hours need no login of theirs.
  const unknown = !person && !!lookups && !lookups.staff.some((s) => s.isMe)
  const kind = f.work[0], workId = Number(f.work.slice(1))
  // The client the chosen work belongs to: then it cannot be picked by hand.
  const owner = useMemo(() => kind === "t" ? tickets.find((t) => t.ticketId === workId)?.customerId : kind === "c" ? work?.changes.find((c) => c.changeId === workId)?.customerId : kind === "p" ? work?.projects.find((p) => p.projectId === workId)?.customerId : null, [kind, workId, tickets, work])
  const customer = owner != null ? String(owner) : f.customerId
  const minutes = parseHours(f.hours)
  const lostLabel = entry ? entry.itemNumber ?? entry.ticketNumber ?? entry.changeNumber ?? entry.projectName : start?.ticketLabel
  const known = !f.work || (kind === "i" ? work?.items.some((i) => i.itemId === workId) : kind === "t" ? tickets.some((t) => t.ticketId === workId) : kind === "c" ? work?.changes.some((c) => c.changeId === workId) : work?.projects.some((p) => p.projectId === workId))
  const save = async () => {
    setBusy(true)
    try {
      await go({ ...(mode === "hours" ? { date: f.date, minutes } : {}), note: f.note, billable: f.billable, customerId: customer ? Number(customer) : null, productId: f.productId ? Number(f.productId) : null,
        itemId: kind === "i" ? workId : null, ticketId: kind === "t" ? workId : null, changeId: kind === "c" ? workId : null, projectId: kind === "p" ? workId : null })
      onClose()
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-xl")}>
        <DialogHeader><FormDialogTitle icon={Timer} color="purple">{mode === "timer" ? "Start a timer" : entry ? "Change these hours" : person ? `Hours for ${person}` : "Write down hours"}</FormDialogTitle><DialogDescription>{mode === "timer" ? "It keeps running when you close the page." : "Type hours as 1.5, 1:30 or 45m."}</DialogDescription></DialogHeader>
        {unknown && <div className="rounded-md border border-violet-200 bg-violet-50 p-3"><ConnectMe staff={lookups!.staff} /></div>}
        <div className="grid grid-cols-2 gap-3">
          {mode === "hours" && <>
            <F label="Day"><Input id="tm-date" type="date" max={companyToday()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></F>
            <F label="Hours" hint={f.hours ? (minutes ? hoursText(minutes) : "Not a time. Try 1.5 or 1:30") : undefined}><Input id="tm-hours" value={f.hours} placeholder="1:30" onChange={(e) => setF({ ...f, hours: e.target.value })} /></F>
          </>}
          <F label="Work" className="col-span-2">
            <AddSelect add="item" asValue={(_, id) => `i${id}`} ctx={{ productId: f.productId }} id="tm-work" value={f.work} onChange={(w) => setF({ ...f, work: w, billable: w[0] === "t" || w[0] === "c" || f.billable })}>
              <option value="">Nothing special</option>{!known && <option value={f.work}>{lostLabel ?? "The one chosen before"}</option>}
              {!!work?.items.length && <optgroup label="Development board">{work.items.map((i) => <option key={i.itemId} value={`i${i.itemId}`}>{i.number} {i.title}</option>)}</optgroup>}
              {tickets.length > 0 && <optgroup label="Tickets">{tickets.map((t) => <option key={t.ticketId} value={`t${t.ticketId}`}>{t.ticketNumber} {t.subject}</option>)}</optgroup>}
              {!!work?.changes.length && <optgroup label="Change requests">{work.changes.map((c) => <option key={c.changeId} value={`c${c.changeId}`}>{c.number} {c.title}</option>)}</optgroup>}
              {!!work?.projects.length && <optgroup label="Projects">{work.projects.map((p) => <option key={p.projectId} value={`p${p.projectId}`}>{p.name}</option>)}</optgroup>}
            </AddSelect></F>
          <F label="Customer"><AddSelect add="customer" id="tm-client" value={customer} disabled={owner != null} onChange={(customerId) => setF({ ...f, customerId })}><option value="">No customer</option>{entry?.customerId && !lookups?.clients.some((c) => c.customerId === entry.customerId) && <option value={entry.customerId}>{entry.customerName}</option>}{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect></F>
          <F label="Product"><AddSelect add="product" value={f.productId} onChange={(productId) => setF({ ...f, productId })}><option value="">No product</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
          <F label="What you did" className="col-span-2"><Input id="tm-note" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></F>
          <label className="col-span-2 flex items-center gap-2 text-sm"><Checkbox id="tm-billable" checked={f.billable} onCheckedChange={(v) => setF({ ...f, billable: !!v })} /> The customer pays for these hours</label>
          {kind === "c" && <p className="col-span-2 text-xs text-slate-500">Hours on a change request are covered by its price, so they are not charged again.</p>}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="tm-save" className={PRIMARY} disabled={busy || unknown || (mode === "hours" && (!minutes || !f.date))} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === "timer" ? <Timer className="h-4 w-4" /> : <Save className="h-4 w-4" />} {mode === "timer" ? "Start" : "Save"}</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
