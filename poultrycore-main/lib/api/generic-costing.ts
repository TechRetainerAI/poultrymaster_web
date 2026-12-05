// Generic inventory costing (migration 555, Phase 1): cost layers, what used
// them, the company / product costing method and the stock-vs-layers
// reconciliation. api/generic-company/costing, IAM generic.inventory-costing.
// Costing never changes the P&L in Phase 1; it records where each stock-out's
// cost came from.
import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

export type CostingMethod = "FIFO" | "LIFO" | "HIFO"
/** 557: when an acquisition's cost reaches the P&L. */
export type RecognitionPolicy = "EXPENSE_AT_PURCHASE" | "DEFERRED"

export interface GenericCostingSettings {
  costingMethod: CostingMethod
  isConfigured: boolean
  updatedBy?: string | null
  updatedAt?: string | null
  recognitionPolicy: RecognitionPolicy
  allowPurchaseOverride: boolean
  /** The P&L applies the recognition rules from this date (null = always). */
  recognitionCutover?: string | null
}

export interface GenericProductCostingMethod {
  genericProductId: number
  /** null = follows the company default */
  costingMethod: CostingMethod | null
  effectiveMethod: CostingMethod
  source: "Product" | "Company"
  recognitionPolicy: RecognitionPolicy | null
  effectiveRecognition: RecognitionPolicy
  recognitionSource: "Product" | "Company"
}

export interface GenericCostLayer {
  genericCostLayerId: number
  source: string | null
  sourceType: string | null
  referenceType: string | null
  referenceId: number | null
  supplierName: string | null
  acquisitionDate: string
  originalQuantity: number
  remainingQuantity: number
  unitCost: number
  totalCost: number
  remainingCost: number
  /** Movement = the stock-in carried its own cost; ProductCostPrice / Zero = it did not (review). */
  costBasis: "Movement" | "ProductCostPrice" | "Zero" | string
  recognitionPolicy: string | null
  isBackfilled: boolean
  deferredTotalCost: number
  deferredRemainingCost: number
}

export interface GenericCostConsumption {
  genericCostAllocationId: number
  consumerMovementId: number
  movementDate: string
  movementType: string | null
  document: string | null
  /** Draw = sold/used; Retire = the source's own reversal; Provisional = left before it was costed in; Settle = a later layer covering a provisional */
  kind: "Draw" | "Retire" | "Provisional" | "Settle" | string
  genericCostLayerId: number | null
  layerSource: string | null
  quantity: number
  unitCost: number
  cost: number
  restoredQuantity: number
  restoredCost: number
  costingMethod: string | null
  deferredCost: number
  /** What this use put on the P&L, net of anything given back. */
  recognizedCost: number
  layerPolicy: string | null
}

export interface GenericCostDocumentEffect {
  genericProductId: number
  productName: string | null
  movementId: number
  movementDate: string
  movementType: string | null
  /** NewLayer | Draw | Retire | Provisional | Settle | Restore */
  effect: string
  genericCostLayerId: number | null
  layerSource: string | null
  layerPolicy: string | null
  quantity: number
  unitCost: number | null
  cost: number
  deferredCost: number
  recognizedCost: number
  costingMethod: string | null
}

export type CostDocumentType = "Purchase" | "Sale" | "GenericInternalUsage" | "Adjustment" | "GenericDelivery" | "BaleOpening"

export interface GenericCostReconciliationRow {
  genericProductId: number
  productName: string | null
  effectiveMethod: string | null
  currentStock: number
  layerQuantity: number
  provisionalOpenQuantity: number
  difference: number
  operationalValue: number
  costPriceValue: number
  openLayers: number
  uncertainLayers: number
  status: "OK" | "Review" | "Mismatch" | string
  note: string | null
}

export interface GenericCostingPolicyLogRow {
  genericCostingPolicyLogId: number
  genericProductId: number | null
  productName: string | null
  scope: "Company" | "Product" | "PurchaseLine" | string
  field?: "CostingMethod" | "Recognition" | "PurchaseOverride" | string
  oldMethod: string | null
  newMethod: string | null
  effectiveAt: string
  changedBy: string | null
  reason: string | null
}

function farm(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No active company. Pick a company first.")
  return encodeURIComponent(farmId)
}

