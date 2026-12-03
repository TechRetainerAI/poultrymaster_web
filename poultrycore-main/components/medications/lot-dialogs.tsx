"use client"

// Medicine lot actions. A lot is a purchase: these change only what a medicine
// lot needs on top of it (number, expiry, place, status), or write part of it
// off through Stock Movements. Value and quantity change only on disposal.

import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  DISPOSAL_KINDS, disposeLot, listLotHistory, newRequestKey, saveLotDetails, setLotStatus,
  type LotEvent, type MedicineLot,
} from "@/lib/api/medications"

const lotName = (l: MedicineLot) => `${l.itemname} — ${l.lotnumber ?? `lot #${l.lotid}`}`
const fmtQ = (n: number) => (Math.round(n * 10000) / 10000).toLocaleString(undefined, { maximumFractionDigits: 4 })

export function LotDetailsDialog({ lot, onClose, onSaved }: { lot: MedicineLot | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast()
  const [no, setNo] = useState("")
  const [exp, setExp] = useState("")
  const [loc, setLoc] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!lot) return
    setNo(lot.lotnumber ?? ""); setExp(lot.expirydate ?? ""); setLoc(lot.storagelocation ?? "")
  }, [lot])

  async function save() {
    if (!lot) return
    setSaving(true)
    try {
      await saveLotDetails(lot.lotid, { lotNumber: no || null, expiryDate: exp || null, storageLocation: loc || null })
      toast({ title: "Lot details saved" })
      onClose(); onSaved()
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Lot details</DialogTitle>
          <DialogDescription>{lot && `${lot.itemname}, bought ${lot.purchasedate}${lot.suppliername ? " from " + lot.suppliername : ""}`}. Quantity and value do not change.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label htmlFor="lot-no">Supplier / manufacturer lot number</Label><Input id="lot-no" value={no} onChange={(e) => setNo(e.target.value)} placeholder="e.g. MED-2026-001" /></div>
          <div className="space-y-1"><Label htmlFor="lot-exp">Expiry date</Label><Input id="lot-exp" type="date" value={exp} onChange={(e) => setExp(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="lot-loc">Stored at</Label><Input id="lot-loc" value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="e.g. Fridge, store room shelf 2" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function LotStatusDialog({ lot, onClose, onSaved }: { lot: MedicineLot | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast()
  const [status, setStatus] = useState<"Available" | "Quarantined" | "Recalled">("Quarantined")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!lot) return
    setStatus(lot.lotstatus === "Available" ? "Quarantined" : "Available"); setReason("")
  }, [lot])

  async function save() {
    if (!lot) return
    setSaving(true)
    try {
      await setLotStatus(lot.lotid, status, reason || null)
      toast({ title: status === "Available" ? "Lot released for use" : `Lot marked ${status.toLowerCase()}` })
      onClose(); onSaved()
    } catch (e: any) {
      toast({ title: "Could not change the lot", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Lot status</DialogTitle>
          <DialogDescription>
            {lot && lotName(lot)}. Quarantined and recalled lots are never used for an administration until released.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>New status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {lot?.lotstatus !== "Available" && <SelectItem value="Available">Available (release)</SelectItem>}
                {lot?.lotstatus !== "Quarantined" && <SelectItem value="Quarantined">Quarantined (hold while checking)</SelectItem>}
                {lot?.lotstatus !== "Recalled" && <SelectItem value="Recalled">Recalled by supplier / manufacturer</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="lot-reason">Reason{status === "Available" ? " (optional)" : ""}</Label>
            <Textarea id="lot-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. fridge was off overnight" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving || (status !== "Available" && !reason.trim())}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function DisposeLotDialog({ lot, businessDate, onClose, onSaved }: { lot: MedicineLot | null; businessDate: string; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast()
  const fmt = useFmt()
  const [qty, setQty] = useState("")
  const [kind, setKind] = useState<string>("Expired")
  const [note, setNote] = useState("")
  const [date, setDate] = useState(businessDate)
  const [saving, setSaving] = useState(false)
  const key = useRef(newRequestKey())
  useEffect(() => {
    if (!lot) return
    key.current = newRequestKey()
    setQty(String(lot.remainingqty)); setKind(lot.state === "Expired" ? "Expired" : "Damaged or broken"); setNote(""); setDate(businessDate)
  }, [lot, businessDate])

  const q = Number(qty)
  const valid = !!lot && q > 0 && q <= lot.remainingqty + 0.0005 && (kind !== "Other" || note.trim().length > 0)

  async function save() {
    if (!lot || !valid) return
    setSaving(true)
    try {
      const r = await disposeLot(lot.lotid, { quantity: q, kind, note: note || null, date, requestKey: key.current })
      toast({ title: r.repeated ? "Already recorded" : "Stock written off", description: r.movementNo ? `Stock movement ${r.movementNo}. Reverse it on Stock Movements if this was a mistake.` : undefined })
      onClose(); onSaved()
    } catch (e: any) {
      toast({ title: "Could not dispose", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Dispose of stock</DialogTitle>
          <DialogDescription>
            {lot && `${lotName(lot)}: ${fmtQ(lot.remainingqty)} ${lot.unitofmeasure ?? ""} left${lot.expirydate ? `, expires ${lot.expirydate}` : ""}.`}{" "}
            Recorded as a Stock Movement and taken off this lot.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="disp-qty">Quantity{lot?.unitofmeasure ? ` (${lot.unitofmeasure})` : ""}</Label>
              <Input id="disp-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="disp-date">Date</Label>
              <Input id="disp-date" type="date" value={date} max={businessDate} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1">
            <Label>Why</Label>
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{DISPOSAL_KINDS.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="disp-note">Note{kind === "Other" ? "" : " (optional)"}</Label>
            <Textarea id="disp-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {lot && q > 0 && (
            <p className="text-xs text-slate-600">
              Value written off: {fmt(q * lot.unitcost)}.{" "}
              {lot.costrecognitionmethod === "EXPENSE_WHEN_CONSUMED"
                ? "This lot is still carried as stock value, so this amount becomes an expense now."
                : "This lot was already expensed when bought, so no new expense is added."}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={save} disabled={saving || !valid}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Write off</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function LotHistoryDialog({ lot, onClose }: { lot: MedicineLot | null; onClose: () => void }) {
  const [rows, setRows] = useState<LotEvent[] | null>(null)
  useEffect(() => {
    if (!lot) return
    setRows(null)
    listLotHistory(lot.lotid).then(setRows).catch(() => setRows([]))
  }, [lot])
  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Lot history</DialogTitle>
          <DialogDescription>{lot && `${lotName(lot)} · bought ${lot.purchasedate} · ${fmtQ(lot.purchasedqty)} ${lot.unitofmeasure ?? ""} received`}</DialogDescription>
        </DialogHeader>
        {rows === null ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" /> : rows.length === 0 ? (
          <p className="text-sm text-slate-500">No changes since it was bought. Doses drawn from it show on the Administration tab.</p>
        ) : (
          <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">
            {rows.map((r, i) => (
              <li key={i} className="rounded border border-slate-100 p-2">
                <div className="flex justify-between text-xs text-slate-500"><span>{new Date(r.createdatutc + "Z").toLocaleString()}</span><span>{r.actor}</span></div>
                <div className="font-medium text-slate-800">
                  {r.eventtype === "Details" ? "Details changed" : r.eventtype === "Status" ? `${r.fromstatus} → ${r.tostatus}` : r.eventtype === "Disposal" ? "Written off" : "Write-off reversed"}
                </div>
                {r.reason && <div className="text-xs text-slate-600">{r.reason}</div>}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
