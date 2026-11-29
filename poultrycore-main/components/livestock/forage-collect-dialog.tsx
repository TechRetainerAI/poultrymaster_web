"use client"

// 494: Collect feed -- grass, leaves, cassava tops and other feed cut in the
// forest / bush and carried back (cut-and-carry). The forage goes into stock
// like bought feed, so daily records and Distribute Feed take it out the same
// way. What collecting it cost (transport, fuel, a cutter's wage, a permit) is
// optional; when there is one it is paid from a cash account and becomes the
// forage's cost, so the P&L counts it once, when the forage is fed.

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { collectForage, listCashAccounts, listStaff, type CashAccount, type LivestockItem, type Staff } from "@/lib/api/livestock"
import { RAW_MATERIAL_UNITS } from "@/lib/units"
import { AMBER_BUTTON, fmtMoney, fmtNum, todayIso } from "./livestock-page"

const OTHER_PERSON = "__other"

const OTHER_UNIT = "Other"

/** One of each unit in kg, or in litres. Keys are lower-case names and short forms. */
const WEIGHT_KG: Record<string, number> = { kg: 1, kilogram: 1, g: 0.001, gram: 0.001, tonne: 1000 }
const VOLUME_L: Record<string, number> = { litre: 1, l: 1, millilitre: 0.001, ml: 0.001 }
const key = (u: string) => u.trim().toLowerCase()

/**
 * How many of the item's own unit one `unit` is, or null when it can't be
 * worked out (a bag of grass has no fixed weight), in which case the person
 * types it. Stock is always kept in the item's own unit.
 */
function perItemUnit(unit: string, item: LivestockItem): number | null {
  const u = key(unit), own = key(item.unit)
  if (!u) return null
  if (u === own) return 1
  const wu = WEIGHT_KG[u], wo = WEIGHT_KG[own]
  if (wu && wo) return wu / wo
  if (wu && item.kgPerUnit && item.kgPerUnit > 0) return wu / item.kgPerUnit
  const vu = VOLUME_L[u], vo = VOLUME_L[own]
  if (vu && vo) return vu / vo
  return null
}

/** The poultry unit list, with the item's own unit first. */
function unitChoices(item: LivestockItem | undefined): string[] {
  if (!item) return []
  const own = item.unit.trim()
  const rest = RAW_MATERIAL_UNITS.filter((u) => perItemUnit(u, item) !== 1)
  return [own, ...rest]
}

