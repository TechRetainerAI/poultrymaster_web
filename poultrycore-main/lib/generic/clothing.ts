// Clothing & shoe shop rules shared by the clothing pages (migration 528). Pure functions,
// unit-tested in clothing.test.ts. The codes match the CHECKs in fngenericclothing_check.
//
// Ghana's clothing trade: new / branded stock from wholesalers (Makola, Kantamanto new
// section, imports), and second-hand "bend-down / fose" stock bought as a sealed Bill / Bale
// (about 45-100 kg), opened and sorted by grade: A = first selection, B = second, C = mixed.

import type {
  BaleAllocation, ClothingAcquisition, ClothingDemographic, ClothingDepartment, ClothingGrade, ClothingStockMode,
} from "@/lib/api/generic-clothing"

type Opt<T extends string> = { value: T; label: string; hint?: string }

export const ACQUISITION_MODES: Opt<ClothingAcquisition>[] = [
  { value: "Bale",  label: "Full bill / bale",       hint: "A sealed bale, opened and sorted into pieces." },
  { value: "Loose", label: "Loose pieces",           hint: "Bought piece by piece, e.g. 10 or 20 pieces." },
  { value: "Pack",  label: "Supplier pack / bundle", hint: "A pack or carton of a set number of pieces or pairs." },
  { value: "New",   label: "New / branded stock",    hint: "New goods from a wholesaler or importer." },
]

export const GRADES: Opt<ClothingGrade>[] = [
  { value: "A",        label: "Grade A (first selection)",  hint: "Top condition, sells fastest." },
  { value: "B",        label: "Grade B (second selection)", hint: "Light wear or small repairs needed." },
  { value: "C",        label: "Grade C / mixed",            hint: "Mixed condition, budget or bargain pieces." },
  { value: "New",      label: "Brand new" },
  { value: "Ungraded", label: "Ungraded / pending sort" },
]

export const DEMOGRAPHICS: Opt<ClothingDemographic>[] = [
  { value: "Men",         label: "Men" },
  { value: "Women",       label: "Women" },
  { value: "UnisexAdult", label: "Unisex adult" },
  { value: "BabyInfant",  label: "Baby / infant" },
  { value: "KidsYouth",   label: "Kids / youth" },
  { value: "UnisexKids",  label: "Unisex kids" },
]

export const DEPARTMENTS: Opt<ClothingDepartment>[] = [
  { value: "Clothing",        label: "Clothing" },
  { value: "KidsBaby",        label: "Kids & baby wear" },
  { value: "Footwear",        label: "Footwear (shoes & boots)" },
  { value: "SlippersSandals", label: "Slippers, slides & sandals" },
  { value: "Accessories",     label: "Wearables & accessories" },
]

export const STOCK_MODES: Opt<ClothingStockMode>[] = [
  { value: "Both",       label: "New and second-hand", hint: "Shows bales and grades as well as new stock." },
  { value: "New",        label: "New stock only",      hint: "Hides bales; every item is brand new." },
  { value: "SecondHand", label: "Second-hand only",    hint: "Bales, grades A / B / C." },
]

export const ALLOCATIONS: Opt<BaleAllocation>[] = [
  { value: "BySellingPrice", label: "By selling price", hint: "A piece that sells for more carries more of the bale's cost." },
  { value: "Equal",          label: "Equally",          hint: "Every piece carries the same share of the bale's cost." },
]

const CLOTHING_SUBTYPES = [
  "Shirts", "T-Shirts & Tops", "Trousers & Pants", "Jeans", "Shorts & Knickers", "Dresses & Skirts",
  "Polo & Knitwear", "Jackets, Hoodies & Sweaters", "Baby Sets & Rompers", "Undergarments & Nightwear",
  "School / Uniform Wear", "African Print & Traditional Wear", "Other Clothing",
]
const FOOTWEAR_SUBTYPES = [
  "Sneakers & Trainers", "Formal & Dress Shoes", "Boots", "Heels & Flats", "Slippers & Slides", "Sandals",
  "Kids Shoes & Slippers", "Other Footwear",
]
const ACCESSORY_SUBTYPES = ["Socks & Stockings", "Belts", "Caps & Hats", "Bags & Pouches", "Scarves & Wraps", "Other Accessories"]

/** The subtypes offered for a department. */
export function subtypesFor(dep: ClothingDepartment | null | undefined): string[] {
  if (dep === "Footwear" || dep === "SlippersSandals") return FOOTWEAR_SUBTYPES
  if (dep === "Accessories") return ACCESSORY_SUBTYPES
  return CLOTHING_SUBTYPES
}

export type SizeScaleKey = "AdultLetter" | "Waist" | "Baby" | "Kids" | "AdultShoe" | "KidsShoe" | "Accessory" | "OneSize"

