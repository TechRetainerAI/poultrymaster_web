// 701+: Generic Advanced Inventory Tracking — how an item's stock is identified.
//   Quantity  interchangeable stock (today's behaviour, the default)
//   Batch     stock held in identifiable batches / lots (expiry, manufacturer)
//   Serial    every physical item has its own identity (serial, VIN, IMEI…)
// api/generic-company/{farmId}/inventory-tracking. Every rule is enforced in the
// database; this module only carries requests and shapes.
import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

export type TrackingMethod = "Quantity" | "Batch" | "Serial"
export type BatchPickMethod = "FIFO" | "FEFO" | "Manual"

export interface ExtraIdentifier { key: string; label: string; unique: boolean }

export interface TrackingSettings {
  requireLotNumber: boolean
  requireMfgDate: boolean
  requireExpiry: boolean
  pickMethod: BatchPickMethod
  expiryWarnDays: number
  blockExpiredSales: boolean
  identifierKey: string
  identifierLabel: string
  identifierScope: "Product" | "Company"
  extraIdentifiers: ExtraIdentifier[]
}

export interface ProductTracking extends TrackingSettings {
  productId: number
  method: TrackingMethod
  hasStock: boolean
  hasUnits: boolean
}

export const DEFAULT_TRACKING_SETTINGS: TrackingSettings = {
  requireLotNumber: false,
  requireMfgDate: false,
  requireExpiry: false,
  pickMethod: "FEFO",
  expiryWarnDays: 30,
  blockExpiredSales: true,
  identifierKey: "serial",
  identifierLabel: "Serial number",
  identifierScope: "Product",
  extraIdentifiers: [],
}

export const TRACKING_METHODS: { value: TrackingMethod; label: string; short: string; description: string; examples: string }[] = [
  { value: "Quantity", label: "Quantity-based tracking", short: "Quantity", description: "Track interchangeable stock by quantity.", examples: "Cement, rice, spare parts, clothing." },
  { value: "Batch", label: "Batch / lot tracking", short: "Batch / Lot", description: "Track stock in identifiable groups, with batch numbers and expiry dates.", examples: "Food, beverages, medicine, harvested produce." },
  { value: "Serial", label: "Serialized tracking", short: "Serialized", description: "Identify every physical item individually.", examples: "Vehicles, phones, computers, machinery." },
]

/** Common identifier presets for serialized items. Users can type their own label. */
export const IDENTIFIER_PRESETS: { key: string; label: string; scope: "Product" | "Company" }[] = [
  { key: "serial", label: "Serial number", scope: "Product" },
  { key: "vin", label: "VIN / chassis number", scope: "Company" },
  { key: "imei", label: "IMEI", scope: "Company" },
  { key: "equipment", label: "Equipment number", scope: "Product" },
  { key: "certificate", label: "Certificate number", scope: "Product" },
  { key: "stockref", label: "Internal stock reference", scope: "Product" },
]

export const trackingLabel = (m: TrackingMethod | null | undefined) =>
  TRACKING_METHODS.find((x) => x.value === (m ?? "Quantity"))?.short ?? "Quantity"

export class TrackingError extends Error {
  code: string | null
  constructor(message: string, code: string | null) { super(message); this.code = code }
}

function farm(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No active company. Pick a company first.")
  return encodeURIComponent(farmId)
}

export async function trackingCall<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const res = await fetch(farmApiUrl(path), {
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
    throw new TrackingError(msg ?? explainHttpError(method, path, res.status, t), code)
  }
  return (await res.json()) as T
}

export const trackingBase = () => `/generic-company/${farm()}/inventory-tracking`

export interface ProductTrackingSummary { productId: number; method: TrackingMethod; settings: ProductTracking | null }

export const getAllProductTracking = () => trackingCall<ProductTrackingSummary[]>("GET", `${trackingBase()}/products`)
export const getProductTracking = (productId: number) => trackingCall<ProductTracking>("GET", `${trackingBase()}/products/${productId}`)
export const saveProductTracking = (productId: number, method: TrackingMethod, settings: Partial<TrackingSettings>, reason?: string) =>
  trackingCall<ProductTracking>("PUT", `${trackingBase()}/products/${productId}`, { method, settings, reason: reason ?? null })

