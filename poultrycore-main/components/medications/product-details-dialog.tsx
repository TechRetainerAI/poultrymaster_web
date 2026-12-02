"use client"

// A medicine's own facts: from its label, the vet or the farm's instruction.
// Nothing here is filled in by the software, and nothing is required -- a
// disinfectant has no withdrawal period, a vitamin may have no strength.
// Withdrawal figures say where they came from; with none, the product's doses
// show as "Not verified". Dose stays on Treatment Campaigns' product settings.

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { PRODUCT_FORMS, WITHDRAWAL_SOURCES, listMedicineImages, saveProductDetails, setMedicineImages, type MedicineStockRow, type ProductDetailsInput } from "@/lib/api/medications"
import { MedicineImagesEditor } from "./medicine-images"

const str = (v: string | null | undefined) => v ?? ""
const days = (v: number | null | undefined) => (v == null ? "" : String(v))

/** The form's values (all text while typing). Shared by this dialog and the purchase form. */
export type ProductDetailsForm = { manufacturer: string; productForm: string; strength: string; storage: string; label: string; egg: string; meat: string; source: string; notes: string }
export const EMPTY_PRODUCT_DETAILS: ProductDetailsForm = { manufacturer: "", productForm: "", strength: "", storage: "", label: "", egg: "", meat: "", source: "", notes: "" }

export function productDetailsFromRow(product: MedicineStockRow | null | undefined): ProductDetailsForm {
  if (!product) return { ...EMPTY_PRODUCT_DETAILS }
  return {
    manufacturer: str(product.manufacturer), productForm: str(product.productform), strength: str(product.strength),
    storage: str(product.storageinstructions), label: str(product.labelreference),
    egg: days(product.eggwithdrawaldays), meat: days(product.meatwithdrawaldays),
    source: str(product.withdrawalsource), notes: str(product.withdrawalnotes),
  }
}

export const productDetailsBadDays = (f: ProductDetailsForm) =>
  [f.egg, f.meat].some((d) => d !== "" && !(Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 365))

export const productDetailsInput = (f: ProductDetailsForm): ProductDetailsInput => ({
  manufacturer: f.manufacturer || null, productForm: f.productForm || null, strength: f.strength || null,
  storageInstructions: f.storage || null, labelReference: f.label || null,
  eggWithdrawalDays: f.egg === "" ? null : Number(f.egg), meatWithdrawalDays: f.meat === "" ? null : Number(f.meat),
  withdrawalSource: f.source || null, withdrawalNotes: f.notes || null,
})

