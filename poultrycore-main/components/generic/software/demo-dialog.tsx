"use client"

// Plan a demo, or write down how it went (migration 738).

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Loader2, Presentation, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { saveDemo, type Demo } from "@/lib/api/generic-software-sales"
import { DEMO_RESULTS, type DemoResult } from "@/lib/generic/software-sales"
import { companyToday } from "@/lib/regional/business-time"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

const BLANK = { date: "", time: "", mode: "Online", place: "", staffId: "", attendees: "", productId: "", result: "Planned" as DemoResult, resultNote: "" }

export function DemoDialog({ open, who, productId, demo, lookups, staffId, onClose, onSaved }: { open: boolean; who: { leadId: number } | { customerId: number }; productId?: number | null; demo: Demo | null; lookups: SoftwareLookups | null; staffId: number | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast()
  const [f, setF] = useState(BLANK)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setF(demo ? { date: demo.date, time: demo.time ?? "", mode: demo.mode, place: demo.place ?? "", staffId: String(demo.staffId ?? ""), attendees: demo.attendees ?? "", productId: String(demo.productId ?? productId ?? ""), result: demo.result, resultNote: demo.resultNote ?? "" } : { ...BLANK, productId: String(productId ?? ""), staffId: String(staffId ?? "") })
    // Only when it opens: the page may load its record again while somebody is typing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("demo", open, f, setF)
  const set = (x: Partial<typeof BLANK>) => setF((o) => ({ ...o, ...x }))
  const ahead = !!f.date && f.date > companyToday()
  const save = async () => {
    setBusy(true)
    try { await saveDemo(who, { ...f, productId: Number(f.productId), demoId: demo?.demoId ?? null, staffId: f.staffId ? Number(f.staffId) : null }); toast({ title: demo ? "Demo saved" : "Demo added" }); onSaved() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader><FormDialogTitle icon={Presentation} color="purple">{demo ? "The demo" : "Plan a demo"}</FormDialogTitle><DialogDescription>When you show the software, and afterwards how it went.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <F label="Software you are showing *"><AddSelect add="product" id="demo-product" value={f.productId} onChange={(x) => set({ productId: x })}><option value="">Choose the software</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
          <div className="grid grid-cols-2 gap-3">
            <F label="Day"><Input id="demo-date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></F>
            <F label="Time"><Input id="demo-time" type="time" value={f.time} onChange={(e) => set({ time: e.target.value })} /></F>
            <F label="How"><NativeSelect value={f.mode} onChange={(mode) => set({ mode })}><option value="Online">Online</option><option value="InPerson">In person</option></NativeSelect></F>
            <F label="Who gives it"><AddSelect add="staff" id="demo-staff" value={f.staffId} onChange={(x) => set({ staffId: x })}><option value="">Nobody yet</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}</AddSelect></F>
          </div>
          <F label={f.mode === "Online" ? "Meeting link" : "Where"}><Input value={f.place} onChange={(e) => set({ place: e.target.value })} /></F>
          <F label="Who attends"><Input id="demo-attendees" placeholder="e.g. Mrs Addo and the accountant" value={f.attendees} onChange={(e) => set({ attendees: e.target.value })} /></F>
          <F label="Result"><NativeSelect id="demo-result" value={f.result} onChange={(x) => set({ result: x as DemoResult })}>{(Object.keys(DEMO_RESULTS) as DemoResult[]).filter((k) => !ahead || k === "Planned" || k === "Cancelled" || k === f.result).map((k) => <option key={k} value={k}>{DEMO_RESULTS[k].label}</option>)}</NativeSelect></F>
          {f.result !== "Planned" && <F label="What they said"><Textarea id="demo-note" rows={2} value={f.resultNote} onChange={(e) => set({ resultNote: e.target.value })} /></F>}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="demo-save" className={PRIMARY} disabled={busy || !f.date || !f.productId} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
