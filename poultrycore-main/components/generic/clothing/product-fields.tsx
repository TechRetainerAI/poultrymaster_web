"use client"

// The clothing part of the Products & Services form (migration 528). Shown only when the
// business's industry template is "Clothing": department, subtype, who it is for, grade,
// how it was bought, size scale + size, colour, the lowest price the till accepts, and the
// "this is a bale" switch. Saved with the product: products page -> saveClothingDetails.
// For a style in many sizes and colours use Clothing -> Styles & sizes instead.

import Link from "next/link"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FormSection, FormField } from "@/components/ui/form-section"
import type {
  ClothingAcquisition, ClothingDemographic, ClothingDepartment, ClothingDetails, ClothingGrade, ClothingItem,
  ClothingStockMode,
} from "@/lib/api/generic-clothing"
import {
  ACQUISITION_MODES, DEMOGRAPHICS, DEPARTMENTS, GRADES, SIZE_SCALES, defaultSizeScale, sizesFor, subtypesFor, unitFor,
} from "@/lib/generic/clothing"

/** Units a clothing shop counts stock in: offered first in the base-unit picker. */
export const CLOTHING_UNITS = ["piece", "pair", "set", "dozen", "pack", "bale"]

/** Product categories a clothing shop uses (replaces the general shop list). */
export const CLOTHING_CATEGORIES = [
  "Men's clothing", "Women's clothing", "Kids & baby wear", "Shoes & boots", "Slippers & sandals",
  "African print & traditional wear", "School uniforms", "Bags & accessories", "Second-hand (bale) items",
  "Bales (unopened)", "Other",
]

export type ClothingForm = {
  department: ClothingDepartment; subtype: string; demographic: ClothingDemographic | ""; grade: ClothingGrade
  acquisitionMode: ClothingAcquisition; sizeScale: string; size: string; colour: string; isBale: boolean
  minimumPrice: string
}

export const EMPTY_CLOTHING_FORM: ClothingForm = {
  department: "Clothing", subtype: "", demographic: "", grade: "New", acquisitionMode: "New",
  sizeScale: "AdultLetter", size: "", colour: "", isBale: false, minimumPrice: "",
}

/** The form for a new item, following the shop's stock setting. */
export function newClothingForm(mode: ClothingStockMode): ClothingForm {
  return mode === "SecondHand"
    ? { ...EMPTY_CLOTHING_FORM, grade: "A", acquisitionMode: "Bale" }
    : EMPTY_CLOTHING_FORM
}

export function clothingFormFrom(i: ClothingItem | undefined): ClothingForm {
  if (!i || !i.isClothing) return EMPTY_CLOTHING_FORM
  return {
    department: i.department ?? "Clothing", subtype: i.subtype ?? "", demographic: i.demographic ?? "",
    grade: i.grade ?? "New", acquisitionMode: i.acquisitionMode ?? "New",
    sizeScale: i.sizeScale ?? defaultSizeScale(i.department, i.demographic, i.subtype), size: i.size ?? "",
    colour: i.colour ?? "", isBale: !!i.isBale, minimumPrice: i.minimumPrice != null ? String(i.minimumPrice) : "",
  }
}

export function clothingDetailsFrom(f: ClothingForm): ClothingDetails {
  return {
    department: f.department, subtype: f.subtype.trim() || null, demographic: f.demographic || null,
    grade: f.isBale && f.grade === "New" ? "Ungraded" : f.grade,
    acquisitionMode: f.isBale ? "Bale" : f.acquisitionMode,
    sizeScale: f.isBale ? null : f.sizeScale || null, size: f.isBale ? null : f.size.trim() || null,
    colour: f.isBale ? null : f.colour.trim() || null, isBale: f.isBale,
    minimumPrice: f.minimumPrice.trim() === "" ? null : Number(f.minimumPrice),
  }
}

const OTHER = "__other__"