export function ForageCollectDialog({ open, onOpenChange, items, presetItemId, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** Active items marked as collected feed (isForage). */
  items: LivestockItem[]
  presetItemId?: number | null
  onSaved: () => void
}) {
  const { toast } = useToast()
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [itemId, setItemId] = useState<number | null>(null)
  const [date, setDate] = useState(todayIso())
  const [quantity, setQuantity] = useState("")
  const [place, setPlace] = useState("")
  const [collectedBy, setCollectedBy] = useState("")
  const [personPick, setPersonPick] = useState("")
  const [staff, setStaff] = useState<Staff[]>([])
  const [unit, setUnit] = useState("")
  const [otherUnit, setOtherUnit] = useState("")
  const [factor, setFactor] = useState("")
  const [hasCost, setHasCost] = useState(false)
  const [cost, setCost] = useState("")
  const [accountId, setAccountId] = useState<number | null>(null)
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setItemId(presetItemId ?? (items.length === 1 ? items[0].itemId : null))
    setDate(todayIso()); setQuantity(""); setPlace(""); setCollectedBy(""); setPersonPick("")
    setHasCost(false); setCost(""); setNotes("")
    listCashAccounts().then((a) => {
      setAccounts(a)
      setAccountId(a.find((x) => x.isDefault)?.accountId ?? a[0]?.accountId ?? null)
    }).catch(() => setAccounts([]))
    listStaff().then(setStaff).catch(() => setStaff([]))
  }, [open, presetItemId, items])

  // Each feed starts in its own unit.
  useEffect(() => {
    const it = items.find((i) => i.itemId === itemId)
    setUnit(it ? it.unit.trim() : ""); setOtherUnit(""); setFactor("")
  }, [itemId, items])

  const item = items.find((i) => i.itemId === itemId)
  const units = unitChoices(item)
  const unitName = unit === OTHER_UNIT ? otherUnit.trim() : unit
  const known = item ? perItemUnit(unitName, item) : 1
  const per = known ?? (Number(factor) || 0)
  const entered = Number(quantity) || 0
  // What goes into stock, in the item's own unit.
  const qty = entered * per
  const amount = hasCost ? Number(cost) || 0 : 0
  const account = accounts.find((a) => a.accountId === accountId)
  const short = amount > 0 && !!account && !account.allowNegative && amount > account.balance
  const canSave = !!itemId && qty > 0 && !!date && (!hasCost || (amount > 0 && !!accountId)) && !short

  const save = async () => {
    setSaving(true)
    try {
      await collectForage({
        itemId: itemId as number, date, quantity: qty,
        place: place.trim() || null, collectedBy: collectedBy.trim() || null,
        cost: amount, accountId: amount > 0 ? accountId : null, notes: notes.trim() || null,
      })
      toast({ title: "Feed collected", description: `${fmtNum(qty)} ${item?.unit ?? ""} of ${item?.name ?? "feed"} is in stock.` })
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast({ title: "Not recorded", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Collect feed</DialogTitle>
          <DialogDescription>Grass, leaves or other feed cut in the forest or bush and brought back to the farm.</DialogDescription>
        </DialogHeader>
        {items.length === 0 ? (
          <p className="text-sm text-stone-600">
            No collected feed yet. Use <strong>Add item</strong>, choose kind <strong>Feed</strong> and switch on
            {" "}<strong>Collected from the forest / bush</strong> (e.g. &quot;Elephant grass&quot;, counted in bundles).
          </p>
        ) : (
          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Label>Feed</Label>
                <Select value={itemId ? String(itemId) : ""} onValueChange={(v) => setItemId(Number(v))}>
                  <SelectTrigger><SelectValue placeholder="Choose the feed" /></SelectTrigger>
                  <SelectContent>
                    {items.map((i) => <SelectItem key={i.itemId} value={String(i.itemId)}>{i.name} ({i.unit})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="fc-date">Date</Label>
                <Input id="fc-date" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="fc-qty">How much was brought back</Label>
                <div className="flex gap-2">
                  <Input id="fc-qty" type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
                  <Select value={unit} onValueChange={(v) => { setUnit(v); setFactor("") }} disabled={!item}>
                    <SelectTrigger className="w-32 shrink-0" aria-label="Unit"><SelectValue placeholder="Unit" /></SelectTrigger>
                    <SelectContent>
                      {units.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {item && unit === OTHER_UNIT && (
                  <Input className="mt-2" value={otherUnit} placeholder="Unit name, e.g. Head-load" onChange={(e) => { setOtherUnit(e.target.value); setFactor("") }} />
                )}
                {item && known === null && unitName && (
                  <div className="mt-2 flex items-center gap-2 text-sm">
                    <span className="shrink-0">1 {unitName} =</span>
                    <Input type="number" min={0} step="any" value={factor} className="h-8" aria-label={`${item.unit} in one ${unitName}`} onChange={(e) => setFactor(e.target.value)} />
                    <span className="shrink-0">{item.unit}</span>
                  </div>
                )}
                {item && per !== 1 && qty > 0 && (
                  <p className="text-xs text-stone-500 mt-1">= {fmtNum(qty)} {item.unit} in stock</p>
                )}
                {item && per === 1 && item.kgPerUnit && item.unit !== "kg" && entered > 0 && (
                  <p className="text-xs text-stone-500 mt-1">About {fmtNum(qty * item.kgPerUnit)} kg</p>
                )}
              </div>
              <div>
                <Label htmlFor="fc-place">Where from</Label>
                <Input id="fc-place" value={place} placeholder="e.g. Afram forest" onChange={(e) => setPlace(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="fc-by">Collected by</Label>
                <Select
                  value={personPick}
                  onValueChange={(v) => { setPersonPick(v); setCollectedBy(v === OTHER_PERSON ? "" : v) }}
                >
                  <SelectTrigger id="fc-by"><SelectValue placeholder={staff.length ? "Choose an employee" : "No employees yet"} /></SelectTrigger>
                  <SelectContent>
                    {staff.map((s) => (
                      <SelectItem key={s.staffId} value={s.name}>{s.name}{s.role ? ` · ${s.role}` : ""}</SelectItem>
                    ))}
                    <SelectItem value={OTHER_PERSON}>Someone else…</SelectItem>
                  </SelectContent>
                </Select>
                {personPick === OTHER_PERSON && (
                  <Input className="mt-2" value={collectedBy} placeholder="Name" onChange={(e) => setCollectedBy(e.target.value)} />
                )}
              </div>
            </div>

            <div className="rounded-md border p-3 space-y-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch checked={hasCost} onCheckedChange={setHasCost} /> Collecting it cost money
              </label>
              <p className="text-xs text-stone-500">
                Transport, fuel, a cutter&apos;s wage or a permit. It is paid from a cash account and becomes the cost of this feed,
                so it counts as feed cost when the animals eat it. Leave it off if it cost nothing.
              </p>
              {hasCost && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="fc-cost">Total cost</Label>
                    <Input id="fc-cost" type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
                    {amount > 0 && qty > 0 && (
                      <p className="text-xs text-stone-500 mt-1">{fmtMoney(amount / qty)} per {item?.unit ?? "unit"}</p>
                    )}
                  </div>
                  <div>
                    <Label>Paid from (cash account)</Label>
                    <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
                      <SelectTrigger><SelectValue placeholder={accounts.length ? "Choose" : "Add a cash account first"} /></SelectTrigger>
                      <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {fmtMoney(a.balance)}</SelectItem>)}</SelectContent>
                    </Select>
                    {short && <p className="text-xs text-rose-700 mt-1">{account!.name} holds only {fmtMoney(account!.balance)}.</p>}
                  </div>
                </div>
              )}
            </div>
            <div><Label htmlFor="fc-notes">Notes</Label><Textarea id="fc-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          {items.length > 0 && (
            <Button className={AMBER_BUTTON} disabled={saving || !canSave} onClick={save}>
              {saving ? "Saving…" : amount > 0 ? `Collect · paying ${fmtMoney(amount)}` : "Collect · no cost"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