/** The fields themselves: manufacturer, form, strength, storage, label, and (for treatments) the withdrawal period. */
export function ProductDetailsFields({ value: f, onChange: setF, isTreatment, readOnly: ro = false, idPrefix = "pd" }: {
  value: ProductDetailsForm; onChange: (f: ProductDetailsForm) => void; isTreatment: boolean; readOnly?: boolean; idPrefix?: string
}) {
  const hasDays = f.egg !== "" || f.meat !== ""
  const badDays = productDetailsBadDays(f)
  const id = (x: string) => `${idPrefix}-${x}`
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor={id("man")}>Manufacturer</Label><Input id={id("man")} disabled={ro} value={f.manufacturer} onChange={(e) => setF({ ...f, manufacturer: e.target.value })} /></div>
        <div className="space-y-1">
          <Label>Form</Label>
          <Select disabled={ro} value={f.productForm || "none"} onValueChange={(v) => setF({ ...f, productForm: v === "none" ? "" : v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="none">Not recorded</SelectItem>{PRODUCT_FORMS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label htmlFor={id("str")}>Strength / concentration (as on the label)</Label><Input id={id("str")} disabled={ro} value={f.strength} onChange={(e) => setF({ ...f, strength: e.target.value })} placeholder="e.g. 20% w/v, 1000 doses" /></div>
        <div className="space-y-1"><Label htmlFor={id("sto")}>Storage</Label><Input id={id("sto")} disabled={ro} value={f.storage} onChange={(e) => setF({ ...f, storage: e.target.value })} placeholder="e.g. 2–8 °C, away from light" /></div>
        <div className="space-y-1 sm:col-span-2"><Label htmlFor={id("lab")}>Label or instruction reference</Label><Input id={id("lab")} disabled={ro} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. registration no., leaflet link, vet's prescription no." /></div>
      </div>

      {isTreatment && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3">
          <div className="text-sm font-medium text-slate-800">Withdrawal period</div>
          <p className="text-xs text-slate-500">Only from the label or your vet. Left empty, doses of this product show as &quot;Not verified&quot; — never as safe.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1"><Label htmlFor={id("egg")}>Eggs (days)</Label><Input id={id("egg")} disabled={ro} inputMode="numeric" value={f.egg} onChange={(e) => setF({ ...f, egg: e.target.value })} placeholder="Not verified" /></div>
            <div className="space-y-1"><Label htmlFor={id("meat")}>Meat (days)</Label><Input id={id("meat")} disabled={ro} inputMode="numeric" value={f.meat} onChange={(e) => setF({ ...f, meat: e.target.value })} placeholder="Not verified" /></div>
            <div className="space-y-1">
              <Label>Source</Label>
              <Select disabled={ro} value={f.source || "none"} onValueChange={(v) => setF({ ...f, source: v === "none" ? "" : v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">Not stated</SelectItem>{WITHDRAWAL_SOURCES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1"><Label htmlFor={id("wn")}>Notes</Label><Textarea id={id("wn")} disabled={ro} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="e.g. not for laying hens producing eggs for people" /></div>
          {hasDays && !f.source && <p className="text-xs text-amber-700">Say where these days come from, so others can check them.</p>}
          {badDays && <p className="text-xs text-rose-600">Days must be whole numbers from 0 to 365.</p>}
        </div>
      )}
    </div>
  )
}

export function ProductDetailsDialog({ product, canEdit, onClose, onSaved }: {
  product: MedicineStockRow | null; canEdit: boolean; onClose: () => void; onSaved: () => void
}) {
  const { toast } = useToast()
  const [f, setF] = useState<ProductDetailsForm>({ ...EMPTY_PRODUCT_DETAILS })
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (product) setF(productDetailsFromRow(product)) }, [product])

  // 552: the medicine's pictures (up to 3), loaded when the dialog opens and
  // saved with the details only if they changed.
  const [images, setImages] = useState<string[]>([])
  const [savedImages, setSavedImages] = useState<string[]>([])
  const [imagesLoading, setImagesLoading] = useState(false)
  useEffect(() => {
    if (!product) return
    setImages([]); setSavedImages([]); setImagesLoading(true)
    listMedicineImages()
      .then((rows) => {
        const mine = rows.filter((r) => r.itemid === product.itemid).sort((a, b) => a.sortorder - b.sortorder).map((r) => r.imageurl)
        setImages(mine); setSavedImages(mine)
      })
      .catch(() => {})
      .finally(() => setImagesLoading(false))
  }, [product])
  const imagesChanged = images.length !== savedImages.length || images.some((x, i) => x !== savedImages[i])

  const isTreatment = !!product?.isadministrable
  const badDays = productDetailsBadDays(f)

  async function save() {
    if (!product || badDays) return
    setSaving(true)
    try {
      await saveProductDetails(product.itemid, productDetailsInput(f))
      if (imagesChanged) await setMedicineImages(product.itemid, images)
      toast({ title: "Product details saved" })
      onClose(); onSaved()
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const ro = !canEdit
  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{product?.itemname}</DialogTitle>
          <DialogDescription>
            {product?.category} · stocked in {product?.unitofmeasure ?? "–"}{product?.purchaseunit && product.purchaseunit !== product.unitofmeasure ? `, bought in ${product.purchaseunit}` : ""}.
            Name, category and units are changed on Inventory & Supply Purchases.
          </DialogDescription>
        </DialogHeader>
        <ProductDetailsFields value={f} onChange={setF} isTreatment={isTreatment} readOnly={ro} />

        <div className="space-y-2 rounded-lg border border-slate-200 p-3">
          <div className="text-sm font-medium text-slate-800">Images</div>
          {imagesLoading ? <p className="text-xs text-slate-500">Loading pictures…</p>
            : ro && images.length === 0 ? <p className="text-xs text-slate-500">No pictures yet.</p>
            : <MedicineImagesEditor value={images} onChange={setImages} readOnly={ro} size="sm" />}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{ro ? "Close" : "Cancel"}</Button>
          {!ro && <Button onClick={save} disabled={saving || badDays}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