async function jget<T>(path: string): Promise<T> {
  const res = await fetch(farmApiUrl(path), { headers: getAuthHeaders() })
  if (!res.ok) {
    if (res.status === 401) forceReauth()
    const t = await res.text().catch(() => "")
    throw new Error(explainHttpError("GET", path, res.status, t))
  }
  return (await res.json()) as T
}

async function jput(path: string, body: unknown): Promise<void> {
  const res = await fetch(farmApiUrl(path), {
    method: "PUT",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    if (res.status === 401) forceReauth()
    const t = await res.text().catch(() => "")
    throw new Error(explainHttpError("PUT", path, res.status, t))
  }
}

const base = "/generic-company/costing"

export const getCostingSettings = () => jget<GenericCostingSettings>(`${base}/settings?farmId=${farm()}`)
export const saveCostingSettings = (costingMethod: CostingMethod, reason?: string | null) =>
  jput(`${base}/settings?farmId=${farm()}`, { costingMethod, reason: reason ?? null })

export const getProductCostingMethods = () => jget<GenericProductCostingMethod[]>(`${base}/products/methods?farmId=${farm()}`)
/** costingMethod null = follow the company default. */
export const setProductCostingMethod = (productId: number, costingMethod: CostingMethod | null, reason?: string | null) =>
  jput(`${base}/products/${productId}/method?farmId=${farm()}`, { costingMethod: costingMethod ?? "DEFAULT", reason: reason ?? null })

export const getCostLayers = (productId: number) => jget<GenericCostLayer[]>(`${base}/products/${productId}/layers?farmId=${farm()}`)
export const getCostConsumption = (productId: number) =>
  jget<GenericCostConsumption[]>(`${base}/products/${productId}/consumption?farmId=${farm()}`)
export const getCostReconciliation = () => jget<GenericCostReconciliationRow[]>(`${base}/reconciliation?farmId=${farm()}`)
export const saveRecognitionSettings = (recognitionPolicy: RecognitionPolicy, allowPurchaseOverride: boolean, reason?: string | null) =>
  jput(`${base}/settings/recognition?farmId=${farm()}`, { recognitionPolicy, allowPurchaseOverride, reason: reason ?? null })
/** policy null = follow the company default. */
export const setProductRecognition = (productId: number, policy: RecognitionPolicy | null, reason?: string | null) =>
  jput(`${base}/products/${productId}/recognition?farmId=${farm()}`, { recognitionPolicy: policy ?? "DEFAULT", reason: reason ?? null })
/** A DRAFT purchase line's own policy; null = the item's setting. */
export const setPurchaseLineRecognition = (purchaseId: number, productId: number, policy: RecognitionPolicy | null) =>
  jput(`${base}/purchases/${purchaseId}/items/${productId}/recognition?farmId=${farm()}`, { recognitionPolicy: policy ?? "DEFAULT" })
export const getDocumentCostEffects = (type: CostDocumentType, id: number) =>
  jget<GenericCostDocumentEffect[]>(`${base}/documents/${type}/${id}?farmId=${farm()}`)

export const RECOGNITION_POLICIES: { value: RecognitionPolicy; label: string; description: string }[] = [
  {
    value: "EXPENSE_AT_PURCHASE", label: "Expense at purchase",
    description: "The whole purchase is a P&L expense when it is approved. Selling or using the stock later shows its cost for analysis only — it is never expensed a second time.",
  },
  {
    value: "DEFERRED", label: "Deferred — expense when sold or used",
    description: "The purchase adds to stock but is not a P&L expense yet. Its cost reaches the P&L when the stock is sold, used, lost or damaged.",
  },
]

/** The contextual line for a deferred item, by what the item is for. */
export function deferredExplanation(p: { canSell?: boolean; canUseInternally?: boolean; canUseInProduction?: boolean }): string {
  if (p.canSell) return "Your purchase will increase inventory. Its cost will affect Profit & Loss when the product is sold."
  if (p.canUseInProduction) return "Its cost will affect Profit & Loss when it is used. (Moving material cost into finished products is not available yet: production in this app does not record which materials it used.)"
  if (p.canUseInternally) return "Your purchase will increase inventory. Its cost will affect Profit & Loss when the supplies are consumed."
  return "Your purchase will increase inventory. Its cost will affect Profit & Loss when the stock is sold, used, lost or damaged."
}

/** 559: the automatic non-cash cost rows on the Expenses page (like Poultry's
 *  feed / medication consumption rows). Made by the stock system, never by hand. */
const COST_ROW_LABELS: Record<string, string> = {
  GenericSaleCost: "Automatic: cost of the stock this sale used",
  GenericDeliveryCost: "Automatic: cost of the stock this delivery used",
  GenericInternalUsageCost: "Automatic: cost of the stock used internally",
  GenericStockLossCost: "Automatic: cost of stock lost or adjusted",
  GenericStockCost: "Automatic: cost of stock used",
}
export const isCostExpenseRow = (sourceType?: string | null) => !!sourceType && sourceType in COST_ROW_LABELS
/** A readable "made by" line for an expense's source, or the raw source name. */
export function expenseSourceLabel(sourceType?: string | null): string | null {
  if (!sourceType) return null
  if (sourceType in COST_ROW_LABELS) return `${COST_ROW_LABELS[sourceType]} (non-cash; changes with the document)`
  if (sourceType === "Purchase") return "Made by a purchase (only the part expensed at purchase)"
  if (sourceType === "GenericInternalUsage") return "Made by Internal Use"
  if (sourceType === "GenericCostRecognitionAdjustment") return "Cost recognition adjustment of a purchase (non-cash; no stock, cash or supplier change)"
  if (sourceType === "GenericCostRecognitionAdjustmentReversal") return "Reversal of a cost recognition adjustment (non-cash)"
  return `Made by ${sourceType}`
}

export const getCostingPolicyLog = (productId?: number) =>
  jget<GenericCostingPolicyLogRow[]>(`${base}/policy-log?farmId=${farm()}${productId != null ? `&productId=${productId}` : ""}`)

export const COSTING_METHODS: { value: CostingMethod; label: string; description: string; standard: string }[] = [
  {
    value: "FIFO", label: "FIFO — First In, First Out",
    description: "Each sale or use is costed from the oldest stock you still have.",
    standard: "Accepted under IFRS (IAS 2) and US GAAP.",
  },
  {
    value: "LIFO", label: "LIFO — Last In, First Out",
    description: "Each sale or use is costed from the most recent stock you bought.",
    standard: "Not allowed under IFRS (IAS 2); permitted under US GAAP. Fine for internal management reporting.",
  },
  {
    value: "HIFO", label: "HIFO — Highest In, First Out",
    description: "Each sale or use is costed from the stock that cost you the most per unit.",
    standard: "Not a recognised accounting method under IFRS or US GAAP — internal management reporting only.",
  },
]

// ------------------------------------------------------------------ 565 ---
// Cost recognition adjustments: change an approved purchase's REMAINING stock
// between Expense at purchase and Deferred, without reversing the purchase.

export const isRecognitionAdjustmentRow = (sourceType?: string | null) =>
  sourceType === "GenericCostRecognitionAdjustment" || sourceType === "GenericCostRecognitionAdjustmentReversal"

export type RecognitionLineStatus =
  | "Eligible" | "NoRemaining" | "AlreadyConverted" | "ReconciliationRequired" | "Unsupported" | "PurchaseNotApproved"

export interface RecognitionPreviewLine {
  layerId: number
  productId: number
  productName: string
  unit: string | null
  originalQuantity: number
  remainingQuantity: number
  consumedQuantity: number
  totalCost: number
  remainingCost: number
  consumedCost: number
  recognizedCost: number
  deferredRemainingCost: number
  originalPolicy: RecognitionPolicy
  currentPolicy: RecognitionPolicy
  eligibleAmount: number
  status: RecognitionLineStatus
  message: string | null
  earliestDate: string
}

export interface RecognitionPreview {
  purchaseId: number
  purchaseRef: string
  purchaseDate: string
  supplierName: string | null
  status: string
  purchaseTotal: number
  originalExpenseId: number | null
  originalExpenseAmount: number | null
  today: string
  toPolicy: RecognitionPolicy
  activeAdjustments: number
  partnershipCoveredTo: string | null
  lines: RecognitionPreviewLine[]
}

export interface RecognitionAdjustmentLine {
  layerId: number
  productId: number
  productName: string
  fromPolicy: string
  toPolicy: string
  originalQuantity: number
  remainingQuantity: number
  totalCost: number
  remainingCost: number
  deferredBefore: number
  deferredAfter: number
  amount: number
}

export interface RecognitionAdjustment {
  adjustmentId: number
  reference: string
  batchId: number | null
  purchaseId: number
  purchaseRef: string
  purchaseDate?: string
  supplierName: string | null
  products?: string | null
  approach: "REMAINING" | "HISTORICAL"
  fromPolicy: string
  toPolicy: RecognitionPolicy
  effectiveDate: string
  reason: string
  /** expense impact: negative = expense reduced */
  amount: number
  deferredChange: number
  originalExpenseId: number | null
  originalExpenseAmount?: number | null
  originalExpenseDate?: string | null
  expenseId: number | null
  reversalExpenseId: number | null
  status: "Posted" | "Reversed"
  productDefaultsUpdated?: boolean
  createdBy: string | null
  createdAt: string
  reversedBy: string | null
  reversalDate: string | null
  reversalReason: string | null
  lines?: RecognitionAdjustmentLine[]
  duplicate?: boolean
}

export interface DeferredReconciliation {
  from: string
  to: string
  opening: number
  newDeferredPurchases: number
  convertedToDeferred: number
  convertedToExpense: number
  adjustmentsReversed: number
  recognised: number
  returned: number
  otherAdjustments: number
  closing: number
  currentOnLayers: number
}

async function jpost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(farmApiUrl(path), {
    method: "POST",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    if (res.status === 401) forceReauth()
    const t = await res.text().catch(() => "")
    let msg: string | null = null
    try { msg = JSON.parse(t)?.message ?? null } catch { /* not JSON */ }
    throw new Error(msg ?? explainHttpError("POST", path, res.status, t))
  }
  return (await res.json()) as T
}

const adjBase = `${base}/recognition-adjustments`

export const getRecognitionPreview = (purchaseId: number, toPolicy: RecognitionPolicy) =>
  jget<RecognitionPreview>(`${adjBase}/preview?farmId=${farm()}&purchaseId=${purchaseId}&toPolicy=${toPolicy}`)

export const postRecognitionAdjustment = (req: {
  purchaseId: number; layerIds: number[] | null; toPolicy: RecognitionPolicy; effectiveDate: string; reason: string
  requestKey: string; expectedAmount: number; updateProductDefault: boolean
}) => jpost<RecognitionAdjustment>(`${adjBase}?farmId=${farm()}`, { ...req, approach: "REMAINING" })

export const reverseRecognitionAdjustment = (adjustmentId: number, reason: string) =>
  jpost<RecognitionAdjustment>(`${adjBase}/${adjustmentId}/reverse?farmId=${farm()}`, { reason })

export const getRecognitionAdjustment = (adjustmentId: number) =>
  jget<RecognitionAdjustment>(`${adjBase}/${adjustmentId}?farmId=${farm()}`)

export const listRecognitionAdjustments = (f: { purchaseId?: number; from?: string; to?: string; productId?: number; status?: string } = {}) => {
  const q = new URLSearchParams()
  if (f.purchaseId != null) q.set("purchaseId", String(f.purchaseId))
  if (f.from) q.set("from", f.from)
  if (f.to) q.set("to", f.to)
  if (f.productId != null) q.set("productId", String(f.productId))
  if (f.status && f.status !== "All") q.set("status", f.status)
  const extra = q.toString()
  return jget<RecognitionAdjustment[]>(`${adjBase}?farmId=${farm()}${extra ? `&${extra}` : ""}`)
}

export const getDeferredReconciliation = (from: string, to: string) =>
  jget<DeferredReconciliation>(`${base}/deferred-reconciliation?farmId=${farm()}&from=${from}&to=${to}`)

export const policyShortLabel = (p?: string | null) =>
  p === "DEFERRED" ? "Deferred" : p === "EXPENSE_AT_PURCHASE" ? "Expense at purchase" : p === "MIXED" ? "Mixed" : (p ?? "")