export function ClothingProductFields({ value, onChange, onUnit, stockMode, editingStyleName }: {
  value: ClothingForm
  onChange: (patch: Partial<ClothingForm>) => void
  /** Called with "pair" / "piece" / "bale" when the department or bale switch changes it. */
  onUnit: (unit: string) => void
  stockMode: ClothingStockMode
  /** Set when this product is a variant of a style (edit its size/colour there). */
  editingStyleName?: string | null
}) {
  const subtypes = subtypesFor(value.department)
  const sizes = sizesFor(value.sizeScale)
  const subtypeIsOther = value.subtype !== "" && !subtypes.includes(value.subtype)
  const sizeIsOther = value.size !== "" && !sizes.includes(value.size)
  const grades = stockMode === "New" ? GRADES.filter((g) => g.value === "New") : GRADES
  const sources = stockMode === "New" ? ACQUISITION_MODES.filter((a) => a.value === "New" || a.value === "Pack")
    : stockMode === "SecondHand" ? ACQUISITION_MODES.filter((a) => a.value !== "New") : ACQUISITION_MODES

  const setDepartment = (d: ClothingDepartment) => {
    const demo = value.demographic || null
    onChange({ department: d, subtype: "", sizeScale: defaultSizeScale(d, demo), size: "" })
    if (!value.isBale) onUnit(unitFor(d))
  }
  const setDemographic = (v: string) => {
    const demo = (v === "__none" ? "" : v) as ClothingDemographic | ""
    onChange({ demographic: demo, sizeScale: defaultSizeScale(value.department, demo || null, value.subtype), size: "" })
  }

  return (
    <FormSection title="Clothing details" color="indigo">
      {stockMode !== "New" && (
        <FormField label="This is a bale (bill)" full
          hint={value.isBale
            ? "A whole bale bought on a purchase and counted in bales. Open it in Clothing → Bales to sort it into pieces."
            : "Switch on for a sealed bale you buy whole and open later."}>
          <div className="flex items-center gap-3">
            <Switch id="cl-bale" checked={value.isBale}
              onCheckedChange={(v) => { onChange({ isBale: v, grade: v ? "Ungraded" : value.grade, acquisitionMode: v ? "Bale" : value.acquisitionMode }); onUnit(v ? "bale" : unitFor(value.department)) }} />
            <label htmlFor="cl-bale" className="text-sm text-slate-600">{value.isBale ? "Yes, a bale" : "No, a sellable item"}</label>
          </div>
        </FormField>
      )}

      <FormField label="Department *">
        <Select value={value.department} onValueChange={(v) => setDepartment(v as ClothingDepartment)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{DEPARTMENTS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
        </Select>
      </FormField>
      <FormField label="Type of item">
        <Select value={subtypeIsOther ? OTHER : value.subtype || "__none"}
          onValueChange={(v) => onChange({ subtype: v === "__none" ? "" : v === OTHER ? " " : v,
            ...(v !== OTHER && v !== "__none" ? { sizeScale: defaultSizeScale(value.department, value.demographic || null, v), size: "" } : {}) })}>
          <SelectTrigger><SelectValue placeholder="Shirts, jeans, sneakers…" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__none">—</SelectItem>
            {subtypes.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            <SelectItem value={OTHER}>Other (type it)…</SelectItem>
          </SelectContent>
        </Select>
        {subtypeIsOther && (
          <Input className="mt-1" value={value.subtype.trimStart()} maxLength={80} placeholder="Type the item type"
            onChange={(e) => onChange({ subtype: e.target.value || " " })} />
        )}
      </FormField>
      <FormField label="Who it is for">
        <Select value={value.demographic || "__none"} onValueChange={setDemographic}>
          <SelectTrigger><SelectValue placeholder="Men, women, kids…" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__none">—</SelectItem>
            {DEMOGRAPHICS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label="Grade / condition *" hint={GRADES.find((g) => g.value === value.grade)?.hint}>
        <Select value={value.grade} onValueChange={(v) => onChange({ grade: v as ClothingGrade })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{grades.map((g) => <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>)}</SelectContent>
        </Select>
      </FormField>
      {!value.isBale && (
        <FormField label="How it was bought *" hint={ACQUISITION_MODES.find((a) => a.value === value.acquisitionMode)?.hint}>
          <Select value={value.acquisitionMode} onValueChange={(v) => onChange({ acquisitionMode: v as ClothingAcquisition })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{sources.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
      )}

      {!value.isBale && (
        <>
          {editingStyleName ? (
            <FormField label="Size and colour" full>
              <p className="text-sm text-slate-600">
                This is <strong>{value.size || "—"}</strong>{value.colour ? <> in <strong>{value.colour}</strong></> : null} of the style
                “{editingStyleName}”. Change sizes and colours in{" "}
                <Link className="text-indigo-700 underline" href="/generic-clothing-styles">Clothing → Styles &amp; sizes</Link>.
              </p>
            </FormField>
          ) : (
            <>
              <FormField label="Size scale">
                <Select value={value.sizeScale || "__none"} onValueChange={(v) => onChange({ sizeScale: v === "__none" ? "" : v, size: "" })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">No size</SelectItem>
                    {SIZE_SCALES.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Size" hint="One size per item. For many sizes of one style use Styles & sizes.">
                <Select value={sizeIsOther ? OTHER : value.size || "__none"}
                  onValueChange={(v) => onChange({ size: v === "__none" ? "" : v === OTHER ? " " : v })}>
                  <SelectTrigger><SelectValue placeholder="Pick a size" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">—</SelectItem>
                    {sizes.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                    <SelectItem value={OTHER}>Other (type it)…</SelectItem>
                  </SelectContent>
                </Select>
                {sizeIsOther && (
                  <Input className="mt-1" value={value.size.trimStart()} maxLength={30} placeholder="e.g. 42/44, 7-8Y"
                    onChange={(e) => onChange({ size: e.target.value || " " })} />
                )}
              </FormField>
              <FormField label="Colour">
                <Input value={value.colour} maxLength={40} placeholder="e.g. Blue, Black / white, Assorted"
                  onChange={(e) => onChange({ colour: e.target.value })} />
              </FormField>
            </>
          )}
          <FormField label="Lowest price (optional)" hint="The till will not sell this item for less. Leave empty to allow any price above cost.">
            <NumberInput min="0" step="0.01" value={value.minimumPrice} placeholder="e.g. 80"
              onChange={(e) => onChange({ minimumPrice: e.target.value })} />
          </FormField>
        </>
      )}
    </FormSection>
  )
}

/**
 * The words of the Products & Services item form for a clothing shop: titles, labels, hints and
 * examples that fit what is being added (clothes, shoes, slippers, kids' wear, accessories, a bale),
 * instead of the general shop's "Maize, Packaging Bags, Rice".
 */
export function clothingFormWords(f: ClothingForm, unit: string) {
  const u = unit || (f.isBale ? "bale" : unitFor(f.department))
  const name = f.isBale
    ? "e.g. Mixed T-shirt bale (55 kg), Kids' wear bale – Grade A, Ladies' jeans bale"
    : f.department === "Footwear"
      ? "e.g. Nike Air Force 1 sneakers – EU 42 / White, Ladies' block heels – 38 / Black"
      : f.department === "SlippersSandals"
        ? "e.g. Rubber slides – EU 41 / Black, Ladies' flat sandals – 38 / Brown"
        : f.department === "KidsBaby"
          ? "e.g. Baby romper – 0-3M / Pink, Boys' school shorts – 8-10Y / Khaki"
          : f.department === "Accessories"
            ? "e.g. Leather belt – Brown, Baseball cap – Black, Ladies' handbag"
            : "e.g. Men's long-sleeve shirt – L / White, Slim jeans – W32 / Blue, Ankara dress – M"
  return {
    title: f.isBale ? "bale" : f.department === "Footwear" || f.department === "SlippersSandals" ? "shoe / slipper item" : "clothing item",
    nameLabel: f.isBale ? "Bale name *" : "Item name (as customers will see it) *",
    nameHint: f.isBale
      ? "What the bale holds, so you can tell bales apart, e.g. type, grade and weight"
      : "Brand or type, then size and colour, so the till shows the right one",
    namePlaceholder: name,
    skuLabel: "Shop code (optional)",
    skuHint: "Your own short code, e.g. on the price tag",
    skuPlaceholder: f.isBale ? "e.g. BALE-TS-A" : f.department === "Footwear" ? "e.g. AF1-42-WHT" : "e.g. JNS-W32-BLU",
    barcodeHint: f.isBale ? "Optional" : "Scan the barcode on the tag or box; the till finds the item by it",
    barcodePlaceholder: "Scan or type the tag barcode",
    descLabel: "Description / notes for staff",
    descPlaceholder: f.isBale
      ? "e.g. Bought from Kantamanto, mostly cotton T-shirts, some stains expected"
      : f.department === "Footwear"
        ? "e.g. Genuine leather, runs small: suggest one size up. Comes with box."
        : "e.g. Slim fit, stretch denim. Grade A second-hand, no stains or holes.",
    unitLabel: "Counted in *",
    unitHint: "piece for clothes and accessories, pair for shoes and slippers, bale for an unopened bale",
    unitPlaceholder: "e.g. piece, pair",
    priceLabel: f.isBale ? `Price of one bale (only if you sell bales whole)` : `Price of one ${u} *`,
    costLabel: `Cost of one ${u} (what you paid) *`,
    openingLabel: `${u === "pair" ? "Pairs" : u === "bale" ? "Bales" : "Pieces"} already on your shelf`,
    openingHint: "Stock you have now. New stock you buy goes on a purchase; bale pieces come in when you open a bale.",
    alertLabel: "Warn me when stock is down to",
    alertHint: `e.g. 2 ${u}s of this size`,
    purchaseUnitPlaceholder: "e.g. dozen, carton, bale",
    convFrom: "e.g. carton", convTo: `e.g. ${u}`, convFactor: "12",
  }
}
