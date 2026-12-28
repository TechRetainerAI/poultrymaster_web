"use client"

// Add a client (makes a normal Generic customer) / change the software side of one (migration 735).
// The name, phone and address of an existing client are changed on the Customers page.

import { useEffect, useState } from "react"
import { useKeptForm } from "@/lib/generic/form-return"
import { Loader2, Save, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import { getSoftwareSettings, saveSoftwareClient, type SoftwareClient, type SoftwareLookups } from "@/lib/api/generic-software"
import { COMPANY_SIZES, parseTags } from "@/lib/generic/software"
import { companyToday } from "@/lib/regional/business-time"
import { AddSelect } from "@/components/generic/software/quick-add"
import { useListsChanged } from "@/lib/generic/software-lists"
import { cn } from "@/lib/utils"

const BLANK = { name: "", phone: "", email: "", location: "", industry: "", companySize: "", website: "", clientSince: "", managerStaffId: "", leadSource: "", tags: "" }

export function ClientDialog({ open, onClose, onSaved, lookups, client }: {
  open: boolean; onClose: () => void; onSaved: (id: number) => void; lookups: SoftwareLookups | null; client?: SoftwareClient | null
}) {
  const { toast } = useToast()
  const [f, setF] = useState(BLANK)
  const [lists, setLists] = useState({ industries: [] as string[], leadSources: [] as string[] })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    getSoftwareSettings().then((s) => setLists(s)).catch(() => {})
    setF(client ? {
      ...BLANK, name: client.name, industry: client.industry ?? "", companySize: client.companySize ?? "", website: client.website ?? "", clientSince: client.clientSince?.slice(0, 10) ?? "",
      managerStaffId: String(client.managerStaffId ?? ""), leadSource: client.leadSource ?? "", tags: client.tags.join(", "),
    } : { ...BLANK, clientSince: companyToday() })
    // Only when it opens: the page may load its record again while somebody is typing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useKeptForm("customer", open, f, setF)
  useListsChanged(() => { if (open) getSoftwareSettings().then((s) => setLists(s)).catch(() => {}) })
  const text = (k: keyof typeof BLANK) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  const options = (list: readonly string[], v: string) => (v && !list.includes(v) ? [v, ...list] : list).map((x) => <option key={x}>{x}</option>)

  const save = async () => {
    setBusy(true)
    try {
      const r = await saveSoftwareClient({ ...f, customerId: client?.customerId ?? null, managerStaffId: f.managerStaffId ? Number(f.managerStaffId) : null, tags: parseTags(f.tags) })
      toast({ title: client ? "Customer saved" : "Customer added" })
      onSaved(r.id)
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Users} color="purple">{client ? `Change ${client.name}` : "Add a customer"}</FormDialogTitle>
          <DialogDescription>{client ? "The name, phone and address are changed on the Customers page." : "Someone who came to you for software, or who already bought from you. If you are still offering it to them, add a lead instead."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!client && <>
            <F label="Company or customer name" className="sm:col-span-2"><Input id="cl-name" {...text("name")} /></F>
            <F label="Phone"><Input type="tel" {...text("phone")} /></F>
            <F label="Email"><Input type="email" {...text("email")} /></F>
            <F label="Town or area"><Input {...text("location")} /></F>
          </>}
          <F label="Industry"><AddSelect add="industry" value={f.industry} onChange={(v) => setF({ ...f, industry: v })}><option value="">Not said</option>{options(lists.industries, f.industry)}</AddSelect></F>
          <F label="Size"><NativeSelect value={f.companySize} onChange={(v) => setF({ ...f, companySize: v })}><option value="">Not said</option>{options(COMPANY_SIZES, f.companySize)}</NativeSelect></F>
          <F label="Their website"><Input inputMode="url" placeholder="example.com" {...text("website")} /></F>
          <F label="Customer since"><Input type="date" {...text("clientSince")} /></F>
          <F label="Account manager" hint="Who looks after this customer">
            <AddSelect add="staff" id="cl-manager" value={f.managerStaffId} onChange={(v) => setF({ ...f, managerStaffId: v })}><option value="">Nobody yet</option>{lookups?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}</AddSelect>
          </F>
          <F label="How they found you"><AddSelect add="leadSource" value={f.leadSource} onChange={(v) => setF({ ...f, leadSource: v })}><option value="">Not said</option>{options(lists.leadSources, f.leadSource)}</AddSelect></F>
          <F label="Tags" hint="With commas between, e.g. VIP, school"><Input {...text("tags")} /></F>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}>
          <Button id="cl-save" className={PRIMARY} disabled={busy || !f.name.trim()} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
