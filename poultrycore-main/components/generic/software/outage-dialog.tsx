"use client"

// Write down an outage, or correct one (migration 739). The day and time are the company's own.

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Loader2, Save, ServerCrash } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { getOutageServices, saveOutage, type OutageDetail, type OutageService } from "@/lib/api/generic-software-running"
import { hostingKindName, SERIOUSNESS, type Seriousness } from "@/lib/generic/software-running"
import { companyLocalDateTimeInput, companyToday } from "@/lib/regional/business-time"
import { AddButton, AddSelect } from "@/components/generic/software/quick-add"
import { useListsChanged } from "@/lib/generic/software-lists"
import { outageProblem } from "@/lib/generic/software-quick-add"
import { cn } from "@/lib/utils"

const BLANK = { title: "", seriousness: "Down", hostingId: "", productIds: [] as number[], startDate: "", startTime: "", over: false, endDate: "", endTime: "", allClients: true, customerIds: [] as number[], body: "", cause: "", fix: "", prevention: "" }

export function OutageDialog({ open, onClose, onSaved, lookups, outage }: { open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; outage?: OutageDetail | null }) {
  const { toast } = useToast()
  const [f, setF] = useState(BLANK)
  const [services, setServices] = useState<OutageService[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const o = outage, [startDate, startTime] = companyLocalDateTimeInput().split("T")
    setF(o ? { ...BLANK, title: o.title, seriousness: o.seriousness, hostingId: String(o.hostingId ?? ""), productIds: o.products.map((p) => p.productId), startDate: o.startDate, startTime: o.startTime, over: !!o.endedAt, endDate: o.endDate ?? "", endTime: o.endTime ?? "", allClients: o.allClients, customerIds: o.allClients ? [] : o.clientList.map((c) => c.customerId), cause: o.cause ?? "", fix: o.fix ?? "", prevention: o.prevention ?? "" }
      : { ...BLANK, startDate, startTime: startTime.slice(0, 5) })
    getOutageServices().then(setServices).catch(() => setServices([]))
    // Only when it opens: the page may load its record again while somebody is typing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("outage", open, f, setF)
  useListsChanged(() => { if (open) getOutageServices().then(setServices).catch(() => {}) })
  const set = (x: Partial<typeof BLANK>) => setF((o) => ({ ...o, ...x }))
  const flip = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  // A server brings the products that run on it; they can still be changed.
  const pickServer = (hostingId: string) => set({ hostingId, productIds: [...new Set([...f.productIds, ...(services.find((s) => s.hostingId === Number(hostingId))?.productIds ?? [])])] })
  const problem = outageProblem(f)
  const save = async () => {
    setBusy(true)
    try {
      const { over, hostingId, endDate, endTime, ...rest } = f
      // The seconds are not on the form: a time nobody touched is left as it was.
      const start = outage && f.startDate === outage.startDate && f.startTime === outage.startTime ? { startDate: null, startTime: null } : {}
      const end = over && !(outage && endDate === outage.endDate && endTime === outage.endTime) ? { endDate, endTime } : {}
      const r = await saveOutage(outage?.outageId ?? null, { ...rest, ...start, ...end, hostingId: hostingId ? Number(hostingId) : null })
      toast({ title: "Saved" }); onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-xl")}>
        <DialogHeader><FormDialogTitle icon={ServerCrash} color="purple">{outage ? `Change ${outage.number}` : "Write down an outage"}</FormDialogTitle><DialogDescription>Something your customers use is down, partly down or slow.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <F label="What is wrong" className="col-span-2"><Input id="ot-title" placeholder="e.g. Nobody can log in" value={f.title} onChange={(e) => set({ title: e.target.value })} /></F>
          <F label="How serious"><NativeSelect id="ot-serious" value={f.seriousness} onChange={(seriousness) => set({ seriousness })}>{(Object.keys(SERIOUSNESS) as Seriousness[]).map((k) => <option key={k} value={k}>{SERIOUSNESS[k].label}: {SERIOUSNESS[k].hint.toLowerCase()}</option>)}</NativeSelect></F>
          <F label="Server or service"><AddSelect add="hosting" id="ot-server" value={f.hostingId} onChange={pickServer}><option value="">Not known</option>{services.map((s) => <option key={s.hostingId} value={s.hostingId}>{s.name} ({hostingKindName(s.kind).toLowerCase()})</option>)}
            {outage?.hostingId && !services.some((s) => s.hostingId === outage.hostingId) && <option value={outage.hostingId}>{outage.hostingName}</option>}</AddSelect></F>
          <fieldset className="col-span-2"><legend className="text-xs font-medium text-slate-600">Products</legend><div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">{lookups?.products.map((p) => <label key={p.productId} className="flex items-center gap-2 text-sm"><Checkbox id={`ot-p-${p.productId}`} checked={f.productIds.includes(p.productId)} onCheckedChange={() => set({ productIds: flip(f.productIds, p.productId) })} /> {p.name}</label>)}<AddButton add="product" onAdded={(id) => setF((o) => ({ ...o, productIds: [...o.productIds, Number(id)] }))} /></div></fieldset>
          <F label="Started on"><Input id="ot-date" type="date" max={companyToday()} value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} /></F>
          <F label="At"><Input id="ot-time" type="time" value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} /></F>
          {!outage && <label className="col-span-2 flex items-center gap-2 text-sm"><Checkbox id="ot-over" checked={f.over} onCheckedChange={(x) => set({ over: !!x, endDate: f.endDate || f.startDate })} /> It is over already</label>}
          {f.over && <><F label="Ended on"><Input type="date" max={companyToday()} value={f.endDate} onChange={(e) => set({ endDate: e.target.value })} /></F><F label="At"><Input id="ot-end" type="time" value={f.endTime} onChange={(e) => set({ endTime: e.target.value })} /></F></>}
          <div className="col-span-2 space-y-2"><p className="text-xs font-medium text-slate-600">Which customers</p>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="ot-who" checked={f.allClients} onChange={() => set({ allClients: true })} /> Everybody who uses it</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="ot-who" checked={!f.allClients} onChange={() => set({ allClients: false })} /> Only some of them</label>
            {!f.allClients && <AddButton add="customer" onAdded={(id) => setF((o) => ({ ...o, customerIds: [...o.customerIds, Number(id)] }))} />}
            {!f.allClients && <div className="grid max-h-40 gap-2 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">{lookups?.clients.map((c) => <label key={c.customerId} className="flex items-center gap-2 text-sm"><Checkbox checked={f.customerIds.includes(c.customerId)} onCheckedChange={() => set({ customerIds: flip(f.customerIds, c.customerId) })} /> {c.name}</label>)}</div>}
          </div>
          {!outage && <F label="First note" className="col-span-2"><Textarea rows={2} placeholder="What you know so far" value={f.body} onChange={(e) => set({ body: e.target.value })} /></F>}
          {(outage || f.over) && <>
            <F label="Why it happened" className="col-span-2"><Textarea id="ot-cause" rows={2} value={f.cause} onChange={(e) => set({ cause: e.target.value })} /></F>
            <F label="How it was fixed" className="col-span-2"><Textarea rows={2} value={f.fix} onChange={(e) => set({ fix: e.target.value })} /></F>
            <F label="How to stop it happening again" className="col-span-2"><Textarea rows={2} value={f.prevention} onChange={(e) => set({ prevention: e.target.value })} /></F></>}
        </div>
        {problem && <p id="ot-problem" className="text-sm text-amber-800">Before you can save: {problem}</p>}
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="ot-save" className={PRIMARY} disabled={busy || !!problem} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
