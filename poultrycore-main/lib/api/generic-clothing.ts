// Generic Clothing & shoe shop API client (migration 528): /api/generic-company/{farmId}/clothing/...
// Shown only to Generic companies whose industry template is "Clothing".

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export type ClothingDepartment = "Clothing" | "KidsBaby" | "Footwear" | "SlippersSandals" | "Accessories"
export type ClothingDemographic = "Men" | "Women" | "UnisexAdult" | "BabyInfant" | "KidsYouth" | "UnisexKids"
export type ClothingGrade = "A" | "B" | "C" | "New" | "Ungraded"
export type ClothingAcquisition = "Bale" | "Loose" | "Pack" | "New"
export type ClothingStockMode = "Both" | "New" | "SecondHand"
export type BaleAllocation = "Equal" | "BySellingPrice"

export interface ClothingSettings {
  stockMode: ClothingStockMode
  /** When false the till will not sell below an item's cost price. */
  allowBelowCost: boolean
  /** Stock not sold for this many days shows as slow on the report. */
  slowDays: number
  saved: boolean
}

/** Clothing details saved on one product. */
export interface ClothingDetails {
  department: ClothingDepartment
  subtype?: string | null
  demographic?: ClothingDemographic | null
  grade: ClothingGrade
  acquisitionMode: ClothingAcquisition
  sizeScale?: string | null
  size?: string | null
  colour?: string | null
  isBale: boolean
  minimumPrice?: number | null
  genericClothingStyleId?: number | null
}

/** Every sellable product, with its clothing details when it has them. */
export interface ClothingItem extends Partial<ClothingDetails> {
  genericProductId: number
  productName: string
  sku?: string | null
  barcode?: string | null
  categoryName?: string | null
  baseUnit: string
  sellingPrice: number
  costPrice: number
  currentStock: number
  minimumStockAlert: number
  trackInventory: boolean
  isActive: boolean
  canSell: boolean
  imageUrl?: string | null
  isClothing: boolean
  isBale: boolean
  styleName?: string | null
}

export interface StyleVariant {
  genericProductId?: number | null
  productName?: string
  size?: string | null
  colour?: string | null
  sku?: string | null
  barcode?: string | null
  sellingPrice: number
  costPrice: number
  minimumPrice?: number | null
  currentStock?: number
  /** New variants only. */
  openingStock?: number
  minimumStockAlert?: number
  isActive?: boolean
}

export interface ClothingStyle {
  genericClothingStyleId: number
  styleName: string
  department: ClothingDepartment
  subtype?: string | null
  demographic?: ClothingDemographic | null
  grade: ClothingGrade
  acquisitionMode: ClothingAcquisition
  sizeScale?: string | null
  brand?: string | null
  genericProductCategoryId?: number | null
  notes?: string | null
  variants: StyleVariant[]
}

export interface ClothingStyleInput {
  styleName: string
  department: ClothingDepartment
  subtype?: string | null
  demographic?: ClothingDemographic | null
  grade: ClothingGrade
  acquisitionMode: ClothingAcquisition
  sizeScale?: string | null
  brand?: string | null
  genericProductCategoryId?: number | null
  notes?: string | null
  /** Stock unit for new variants: "pair" for footwear, else "piece". */
  unit?: string | null
  variants: StyleVariant[]
}

export interface BalePiece {
  genericProductId: number
  productName: string
  size?: string | null
  colour?: string | null
  grade?: ClothingGrade | null
  quantity: number
  unitCost: number
  sellingPrice: number
  quantityLeft: number
  quantityGone: number
}

export interface Bale {
  genericClothingBaleId: number
  baleCode: string
  baleProductId: number
  baleProductName?: string | null
  genericPurchaseId?: number | null
  invoiceNumber?: string | null
  grade: ClothingGrade
  department?: ClothingDepartment | null
  subtype?: string | null
  weightKg?: number | null
  baleCost: number
  piecesGood: number
  piecesReject: number
  allocation: BaleAllocation
  openedDate: string
  status: "Opened" | "Reversed"
  notes?: string | null
  createdBy?: string | null
  piecesGone: number
  piecesLeft: number
  /** Estimated: pieces gone x the price each item actually sold for (else its selling price). */
  recovered: number
  /** Pieces still in stock x their selling price. */
  leftValue: number
  pieces: BalePiece[]
}

