// 721/722: product families, reusable attributes and variants (Generic only).
// A family groups products for setup and reports; each variant is an ordinary
// Generic product (its own id, stock, cost, tracking). Every rule is enforced in
// the database; this module only carries requests and shapes.
// api/generic-company/{farmId}/product-attributes | product-families | product-variants
//                              | product-search | variant-report | sales/{id}/exchange
import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

export class VariantError extends Error {
  code: string | null
  constructor(message: string, code: string | null) {
    super(message)
    this.code = code
  }
}

function farm(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No active company. Pick a company first.")
  return encodeURIComponent(farmId)
}

async function call<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const full = `generic-company/${farm()}/${path}`
  const res = await fetch(farmApiUrl(full), {
    method,
    headers: { ...getAuthHeaders(), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    if (res.status === 401) forceReauth()
    const t = await res.text().catch(() => "")
    let msg: string | null = null
    let code: string | null = null
    try { const j = JSON.parse(t); msg = j?.message ?? null; code = j?.code ?? null } catch { /* not JSON */ }
    throw new VariantError(msg ?? explainHttpError(method, full, res.status, t), code)
  }
  return (await res.json()) as T
}

const qs = (o: Record<string, string | number | boolean | null | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ""
}

// ---- shapes -------------------------------------------------------------------------
export type AttributeKind = "Text" | "Number" | "Measure" | "Color"

export interface AttributeValue {
  valueId: number
  label: string
  numValue?: number | null
  colorHex?: string | null
  sortOrder?: number
  status: "Active" | "Archived"
  usedBy?: number
}

export interface Attribute {
  attributeId: number
  name: string
  kind: AttributeKind
  unit: string | null
  /** true = it makes a separate variant (Size, Colour); false = description only (Material). */
  isVariant: boolean
  status: "Active" | "Archived"
  sortOrder?: number
  familyCount?: number
  productCount?: number
  families?: { familyId: number; name: string }[]
  values: AttributeValue[]
}

export interface VariantValue {
  attributeId: number
  attribute: string
  valueId: number
  label: string
  colorHex?: string | null
  isVariant: boolean
}

export interface TaxSetting { mode: string; profileId?: number | null; rate?: number | null }

/** Fields a variant can take from its family. */
export const INHERITABLE_FIELDS = [
  "name", "category", "description", "image", "costPrice", "sellingPrice", "reorderLevel", "unit",
  "tracking", "costing", "recognition", "salesTax", "purchaseTax", "recoverability",
] as const
export type InheritField = (typeof INHERITABLE_FIELDS)[number]

export const FIELD_LABELS: Record<InheritField, string> = {
  name: "Name", category: "Category", description: "Description", image: "Picture", costPrice: "Cost price",
  sellingPrice: "Selling price", reorderLevel: "Reorder level", unit: "Unit", tracking: "Tracking method",
  costing: "Costing method", recognition: "When cost is expensed", salesTax: "Sales tax", purchaseTax: "Purchase tax",
  recoverability: "Tax recoverability",
}

export interface Variant {
  productId: number
  name: string
  label: string
  sku: string | null
  barcode: string | null
  costPrice: number | null
  sellingPrice: number | null
  reorderLevel: number | null
  unit: string | null
  stock: number
  tracking: "Quantity" | "Batch" | "Serial"
  costing: string
  recognition: string
  categoryId: number | null
  description: string | null
  imageUrl: string | null
  isActive: boolean
  purchaseBlocked: boolean | null
  salesBlocked: boolean | null
  values: VariantValue[]
  /** Fields this variant takes from the family; the others are its own. */
  inherits: InheritField[]
  salesTax: TaxSetting | null
  purchaseTax: TaxSetting | null
  recoverability: { mode: string; percent?: number | null } | null
  hasActivity: boolean
}

export interface FamilyDefaults {
  costPrice?: number | null
  sellingPrice?: number | null
  reorderLevel?: number | null
  unit?: string | null
  tracking?: string | null
  costing?: string | null
  recognition?: string | null
  salesTax?: TaxSetting | null
  purchaseTax?: TaxSetting | null
  recoverability?: { mode: string; percent?: number | null } | null
  description?: string | null
  imageUrl?: string | null
}

export interface FamilySummary {
  familyId: number
  name: string
  brand: string | null
  description: string | null
  categoryId: number | null
  categoryName: string | null
  imageUrl: string | null
  status: "Active" | "Archived"
  defaults: FamilyDefaults
  attributes: { attributeId: number; name: string; isVariant: boolean }[]
  variantCount: number
  activeCount: number
  units: string[]
  stock: number | null
  lowStockCount: number
  outOfStockCount: number
  minPrice: number | null
  maxPrice: number | null
}

export interface FamilyHistoryRow {
  action: string
  productId: number | null
  product: string | null
  name?: string | null
  note: string | null
  at: string
  by: string | null
}

export interface Family {
  familyId: number
  name: string
  brand: string | null
  description: string | null
  categoryId: number | null
  imageUrl: string | null
  status: "Active" | "Archived"
  defaults: FamilyDefaults
  createdAt: string
  createdBy: string | null
  attributes: { attributeId: number; name: string; kind: AttributeKind; unit: string | null; isVariant: boolean; status: string; values: AttributeValue[] }[]
  variants: Variant[]
  history: FamilyHistoryRow[]
}

export interface ValuePick { attributeId: number; valueId?: number | null; label?: string | null }

export interface ComboInput {
  values: ValuePick[]
  name?: string | null
  sku?: string | null
  barcode?: string | null
  costPrice?: number | null
  sellingPrice?: number | null
  reorderLevel?: number | null
  unit?: string | null
}

export type GenerateStatus = "Ok" | "Duplicate" | "ArchivedMatch" | "SkuTaken" | "BarcodeTaken" | "Invalid"
export interface GenerateRow {
  label: string
  name: string
  sku: string | null
  barcode: string | null
  costPrice: number | null
  sellingPrice: number | null
  status: GenerateStatus
  message: string | null
  values: VariantValue[]
  existingProductId?: number | null
}
export interface GenerateResult {
  rows?: GenerateRow[]
  errors?: number
  count: number
  applied: boolean
  created?: { productId: number; name: string }[]
  repeated?: boolean
}

export interface GroupRow {
  productId: number
  name: string
  sku: string | null
  stock: number
  unit: string | null
  sellingPrice: number | null
  costPrice: number | null
  tracking: string
  label: string
  status: "Ok" | "NotFound" | "Duplicate" | "InOtherFamily" | "AlreadyHere" | "Invalid"
  message: string | null
  hasActivity: boolean
}
export interface GroupResult { rows?: GroupRow[]; errors?: number; newFamily?: boolean; applied: boolean; note?: string; familyId?: number; grouped?: number; repeated?: boolean }

export interface DefaultsChange {
  productId: number
  name: string
  field: InheritField
  current: unknown
  to: unknown
  action: "Update" | "KeepOwn" | "KeepValue" | "Blocked"
  reason: string | null
}
export interface DefaultsResult { changes: DefaultsChange[]; updates: number; keptOwn: number; blocked: number; applied: boolean; note?: string }

export interface StatusResult {
  applied: boolean
  note: string | null
  variant?: Variant
  productId?: number
  name?: string
  stock?: number
  unit?: string | null
  reserved?: number
  openOrders?: number
  drafts?: number
}

export interface SearchHit {
  productId: number
  name: string
  sku: string | null
  barcode: string | null
  familyId: number | null
  familyName: string | null
  label: string | null
  values: VariantValue[]
  unit: string | null
  stock: number
  available: number | null
  sellingPrice: number | null
  costPrice: number | null
  tracking: "Quantity" | "Batch" | "Serial"
  trackInventory: boolean
  isActive: boolean
  purchaseBlocked: boolean | null
  salesBlocked: boolean | null
  reorderLevel: number | null
  categoryId: number | null
  /** 0 exact code, 1 serial/batch, 2 name, 3 family, 4 code start, 5 attribute value */
  match: number
}

export interface VariantMapRow {
  productId: number
  familyId: number
  familyName: string
  familyStatus: string
  label: string
  values: VariantValue[]
  purchaseBlocked: boolean | null
  salesBlocked: boolean | null
}

export interface PerformanceRow {
  productId: number
  name: string
  sku: string | null
  familyId: number | null
  familyName: string | null
  label: string | null
  values: VariantValue[]
  categoryId: number | null
  category: string | null
  unit: string | null
  tracking: string
  isActive: boolean
  unitsSold: number
  unitsReturned: number
  salesCount: number
  lastSale: string | null
  revenue: number
  returns: number
  netRevenue: number
  cogs: number
  grossProfit: number
  boughtQty: number
  boughtCost: number
  additionalCosts: number
  relatedExpenses: number
  stock: number
  stockValue: number
  deferred: number
  oldestStock: string | null
  reorderLevel: number
}

export interface Exchange {
  exchangeId: number | null
  originalSaleId: number
  originalReceipt: string
  returnId: number | null
  returnReference: string | null
  newSaleId: number | null
  newReceipt: string
  date: string
  returnedValue: number
  newSaleTotal: number
  valueUsed: number
  amountPaid: number
  refunded: number
  stillOwed: number
  reason: string | null
  by: string | null
  walkIn?: boolean
  method?: "RefundAndPay" | "OffOldDebt"
  newSaleBalance?: number
  preview?: boolean
  duplicate?: boolean
}

/** 723: what one tracked sale line took out and has not had back yet. */
export interface SoldTrackingRow { unitId?: number; batchId?: number; quantity: number; identifier?: string; label?: string; expiry?: string | null }
export interface SoldTrackingLine { saleItemId: number; productId: number; method: "Batch" | "Serial"; unitFactor: number; rows: SoldTrackingRow[] }

export interface ExchangeInput {
  date?: string
  reason: string
  requestKey?: string
  returnLines: { saleItemId: number; quantity: number; condition?: string; tracking?: unknown }[]
  items: Record<string, unknown>[]
  amountPaid?: number
  paymentMethod?: string
  cashAccountId?: number | null
}

// ---- calls ---------------------------------------------------------------------------
export const genericVariantsApi = {
  attributes: () => call<Attribute[]>("GET", "product-attributes"),
  saveAttribute: (a: {
    attributeId?: number | null; name: string; kind?: AttributeKind; unit?: string | null; isVariant?: boolean; status?: string
    values?: { valueId?: number | null; label: string; colorHex?: string | null; numValue?: number | null; status?: string }[]
  }) => call<Attribute & { attributeId: number }>("POST", "product-attributes", a),

  families: (search?: string) => call<FamilySummary[]>("GET", `product-families${qs({ search })}`),
  family: (id: number) => call<Family>("GET", `product-families/${id}`),
  createFamily: (f: { name: string; brand?: string | null; description?: string | null; categoryId?: number | null; imageUrl?: string | null; attributes: number[]; defaults?: FamilyDefaults }) =>
    call<{ familyId: number }>("POST", "product-families", f),
  updateFamily: (id: number, f: { name: string; brand?: string | null; description?: string | null; categoryId?: number | null; imageUrl?: string | null; attributes: number[] }) =>
    call<{ familyId: number }>("PUT", `product-families/${id}`, f),
  setDefaults: (id: number, defaults: FamilyDefaults, preview: boolean) =>
    call<DefaultsResult>("PUT", `product-families/${id}/defaults${qs({ preview })}`, defaults),
  generate: (id: number, data: { requestKey?: string; combos: ComboInput[] }, preview: boolean) =>
    call<GenerateResult>("POST", `product-families/${id}/variants${qs({ preview })}`, data),
  group: (data: {
    requestKey?: string; familyId?: number | null
    family?: { name: string; brand?: string | null; description?: string | null; categoryId?: number | null; attributes: number[] }
    products: { productId: number; values: ValuePick[] }[]
  }, preview: boolean) => call<GroupResult>("POST", `product-families/group${qs({ preview })}`, data),
  setFamilyStatus: (id: number, status: "Active" | "Archived", variants: "Keep" | "Archive" = "Keep") =>
    call<{ familyId: number; status: string; archived?: number }>("PUT", `product-families/${id}/status`, { status, variants }),
  deleteFamily: (id: number) => call<{ deleted: boolean }>("DELETE", `product-families/${id}`),

  variantMap: () => call<VariantMapRow[]>("GET", "product-variants/map"),
  setField: (productId: number, field: InheritField, mode: "Inherit" | "Own", value?: unknown) =>
    call<Variant>("PUT", `product-variants/${productId}/field`, { field, mode, value }),
  setValues: (productId: number, values: ValuePick[]) => call<Variant>("PUT", `product-variants/${productId}/values`, values),
  setStatus: (productId: number, data: { isActive?: boolean; purchaseBlocked?: boolean; salesBlocked?: boolean }, preview: boolean) =>
    call<StatusResult>("PUT", `product-variants/${productId}/status${qs({ preview })}`, data),
  move: (productId: number, familyId: number, values: ValuePick[]) =>
    call<Variant>("PUT", `product-variants/${productId}/move`, { familyId, values }),
  ungroup: (productId: number) => call<{ productId: number }>("PUT", `product-variants/${productId}/ungroup`, {}),

  search: (q: string, opts: { for?: "Sale" | "Purchase" | "Any"; familyId?: number | null; includeInactive?: boolean; limit?: number; ids?: number[] } = {}) =>
    call<SearchHit[]>("GET", `product-search${qs({ q, for: opts.for, familyId: opts.familyId ?? undefined, includeInactive: opts.includeInactive, limit: opts.limit, ids: opts.ids?.join(",") })}`),

  performance: (from?: string, to?: string, projectId?: number | null) =>
    call<PerformanceRow[]>("GET", `variant-report${qs({ from, to, projectId: projectId ?? undefined })}`),

  exchanges: (saleId: number) => call<Exchange[]>("GET", `sales/${saleId}/exchanges`),
  soldTracking: (saleId: number) => call<SoldTrackingLine[]>("GET", `sales/${saleId}/sold-tracking`),
  exchange: (saleId: number, input: ExchangeInput, preview: boolean) =>
    call<Exchange>("POST", `sales/${saleId}/exchange${qs({ preview })}`, input),
}

/** Every combination of the chosen values (one list per variant attribute), in attribute order. */
export function combinations(lists: ValuePick[][]): ValuePick[][] {
  const used = lists.filter((l) => l.length > 0)
  if (used.length === 0) return []
  return used.reduce<ValuePick[][]>((acc, list) => acc.flatMap((c) => list.map((v) => [...c, v])), [[]])
}

/** Units in a family: totals are only summed when every variant uses the same one. */
export function sameUnit(units: (string | null | undefined)[]): string | null | false {
  const u = Array.from(new Set(units.map((x) => (x ?? "").trim().toLowerCase())))
  if (u.length === 0) return null
  if (u.length > 1) return false
  return units.find((x) => (x ?? "").trim().toLowerCase() === u[0]) ?? null
}
