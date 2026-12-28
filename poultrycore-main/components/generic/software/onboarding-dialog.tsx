"use client"

// Start an onboarding, or change the dates, the person and the links of a running one (migration 736).

import { useEffect, useRef, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Loader2, Rocket, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { getChecklists, getClientLifecycle, saveOnboarding, type Checklist, type ClientLifecycle, type Onboarding } from "@/lib/api/generic-software-lifecycle"
import { addDays } from "@/lib/generic/software-lifecycle"
import { companyToday } from "@/lib/regional/business-time"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

const goLiveDays = (c?: Checklist) => c?.steps.find((s) => s.kind === "GoLive")?.days ?? Math.max(0, ...(c?.steps.map((s) => s.days) ?? [0]))

export function OnboardingDialog({ open, onClose, onSaved, lookups, onboarding, start }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null
  onboarding?: Onboarding | null; start?: { customerId?: number | null; productId?: number | null; agreementId?: number | null }
}) {
  const { toast } = useToast()
  const blank = { customerId: "", productId: "", checklistId: "0", managerStaffId: "", startDate: "", targetDate: "", agreementId: "", licenceId: "", notes: "" }
  const [f, setF] = useState(blank)
  const [lists, setLists] = useState<Checklist[]>([])
  const [has, setHas] = useState<ClientLifecycle | null>(null)
  const [targetTouched, setTargetTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const str = (n?: number | null) => (n ? String(n) : "")

  useEffect(() => {
    if (!open) return
    setTargetTouched(!!onboarding)
    setF(onboarding ? {
      ...blank, customerId: str(onboarding.customerId), productId: str(onboarding.productId), managerStaffId: str(onboarding.managerStaffId), startDate: onboarding.startDate.slice(0, 10), targetDate: onboarding.targetDate.slice(0, 10),
      agreementId: str(onboarding.agreementId), licenceId: str(onboarding.licenceId), notes: onboarding.notes ?? "",
    } : { ...blank, customerId: str(start?.customerId), productId: str(start?.productId), agreementId: str(start?.agreementId), startDate: companyToday() })
    if (!onboarding) getChecklists().then(setLists).catch((e) => toast({ title: "Could not load the checklists", description: e?.message, variant: "destructive" }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  /** The checklist chosen before leaving the form: the one below must not put the product's own list back. */
  const chosen = useRef<{ productId: string; checklistId: string } | null>(null)
  useKeptForm("onboarding", open, { f, targetTouched }, (k) => { chosen.current = k.f; setF(k.f); setTargetTouched(k.targetTouched) })

  // Their agreements and licences, to link one.
  useEffect(() => {
    setHas(null)
    if (!open || !f.customerId) return
    let on = true
    getClientLifecycle(Number(f.customerId)).then((x) => { if (on) setHas(x) }).catch(() => {})
    return () => { on = false }
  }, [open, f.customerId])

  // A checklist made for the chosen product is picked by itself.
  useEffect(() => {
    if (!open) chosen.current = null
    if (!open || onboarding || !f.productId || (chosen.current?.productId === f.productId && chosen.current.checklistId)) return
    const own = lists.find((c) => String(c.productId ?? "") === f.productId)
    setF((x) => ({ ...x, checklistId: String(own?.checklistId ?? 0) }))
  }, [open, onboarding, f.productId, lists])
  useEffect(() => {
    if (targetTouched || !f.startDate) return
    const c = lists.find((x) => String(x.checklistId) === f.checklistId)
    if (c) setF((x) => ({ ...x, targetDate: addDays(x.startDate, goLiveDays(c)) }))
  }, [targetTouched, f.startDate, f.checklistId, lists])

  const n = (s: string) => (s ? Number(s) : null)
  const save = async () => {
    setBusy(true)
    try {
      const r = await saveOnboarding(onboarding?.onboardingId ?? null, { customerId: n(f.customerId), productId: n(f.productId), checklistId: n(f.checklistId), managerStaffId: n(f.managerStaffId), startDate: f.startDate, targetDate: f.targetDate || null, agreementId: n(f.agreementId), licenceId: n(f.licenceId), notes: f.notes })
      toast({ title: onboarding ? "Onboarding saved" : "Onboarding started" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const agreements = (has?.agreements ?? []).filter((a) => a.stage !== "Cancelled" && a.stage !== "Ended" || String(a.agreementId) === f.agreementId)
  const licences = (has?.licences ?? []).filter((l) => String(l.productId) === f.productId)

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Rocket} color="purple">{onboarding ? `Change ${onboarding.number}` : "Start an onboarding"}</FormDialogTitle>
          <DialogDescription>{onboarding ? `${onboarding.customerName}, ${onboarding.productName}` : "The steps are copied from the checklist. You can change them after."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!onboarding && <>
            <F label="Customer"><AddSelect add="customer" id="on-client" value={f.customerId} onChange={(v) => setF({ ...f, customerId: v, agreementId: "", licenceId: "" })}><option value="">Choose a customer</option>{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect></F>
            <F label="Product"><AddSelect add="product" id="on-product" value={f.productId} onChange={(v) => setF({ ...f, productId: v, licenceId: "" })}><option value="">Choose a product</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
            <F label="Checklist"><NativeSelect id="on-checklist" value={f.checklistId} onChange={(checklistId) => setF({ ...f, checklistId })}>{lists.map((c) => <option key={c.checklistId} value={c.checklistId}>{c.name} ({c.steps.length} steps)</option>)}</NativeSelect></F>
          </>}
          <F label="Who looks after it"><AddSelect add="staff" value={f.managerStaffId} onChange={(managerStaffId) => setF({ ...f, managerStaffId })}><option value="">Nobody yet</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}</AddSelect></F>
          <F label="Start"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></F>
          <F label="Planned go-live"><Input id="on-target" type="date" min={f.startDate} value={f.targetDate} onChange={(e) => { setTargetTouched(true); setF({ ...f, targetDate: e.target.value }) }} /></F>
          <F label="Agreement"><NativeSelect value={f.agreementId} onChange={(agreementId) => setF({ ...f, agreementId })}><option value="">None</option>{agreements.map((a) => <option key={a.agreementId} value={a.agreementId}>{a.number} {a.title}</option>)}</NativeSelect></F>
          <F label="Licence" hint={licences.length === 0 ? "You can make it later: it is linked by itself" : undefined}><NativeSelect value={f.licenceId} onChange={(licenceId) => setF({ ...f, licenceId })}><option value="">None yet</option>{licences.map((l) => <option key={l.licenceId} value={l.licenceId}>{l.number}</option>)}</NativeSelect></F>
          <F label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></F>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="on-save" className={PRIMARY} disabled={busy || !f.customerId || !f.productId || !f.startDate} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {onboarding ? "Save" : "Start"}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
