"use client"

// The "Record purchase" form, lifted out of /poultry-supply-purchases so Feed
// Production can raise the same dialog without navigating away from a
// half-finished batch. One copy, one behaviour: whichever page opens it, the
// purchase, its stock lot and its cash-out are recorded identically.
//
// The caller owns open/close and supplies the items and cash accounts it has
// already loaded; the form state, the manual-cost back-solving and the save all
// live here.

import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { NumberInput } from "@/components/ui/number-input"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FormSection, FormField } from "@/components/ui/form-section"
import { Loader2 } from "lucide-react"
import { RAW_MATERIAL_UNITS as UNITS } from "@/lib/units"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  createPoultryRawMaterialPurchase, updatePoultryRawMaterialPurchase,
  type PoultryRawMaterialItem, type PoultryRawMaterialPurchase,
} from "@/lib/api/poultry-inventory"
import type { PoultryCashAccount } from "@/lib/api/poultry-finance"
import { getSuppliers, type Supplier } from "@/lib/api/supplier"
import { getUserContext } from "@/lib/utils/user-context"
import { STORAGE_LOCATIONS, isAdministrableCategory, isHealthStockCategory, listMedicineLots, listMedicineStock, saveLotDetails, saveProductDetails, type MedicineStockRow } from "@/lib/api/medications"
import {
  EMPTY_PRODUCT_DETAILS, ProductDetailsFields, productDetailsBadDays, productDetailsFromRow, productDetailsInput, type ProductDetailsForm,
} from "@/components/medications/product-details-dialog"

const PAYMENT_METHODS = ["Cash", "MoMo", "Bank", "Credit"]
/** Select value for an older purchase whose typed supplier name matches no supplier. */
const LEGACY_SUPPLIER = "__legacy"
const roCls = "bg-slate-100 text-slate-600 font-medium pointer-events-none cursor-default border-dashed"

const EMPTY_PURCHASE = {
  poultryRawMaterialItemId: 0,
  supplierName: "",
  supplierId: 0,
  purchaseDate: new Date().toISOString().split("T")[0],
  quantity: 0,
  unitCost: 0,
  totalPurchaseCost: 0,
  purchaseUnit: "",
  productionUnit: "",
  productionUnitsPerPurchaseUnit: 1,
  paymentMethod: "Cash",
  poultryCashAccountId: 0,
  amountPaid: 0,
  receiptUrl: "",
  notes: "",
}
export type PoultryPurchaseForm = typeof EMPTY_PURCHASE

export interface PoultryPurchaseDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: PoultryRawMaterialItem[]
  cashAccounts: PoultryCashAccount[]
  /** Editing an existing purchase; omit or null for a new one. */
  editing?: PoultryRawMaterialPurchase | null
  /** Seeds a NEW purchase — e.g. the ingredient and quantity a batch is short of. */
  defaults?: { itemId?: number | null; quantity?: number | null }
  /** Cash account preselected on a new purchase. */
  defaultCashAccountId?: number | null
  /** Fired after a successful save, with the item that was bought. */
  onSaved?: (info: { itemId: number; quantity: number }) => void | Promise<void>
}

