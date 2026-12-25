"use client"

// Add a lead (someone who may buy) or change one (migration 738).

import { useEffect, useState } from "react"
import { Loader2, Save, Target } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import { getSoftwareSettings, type SoftwareLookups } from "@/lib/api/generic-software"
import { saveLead, type LeadDetail, type SalesLookups } from "@/lib/api/generic-software-sales"
import { cn } from "@/lib/utils"

const BLANK = { company: "", contactName: "", phone: "", email: "", location: "", productId: "", wants: "", expectedValue: "", expectedDate: "", source: "", resellerId: "", commissionPercent: "", staffId: "", nextStep: "", followUpDate: "" }

export function LeadDialog({ open, onClose, onSaved, lookups, sales, lead, start }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; sales: SalesLookups | null; lead?: LeadDetail | null
  /** A client who left and may come back. */
  start?: { customerId: number; company: string; phone: string | null } | null
}) {
  const { toast } = useToast()
  const [f, setF] = useState(BLANK)
  const [sources, setSources] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    getSoftwareSettings().then((s) => setSources(s.leadSources)).catch(() => {})
    const me = lookups?.staff.find((s) => s.isMe)
    setF(lead ? Object.fromEntries(Object.keys(BLANK).map((k) => [k, String((lead as any)[k] ?? "")])) as typeof BLANK
      : { ...BLANK, company: start?.company ?? "", phone: start?.phone ?? "", staffId: me ? String(me.staffId) : "" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const set = (x: Partial<typeof BLANK>) => setF((o) => ({ ...o, ...x }))
  const text = (k: keyof typeof BLANK) => ({ id: `lead-${k}`, value: f[k], onChange: (e: { target: { value: string } }) => set({ [k]: e.target.value }) })
  const n = (x: string) => (x === "" ? null : Number(x))
  const words = f.source && !sources.includes(f.source) ? [f.source, ...sources] : sources
  const resellers = sales?.resellers ?? []
  const save = async () => {
    setBusy(true)
    try {
      const r = await saveLead(lead?.leadId ?? null, { ...f, customerId: lead?.customerId ?? start?.customerId ?? null, productId: n(f.productId), staffId: n(f.staffId), resellerId: n(f.resellerId), expectedValue: n(f.expectedValue), commissionPercent: n(f.commissionPercent) })
      toast({ title: lead ? "Lead saved" : "Lead added" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader><FormDialogTitle icon={Target} color="purple">{lead ? `Change ${lead.number}` : "New lead"}</FormDialogTitle><DialogDescription>Someone who may buy your software. Only the name is needed; add the rest as you learn it.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Company or person"><Input {...text("company")} maxLength={200} /></F>
            <F label="Who you talk to"><Input {...text("contactName")} /></F>
            <F label="Phone"><Input {...text("phone")} type="tel" /></F>
            <F label="Email"><Input {...text("email")} type="email" /></F>
            <F label="Area"><Input {...text("location")} /></F>
            <F label="Product they want"><NativeSelect id="lead-productId" value={f.productId} onChange={(productId) => set({ productId })}><option value="">Not sure yet</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</NativeSelect></F>
          </div>
          <F label="What they need"><Textarea {...text("wants")} rows={2} /></F>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <F label="Expected value"><Input {...text("expectedValue")} type="number" min="0" step="0.01" /></F>
            <F label="Expected by"><Input {...text("expectedDate")} type="date" /></F>
            <F label="Sales person" className="col-span-2 sm:col-span-1"><NativeSelect id="lead-staffId" value={f.staffId} onChange={(staffId) => set({ staffId })}><option value="">Nobody yet</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}{s.isMe ? " (me)" : ""}</option>)}</NativeSelect></F>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="How they found you"><NativeSelect id="lead-source" value={f.source} onChange={(source) => set({ source })}><option value="">Not said</option>{words.map((x) => <option key={x}>{x}</option>)}</NativeSelect></F>
            <F label="Who brought them"><NativeSelect id="lead-resellerId" value={f.resellerId} onChange={(resellerId) => { const p = resellers.find((r) => String(r.resellerId) === resellerId)?.percent; set({ resellerId, commissionPercent: resellerId && p != null ? String(p) : "" }) }}>
              <option value="">Nobody</option>{lead?.resellerId && !resellers.some((r) => r.resellerId === lead.resellerId) && <option value={lead.resellerId}>{lead.resellerName}</option>}{resellers.map((r) => <option key={r.resellerId} value={r.resellerId}>{r.name}</option>)}</NativeSelect></F>
            {f.resellerId && <F label="Their commission %"><Input {...text("commissionPercent")} type="number" min="0" max="100" step="0.1" /></F>}
          </div>
          <div className="grid gap-3 rounded-md border bg-slate-50 p-3 sm:grid-cols-[1fr_180px]">
            <F label="Next step"><Input {...text("nextStep")} placeholder="e.g. Call to agree a day for the demo" /></F>
            <F label="Follow up on"><Input {...text("followUpDate")} type="date" /></F>
          </div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="lead-save" className={PRIMARY} disabled={busy || !f.company.trim()} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {lead ? "Save" : "Add the lead"}</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
