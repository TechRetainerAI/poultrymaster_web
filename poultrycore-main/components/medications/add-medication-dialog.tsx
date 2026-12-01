"use client"

// Add a medicine, vaccine, supplement or disinfectant without leaving the page.
// It is an ordinary inventory item, created through the same API the
// Inventory & Supply Purchases item form uses -- no separate medicine catalogue.
// Order of usage defaults to FEFO (earliest expiry first); the expense follows
// the farm's default and can be changed on Inventory & Supply Purchases.

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { RAW_MATERIAL_UNITS } from "@/lib/units"
import { createPoultryRawMaterialItem, type RawMaterialUsageMethod } from "@/lib/api/poultry-inventory"
import { cn } from "@/lib/utils"

const CATEGORIES = [
  { value: "Medication", label: "Medication" },
  { value: "Vaccine", label: "Vaccine" },
  { value: "Supplement", label: "Vitamin / Supplement" },
  { value: "Disinfectant", label: "Disinfectant / Biosecurity" },
]

// The same four orders the Inventory & Supply Purchases item form offers.
const USAGE_ORDERS: { value: RawMaterialUsageMethod; label: string; hint: string }[] = [
  { value: "FEFO", label: "FEFO", hint: "Earliest expiry, first used (recommended for medicine)" },
  { value: "FIFO", label: "FIFO", hint: "First bought, first used" },
  { value: "LIFO", label: "LIFO", hint: "Last bought, first used" },
  { value: "HIFO", label: "HIFO", hint: "Highest cost, first used" },
]

export function AddMedicationDialog({ open, onOpenChange, onCreated }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** Called with the new item; `buyNow` = the farmer asked to record its purchase straight away. */
  onCreated: (itemId: number, buyNow: boolean) => void
}) {
  const { toast } = useToast()
  const [name, setName] = useState("")
  const [category, setCategory] = useState("Medication")
  const [unit, setUnit] = useState("")
  const [purchaseUnit, setPurchaseUnit] = useState("")
  const [minStock, setMinStock] = useState("")
  const [notes, setNotes] = useState("")
  const [usage, setUsage] = useState<RawMaterialUsageMethod>("FEFO")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(""); setCategory("Medication"); setUnit(""); setPurchaseUnit(""); setMinStock(""); setNotes(""); setUsage("FEFO")
  }, [open])

  const min = minStock === "" ? 0 : Number(minStock)
  const valid = name.trim().length > 0 && unit !== "" && Number.isFinite(min) && min >= 0

  async function save(buyNow: boolean) {
    if (!valid || saving) return
    setSaving(true)
    try {
      const created: any = await createPoultryRawMaterialItem({
        itemName: name.trim(),
        category,
        unitOfMeasure: unit,
        purchaseUnitOfMeasure: purchaseUnit || null,
        minimumStockAlert: min,
        isActive: true,
        notes: notes.trim() || null,
        usageMethod: usage,
        costRecognitionOverride: null,
        setCostRecognitionOverride: true,
      })
      const id = Number(created?.poultryRawMaterialItemId)
      toast({ title: `${name.trim()} added`, description: buyNow ? undefined : "Record a purchase to put it in stock." })
      onOpenChange(false)
      onCreated(id, buyNow && id > 0)
    } catch (e: any) {
      toast({ title: "Could not add it", description: e?.message, variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  const unitSelect = (value: string, set: (v: string) => void, placeholder: string, allowNone: boolean) => (
    <Select value={value || (allowNone ? "__none" : "")} onValueChange={(v) => set(v === "__none" ? "" : v)}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value="__none">Same as above</SelectItem>}
        {RAW_MATERIAL_UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
      </SelectContent>
    </Select>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add medication</DialogTitle>
          <DialogDescription>A new medicine, vaccine, supplement or disinfectant. It goes into your inventory like any other item.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="am-name">Name</Label>
            <Input id="am-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Amoxycillin 20%" />
          </div>
          <div className="space-y-1">
            <Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="am-min">Warn when usable stock falls to</Label>
            <Input id="am-min" inputMode="decimal" value={minStock} onChange={(e) => setMinStock(e.target.value)} placeholder="0" />
          </div>
          <div className="space-y-1">
            <Label>Measured / given in</Label>
            {unitSelect(unit, setUnit, "e.g. ml, dose, g", false)}
          </div>
          <div className="space-y-1">
            <Label>Bought in</Label>
            {unitSelect(purchaseUnit, setPurchaseUnit, "Same as above", true)}
            <p className="text-[11px] text-slate-500">e.g. bought in bottles, given in ml. How many ml a bottle holds is entered on each purchase.</p>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Order of usage</Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Order of usage">
              {USAGE_ORDERS.map((o) => (
                <button key={o.value} type="button" role="radio" aria-checked={usage === o.value} onClick={() => setUsage(o.value)}
                  className={cn("rounded-md border px-2 py-1.5 text-left", usage === o.value ? "border-violet-600 bg-violet-50" : "border-slate-200 hover:bg-slate-50")}>
                  <div className="text-sm font-medium">{o.label}</div>
                  <div className="text-[11px] leading-tight text-slate-500">{o.hint}</div>
                </button>
              ))}
            </div>
            {usage !== "FEFO" && (
              <p className="text-[11px] text-amber-700">Expired, quarantined and recalled lots are still never used, but stock that expires sooner may be left until it expires.</p>
            )}
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="am-notes">Notes</Label>
            <Textarea id="am-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <p className="text-xs text-slate-500 sm:col-span-2">
            Its cost follows your farm&apos;s expense setting. Label details and withdrawal days can be added
            afterwards by clicking the product on Medicine Stock.
          </p>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button variant="outline" onClick={() => save(false)} disabled={!valid || saving}>Add</Button>
          <Button onClick={() => save(true)} disabled={!valid || saving}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Add and record purchase</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
