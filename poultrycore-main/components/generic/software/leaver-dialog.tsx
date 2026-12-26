"use client"

// A client left: why, and when to call again (migration 738).

import { useEffect, useState } from "react"
import { Loader2, Save, UserMinus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { saveLeaver, type Leaver } from "@/lib/api/generic-software-sales"
import { LEFT_REASONS } from "@/lib/generic/software-sales"
import { addMonthsIso, companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export function LeaverDialog({ open, onClose, onSaved, leaver, client, lookups }: { open: boolean; onClose: () => void; onSaved: () => void; leaver?: Leaver | null; client?: { customerId: number; name: string }; lookups?: SoftwareLookups | null }) {
  const { toast } = useToast()
  const [f, setF] = useState({ customerId: "", leftOn: "", reason: "", note: "", callOn: "", stopProducts: true })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setF(leaver ? { customerId: String(leaver.customerId), leftOn: leaver.leftOn, reason: leaver.reason, note: leaver.note ?? "", callOn: leaver.callOn ?? "", stopProducts: false }
      : { customerId: String(client?.customerId ?? ""), leftOn: companyToday(), reason: "", note: "", callOn: addMonthsIso(companyToday(), 3), stopProducts: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const save = async () => {
    setBusy(true)
    try { await saveLeaver(leaver?.leaverId ?? null, { ...f, customerId: Number(f.customerId), outcome: leaver?.outcome ?? "Left" }); toast({ title: "Saved" }); onSaved() }
    catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader><FormDialogTitle icon={UserMinus} color="purple">{leaver ? leaver.name : client ? `${client.name} left` : "A customer left"}</FormDialogTitle><DialogDescription>Write down why, and when to call them again. Their subscription is ended on the Subscriptions page.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {!leaver && !client && <F label="Customer"><NativeSelect id="lv-client" value={f.customerId} onChange={(customerId) => setF({ ...f, customerId })}><option value="">Choose a customer</option>{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</NativeSelect></F>}
          <div className="grid grid-cols-2 gap-3">
            <F label="Left on"><Input type="date" max={companyToday()} value={f.leftOn} onChange={(e) => setF({ ...f, leftOn: e.target.value })} /></F>
            <F label="Call again on"><Input id="lv-call" type="date" value={f.callOn} onChange={(e) => setF({ ...f, callOn: e.target.value })} /></F>
          </div>
          <F label="Why they left"><NativeSelect id="lv-reason" value={f.reason} onChange={(reason) => setF({ ...f, reason })}><option value="">Choose one</option>{LEFT_REASONS.map(([k, x]) => <option key={k} value={k}>{x}</option>)}</NativeSelect></F>
          <F label="More about it"><Textarea id="lv-note" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></F>
          {!leaver && <label className="flex items-center gap-2 text-sm"><Checkbox id="lv-stop" checked={f.stopProducts} onCheckedChange={(x) => setF({ ...f, stopProducts: !!x })} /> Mark their products as “stopped using it”</label>}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="lv-save" className={PRIMARY} disabled={busy || !f.reason || !f.customerId} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
