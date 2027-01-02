"use client"

// New ticket / change a ticket (migration 735). Choosing the client fills in the product and the
// version they use, so the person on the phone types as little as possible.

import { useEffect, useMemo, useRef, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { LifeBuoy, Loader2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, FileThumbs, NativeSelect, PictureButton, PRIMARY } from "@/components/generic/software/software-shell"
import { getSoftwareSettings, saveSoftwareTicket, type SoftwareLookups, type SoftwareTicket, type TicketInput } from "@/lib/api/generic-software"
import { CHANNELS, PRIORITIES, type Priority } from "@/lib/generic/software"
import { AddSelect } from "@/components/generic/software/quick-add"
import { useListsChanged } from "@/lib/generic/software-lists"
import { cn } from "@/lib/utils"

/** Nobody can work: it starts as urgent. */
const DOWN = "Software is down"
const num = (v: string) => (v ? Number(v) : null)

export function TicketDialog({ open, onClose, onSaved, lookups, ticket, customerId }: {
  open: boolean
  onClose: () => void
  onSaved: (id: number) => void
  lookups: SoftwareLookups | null
  ticket?: SoftwareTicket | null
  /** Opened from a client's page. */
  customerId?: number
}) {
  const { toast } = useToast()
  const [types, setTypes] = useState<string[]>(["Question", "Bug"])
  const [f, setF] = useState<TicketInput | null>(null)
  const picked = useRef(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    getSoftwareSettings().then((s) => setTypes(s.ticketTypes)).catch(() => {})
    setF(ticket
      ? { customerId: ticket.customerId, contactId: ticket.contactId, productId: ticket.productId, moduleId: ticket.moduleId, version: ticket.version, subject: ticket.subject,
          description: ticket.description, type: ticket.type, priority: ticket.priority, channel: ticket.channel, staffId: ticket.staffId }
      : { customerId: null, contactId: null, productId: null, moduleId: null, version: null, subject: "", description: null, type: "Question", priority: "Normal", channel: "Phone", staffId: null, files: [] })
    // Only when it opens: the page may load its record again while somebody is typing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("ticket", open, f, (k) => { picked.current = true; setF(k) })

  useListsChanged(() => { if (open) getSoftwareSettings().then((s) => setTypes(s.ticketTypes)).catch(() => {}) })

  const pickClient = (id: number | null) => {
    const c = lookups?.clients.find((x) => x.customerId === id)
    const only = c?.products.length === 1 ? c.products[0] : null
    setF((p) => p && { ...p, customerId: id, contactId: c?.contacts[0]?.contactId ?? null, productId: only?.productId ?? null, moduleId: null, version: only?.version ?? null })
  }
  // Opened from a client's page: the client is chosen once the lists are in. Only once per opening, because the
  // lists also load again after "+ Add new" and must not undo what was chosen since.
  const ready = !!f
  useEffect(() => {
    if (!open) { picked.current = false; return }
    if (picked.current || !ready || ticket || !customerId || !lookups) return
    picked.current = true
    pickClient(customerId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ready, customerId, lookups])

  const client = lookups?.clients.find((c) => c.customerId === f?.customerId)
  // The products this client uses come first.
  const products = useMemo(() => {
    const uses = new Set(client?.products.map((p) => p.productId))
    return [...(lookups?.products ?? [])].sort((a, b) => Number(uses.has(b.productId)) - Number(uses.has(a.productId)))
  }, [client, lookups])
  const modules = products.find((p) => p.productId === f?.productId)?.modules ?? []
  if (!f) return null
  const set = (x: Partial<TicketInput>) => setF({ ...f, ...x })
  const typeList = types.includes(f.type) ? types : [f.type, ...types]

  const save = async () => {
    setBusy(true)
    try {
      const r = await saveSoftwareTicket(ticket?.ticketId ?? null, f)
      toast({ title: ticket ? "Ticket saved" : "Ticket opened" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={LifeBuoy} color="purple">{ticket ? `Change ${ticket.ticketNumber}` : "New ticket"}</FormDialogTitle>
          <DialogDescription>Who needs help, with what, and how urgent it is.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Customer">
            <AddSelect add="customer" id="tk-client" value={String(f.customerId ?? "")} onChange={(v) => pickClient(num(v))}>
              <option value="">Choose a customer</option>
              {ticket && !client && <option value={ticket.customerId}>{ticket.customerName}</option>}
              {lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}
            </AddSelect>
          </F>
          <F label="Who called or wrote" hint={!client ? "Choose the customer first" : undefined}>
            <AddSelect add="contact" ctx={{ customerId: f.customerId }} value={String(f.contactId ?? "")} onChange={(v) => set({ contactId: num(v) })} disabled={!client}>
              <option value="">Not sure</option>
              {client?.contacts.map((c) => <option key={c.contactId} value={c.contactId}>{c.name}</option>)}
            </AddSelect>
          </F>
          <F label="What is the problem?" className="sm:col-span-2">
            <Input id="tk-subject" maxLength={200} value={f.subject} placeholder="e.g. Cannot print fee receipts" onChange={(e) => set({ subject: e.target.value })} />
          </F>
          <F label="Details" className="sm:col-span-2" hint="What they did, what they saw, and any error message">
            <Textarea rows={4} value={f.description ?? ""} onChange={(e) => set({ description: e.target.value || null })} />
          </F>
          <F label="Type"><AddSelect add="ticketType" id="tk-type" value={f.type} onChange={(v) => set(!ticket && v === DOWN && f.priority === "Normal" ? { type: v, priority: "Urgent" } : { type: v })}>{typeList.map((t) => <option key={t}>{t}</option>)}</AddSelect></F>
          <F label="Priority"><NativeSelect id="tk-priority" value={f.priority} onChange={(v) => set({ priority: v as Priority })}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</NativeSelect></F>
          <F label="Product">
            <AddSelect add="product" value={String(f.productId ?? "")} onChange={(v) => set({ productId: num(v), moduleId: null, version: client?.products.find((p) => p.productId === num(v))?.version ?? null })}>
              <option value="">Not about one product</option>
              {products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}
            </AddSelect>
          </F>
          <F label="Module">
            <AddSelect add="module" ctx={{ productId: f.productId }} value={String(f.moduleId ?? "")} onChange={(v) => set({ moduleId: num(v) })} disabled={!f.productId}>
              <option value="">Not sure</option>
              {modules.map((m) => <option key={m.moduleId} value={m.moduleId}>{m.name}</option>)}
            </AddSelect>
          </F>
          <F label="Version they use"><Input value={f.version ?? ""} placeholder="e.g. 2.4.1" onChange={(e) => set({ version: e.target.value || null })} /></F>
          <F label="How it came in"><NativeSelect value={f.channel} onChange={(v) => set({ channel: v })}>{CHANNELS.map((c) => <option key={c}>{c}</option>)}</NativeSelect></F>
          <F label="Give it to">
            <AddSelect add="staff" id="tk-staff" value={String(f.staffId ?? "")} onChange={(v) => set({ staffId: num(v) })}>
              <option value="">Nobody yet</option>
              {lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}{s.isMe ? " (me)" : ""}</option>)}
            </AddSelect>
          </F>
          {!ticket && (
            <div className="space-y-2 sm:col-span-2">
              <PictureButton onAdded={(p) => setF((x) => x && { ...x, files: [...(x.files ?? []), ...p].slice(0, 10) })} />
              <FileThumbs files={f.files ?? []} onRemove={(p) => set({ files: (f.files ?? []).filter((x) => x !== p) })} />
            </div>
          )}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="tk-save" onClick={save} disabled={busy || !f.customerId || !f.subject.trim()} className={PRIMARY}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {ticket ? "Save" : "Open ticket"}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
