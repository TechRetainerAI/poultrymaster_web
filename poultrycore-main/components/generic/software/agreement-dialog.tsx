"use client"

// Write or change an agreement (only while it is a draft), and the templates it starts from (migration 736).

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { FileSignature, Loader2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { getAgreementTemplates, saveAgreement, saveAgreementTemplate, type AgreementDetail, type AgreementTemplate } from "@/lib/api/generic-software-lifecycle"
import { addDays, addMonths, AGREEMENT_TYPES, agreementTypeName, carriesLicence, FILL_WORDS, starterBody } from "@/lib/generic/software-lifecycle"
import { companyToday } from "@/lib/regional/business-time"
import { AddSelect } from "@/components/generic/software/quick-add"
import { cn } from "@/lib/utils"

function WordsHelp({ onPick }: { onPick: (w: string) => void }) {
  return (
    <div className="space-y-1 text-xs text-slate-600">
      <p>These are filled in for you. Press one to add it at the end:</p>
      <div className="flex flex-wrap gap-1">{FILL_WORDS.map(([k, l]) => <button type="button" key={k} title={l} onClick={() => onPick(`{{${k}}}`)} className="rounded border bg-slate-50 px-1.5 py-1 font-mono hover:bg-slate-100">{`{{${k}}}`}</button>)}</div>
      <p>The starting words are only a guide. Have your agreements checked by a lawyer before you use them.</p>
    </div>
  )
}

export function AgreementDialog({ open, onClose, onSaved, lookups, staff, agreement, customerId, productId }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; staff: boolean; agreement?: AgreementDetail | null; customerId?: number | null; productId?: number | null
}) {
  const { toast } = useToast()
  const blank = { type: staff ? "Staff" : "Service", title: "", who: "", partyName: "", partyContact: "", productId: "", startDate: "", endDate: "", value: "", renews: false, renewMonths: "12", noticeDays: "30", body: "", maxUsers: "", maxDevices: "", maxBranches: "" }
  const [f, setF] = useState(blank)
  const [templates, setTemplates] = useState<AgreementTemplate[]>([])
  const [templateId, setTemplateId] = useState("")
  const [busy, setBusy] = useState(false)
  const str = (n?: number | null) => (n == null ? "" : String(n))
  useEffect(() => {
    if (!open) return
    const today = companyToday()
    setTemplateId("")
    setF(agreement ? {
      type: agreement.type, title: agreement.title, who: str(staff ? agreement.staffId : agreement.customerId) || "other", partyName: agreement.partyName ?? "", partyContact: agreement.partyContact ?? "", productId: str(agreement.productId),
      startDate: agreement.startDate.slice(0, 10), endDate: agreement.endDate?.slice(0, 10) ?? "", value: str(agreement.value), renews: agreement.renews, renewMonths: str(agreement.renewMonths) || "12", noticeDays: String(agreement.noticeDays), body: agreement.body ?? "",
      maxUsers: str(agreement.maxUsers), maxDevices: str(agreement.maxDevices), maxBranches: str(agreement.maxBranches),
    } : { ...blank, who: str(customerId), productId: str(productId), title: agreementTypeName(blank.type), startDate: today, endDate: addDays(addMonths(today, 12), -1), body: starterBody(blank.type) })
    if (!agreement) getAgreementTemplates(staff).then(setTemplates).catch(() => setTemplates([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("agreement", open, { f, templateId }, (k) => { setF(k.f); setTemplateId(k.templateId) })

  const pickTemplate = (id: string) => {
    setTemplateId(id)
    const t = templates.find((x) => String(x.templateId) === id)
    if (!t) return
    setF((x) => ({ ...x, type: t.type, title: t.name, body: t.body, renews: t.renews, renewMonths: t.months ? String(t.months) : x.renewMonths, noticeDays: String(t.noticeDays), endDate: t.months ? addDays(addMonths(x.startDate, t.months), -1) : "" }))
  }
  const pickType = (type: string) => setF((x) => ({ ...x, type, title: x.title === agreementTypeName(x.type) ? agreementTypeName(type) : x.title, body: x.body === starterBody(x.type) ? starterBody(type) : x.body }))
  const licence = !staff && carriesLicence({ type: f.type, customerId: f.who, productId: f.productId }), num = (x: string) => (x === "" ? null : Number(x))
  const save = async () => {
    setBusy(true)
    try {
      const other = f.who === "other"
      const r = await saveAgreement(staff, agreement?.agreementId ?? null, {
        type: f.type, title: f.title, customerId: !staff && !other ? Number(f.who) : null, staffId: staff && !other ? Number(f.who) : null, partyName: other ? f.partyName : null, partyContact: f.partyContact, productId: f.productId ? Number(f.productId) : null,
        startDate: f.startDate, endDate: f.endDate || null, value: f.value === "" ? null : Number(f.value), renews: f.renews, renewMonths: f.renews ? Number(f.renewMonths) : null, noticeDays: Number(f.noticeDays) || 0, body: f.body,
        ...(licence ? { maxUsers: num(f.maxUsers), maxDevices: num(f.maxDevices), maxBranches: num(f.maxBranches) } : {}),
      })
      toast({ title: agreement ? "Agreement saved" : "Agreement written" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const ready = f.title.trim() && f.startDate && (f.who === "other" ? f.partyName.trim() : f.who) && (!f.renews || (f.endDate && Number(f.renewMonths) > 0))

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-3xl")}>
        <DialogHeader>
          <FormDialogTitle icon={FileSignature} color="purple">{agreement ? `Change ${agreement.number}` : staff ? "New staff agreement" : "New agreement"}</FormDialogTitle>
          <DialogDescription>It stays a draft until you send or sign it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!agreement && templates.length > 0 && <F label="Start from a template" className="sm:col-span-2"><NativeSelect id="ag-template" value={templateId} onChange={pickTemplate}><option value="">No template</option>{templates.map((t) => <option key={t.templateId} value={t.templateId}>{t.name}</option>)}</NativeSelect></F>}
          {!staff && <F label="Type"><NativeSelect id="ag-type" value={f.type} onChange={pickType}>{AGREEMENT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>}
          <F label="Title"><Input id="ag-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></F>
          <F label={staff ? "With which staff member?" : "With which customer?"}>
            <AddSelect add={staff ? "staff" : "customer"} id="ag-who" value={f.who} onChange={(who) => setF({ ...f, who })}><option value="">Choose</option>
              {staff ? lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>) : lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}
              <option value="other">{staff ? "Someone not on the staff list" : "Someone who is not a customer"}</option></AddSelect>
          </F>
          {f.who === "other" && <><F label="Their name"><Input id="ag-party" value={f.partyName} onChange={(e) => setF({ ...f, partyName: e.target.value })} /></F><F label="Phone or email"><Input value={f.partyContact} onChange={(e) => setF({ ...f, partyContact: e.target.value })} /></F></>}
          {!staff && <F label="Product"><AddSelect add="product" id="ag-product" value={f.productId} onChange={(productId) => setF({ ...f, productId })}><option value="">None</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>}
          {licence && <fieldset className="rounded-md border border-violet-200 bg-violet-50/40 p-3 sm:col-span-2"><legend className="px-1 text-sm font-medium text-violet-900">Their licence</legend>
            <div className="grid gap-3 sm:grid-cols-3">{([["maxUsers", "Users allowed"], ["maxDevices", "Devices allowed"], ["maxBranches", "Branches allowed"]] as const).map(([k, l]) => <F key={k} label={l}><Input id={`ag-${k}`} className="bg-white" type="number" min="1" step="1" placeholder="No limit" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></F>)}</div>
            <p className="pt-2 text-xs text-slate-600">The licence key is made when you record that it is signed, and is printed on the agreement.</p></fieldset>}
          <F label="Value" hint="Only written down. It makes no bill."><Input type="number" min="0" step="0.01" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></F>
          <F label="Start"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></F>
          <F label="End" hint="Leave empty for no end"><Input id="ag-end" type="date" min={f.startDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></F>
          <F label="Notice days" hint="How long before the end each side must speak up"><Input type="number" min="0" value={f.noticeDays} onChange={(e) => setF({ ...f, noticeDays: e.target.value })} /></F>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-2 pb-2 text-sm"><Checkbox checked={f.renews} onCheckedChange={(v) => setF({ ...f, renews: !!v })} /> Renews by itself</label>
            {f.renews && <F label="For how many months each time"><Input type="number" min="1" max="120" value={f.renewMonths} onChange={(e) => setF({ ...f, renewMonths: e.target.value })} /></F>}
          </div>
          <F label="The words" className="sm:col-span-2"><Textarea id="ag-body" rows={12} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></F>
          <div className="sm:col-span-2"><WordsHelp onPick={(w) => setF((x) => ({ ...x, body: `${x.body}${/\s$|^$/.test(x.body) ? "" : " "}${w}` }))} /></div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="ag-save" className={PRIMARY} disabled={busy || !ready} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save draft</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function TemplateDialog({ open, onClose, onSaved, staff, template }: { open: boolean; onClose: () => void; onSaved: () => void; staff: boolean; template: AgreementTemplate | null }) {
  const { toast } = useToast()
  const [f, setF] = useState({ name: "", type: "Service", body: "", months: "12", renews: false, noticeDays: "30" })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const type = staff ? "Staff" : "Service"
    setF(template ? { name: template.name, type: template.type, body: template.body, months: template.months ? String(template.months) : "", renews: template.renews, noticeDays: String(template.noticeDays) } : { name: "", type, body: starterBody(type), months: "12", renews: false, noticeDays: "30" })
  }, [open, staff, template])
  const save = async () => {
    setBusy(true)
    try { await saveAgreementTemplate(staff, { ...f, templateId: template?.templateId ?? null, months: f.months ? Number(f.months) : null, noticeDays: Number(f.noticeDays) || 0 }); toast({ title: "Template saved" }); onSaved() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-3xl")}>
        <DialogHeader><FormDialogTitle icon={FileSignature} color="purple">{template ? "Change the template" : "New template"}</FormDialogTitle><DialogDescription>Agreements already written do not change.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Name"><Input id="tp-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></F>
          {!staff && <F label="Type"><NativeSelect value={f.type} onChange={(type) => setF((x) => ({ ...x, type, body: x.body === starterBody(x.type) ? starterBody(type) : x.body }))}>{AGREEMENT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</NativeSelect></F>}
          <F label="Runs for (months)" hint="Leave empty for no end"><Input type="number" min="1" value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} /></F>
          <F label="Notice days"><Input type="number" min="0" value={f.noticeDays} onChange={(e) => setF({ ...f, noticeDays: e.target.value })} /></F>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.renews} onCheckedChange={(v) => setF({ ...f, renews: !!v })} /> Renews by itself</label>
          <F label="The words" className="sm:col-span-2"><Textarea id="tp-body" rows={12} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></F>
          <div className="sm:col-span-2"><WordsHelp onPick={(w) => setF((x) => ({ ...x, body: `${x.body} ${w}` }))} /></div>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="tp-save" className={PRIMARY} disabled={busy || !f.name.trim() || !f.body.trim() || (f.renews && !f.months)} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