export interface WaitingBale {
  genericProductId: number
  productName: string
  baseUnit: string
  currentStock: number
  costPrice: number
  lastUnitCost?: number | null
  lastPurchaseId?: number | null
  lastInvoiceNumber?: string | null
  grade?: ClothingGrade | null
  department?: ClothingDepartment | null
  subtype?: string | null
}

export interface BaleOpenInput {
  baleProductId: number
  baleCode?: string | null
  genericPurchaseId?: number | null
  baleCost?: number | null
  weightKg?: number | null
  grade: ClothingGrade
  department?: ClothingDepartment | null
  subtype?: string | null
  allocation: BaleAllocation
  openedDate?: string | null
  rejects?: number | null
  notes?: string | null
  pieces: { genericProductId: number; quantity: number; sellingPrice?: number | null }[]
}

export interface ClothingReportRow {
  genericProductId: number
  productName: string
  styleName?: string | null
  department?: ClothingDepartment | null
  subtype?: string | null
  demographic?: ClothingDemographic | null
  grade?: ClothingGrade | null
  acquisitionMode?: ClothingAcquisition | null
  size?: string | null
  colour?: string | null
  baseUnit: string
  qtySold: number
  revenue: number
  cost: number
  profit: number
  lastSoldAt?: string | null
  lastInAt?: string | null
  currentStock: number
  minimumStockAlert: number
  stockValue: number
  sellingPrice: number
}

// ---------------------------------------------------------------------------

function base(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("Missing farmId in user context.")
  return `/generic-company/${encodeURIComponent(farmId)}/clothing`
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const endpoint = `${base()}${path}`
  const { farmId } = getUserContext()
  const r = await fetch(buildApiUrl(endpoint), {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }),
  })
  if (!r.ok) {
    const text = await r.text().catch(() => "")
    throw new Error(explainHttpError(method, endpoint, r.status, text))
  }
  const txt = r.status === 204 ? "" : await r.text()
  return (txt ? JSON.parse(txt) : null) as T
}

const qs = (o: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined && v !== "") p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ""
}

export const getClothingSettings = () => send<ClothingSettings>("GET", "/settings")
export const saveClothingSettings = (s: Omit<ClothingSettings, "saved">) => send<void>("PUT", "/settings", s)

export const getClothingItems = () => send<ClothingItem[]>("GET", "/items")
export const saveClothingDetails = (productId: number, d: ClothingDetails) => send<void>("PUT", `/items/${productId}`, d)

export const getClothingStyles = () => send<ClothingStyle[]>("GET", "/styles")
export const createClothingStyle = (s: ClothingStyleInput) =>
  send<{ genericClothingStyleId: number }>("POST", "/styles", s)
export const updateClothingStyle = (id: number, s: ClothingStyleInput) =>
  send<{ genericClothingStyleId: number }>("PUT", `/styles/${id}`, s)
export const deleteClothingStyle = (id: number) => send<void>("DELETE", `/styles/${id}`)

export const getBales = () => send<{ bales: Bale[]; waiting: WaitingBale[] }>("GET", "/bales")
export const openBale = (input: BaleOpenInput) => send<{ genericClothingBaleId: number }>("POST", "/bales/open", input)
export const reverseBale = (id: number) => send<void>("POST", `/bales/${id}/reverse`, {})

export const getClothingReport = (from: string, to: string) =>
  send<ClothingReportRow[]>("GET", `/report${qs({ from, to })}`)

export interface ClothingDashboard {
  totalStyles: number; totalItems: number; totalStock: number
  stockValue: number; openBales: number; balesRecovered: number
  balesCost: number; lowStockCount: number
}
export const getClothingDashboard = () => send<ClothingDashboard>("GET", "/dashboard")