// -------------------------------------------------- converting stock on hand (710)
export interface ConvertBatchLine { lotNumber?: string | null; manufacturer?: string | null; mfgDate?: string | null; expiryDate?: string | null; quantity: number }
export interface ConvertUnitLine { identifier: string; identifiers?: Record<string, string>; internalRef?: string | null; condition?: string | null }
export interface ConvertResult { quantity: number; value: number; pieces: number; pretracking?: number; unbatched?: number; historyId?: number }

export const previewConvertTracking = (productId: number, method: "Batch" | "Serial", assignments: (ConvertBatchLine | ConvertUnitLine)[]) =>
  trackingCall<ConvertResult>("POST", `${trackingBase()}/products/${productId}/convert/preview`, { method, assignments, reason: null })
export const convertTracking = (productId: number, method: "Batch" | "Serial", assignments: (ConvertBatchLine | ConvertUnitLine)[], reason: string) =>
  trackingCall<ConvertResult>("POST", `${trackingBase()}/products/${productId}/convert/approve`, { method, assignments, reason })

export interface TrackingIssue { productId: number; code: string; detail: string }
export const getTrackingCheck = () => trackingCall<TrackingIssue[]>("GET", `${trackingBase()}/check`)

// -------------------------------------------------- batches + items (704/705)
export interface InventoryBatch {
  batchId: number
  productId: number
  internalRef: string
  lotNumber: string | null
  manufacturer: string | null
  mfgDate: string | null
  expiryDate: string | null
  status: "Active" | "Blocked"
  blockReason: string | null
  qtyOnHand: number
  reserved: number
  available: number
  expired: boolean
  expiringSoon: boolean
  daysToExpiry: number | null
  isPreTracking: boolean
  receivedAt: string | null
}
export interface InventoryUnit {
  unitId: number
  productId: number
  productName: string
  identifierLabel: string
  identifier: string
  identifiers: Record<string, string>
  internalRef: string | null
  condition: string | null
  ownership: "Owned" | "NotOwned"
  physical: "InStock" | "InTransit" | "Loaded" | "Gone"
  availability: "Available" | "Reserved" | "Unavailable"
  disposition: string | null
  scope: string | null
  projectId: number | null
  receivedAt: string | null
}
export interface IdentifierHit {
  value: string; unitId: number; productId: number; productName: string
  ownership: string; physical: string; disposition: string | null; blocking: boolean
}
export interface PurchaseTrackingStatus { genericPurchaseItemId: number; genericProductId: number; method: TrackingMethod; required: number; entered: number }

export const getProductBatches = (productId: number, includeEmpty = false) =>
  trackingCall<InventoryBatch[]>("GET", `${trackingBase()}/products/${productId}/batches${includeEmpty ? "?includeEmpty=true" : ""}`)

export function searchUnits(q: {
  productId?: number | null; search?: string; available?: boolean; owned?: boolean
  scopeKind?: string | null; projectId?: number | null; page?: number; pageSize?: number
}) {
  const qs = new URLSearchParams()
  Object.entries(q).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") qs.append(k, String(v)) })
  return trackingCall<{ total: number; rows: InventoryUnit[] }>("GET", `${trackingBase()}/units?${qs}`)
}

export const checkIdentifiers = (productId: number, values: string[]) =>
  trackingCall<IdentifierHit[]>("POST", `${trackingBase()}/identifiers/check`, { productId, values })

export const getPurchaseTrackingStatus = (purchaseId: number) =>
  trackingCall<PurchaseTrackingStatus[]>("GET", `${trackingBase()}/purchases/${purchaseId}/status`)

// 707/708: batches / items named on order, vehicle-loading and internal-use lines
export type TrackingLineKind = "order" | "loading" | "internal-use" | "driver-return"
export interface TrackedLine {
  lineId: number
  productId: number
  method: TrackingMethod
  /** reserved: an order's item is held (true) / how much of an order's batch is held (number) */
  tracking: { unitId?: number; batchId?: number; quantity: number; identifier?: string; label?: string; reserved?: boolean | number }[]
}
export const getLineTracking = (kind: TrackingLineKind, parentId: number) =>
  trackingCall<TrackedLine[]>("GET", `${trackingBase()}/lines/${kind}/${parentId}`)
