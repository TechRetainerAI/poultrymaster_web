"use client"

// Make a licence (the server makes the key) or change its dates and limits (migration 736).

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { KeyRound, Loader2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import { getSoftwareProduct, type SoftwareLookups, type SoftwarePlan } from "@/lib/api/generic-software"
import { saveLicence, type Licence } from "@/lib/api/generic-software-lifecycle"
import { addDays, addMonths } from "@/lib/generic/software-lifecycle"
import { companyToday } from "@/lib/regional/business-time"
import { AddSelect } from "@/components/generic/software/quick-add"
import { useListsChanged } from "@/lib/generic/software-lists"
import { cn } from "@/lib/utils"

export function LicenceDialog({ open, onClose, onSaved, lookups, licence, start }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; licence?: Licence | null; start?: { customerId?: number | null; productId?: number | null }
}) {
  const { toast } = useToast()
  const [f, setF] = useState({ customerId: "", productId: "", serviceId: "", isTrial: false, startDate: "", endDate: "", maxUsers: "", maxDevices: "", maxBranches: "", notes: "" })
  const [plans, setPlans] = useState<SoftwarePlan[]>([])
  const [busy, setBusy] = useState(false)
  const str = (n?: number | null) => (n == null ? "" : String(n))
  useEffect(() => {
    if (!open) return
    const today = companyToday()
    setF(licence ? {
      customerId: str(licence.customerId), productId: str(licence.productId), serviceId: str(licence.serviceId), isTrial: licence.isTrial, startDate: licence.startDate.slice(0, 10), endDate: licence.endDate?.slice(0, 10) ?? "",
      maxUsers: str(licence.maxUsers), maxDevices: str(licence.maxDevices), maxBranches: str(licence.maxBranches), notes: licence.notes ?? "",
    } : { customerId: str(start?.customerId), productId: str(start?.productId), serviceId: "", isTrial: false, startDate: today, endDate: addDays(addMonths(today, 12), -1), maxUsers: "", maxDevices: "", maxBranches: "", notes: "" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("licence", open, f, setF)
  // The product's own plans carry the limits; without any, every plan can be picked.
  useEffect(() => {
    setPlans([])
    if (!open || !f.productId) return
    let on = true
    getSoftwareProduct(Number(f.productId)).then((p) => { if (on) setPlans(p.planDetails) }).catch(() => {})
    return () => { on = false }
  }, [open, f.productId])

  // A new plan is put on the product when the product has its own plans; otherwise it is in the common list.
  useListsChanged(() => { if (open && f.productId) getSoftwareProduct(Number(f.productId)).then((p) => setPlans(p.planDetails)).catch(() => {}) })

  const pickPlan = (id: string) => {
    const l = plans.find((p) => String(p.serviceId) === id)?.limits
    setF((x) => ({ ...x, serviceId: id, maxUsers: l?.users ? String(l.users) : x.maxUsers, maxBranches: l?.branches ? String(l.branches) : x.maxBranches }))
  }
  const n = (s: string) => (s === "" ? null : Number(s))
  const save = async () => {
    setBusy(true)
    try {
      const r = await saveLicence(licence?.licenceId ?? null, { ...f, customerId: n(f.customerId), productId: n(f.productId), serviceId: n(f.serviceId), endDate: f.endDate || null, maxUsers: n(f.maxUsers), maxDevices: n(f.maxDevices), maxBranches: n(f.maxBranches) })
      toast({ title: licence ? "Licence saved" : "Licence made" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const options: { serviceId: number; name: string }[] = plans.length ? plans : lookups?.plans ?? []
  const lost = licence?.serviceId && !options.some((p) => p.serviceId === licence.serviceId) ? licence : null
  const whole = (k: "maxUsers" | "maxDevices" | "maxBranches") => ({ type: "number", min: "1", step: "1", placeholder: "No limit", value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={KeyRound} color="purple">{licence ? `Change ${licence.number}` : "Make a licence"}</FormDialogTitle>
          <DialogDescription>{licence ? `${licence.customerName}, ${licence.productName}. The key stays the same.` : "The key is made by the system when you save."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!licence && <>
            <F label="Customer"><AddSelect add="customer" id="lc-client" value={f.customerId} onChange={(customerId) => setF({ ...f, customerId })}><option value="">Choose a customer</option>{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect></F>
            <F label="Product"><AddSelect add="product" id="lc-product" value={f.productId} onChange={(productId) => setF({ ...f, productId, serviceId: "" })}><option value="">Choose a product</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
          </>}
          <F label="Plan"><AddSelect add="plan" ctx={{ productId: plans.length ? f.productId : null }} id="lc-plan" value={f.serviceId} onChange={pickPlan}><option value="">Not on a plan</option>{lost && <option value={lost.serviceId!}>{lost.planName}</option>}{options.map((p) => <option key={p.serviceId} value={p.serviceId}>{p.name}</option>)}</AddSelect></F>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><Checkbox id="lc-trial" checked={f.isTrial} onCheckedChange={(v) => setF({ ...f, isTrial: !!v, ...(v && !licence ? { endDate: addDays(f.startDate, 14) } : {}) })} /> This is a trial</label>
          <F label="Start"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></F>
          <F label="End" hint={f.isTrial ? undefined : "Leave empty for no end"}><Input id="lc-end" type="date" min={f.startDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></F>
          <F label="Users allowed"><Input {...whole("maxUsers")} /></F>
          <F label="Devices allowed"><Input id="lc-devices" {...whole("maxDevices")} /></F>
          <F label="Branches allowed"><Input {...whole("maxBranches")} /></F>
          <F label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></F>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="lc-save" className={PRIMARY} disabled={busy || !f.customerId || !f.productId || !f.startDate || (f.isTrial && !f.endDate)} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {licence ? "Save" : "Make the licence"}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
