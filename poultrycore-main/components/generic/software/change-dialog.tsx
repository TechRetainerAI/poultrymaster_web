"use client"

// Make a change request (paid extra work) or change its details and price (migration 737).

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { FileDiff, Loader2, Plus, Save, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, FileThumbs, NativeSelect, PictureButton, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { saveChange, type ChangeRequestDetail, type WorkLookups } from "@/lib/api/generic-software-work"
import { changeTotals, estimatePrice, hoursText } from "@/lib/generic/software-work"
import { fmtMoney } from "@/lib/currency"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

export interface ChangeStart { customerId?: number; productId?: number | null; ticketId?: number; title?: string; wants?: string; rate?: number | null; timeIds?: number[]; minutes?: number }

export function ChangeDialog({ open, onClose, onSaved, lookups, work, change, start }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; work: WorkLookups | null; change?: ChangeRequestDetail | null; start?: ChangeStart
}) {
  const { toast } = useToast()
  const [f, setF] = useState({ customerId: "", productId: "", projectId: "", title: "", wants: "", why: "", hours: "", rate: "", price: "", taxPercent: "", daysNeeded: "" })
  const [parts, setParts] = useState<{ title: string; hours: string }[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const s = (n: number | string | null | undefined) => (n == null ? "" : String(n))
    const hours = start?.minutes ? String(Math.round((start.minutes / 60) * 100) / 100) : ""
    setF(change ? { customerId: s(change.customerId), productId: s(change.productId), projectId: s(change.projectId), title: change.title, wants: s(change.wants), why: s(change.why), hours: s(change.hours), rate: s(change.rate), price: s(change.price), taxPercent: change.taxPercent ? s(change.taxPercent) : "", daysNeeded: s(change.daysNeeded) }
      : { customerId: s(start?.customerId), productId: s(start?.productId), projectId: "", title: start?.title ?? "", wants: start?.wants ?? "", why: "", hours, rate: s(start?.rate), price: s(estimatePrice(hours, s(start?.rate))), taxPercent: "", daysNeeded: "" })
    setParts(change?.parts.map((p) => ({ title: p.title, hours: s(p.hours) })) ?? []); setFiles(change?.files ?? [])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("change request", open, { f, parts, files }, (k) => { setF(k.f); setParts(k.parts); setFiles(k.files) })
  /** Hours or rate changed: the price follows. It can still be typed over. */
  const est = (x: { hours?: string; rate?: string }) => setF((o) => { const n = { ...o, ...x }, p = estimatePrice(n.hours, n.rate); return { ...n, price: p == null ? n.price : String(p) } })
  const setPart = (i: number, x: Partial<{ title: string; hours: string }>) => {
    const next = parts.map((p, j) => (j === i ? { ...p, ...x } : p))
    setParts(next)
    if (x.hours !== undefined) { const sum = next.reduce((a, p) => a + (Number(p.hours) || 0), 0); if (sum > 0) est({ hours: String(Math.round(sum * 100) / 100) }) }
  }
  const n = (x: string) => (x === "" ? null : Number(x))
  const t = f.price === "" ? null : changeTotals(Number(f.price), Number(f.taxPercent) || 0)
  const projects = (work?.projects ?? []).filter((p) => p.customerId == null || String(p.customerId) === f.customerId)
  const num = (k: "hours" | "rate" | "price" | "taxPercent" | "daysNeeded") => ({ id: `ch-${k}`, type: "number", min: "0", step: k === "daysNeeded" ? "1" : "0.01", value: f[k] })
  const save = async () => {
    setBusy(true)
    try {
      const r = await saveChange(change?.changeId ?? null, { ...f, customerId: n(f.customerId), productId: n(f.productId), projectId: n(f.projectId), ticketId: change?.ticketId ?? start?.ticketId ?? null, hours: n(f.hours), rate: n(f.rate), price: n(f.price), taxPercent: n(f.taxPercent), daysNeeded: n(f.daysNeeded), parts: parts.map((p) => ({ title: p.title, hours: n(p.hours) })), files, ...(change ? {} : { timeIds: start?.timeIds }) })
      toast({ title: change ? "Saved" : "Change request made" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader><FormDialogTitle icon={FileDiff} color="purple">{change ? `Change ${change.number}` : "New change request"}</FormDialogTitle><DialogDescription>{start?.timeIds?.length ? `Charges ${hoursText(start.minutes ?? 0)} already worked.` : "Extra work the customer pays for. Leave the price empty until you know it."}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Customer"><AddSelect add="customer" id="ch-client" value={f.customerId} disabled={!!change || !!start?.customerId} onChange={(customerId) => setF({ ...f, customerId, projectId: "" })}><option value="">Choose a customer</option>{change && !lookups?.clients.some((c) => c.customerId === change.customerId) && <option value={change.customerId}>{change.customerName}</option>}{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect></F>
            <F label="Product"><AddSelect add="product" value={f.productId} onChange={(productId) => setF({ ...f, productId })}><option value="">No product</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
            <F label="Project"><AddSelect add="project" ctx={{ customerId: f.customerId }} value={f.projectId} onChange={(projectId) => setF({ ...f, projectId })}><option value="">No project</option>{projects.map((p) => <option key={p.projectId} value={p.projectId}>{p.name}</option>)}</AddSelect></F>
          </div>
          <F label="Title"><Input id="ch-title" maxLength={200} placeholder="e.g. SMS alerts for parents" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></F>
          <F label="What they want"><Textarea id="ch-wants" rows={3} value={f.wants} onChange={(e) => setF({ ...f, wants: e.target.value })} /></F>
          <F label="Why they want it"><Textarea rows={2} value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} /></F>
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-600">Parts of the work <span className="font-normal text-slate-500">(each becomes a board item when the customer approves)</span></p>
            {parts.map((p, i) => <div key={i} className="flex gap-2"><Input aria-label={`Part ${i + 1}`} placeholder="What" value={p.title} onChange={(e) => setPart(i, { title: e.target.value })} /><Input aria-label={`Hours for part ${i + 1}`} className="w-24" type="number" min="0" step="0.25" placeholder="Hours" value={p.hours} onChange={(e) => setPart(i, { hours: e.target.value })} /><Button type="button" size="icon" variant="ghost" aria-label={`Remove part ${i + 1}`} onClick={() => setParts(parts.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button></div>)}
            <Button type="button" size="sm" variant="outline" id="ch-add-part" onClick={() => setParts([...parts, { title: "", hours: "" }])}><Plus className="h-4 w-4" /> Add a part</Button>
          </div>
          <div className="grid grid-cols-2 gap-3 rounded-md border bg-slate-50 p-3 sm:grid-cols-5">
            <F label="Hours"><Input {...num("hours")} onChange={(e) => est({ hours: e.target.value })} /></F>
            <F label="Rate per hour"><Input {...num("rate")} onChange={(e) => est({ rate: e.target.value })} /></F>
            <F label="Price"><Input {...num("price")} onChange={(e) => setF({ ...f, price: e.target.value })} /></F>
            <F label="Tax %"><Input {...num("taxPercent")} placeholder="0" max="100" onChange={(e) => setF({ ...f, taxPercent: e.target.value })} /></F>
            <F label="Days needed"><Input {...num("daysNeeded")} onChange={(e) => setF({ ...f, daysNeeded: e.target.value })} /></F>
            {t && <p className="col-span-2 text-sm text-slate-700 sm:col-span-5">{t.tax > 0 && <>Tax {fmtMoney(t.tax)}. </>}The customer pays <b>{fmtMoney(t.total)}</b>.</p>}
          </div>
          <FileThumbs files={files} onRemove={(p) => setFiles(files.filter((x) => x !== p))} />
          <PictureButton pdf label="Add pictures or a PDF" onAdded={(p) => setFiles((x) => [...x, ...p].slice(0, 10))} />
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="ch-save" className={PRIMARY} disabled={busy || !f.customerId || !f.title.trim()} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {change ? "Save" : "Make it"}</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