const LINE_PATH: Record<TrackingLineKind, string> = { order: "order-lines", loading: "loading-lines", "internal-use": "internal-use-lines", "driver-return": "return-lines" }
export const saveLineTracking = (kind: TrackingLineKind, lineId: number, tracking: unknown[]) =>
  trackingCall<unknown>("PUT", `${trackingBase()}/${LINE_PATH[kind]}/${lineId}`, { tracking })

// 709: views, traceability, block / release, costs
export interface BatchRow {
  batchId: number; productId: number; productName: string; unit: string
  internalRef: string; lotNumber: string | null; manufacturer: string | null
  mfgDate: string | null; expiryDate: string | null; status: "Active" | "Blocked"; blockReason: string | null
  qtyOnHand: number; isPreTracking: boolean; expired: boolean; expiringSoon: boolean; daysToExpiry: number | null
}
export interface TrackedMovement {
  movementId: number; date: string; type: string; quantity: number; reference: string
  referenceType: string | null; referenceId: number | null
}
export interface BatchDetail extends BatchRow {
  blockedBy: string | null; blockedAt: string | null; notes: string | null; createdAt: string; qtyReceived: number
  events: { action: string; reason: string | null; by: string | null; at: string }[]
  movements: TrackedMovement[]
  customers: { customerId: number | null; customerName: string | null; quantity: number; lastDate: string; sales: { saleId: number; receiptNumber: string | null }[] }[]
}
export interface UnitDetail {
  unitId: number; productId: number; productName: string; identifierLabel: string; identifier: string
  internalRef: string | null; condition: string | null; notes: string | null
  ownership: string; physical: string; availability: string; disposition: string | null; unavailableReason: string | null
  acquisitionCount: number; createdAt: string; scope: string | null; reservedFor: { orderId: number } | null
  identifiers: { key: string; label: string; value: string; primary: boolean }[]
  movements: TrackedMovement[]
  sales: { saleId: number; receiptNumber: string | null; date: string; customerName: string | null; status: string }[]
  corrections: { oldvalue: string; newvalue: string; reason: string; changedby: string; changedat: string }[]
}
export interface TrackedCosts {
  layers: { layerId: number; source: string; label: string; date: string; quantity: number; remaining: number
            unitCost: number; totalCost: number; remainingCost: number; costSource: string | null; deferredRemaining: number }[]
  onHandValue: number
  sales: { saleId: number; receiptNumber: string | null; date: string; quantity: number; revenue: number; cost: number; profit: number }[]
  revenue: number; costOfSales: number; profit: number
}
export type BatchView = "all" | "expiring" | "expired" | "blocked"
export function getAllBatches(q: { view?: BatchView; search?: string; productId?: number | null; includeEmpty?: boolean }) {
  const qs = new URLSearchParams()
  Object.entries(q).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") qs.append(k, String(v)) })
  return trackingCall<BatchRow[]>("GET", `${trackingBase()}/batches?${qs}`)
}
export const getBatchDetail = (batchId: number) => trackingCall<BatchDetail>("GET", `${trackingBase()}/batches/${batchId}`)
export const setBatchStatus = (batchId: number, action: "Block" | "Release", reason?: string) =>
  trackingCall<BatchDetail>("POST", `${trackingBase()}/batches/${batchId}/status/approve`, { action, reason: reason ?? null })
export const getUnitDetail = (unitId: number) => trackingCall<UnitDetail>("GET", `${trackingBase()}/units/${unitId}`)
/** null when the user may not see inventory costs */
export async function getTrackedCosts(kind: "unit" | "batch", id: number): Promise<TrackedCosts | null> {
  try { return await trackingCall<TrackedCosts>("GET", `${trackingBase()}/costs/${kind === "unit" ? "units" : "batches"}/${id}`) }
  catch { return null }
}

// 710: bulk opening inventory (all rows or none)
export interface OpeningImportRow {
  row: number; productId?: number; sku?: string; product?: string; quantity?: number; unitCost?: number; costSource?: string
  lotNumber?: string; manufacturer?: string; mfgDate?: string; expiryDate?: string
  identifier?: string; condition?: string; cost?: number; date?: string; notes?: string
}
export interface OpeningImportResult {
  preview: boolean; ok: boolean; posted: boolean; value: number
  errors: { row: number; rows?: string; productName?: string; message: string }[]
  items: { productId: number; productName: string; method: TrackingMethod; quantity: number; rows: number; value: number; reference: string | null }[]
}
export const openingImport = (rows: OpeningImportRow[], preview: boolean) =>
  trackingCall<OpeningImportResult>("POST", `${trackingBase()}/opening-import`, { rows, preview })

