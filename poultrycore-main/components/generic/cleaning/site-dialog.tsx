"use client"

// The add / edit form for a client's place (migration 678), used by Clients' places and by
// the booking page (add a place without leaving the booking).

import { useEffect, useState } from "react"
import { Loader2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect } from "@/components/generic/garage/garage-shell"
import { saveCleanSite, type SiteType } from "@/lib/api/generic-cleaning"
import type { GenericCustomer } from "@/lib/api/generic"
import { ensureCustomer } from "@/lib/generic/car-actions"
import { SITE_TYPES } from "@/lib/generic/cleaning"

export type SiteForm = {
  siteId: number | null; clientMode: "existing" | "new"; customerId: string; clientName: string; clientPhone: string
  siteName: string; siteType: SiteType; address: string; landmark: string; rooms: string; sizeNote: string
  accessNotes: string; contactName: string; contactPhone: string
}
export const EMPTY_SITE_FORM: SiteForm = {
  siteId: null, clientMode: "existing", customerId: "", clientName: "", clientPhone: "", siteName: "", siteType: "Home",
  address: "", landmark: "", rooms: "", sizeNote: "", accessNotes: "", contactName: "", contactPhone: "",
}

export function SiteDialog({ open, onClose, initial, customers, onSaved }: {
  open: boolean; onClose: () => void; initial: SiteForm; customers: GenericCustomer[]; onSaved: (siteId: number, customerId: number) => void
}) {
  const { toast } = useToast()
  const [f, setF] = useState<SiteForm>(initial)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF(initial) }, [open, initial])

  const save = async () => {
    if (!f.siteName.trim()) { toast({ title: "Give the place a name", variant: "destructive" }); return }
    if (f.clientMode === "existing" && !f.customerId) { toast({ title: "Choose the client", variant: "destructive" }); return }
    if (f.clientMode === "new" && !f.clientName.trim()) { toast({ title: "Write the client's name", variant: "destructive" }); return }
    setBusy(true)
    try {
      const customerId = f.clientMode === "existing" ? Number(f.customerId)
        : await ensureCustomer({ name: f.clientName.trim(), phone: f.clientPhone.trim() || null, company: f.siteType !== "Home", notes: "Cleaning client" })
      const { siteId } = await saveCleanSite({
        siteId: f.siteId, customerId, siteName: f.siteName.trim(), siteType: f.siteType, address: f.address || null,
        landmark: f.landmark || null, rooms: f.rooms ? Number(f.rooms) : null, sizeNote: f.sizeNote || null,
        accessNotes: f.accessNotes || null, contactName: f.contactName || null, contactPhone: f.contactPhone || null,
      })
      toast({ title: f.siteId ? "Place updated" : "Place added" })
      onSaved(siteId, customerId)
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{f.siteId ? "Edit place" : "Add a client's place"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-2 rounded-md border p-3">
            <div className="text-xs font-medium text-slate-500">Client (who pays)</div>
            {!f.siteId && (
              <div className="flex gap-3 text-sm">
                <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={f.clientMode === "existing"} onChange={() => setF({ ...f, clientMode: "existing" })} /> Existing client</label>
                <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={f.clientMode === "new"} onChange={() => setF({ ...f, clientMode: "new" })} /> New client</label>
              </div>
            )}
            {f.clientMode === "existing" ? (
              <NativeSelect id="site-client" value={f.customerId} onChange={(v) => setF({ ...f, customerId: v })}>
                <option value="">Choose…</option>
                {customers.filter((c) => c.isActive !== false).map((c) => (
                  <option key={c.genericCustomerId} value={c.genericCustomerId}>{c.customerName}{c.phoneNumber ? ` · ${c.phoneNumber}` : ""}</option>
                ))}
              </NativeSelect>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <F label="Client name"><Input id="site-client-name" value={f.clientName} onChange={(e) => setF({ ...f, clientName: e.target.value })} /></F>
                <F label="Phone"><Input id="site-client-phone" value={f.clientPhone} onChange={(e) => setF({ ...f, clientPhone: e.target.value })} /></F>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <F label="Name of the place" hint="e.g. Home, East Legon · Head office"><Input id="site-name" value={f.siteName} onChange={(e) => setF({ ...f, siteName: e.target.value })} /></F>
            <F label="Kind of place">
              <NativeSelect id="site-type" value={f.siteType} onChange={(v) => setF({ ...f, siteType: v as SiteType })}>
                {SITE_TYPES.map((t) => <option key={t}>{t}</option>)}
              </NativeSelect>
            </F>
            <F label="Address / area"><Input id="site-address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></F>
            <F label="Landmark" hint="How the crew finds it"><Input id="site-landmark" value={f.landmark} placeholder="Behind the Shell filling station" onChange={(e) => setF({ ...f, landmark: e.target.value })} /></F>
            <F label="Rooms"><Input id="site-rooms" type="number" min={0} value={f.rooms} onChange={(e) => setF({ ...f, rooms: e.target.value })} /></F>
            <F label="Size note"><Input id="site-size" value={f.sizeNote} placeholder="3 bedroom, 2 storey" onChange={(e) => setF({ ...f, sizeNote: e.target.value })} /></F>
            <F label="Contact on site"><Input id="site-contact" value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></F>
            <F label="Their phone"><Input id="site-contact-phone" value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} /></F>
          </div>
          <F label="Access and special instructions" hint="Gate security, pets, keys, rooms not to enter, products to avoid…">
            <Textarea id="site-access" rows={2} value={f.accessNotes} onChange={(e) => setF({ ...f, accessNotes: e.target.value })} />
          </F>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button id="site-save" onClick={save} disabled={busy} className="bg-teal-600 hover:bg-teal-700">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save place
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