export function PoultryPurchaseDialog({
  open, onOpenChange, items, cashAccounts, editing, defaults, defaultCashAccountId, onSaved,
}: PoultryPurchaseDialogProps) {
  const { toast } = useToast()
  const gh = useFmt()

  const [f, setF] = useState<PoultryPurchaseForm>({ ...EMPTY_PURCHASE })
  // 538. Medicine lot details for a NEW medicine purchase. Saved onto the lot
  // after the purchase; they never change its quantity or value.
  const [lot, setLot] = useState({ lotNumber: "", expiryDate: "", storageLocation: "" })
  // When ON, the user enters the production-level unit cost directly instead of
  // it auto-calculating from the purchase total ÷ production quantity. We store
  // it by back-solving the units-per-purchase-unit factor, so it persists with
  // no schema change.
  const [manualProdCost, setManualProdCost] = useState(false)
  // Same idea for the purchase unit cost: when ON, type the unit cost and we
  // back-solve the total (total = unitCost × quantity) so it persists.
  const [manualPurchaseCost, setManualPurchaseCost] = useState(false)
  // "Amount paid" drives the linked expense (it is the cash that actually left),
  // so leaving it at 0 silently books a cash purchase as credit. Track whether
  // the user has set it themselves; until they do, it follows the total on a
  // non-Credit purchase.
  const [amountPaidTouched, setAmountPaidTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false) // synchronous re-entry guard against double/triple submits

  const itemById = useMemo(() => new Map(items.map((i) => [i.poultryRawMaterialItemId, i])), [items])
  const isLotItem = isHealthStockCategory(itemById.get(f.poultryRawMaterialItemId)?.category)
  // "Stored at" choices: the usual places plus any this farm has already used.
  const [usedLocations, setUsedLocations] = useState<string[]>([])
  const [otherLocation, setOtherLocation] = useState(false)
  useEffect(() => {
    if (!open || !isLotItem) return
    listMedicineLots(null, true)
      .then((ls) => setUsedLocations([...new Set(ls.map((l) => l.storagelocation?.trim()).filter((x): x is string => !!x))]))
      .catch(() => {})
  }, [open, isLotItem])
  const locationOptions = [...new Set<string>([...STORAGE_LOCATIONS, ...usedLocations])]

  // The medicine's own details (manufacturer, form, strength, storage, label,
  // withdrawal period) -- the same fields as Medicine Stock's product dialog,
  // filled in from what is already saved for the item. Saved onto the PRODUCT
  // (not the lot) after the purchase, only when something was changed.
  const [medProducts, setMedProducts] = useState<MedicineStockRow[]>([])
  const [details, setDetails] = useState<ProductDetailsForm>({ ...EMPTY_PRODUCT_DETAILS })
  const [detailsSaved, setDetailsSaved] = useState<ProductDetailsForm>({ ...EMPTY_PRODUCT_DETAILS })
  useEffect(() => {
    if (!open || !isLotItem) return
    listMedicineStock().then(setMedProducts).catch(() => setMedProducts([]))
  }, [open, isLotItem])
  const medProduct = medProducts.find((p) => p.itemid === f.poultryRawMaterialItemId)
  useEffect(() => {
    const d = productDetailsFromRow(medProduct)
    setDetails(d); setDetailsSaved(d)
  }, [medProduct, f.poultryRawMaterialItemId])
  const detailsChanged = JSON.stringify(details) !== JSON.stringify(detailsSaved)
  const detailsBad = isLotItem && !editing && productDetailsBadDays(details)
  const isTreatmentItem = medProduct?.isadministrable ?? isAdministrableCategory(itemById.get(f.poultryRawMaterialItemId)?.category)

  // Picked from the supplier list, like an expense, so the purchase lands on
  // that supplier in Supplier Balances. Loaded here so every page that opens
  // this dialog gets the same list.
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  useEffect(() => {
    if (!open) return
    const { userId, farmId } = getUserContext()
    if (!userId || !farmId) return
    getSuppliers(userId, farmId)
      .then((r) => setSuppliers(r.success && r.data ? r.data : []))
      .catch(() => setSuppliers([]))
  }, [open])

  // An older purchase saved only a typed name: link it when the name matches
  // a supplier, so editing it does not drop the supplier.
  useEffect(() => {
    if (!open || f.supplierId || !f.supplierName.trim()) return
    const match = suppliers.find((x) => x.name.trim().toLowerCase() === f.supplierName.trim().toLowerCase())
    if (match) setF((prev) => ({ ...prev, supplierId: match.supplierId, supplierName: match.name }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, suppliers])
  const supplierSelectValue = f.supplierId
    ? String(f.supplierId)
    : f.supplierName.trim() ? LEGACY_SUPPLIER : "none"

  // Build the form each time the dialog opens, so a reopen never inherits the
  // last one's figures. Deliberately keyed on `open` alone — retyped values
  // must survive the items/accounts arrays refreshing underneath.
  useEffect(() => {
    if (!open) return
    setLot({ lotNumber: "", expiryDate: "", storageLocation: "" })
    setOtherLocation(false)
    setManualProdCost(false); setManualPurchaseCost(false)
    // An existing purchase already carries a deliberate figure; a new one does not.
    setAmountPaidTouched(Boolean(editing))
    if (editing) {
      setF({
        poultryRawMaterialItemId: editing.poultryRawMaterialItemId,
        supplierName: editing.supplierName ?? "",
        supplierId: editing.supplierId ?? 0,
        purchaseDate: (editing.purchaseDate || "").split("T")[0] || new Date().toISOString().split("T")[0],
        quantity: editing.quantity, unitCost: editing.unitCost, totalPurchaseCost: editing.totalCost,
        purchaseUnit: editing.unitOfMeasure ?? "", productionUnit: editing.productionUnit ?? "",
        productionUnitsPerPurchaseUnit: editing.productionUnitsPerPurchaseUnit ?? 1,
        paymentMethod: editing.paymentMethod ?? "Cash",
        poultryCashAccountId: editing.poultryCashAccountId ?? 0,
        amountPaid: editing.amountPaid, receiptUrl: editing.receiptUrl ?? "", notes: editing.notes ?? "",
      })
      return
    }
    const seed = defaults?.itemId ? itemById.get(defaults.itemId) : undefined
    setF({
      ...EMPTY_PURCHASE,
      poultryCashAccountId: defaultCashAccountId ?? 0,
      poultryRawMaterialItemId: seed?.poultryRawMaterialItemId ?? 0,
      purchaseUnit: seed?.purchaseUnitOfMeasure || seed?.unitOfMeasure || "",
      productionUnit: seed?.unitOfMeasure || "",
      quantity: defaults?.quantity && defaults.quantity > 0 ? defaults.quantity : 0,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // A new purchase pays from the Main Cash Account (else the first account)
  // unless the caller chose one, the same as a new sale. Left on "None", a paid
  // purchase reached the P&L but never left any cash account. Also runs when
  // the accounts finish loading after the dialog opened.
  const fallbackCashAccountId = useMemo(() => {
    if (defaultCashAccountId) return defaultCashAccountId
    const main = cashAccounts.find((a) => a.accountName.trim().toLowerCase() === "main cash account")
    return (main ?? cashAccounts[0])?.poultryCashAccountId ?? null
  }, [defaultCashAccountId, cashAccounts])
  useEffect(() => {
    if (!open || editing || fallbackCashAccountId == null) return
    setF((prev) => (prev.poultryCashAccountId ? prev : { ...prev, poultryCashAccountId: fallbackCashAccountId }))
  }, [open, editing, fallbackCashAccountId])

  const unitOptions = (current?: string | null) => {
    const set = [...UNITS]; const c = (current ?? "").trim()
    if (c && !set.includes(c)) set.unshift(c)
    return set
  }

  async function save() {
    if (savingRef.current) return // already submitting — ignore extra clicks (slow network)
    if (!f.poultryRawMaterialItemId) { toast({ title: "Pick a raw material item", variant: "destructive" }); return }
    if (f.quantity <= 0) { toast({ title: "Quantity must be greater than 0", variant: "destructive" }); return }
    if (detailsBad) { toast({ title: "Withdrawal days must be whole numbers from 0 to 365", variant: "destructive" }); return }
    const total = f.totalPurchaseCost > 0 ? f.totalPurchaseCost : f.quantity * f.unitCost
    const payload = {
      poultryRawMaterialItemId: f.poultryRawMaterialItemId,
      supplierName: f.supplierName || null,
      supplierId: f.supplierId || null,
      purchaseDate: f.purchaseDate,
      quantity: f.quantity,
      unitCost: f.quantity > 0 ? Number((total / f.quantity).toFixed(4)) : f.unitCost,
      totalCost: total,
      productionUnit: f.productionUnit || null,
      productionUnitsPerPurchaseUnit: f.productionUnitsPerPurchaseUnit || null,
      paymentMethod: f.paymentMethod,
      poultryCashAccountId: f.poultryCashAccountId ? f.poultryCashAccountId : null,
      amountPaid: f.amountPaid,
      receiptUrl: f.receiptUrl || null,
      notes: f.notes || null,
    }
    savingRef.current = true
    setSaving(true)
    try {
      if (editing) await updatePoultryRawMaterialPurchase(editing.poultryRawMaterialPurchaseId, payload)
      else {
        const created: any = await createPoultryRawMaterialPurchase(payload)
        const newId = Number(created?.poultryRawMaterialPurchaseId)
        if (isLotItem && (lot.lotNumber || lot.expiryDate || lot.storageLocation)) {
          try {
            if (!newId) throw new Error("The purchase number was not returned.")
            await saveLotDetails(newId, { lotNumber: lot.lotNumber || null, expiryDate: lot.expiryDate || null, storageLocation: lot.storageLocation || null })
          } catch (e: any) {
            toast({ title: "Purchase recorded, lot details not saved", description: `${e?.message ?? ""} Add them under Medications & Vaccinations > Medicine Stock > Lots.`, variant: "destructive" })
          }
        }
        if (isLotItem && detailsChanged) {
          try {
            await saveProductDetails(f.poultryRawMaterialItemId, productDetailsInput(details))
          } catch (e: any) {
            toast({ title: "Purchase recorded, product details not saved", description: `${e?.message ?? ""} Change them under Medications & Vaccinations > Medicine Stock.`, variant: "destructive" })
          }
        }
      }
      toast({ title: editing ? "Purchase updated" : "Purchase recorded" })
      onOpenChange(false)
      await onSaved?.({ itemId: f.poultryRawMaterialItemId, quantity: f.quantity })
    } catch (e: any) {
      toast({ title: "Save failed", description: e?.message, variant: "destructive" })
    } finally {
      savingRef.current = false; setSaving(false)
    }
  }

  const qty = f.quantity || 0
  const total = f.totalPurchaseCost || 0

  // Keep an untouched "Amount paid" equal to the total, so a straight cash buy
  // posts its expense without the user having to retype the figure. Credit is
  // the explicit "nothing paid yet" case and stays at 0.
  useEffect(() => {
    if (!open || amountPaidTouched) return
    const paid = f.paymentMethod === "Credit" ? 0 : Number(total.toFixed(2))
    if (paid !== f.amountPaid) setF((prev) => ({ ...prev, amountPaid: paid }))
  }, [open, amountPaidTouched, total, f.paymentMethod, f.amountPaid])

  const unitCost = qty > 0 ? total / qty : 0
  const perPurchase = f.productionUnitsPerPurchaseUnit || 0
  const prodQty = qty * perPurchase
  const prodUnitCost = prodQty > 0 ? total / prodQty : 0
  const selItem = itemById.get(f.poultryRawMaterialItemId)
  // Purchase unit is an editable per-entry label (mirrors the water side);
  // it defaults to the item's unit of measure. Display-only (drives the
  // quantity/cost labels) — not persisted, so no schema impact.
  const purchaseUnitLabel = f.purchaseUnit || selItem?.unitOfMeasure || "unit"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-[1100px] max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{editing ? "Edit purchase" : "New raw material purchase"}</DialogTitle></DialogHeader>

        <FormSection title="Item, Supplier & Date" color="indigo">
          <FormField label="Raw material item *" full>
            <Select value={f.poultryRawMaterialItemId ? String(f.poultryRawMaterialItemId) : ""} onValueChange={(v) => { const id = Number(v); const it = itemById.get(id); setF({ ...f, poultryRawMaterialItemId: id, purchaseUnit: it?.purchaseUnitOfMeasure || it?.unitOfMeasure || f.purchaseUnit, productionUnit: it?.unitOfMeasure || f.productionUnit }) }}>
              <SelectTrigger><SelectValue placeholder="Pick item" /></SelectTrigger>
              <SelectContent>{items.filter((i) => i.isActive).map((i) => <SelectItem key={i.poultryRawMaterialItemId} value={String(i.poultryRawMaterialItemId)}>{i.itemName}{i.unitOfMeasure ? ` (${i.unitOfMeasure})` : ""}{i.category === "FeedIngredient" ? " · Feed Ingredient" : i.category === "FinishedFeed" ? " · Finished Feed" : ""}{i.isDefault ? " · Default" : ""}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Supplier" full>
            <Select
              value={supplierSelectValue}
              onValueChange={(v) => {
                if (v === LEGACY_SUPPLIER) return
                const sup = suppliers.find((x) => String(x.supplierId) === v)
                setF({ ...f, supplierId: sup?.supplierId ?? 0, supplierName: sup?.name ?? "" })
              }}
            >
              <SelectTrigger><SelectValue placeholder="Not linked to a supplier" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not linked to a supplier</SelectItem>
                {supplierSelectValue === LEGACY_SUPPLIER && (
                  <SelectItem value={LEGACY_SUPPLIER}>{f.supplierName} (typed — linked or added as a supplier when saved)</SelectItem>
                )}
                {suppliers.map((sup) => (
                  <SelectItem key={sup.supplierId} value={String(sup.supplierId)}>{sup.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {f.paymentMethod === "Credit" && !f.supplierId && (
              <p className="mt-1 text-xs text-amber-700">Pick a supplier if you want what is owed on this purchase to appear in Supplier Balances.</p>
            )}
          </FormField>
          <FormField label="Purchase date"><Input type="date" value={f.purchaseDate} onChange={(e) => setF({ ...f, purchaseDate: e.target.value })} /></FormField>
          <FormField label="Payment method">
            <Select value={f.paymentMethod} onValueChange={(v) => setF({ ...f, paymentMethod: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        </FormSection>

        <FormSection title="Purchase Quantity & Production Costing" color="blue">
          <FormField label="Purchase unit *">
            <Select value={f.purchaseUnit || ""} onValueChange={(v) => setF({ ...f, purchaseUnit: v })}>
              <SelectTrigger><SelectValue placeholder="Pick unit" /></SelectTrigger>
              <SelectContent>{unitOptions(f.purchaseUnit).map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label={`Purchase quantity${purchaseUnitLabel ? ` (${purchaseUnitLabel})` : ""} *`}><NumberInput min={0} step="0.001" value={f.quantity} onChange={(e) => setF({ ...f, quantity: Number(e.target.value) || 0 })} /></FormField>
          <FormField label="" full>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <div>
                <div className="text-sm font-medium text-slate-700">Enter purchase unit cost manually</div>
                <div className="text-xs text-slate-500">Turn off the auto-calculation and type the purchase unit cost yourself.</div>
              </div>
              <Switch checked={manualPurchaseCost} onCheckedChange={setManualPurchaseCost} />
            </div>
          </FormField>
          <FormField label="Total purchase cost *"><NumberInput min={0} step="0.01" value={Number(total.toFixed(2))} disabled={manualPurchaseCost} onChange={(e) => setF({ ...f, totalPurchaseCost: Number(e.target.value) || 0 })} /></FormField>
          {manualPurchaseCost ? (
            <FormField label={`Purchase unit cost${purchaseUnitLabel ? ` (per ${purchaseUnitLabel})` : ""}`} hint="Manual — sets the total for you">
              <NumberInput min={0} step="0.0001" value={Number(unitCost.toFixed(4))} onChange={(e) => {
                const c = Number(e.target.value) || 0
                setF({ ...f, totalPurchaseCost: qty > 0 ? Number((c * qty).toFixed(2)) : f.totalPurchaseCost })
              }} />
            </FormField>
          ) : (
            <FormField label="Purchase unit cost (auto)"><Input readOnly tabIndex={-1} className={roCls} value={`${gh(unitCost)}${purchaseUnitLabel ? ` per ${purchaseUnitLabel}` : ""}`} /></FormField>
          )}
        </FormSection>

        <FormSection title="Production Conversion" color="indigo">
          <FormField label="" full>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <div>
                <div className="text-sm font-medium text-slate-700">Enter production cost manually</div>
                <div className="text-xs text-slate-500">Turn off the auto-calculation and type the production-level unit cost yourself.</div>
              </div>
              <Switch checked={manualProdCost} onCheckedChange={setManualProdCost} />
            </div>
          </FormField>
          <FormField label="Production unit">
            <Select value={f.productionUnit || ""} onValueChange={(v) => setF({ ...f, productionUnit: v })}>
              <SelectTrigger><SelectValue placeholder="Pick unit" /></SelectTrigger>
              <SelectContent>{unitOptions(f.productionUnit).map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Production units per purchase unit"><NumberInput min={0} step="0.0001" value={f.productionUnitsPerPurchaseUnit} onChange={(e) => setF({ ...f, productionUnitsPerPurchaseUnit: Number(e.target.value) || 0 })} /></FormField>
          <FormField label="Production-level quantity" hint="Editable — sets units per purchase unit"><NumberInput min={0} step="0.001" value={Number(prodQty.toFixed(4))} onChange={(e) => { const v = Number(e.target.value) || 0; setF({ ...f, productionUnitsPerPurchaseUnit: qty > 0 ? Number((v / qty).toFixed(8)) : f.productionUnitsPerPurchaseUnit }) }} /></FormField>
          {manualProdCost ? (
            <FormField label="Production-level unit cost" hint="Manual — sets the conversion for you">
              <NumberInput min={0} step="0.0001" value={Number(prodUnitCost.toFixed(4))} onChange={(e) => {
                const c = Number(e.target.value) || 0
                // production unit cost = total / (qty × perPurchase) ⇒ perPurchase = total / (cost × qty)
                const newPer = (c > 0 && qty > 0 && total > 0) ? Number((total / (c * qty)).toFixed(8)) : f.productionUnitsPerPurchaseUnit
                setF({ ...f, productionUnitsPerPurchaseUnit: newPer })
              }} />
            </FormField>
          ) : (
            <FormField label="Production-level unit cost (auto)"><Input readOnly tabIndex={-1} className={roCls} value={`${gh(prodUnitCost)}${f.productionUnit ? ` per ${f.productionUnit}` : ""}`} /></FormField>
          )}
          <FormField label="" full><p className="text-xs text-slate-500">If you buy and use the same unit, set <span className="font-medium">Production units per purchase unit = 1</span> — the production figures then match the purchase figures.</p></FormField>
        </FormSection>

        <FormSection title="Payment" color="amber">
          <FormField label="Amount paid">
            <NumberInput min={0} step="0.01" value={f.amountPaid} onChange={(e) => { setAmountPaidTouched(true); setF({ ...f, amountPaid: Number(e.target.value) || 0 }) }} />
            <p className="mt-1 text-xs text-slate-500">
              {editing
                ? "Once paid, change payments in Supplier Payments (Pay balance, or reverse a payment)."
                : "Recorded as a supplier payment, so it appears in Supplier Payments."}
            </p>
          </FormField>
          <FormField label="Pay from cash account">
            <Select value={f.poultryCashAccountId ? String(f.poultryCashAccountId) : "none"} onValueChange={(v) => setF({ ...f, poultryCashAccountId: v === "none" ? 0 : Number(v) })}>
              <SelectTrigger><SelectValue placeholder="None (no cash movement)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None (no cash movement)</SelectItem>
                {cashAccounts.map((a) => (
                  <SelectItem key={a.poultryCashAccountId} value={String(a.poultryCashAccountId)}>
                    {a.accountName} ({gh(a.currentBalance)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Balance (auto)"><Input readOnly tabIndex={-1} className={roCls} value={gh(Math.max(0, total - (f.amountPaid || 0)))} /></FormField>
          <FormField label="" full><p className="text-xs text-slate-500">Choosing a cash account posts a cash-out for the amount paid and reduces that account&apos;s balance.</p></FormField>
        </FormSection>

        {isLotItem && !editing && (
          <FormSection title="Medicine lot (from the label)" color="purple">
            <FormField label="Lot / batch number"><Input value={lot.lotNumber} onChange={(e) => setLot({ ...lot, lotNumber: e.target.value })} placeholder="e.g. MED-2026-001" /></FormField>
            <FormField label="Expiry date"><Input type="date" value={lot.expiryDate} onChange={(e) => setLot({ ...lot, expiryDate: e.target.value })} /></FormField>
            <FormField label="Stored at">
              <Select
                value={otherLocation ? "__other" : lot.storageLocation || "__none"}
                onValueChange={(v) => {
                  if (v === "__other") { setOtherLocation(true); setLot({ ...lot, storageLocation: "" }) }
                  else { setOtherLocation(false); setLot({ ...lot, storageLocation: v === "__none" ? "" : v }) }
                }}>
                <SelectTrigger><SelectValue placeholder="Choose where it is kept" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">Not recorded</SelectItem>
                  {locationOptions.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                  <SelectItem value="__other">Other…</SelectItem>
                </SelectContent>
              </Select>
              {otherLocation && (
                <Input className="mt-2" autoFocus value={lot.storageLocation} onChange={(e) => setLot({ ...lot, storageLocation: e.target.value })} placeholder="Type the place, e.g. Brooder house fridge" />
              )}
            </FormField>
            <FormField label="" full><p className="text-xs text-slate-500">Optional, but without an expiry date the farm cannot be warned before this stock expires.</p></FormField>
          </FormSection>
        )}

        {isLotItem && !editing && f.poultryRawMaterialItemId > 0 && (
          <FormSection title="Medicine details (from the label)" color="purple" columns={1}>
            <FormField label="" full>
              <p className="text-xs text-slate-500">
                Saved on the medicine itself, so every lot of it shares them. {medProduct ? "Filled in from what is already recorded — change only what the label says differently." : "Optional."}
              </p>
            </FormField>
            <FormField label="" full>
              <ProductDetailsFields value={details} onChange={setDetails} isTreatment={!!isTreatmentItem} idPrefix="pp" />
            </FormField>
          </FormSection>
        )}

        <FormSection title="Notes" color="slate" columns={1}>
          <FormField label="Notes"><Textarea rows={3} placeholder="Optional notes about this purchase" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
        </FormSection>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