// 711: correct a mistyped identifier (same item; the change is kept in its history)
export const correctIdentifier = (unitId: number, key: string | null, newValue: string, reason: string) =>
  trackingCall<UnitDetail>("POST", `${trackingBase()}/units/${unitId}/identifier/approve`, { key, newValue, reason })

// ─── 714: return chosen goods to the supplier ───────────────────────────────────
export interface ReturnableBatch { batchId: number; label: string; expiryDate?: string | null; status: string; available: number }
export interface ReturnableUnit { unitId: number; label: string; reserved: boolean }
export interface ReturnableLine {
  itemId: number; productId: number; name: string; unit: string; method: TrackingMethod
  quantity: number; returned: number; available: number; unitAmount: number; unitTax: number
  batches?: ReturnableBatch[] | null; units?: ReturnableUnit[] | null
}
export interface ReturnSummary { returnId: number; number: string; date: string; amount: number; status: "Posted" | "Reversed" }
export interface Returnable {
  purchaseId: number; invoiceNumber?: string | null; supplierId?: number | null; supplierName?: string | null
  status: string; owed: number; cashAccountId?: number | null; canReturn: boolean
  returns: ReturnSummary[]; lines: ReturnableLine[]
}
export interface SupplierReturnLineInput { itemId: number; quantity: number; tracking?: ({ batchId: number; quantity: number } | { unitId: number })[] }
export interface SupplierReturnInput {
  reason: string; handling: "KeepAsCredit" | "Refund"; cashAccountId?: number | null; requestKey?: string
  lines: SupplierReturnLineInput[]
}
export interface SupplierReturnPreview {
  preview: true; amount: number; tax: number; balanceReduced: number; credit: number; refund: number; cashAccountId?: number | null
  lines: { itemId: number; name: string; quantity: number; amount: number; tax: number }[]
}
export interface SupplierReturn {
  returnId: number; number: string; purchaseId: number; invoiceNumber?: string | null; supplierName?: string | null
  date: string; reason: string; handling: "KeepAsCredit" | "Refund"; amount: number; tax: number
  balanceReduced: number; credit: number; refund: number; status: "Posted" | "Reversed"
  createdBy?: string | null; reversedBy?: string | null; reversedAt?: string | null; reversalReason?: string | null
  lines: { itemId: number; name: string; quantity: number; amount: number; tax: number;
           tracking?: { kind: "batch" | "unit"; label: string; quantity: number; expiryDate?: string | null }[] | null }[]
}

export const getReturnable = (purchaseId: number) =>
  trackingCall<Returnable>("GET", `${trackingBase()}/supplier-returns/purchases/${purchaseId}/returnable`)
export const previewSupplierReturn = (purchaseId: number, input: SupplierReturnInput) =>
  trackingCall<SupplierReturnPreview>("POST", `${trackingBase()}/supplier-returns/purchases/${purchaseId}/preview`, input)
export const postSupplierReturn = (purchaseId: number, input: SupplierReturnInput) =>
  trackingCall<SupplierReturn>("POST", `${trackingBase()}/supplier-returns/purchases/${purchaseId}/approve`, input)
export const listSupplierReturns = (q: { purchaseId?: number; supplierId?: number; from?: string; to?: string } = {}) => {
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, String(v)])).toString()
  return trackingCall<SupplierReturn[]>("GET", `${trackingBase()}/supplier-returns${qs ? `?${qs}` : ""}`)
}
export const reverseSupplierReturn = (returnId: number, reason: string) =>
  trackingCall<SupplierReturn>("POST", `${trackingBase()}/supplier-returns/${returnId}/reverse/approve`, { reason })

// 715: what is still on a delivery vehicle (to say which items / batches came back)
export interface OnVehicleRow { unitId?: number; batchId?: number; label: string; quantity: number }
export const getOnVehicle = (loadingId: number, productId: number) =>
  trackingCall<OnVehicleRow[]>("GET", `${trackingBase()}/deliveries/${loadingId}/on-vehicle/${productId}`)