export const SIZE_SCALES: { key: SizeScaleKey; label: string; sizes: string[] }[] = [
  { key: "AdultLetter", label: "Adult letter sizes (XS - 4XL)", sizes: ["XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "Free size"] },
  { key: "Waist",       label: "Waist / numeric (W26 - W44)",    sizes: ["W26", "W28", "W30", "W31", "W32", "W33", "W34", "W36", "W38", "W40", "W42", "W44"] },
  { key: "Baby",        label: "Baby (newborn - 24 months)",     sizes: ["Newborn (NB)", "0-3M", "3-6M", "6-9M", "9-12M", "12-18M", "18-24M"] },
  { key: "Kids",        label: "Toddler & kids (2T - 14Y)",      sizes: ["2T", "3T", "4T", "5T", "2-3Y", "4-5Y", "6-7Y", "8-10Y", "12-14Y", "Assorted kids"] },
  { key: "AdultShoe",   label: "Adult shoes (EU 35 - 47)",       sizes: ["EU 35", "EU 36", "EU 37", "EU 38", "EU 39", "EU 40", "EU 41", "EU 42", "EU 43", "EU 44", "EU 45", "EU 46", "EU 47", "Assorted / size run"] },
  { key: "KidsShoe",    label: "Kids & baby shoes (EU 16 - 34)", sizes: ["EU 16-19", "EU 20-24", "EU 25-29", "EU 30-34", "EU 16", "EU 18", "EU 20", "EU 22", "EU 24", "EU 26", "EU 28", "EU 30", "EU 32", "EU 34", "Assorted / size run"] },
  { key: "Accessory",   label: "Accessories (S / M / L)",        sizes: ["One size", "S", "M", "L", "Assorted"] },
  { key: "OneSize",     label: "One size only",                  sizes: ["One size"] },
]

export const sizesFor = (key: string | null | undefined): string[] =>
  SIZE_SCALES.find((s) => s.key === key)?.sizes ?? []

/** The size scale that fits a department and who the item is for. */
export function defaultSizeScale(dep: ClothingDepartment | null | undefined,
                                 demo: ClothingDemographic | null | undefined,
                                 subtype?: string | null): SizeScaleKey {
  const kid = demo === "BabyInfant" || demo === "KidsYouth" || demo === "UnisexKids" || dep === "KidsBaby"
  if (dep === "Footwear" || dep === "SlippersSandals") return kid ? "KidsShoe" : "AdultShoe"
  if (dep === "Accessories") return "Accessory"
  if (demo === "BabyInfant" || subtype === "Baby Sets & Rompers") return "Baby"
  if (kid) return "Kids"
  if (subtype === "Jeans" || subtype === "Trousers & Pants" || subtype === "Shorts & Knickers") return "Waist"
  return "AdultLetter"
}

/** Footwear is counted in pairs (1 unit = 1 pair); everything else in pieces. */
export const unitFor = (dep: ClothingDepartment | null | undefined) =>
  dep === "Footwear" || dep === "SlippersSandals" ? "pair" : "piece"

/** The product name a variant gets (same rule as spgenericclothing_style_save). */
export function variantName(style: string, size?: string | null, colour?: string | null): string {
  const parts = [size?.trim(), colour?.trim()].filter(Boolean)
  return parts.length ? `${style.trim()} - ${parts.join(" / ")}` : style.trim()
}

export const labelOf = <T extends string>(opts: Opt<T>[], v: T | null | undefined) =>
  (v && opts.find((o) => o.value === v)?.label) || v || ""

const round4 = (n: number) => Math.round(n * 10000) / 10000

/**
 * How a bale's cost is shared over its pieces (same rule as spgenericclothingbale_open):
 * by selling price (quantity x price weights) when the prices add up to more than zero,
 * else equally. Returns the cost of ONE piece on each line.
 */
export function shareBaleCost(cost: number, lines: { quantity: number; sellingPrice: number }[],
                              allocation: BaleAllocation): number[] {
  const good = lines.reduce((s, l) => s + (l.quantity > 0 ? l.quantity : 0), 0)
  if (!(good > 0) || !(cost >= 0)) return lines.map(() => 0)
  const weight = lines.reduce((s, l) => s + Math.max(l.quantity, 0) * Math.max(l.sellingPrice, 0), 0)
  if (allocation === "BySellingPrice" && weight > 0) {
    return lines.map((l) => round4((cost * Math.max(l.sellingPrice, 0)) / weight))
  }
  return lines.map(() => round4(cost / good))
}

/** What a bale should bring in if every good piece sells at its price, and the profit on that. */
export function baleOutlook(cost: number, lines: { quantity: number; sellingPrice: number }[]) {
  const pieces = lines.reduce((s, l) => s + Math.max(l.quantity, 0), 0)
  const value = lines.reduce((s, l) => s + Math.max(l.quantity, 0) * Math.max(l.sellingPrice, 0), 0)
  return { pieces, value, profit: value - cost, costPerPiece: pieces > 0 ? cost / pieces : 0 }
}

/**
 * The lowest price the till accepts for one unit of an item: its own lowest price when set,
 * else its cost price when the shop does not sell below cost, else nothing (null).
 */
export function priceFloor(item: { minimumPrice?: number | null; costPrice: number }, allowBelowCost: boolean): number | null {
  if (item.minimumPrice != null && item.minimumPrice > 0) return item.minimumPrice
  if (!allowBelowCost && item.costPrice > 0) return item.costPrice
  return null
}

/** Why this price cannot be used at the till, or null when it can. */
export function priceProblem(price: number, item: { minimumPrice?: number | null; costPrice: number; productName: string },
                             allowBelowCost: boolean): string | null {
  if (!(price >= 0)) return `Enter a price for ${item.productName}.`
  const floor = priceFloor(item, allowBelowCost)
  if (floor != null && price + 1e-9 < floor) {
    const why = item.minimumPrice != null && item.minimumPrice > 0 ? "its lowest price" : "its cost price"
    return `${item.productName} cannot be sold below ${why} (${floor.toFixed(2)}).`
  }
  return null
}

/** Split a typed list of colours ("Blue, Black / white; Red") into clean, unique names. */
export function parseColours(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/[,;\n]/)) {
    const c = raw.trim()
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c)
  }
  return out
}

/** The size x colour grid for a new style: one cell per combination (a style with no colours has one column). */
export function buildGrid(sizes: string[], colours: string[]): { size: string; colour: string | null }[] {
  const cols: (string | null)[] = colours.length ? colours : [null]
  const out: { size: string; colour: string | null }[] = []
  for (const s of sizes) for (const c of cols) out.push({ size: s, colour: c })
  return out
}
