import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"
import type {
  CostRecognitionMethod, CostRecognitionOverride,
  CostRecognitionSource, CostRecognitionGroup,
} from "@/lib/poultry/cost-recognition"

// Poultry inventory + raw materials API wrappers (mirror lib/api/water.ts).
// Additive: new module; existing poultry API wrappers untouched. Calls hit
// /Poultry/* on the Farm API via the same-origin proxy.

// ----- Types -----
// Which purchase batch gets drawn from first when an item is consumed.
export type RawMaterialUsageMethod = "FIFO" | "LIFO" | "HIFO" | "FEFO"

export interface PoultryRawMaterialItem {
  poultryRawMaterialItemId: number
  farmId: string
  itemName: string
  category: string
  unitOfMeasure?: string | null
  /** How the item is BOUGHT (e.g. "bag"); production/stock uses unitOfMeasure. */
  purchaseUnitOfMeasure?: string | null
  minimumStockAlert: number
  currentQuantity: number
  isActive: boolean
  isLowStock?: boolean
  notes?: string | null
  usageMethod: RawMaterialUsageMethod

  // ---- cost recognition (migrations 261-263) --------------------------------
  /** This item's own choice, or null/absent to follow the farm default. */
  costRecognitionOverride?: CostRecognitionOverride
  /** Resolved by the server. Read-only: writing it has no effect. */
  effectiveCostRecognitionMethod?: CostRecognitionMethod
  /** FarmDefault | ItemOverride. Read-only. */
  costRecognitionSource?: CostRecognitionSource
  /** Which farm setting this item's category listens to, if any. Read-only. */
  costRecognitionCategoryGroup?: CostRecognitionGroup
  /** One of the seeded default feeds / ingredients (migration 388). Read-only. */
  isDefault?: boolean

  createdAt: string
  updatedAt?: string | null
}

export interface PoultryRawMaterialItemInput {
  itemName: string
  category: string
  unitOfMeasure?: string | null
  purchaseUnitOfMeasure?: string | null
  minimumStockAlert?: number
  isActive?: boolean
  notes?: string | null
  usageMethod?: RawMaterialUsageMethod

  /** null means "follow the farm default"; it is a value, not an omission. */
  costRecognitionOverride?: CostRecognitionOverride
  /**
   * Whether this write means to set the override at all. Because null is a
   * real value, the server cannot tell "clear it" from "leave it alone" without
   * being told. Omitted or false leaves an existing override untouched, so
   * renaming an item or changing its category can never silently clear it.
   */
  setCostRecognitionOverride?: boolean
}

export interface PoultryRawMaterialPurchase {
  poultryRawMaterialPurchaseId: number
  farmId: string
  poultryRawMaterialItemId: number
  itemName?: string | null
  category?: string | null
  unitOfMeasure?: string | null
  supplierName?: string | null
  supplierId?: number | null
  purchaseDate: string
  quantity: number
  unitCost: number
  totalCost: number
  /** How much of this batch hasn't been consumed yet (drives FIFO/LIFO/HIFO draws). */
  remainingQuantity: number
  productionUnit?: string | null
  productionUnitsPerPurchaseUnit?: number | null
  productionQuantity?: number | null
  productionUnitCost?: number | null
  paymentMethod?: string | null
  poultryCashAccountId?: number | null
  amountPaid: number
  balance: number
  receiptUrl?: string | null
  notes?: string | null
  /** Set when the feed-production posting engine created this lot, not "Record Purchase". */
  sourceFeedProductionBatchId?: number | null
  feedProductionBatchNumber?: string | null
  /** "Produced" — the feed a batch made; "Purchased" — an ingredient it bought. */
  feedProductionRole?: "Produced" | "Purchased" | null

  // ----- cost recognition (migrations 261-268), all read-only ----------------

  /**
   * The method snapshot taken when this lot was created — NOT today's farm
   * setting. Changing the farm default never restates a lot already expensed.
   */
  costRecognitionMethod?: string | null
  /** What this lot owed the P&L when it opened. 0 on an expense-at-purchase lot. */
  deferredTotalCost?: number
  /** What it still owes; falls pro rata as the stock is drawn. */
  deferredRemainingCost?: number
  /** Per PRODUCTION unit, so it is comparable with productionUnitCost. Null on an empty lot. */
  deferredUnitCost?: number | null
  /** "Expensed at purchase" | "Deferred - not yet expensed" | "Deferred - fully expensed" | "Reversed". */
  costRecognitionStatus?: string | null

  // ----- purchase receipts (migration 345), read-only -------------------------
  /** The receipt that created this lot was reversed: kept for history, owes nothing, holds no stock. */
  isReversed?: boolean
  reversedAt?: string | null
  /** Received through Receive Purchase: change it through the receipt, not here. */
  poultryPurchaseReceiptId?: number | null
  receiptNumber?: string | null

  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface PoultryRawMaterialPurchaseInput {
  poultryRawMaterialItemId: number
  supplierName?: string | null
  supplierId?: number | null
  purchaseDate?: string
  quantity: number
  unitCost: number
  totalCost?: number
  productionUnit?: string | null
  productionUnitsPerPurchaseUnit?: number | null
  paymentMethod?: string | null
  poultryCashAccountId?: number | null
  amountPaid?: number
  receiptUrl?: string | null
  notes?: string | null
}

export interface PoultryRawMaterialUsage {
  poultryRawMaterialUsageId: number
  farmId: string
  poultryRawMaterialItemId: number
  itemName?: string | null
  unitOfMeasure?: string | null
  poultryProductionBatchId?: number | null
  usedDate: string
  quantityUsed: number
  expectedQuantityUsed?: number | null
  variance: number
  varianceReason?: string | null
  notes?: string | null
  /** Set when a feed production batch consumed this stock. */
  poultryFeedProductionBatchId?: number | null
  feedProductionBatchNumber?: string | null
  /** The finished feed that batch produced. */
  feedProductionFeedName?: string | null
  /** The production record this draw belongs to, when it came from one. */
  productionRecordId?: number | null
  /** Reversed draws are kept, not deleted (append-only ledger). */
  isReversed?: boolean
  reversedAt?: string | null

  // ----- cost recognition (migration 268), all read-only ---------------------

  /**
   * What the stock drawn was worth. ALWAYS populated — this is what "what did
   * that feed cost me" means, and what cost-per-bird is built on.
   */
  operationalCost?: number
  /**
   * Only the part that reached the P&L at THIS consumption. Zero on stock
   * already expensed at purchase, which does not mean the feed was free.
   */
  recognizedCost?: number
  /** How many purchase lots this single draw crossed. */
  costLayerCount?: number
  /** "Expensed at consumption" | "Already expensed at purchase" | "Reversed" | "No cost layers". */
  costRecognitionStatus?: string | null

  createdAt: string
}

// ----- Helpers -----
function activeFarmId(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No active company. Pick a company first.")
  return farmId
}
function activeUserId(): string | null {
  const { userId } = getUserContext()
  return userId || null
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

async function jsend<T>(path: string, method: "POST" | "PUT" | "DELETE", body?: any): Promise<T> {
  const init: RequestInit = { method, headers: getAuthHeaders() }
  if (body !== undefined) init.body = JSON.stringify(body)
  const res = await fetch(farmApiUrl(path), init)
  if (!res.ok) {
    if (res.status === 401) forceReauth()
    const t = await res.text().catch(() => "")
    throw new Error(explainHttpError(method, path, res.status, t))
  }
  if (res.status === 204) return undefined as unknown as T
  const text = await res.text()
  return text ? (JSON.parse(text) as T) : (undefined as unknown as T)
}

// ----- Raw material items -----
// =============================================================================
// Financial settings: cost recognition (migrations 261-263)
//
// Two independent choices -- feed and medication -- plus an optional
// forward-dated activation. The server refuses a date in the past, because
// backdating would claim to change how past purchases were treated while their
// snapshots say otherwise.
// =============================================================================

export interface PoultryFinancialSettings {
  farmId: string
  feedCostRecognitionMethod: CostRecognitionMethod
  medicationCostRecognitionMethod: CostRecognitionMethod
  /** Forward-dated activation. Null means in force now. */
  effectiveFromDate?: string | null
  /**
   * False when the farm has never chosen. The page says so rather than showing
   * a default as though it were a decision somebody made.
   */
  isConfigured: boolean
  createdBy?: string | null
  createdAt?: string | null
  updatedBy?: string | null
  updatedAt?: string | null
  /** Only on the PUT response, so a change can be audited from one round trip. */
  previousFeedMethod?: CostRecognitionMethod | null
  previousMedicationMethod?: CostRecognitionMethod | null
}

export const getPoultryFinancialSettings = () =>
  jget<PoultryFinancialSettings>(
    `/Poultry/financial-settings/cost-recognition?farmId=${encodeURIComponent(activeFarmId())}`)

/**
 * Both methods go together because the page presents them together: sending one
 * without the other would make "unchanged" and "reset to default"
 * indistinguishable.
 */
export const updatePoultryFinancialSettings = (input: {
  feedCostRecognitionMethod: CostRecognitionMethod
  medicationCostRecognitionMethod: CostRecognitionMethod
  effectiveFromDate?: string | null
}) =>
  jsend<PoultryFinancialSettings>(
    `/Poultry/financial-settings/cost-recognition?farmId=${encodeURIComponent(activeFarmId())}`,
    "PUT",
    { ...input, farmId: activeFarmId(), updatedBy: activeUserId() })

export const listPoultryRawMaterialItems = () =>
  jget<PoultryRawMaterialItem[]>(`/Poultry/raw-material-items?farmId=${encodeURIComponent(activeFarmId())}`)

export const createPoultryRawMaterialItem = (input: PoultryRawMaterialItemInput) =>
  jsend<PoultryRawMaterialItem>(`/Poultry/raw-material-items`, "POST", { ...input, farmId: activeFarmId() })

export const updatePoultryRawMaterialItem = (id: number, input: PoultryRawMaterialItemInput) =>
  jsend<void>(`/Poultry/raw-material-items/${id}`, "PUT", { ...input, poultryRawMaterialItemId: id, farmId: activeFarmId() })

export const deletePoultryRawMaterialItem = (id: number) =>
  jsend<void>(`/Poultry/raw-material-items/${id}?farmId=${encodeURIComponent(activeFarmId())}`, "DELETE")

// ----- Raw material purchases -----
export const listPoultryRawMaterialPurchases = (opts?: { fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryRawMaterialPurchase[]>(`/Poultry/raw-material-purchases?${qs.toString()}`)
}

export const createPoultryRawMaterialPurchase = (input: PoultryRawMaterialPurchaseInput) =>
  jsend<{ poultryRawMaterialPurchaseId: number }>(`/Poultry/raw-material-purchases`, "POST", { ...input, farmId: activeFarmId(), createdBy: activeUserId() })

export const updatePoultryRawMaterialPurchase = (id: number, input: PoultryRawMaterialPurchaseInput) =>
  jsend<void>(`/Poultry/raw-material-purchases/${id}`, "PUT", { ...input, poultryRawMaterialPurchaseId: id, farmId: activeFarmId() })

export const deletePoultryRawMaterialPurchase = (id: number) =>
  jsend<void>(`/Poultry/raw-material-purchases/${id}?farmId=${encodeURIComponent(activeFarmId())}`, "DELETE")

/** 418. Reverse a purchase: it stays in the list marked Reversed; its stock,
 *  payments, up-front cash and expense are taken back. Purchases can't be deleted. */
export const reversePoultryRawMaterialPurchase = (id: number, reason: string) =>
  jsend<void>(`/Poultry/raw-material-purchases/${id}/reverse`, "POST", {
    farmId: activeFarmId(),
    reason,
    reversedBy: activeUserId(),
  })

export const payPoultryRawMaterialPurchaseBalance = (
  id: number,
  input: { amount: number; paymentMethod?: string; paymentDate?: string },
) =>
  jsend<{ balance: number }>(`/Poultry/raw-material-purchases/${id}/pay-balance`, "POST", {
    farmId: activeFarmId(),
    amount: input.amount,
    paymentMethod: input.paymentMethod ?? "Cash",
    paymentDate: input.paymentDate || null,
    createdBy: activeUserId(),
  })

// ----- Usage history -----
export const listPoultryRawMaterialUsageHistory = (opts?: { itemId?: number; fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.itemId) qs.append("itemId", String(opts.itemId))
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryRawMaterialUsage[]>(`/Poultry/raw-material-usage/history?${qs.toString()}`)
}

// ----- Inventory valuation (migrations 267/268) -----
//
// TWO values, never one. Operational value is what the stock cost; deferred
// value is only the part still waiting to reach Profit & Loss, and it is zero
// for stock bought under expense-at-purchase however much that stock is worth.
// Showing the second alone would report a farm's whole store as worthless.

export interface PoultryInventoryValuationItem {
  poultryRawMaterialItemId: number
  itemName?: string | null
  category?: string | null
  unitOfMeasure?: string | null
  usageMethod?: string | null
  effectiveMethod?: string | null
  costRecognitionSource?: string | null
  physicalQuantity: number
  costLayerQuantity: number
  /** Stock that left without drawing a lot. Reported, never silently repaired. */
  quantityDrift: number
  operationalValue: number
  deferredValue: number
  openLots: number
  deferredLots: number
}

export interface PoultryInventoryValuationSummary {
  itemsWithStock: number
  operationalValue: number
  deferredValue: number
  itemsDeferring: number
  openLots: number
  deferredLots: number
  itemsWithDrift: number
  /** Zero on a healthy farm — the audit is silent when it has nothing to say. */
  auditFindings: number
}

export interface PoultryCostLayerAuditRow {
  finding?: string | null
  /** Corrupt (numbers contradict themselves) | Stranded (money can't reach the P&L) | Drift. */
  severity?: string | null
  itemId?: number | null
  itemName?: string | null
  purchaseId?: number | null
  amount?: number | null
  detail?: string | null
}

export interface PoultryInventoryValuation {
  summary: PoultryInventoryValuationSummary
  items: PoultryInventoryValuationItem[]
  /** Empty on a healthy farm. */
  auditFindings: PoultryCostLayerAuditRow[]
}

export const getPoultryInventoryValuation = () =>
  jget<PoultryInventoryValuation>(`/Poultry/inventory-valuation?farmId=${encodeURIComponent(activeFarmId())}`)

// ----- Manual adjustments (increase/decrease a raw material / supply directly) -----
export interface PoultryRawMaterialAdjustment {
  poultryRawMaterialAdjustmentId: number
  farmId: string
  poultryRawMaterialItemId: number
  itemName?: string | null
  category?: string | null
  unitOfMeasure?: string | null
  adjustedDate: string
  quantity: number            // signed: + increase, - decrease
  unitCost?: number | null
  movementType?: string | null
  note?: string | null
  createdBy?: string | null
  createdAt: string
}

export const listPoultryRawMaterialAdjustments = (opts?: { fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryRawMaterialAdjustment[]>(`/Poultry/raw-material-adjustments?${qs.toString()}`)
}

// quantity is a SIGNED delta (positive increases stock, negative decreases it).
export const adjustPoultryRawMaterialItem = (
  itemId: number,
  input: { quantity: number; unitCost?: number | null; movementType?: string; note?: string | null },
) =>
  jsend<{ currentQuantity: number }>(`/Poultry/raw-material-items/${itemId}/adjust`, "POST", {
    ...input, farmId: activeFarmId(), createdBy: activeUserId(),
  })

// Recompute raw-material CurrentQuantity from purchases, usage and adjustments.
// Omit itemId to recalculate every raw material / supply for the active company.
export interface PoultryRawMaterialRecalcRow {
  poultryRawMaterialItemId: number
  itemName?: string | null
  category?: string | null
  unitOfMeasure?: string | null
  oldQuantity: number
  newQuantity: number
  delta: number
}

export const recalculatePoultryRawMaterialStock = (itemId?: number) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (itemId) qs.append("itemId", String(itemId))
  // Send an empty body so a Content-Length is always set — a bodyless POST can
  // 411 (Length Required) when relayed through the same-origin proxy's fetch.
  return jsend<PoultryRawMaterialRecalcRow[]>(`/Poultry/raw-material-items/recalculate-stock?${qs.toString()}`, "POST", {})
}

// Finished-product stock reconciliation (Birds, Eggs, …) — in/out breakdown
// re-derived from the transaction ledger. Read-only.
export interface ProductReconcileRow {
  productId: number
  name?: string | null
  stockIn: number
  stockOut: number
  currentStock: number
}
export const reconcilePoultryProductStock = (productId?: number) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (productId) qs.append("productId", String(productId))
  return jget<ProductReconcileRow[]>(`/Poultry/products/reconcile-stock?${qs.toString()}`)
}
// Set a finished product's stock to a physical count — writes a correcting
// Adjust transaction for (target − current). Returns the new stock.
export const setPoultryProductStock = (productId: number, targetQuantity: number, note?: string) =>
  jsend<{ currentStock: number }>(`/Poultry/products/${productId}/set-stock`, "POST", {
    farmId: activeFarmId(), targetQuantity, note: note || "Stock-take correction", createdBy: activeUserId(),
  })

// ===================== Products + Stock (slice 2) =====================
export interface PoultryProduct {
  poultryProductId: number
  farmId: string
  name: string
  sku?: string | null
  unit?: string | null
  unitPrice: number
  productType: string
  isActive: boolean
  notes?: string | null
  isRawEggProduct: boolean
  requiresRecipeSetup: boolean
  isBirdProduct?: boolean
  size?: string | null
  stockOnHand: number
  createdDate: string
  updatedDate?: string | null
}
export interface PoultryProductInput {
  name: string; sku?: string | null; unit?: string | null; unitPrice?: number; productType?: string; isActive?: boolean; notes?: string | null
  isRawEggProduct?: boolean; requiresRecipeSetup?: boolean; size?: string | null
}
export const ensureDefaultPoultryEgg = () =>
  jsend<{ poultryProductId: number }>(`/Poultry/products/ensure-default-egg?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
// Ensure both default products (Eggs + Birds) — doc 2.
export const ensurePoultryDefaults = () =>
  jsend<{ eggProductId: number; birdsProductId: number }>(`/Poultry/products/ensure-defaults?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export interface PoultryStockTransaction {
  poultryStockTransactionId: number; farmId: string; poultryProductId: number; productName?: string | null
  txnType: string; quantity: number; unitCost?: number | null; relatedId?: number | null; note?: string | null; createdDate: string
  // 373: provenance of manual movements (and the byproducts they made)
  batchId?: number | null; batchCode?: string | null; flockId?: number | null; flockName?: string | null
  effectiveDate?: string | null; reason?: string | null; manualMovementId?: number | null; manualReversal?: boolean
  /** 413: which bird pool a bird row touched. null = a legacy row (never read as "not placed"). */
  birdScope?: "Flock" | "BatchUnallocated" | null
  /** 414: when the row was posted (UTC). null = never recorded; createdDate stays the business date. */
  postedAt?: string | null
}

export const listPoultryProducts = () =>
  jget<PoultryProduct[]>(`/Poultry/products?farmId=${encodeURIComponent(activeFarmId())}`)
// Broken Eggs / Dead Birds system products (372). Idempotent; a company made
// after the 372 seed has none until its first production record posts them.
export const ensurePoultryByproducts = () =>
  jsend<void>(`/Poultry/products/ensure-byproducts?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export const createPoultryProduct = (input: PoultryProductInput) =>
  jsend<PoultryProduct>(`/Poultry/products`, "POST", { ...input, farmId: activeFarmId() })
export const updatePoultryProduct = (id: number, input: PoultryProductInput) =>
  jsend<void>(`/Poultry/products/${id}`, "PUT", { ...input, poultryProductId: id, farmId: activeFarmId() })
export const deletePoultryProduct = (id: number) =>
  jsend<void>(`/Poultry/products/${id}?farmId=${encodeURIComponent(activeFarmId())}`, "DELETE")

export const listPoultryStockTransactions = (productId?: number) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (productId) qs.append("productId", String(productId))
  return jget<PoultryStockTransaction[]>(`/Poultry/stock/transactions?${qs.toString()}`)
}
export const addPoultryStockTransaction = (input: { poultryProductId: number; txnType: string; quantity: number; unitCost?: number | null; note?: string | null }) =>
  jsend<{ poultryStockTransactionId: number }>(`/Poultry/stock/transactions`, "POST", { ...input, farmId: activeFarmId() })

// ===================== Bird adjustments (migration 359) =====================
// Birds are counted from flocks and their production records, not the stock
// ledger, so they are adjusted per flock -- or for a batch's birds not yet
// placed in any flock -- never as a bare stock movement.

/** One batch, and one of its flocks when flockId is set. */
export interface PoultryBirdAdjustmentOption {
  batchId: number
  batchCode: string
  batchName: string
  batchBirds: number
  /** Birds of the batch not placed in any flock. */
  unplacedBirds: number
  flockId: number | null
  flockName: string | null
  /** The flock's birds now. */
  liveBirds: number | null
  lastCountDate: string | null
  hasProductionRecord: boolean
  isClosed: boolean
}

export interface PoultryBirdAdjustment {
  birdAdjustmentId: number
  adjustmentDate: string
  batchId: number
  batchCode: string | null
  flockId: number | null
  flockName: string | null
  movementType: string
  quantity: number
  birdsBefore: number
  birdsAfter: number
  productionRecordId: number | null
  note: string | null
  createdBy: string | null
  createdAt: string
}

export const listPoultryBirdAdjustmentOptions = () =>
  jget<PoultryBirdAdjustmentOption[]>(`/Poultry/stock/birds/options?farmId=${encodeURIComponent(activeFarmId())}`)
export const listPoultryBirdAdjustments = () =>
  jget<PoultryBirdAdjustment[]>(`/Poultry/stock/birds/adjustments?farmId=${encodeURIComponent(activeFarmId())}`)
/** quantity is SIGNED; flockId null adjusts the batch's birds not yet placed in a flock. */
export const postPoultryBirdAdjustment = (input: { batchId: number; flockId: number | null; movementType: string; quantity: number; note?: string | null; createdBy?: string | null }) =>
  jsend<{ birdAdjustmentId: number }>(`/Poultry/stock/birds/adjustments`, "POST", { ...input, farmId: activeFarmId() })

// ===================== Manual stock movements (migration 373) =====================
// Every movement entered on the Stock page: batch -> flock, effective date and
// a reason, reversed by appending the opposite. The server checks every link.

/** The reasons the server accepts (fnpoultrymanualmovement_reasons). */
export const MANUAL_MOVEMENT_REASONS = [
  "Opening Inventory", "Opening Bird Count", "Historical Mortality", "Historical Production",
  "Stock Count Correction", "Unrecorded Breakage", "Cull", "Historical Sale / Use", "Disposal",
  "Transfer Adjustment", "Migration", "Data Correction", "Damage", "Loss", "Other",
  // 413
  "Historical Sale", "Transfer Out",
] as const
/** 413: reasons that take birds away -- never an increase (undo one by reversing it). */
export const BIRD_DECREASE_REASONS: readonly string[] = [
  "Historical Sale", "Historical Sale / Use", "Historical Mortality", "Cull", "Transfer Out", "Damage", "Loss", "Disposal",
]
export type ManualMovementReason = (typeof MANUAL_MOVEMENT_REASONS)[number]

export interface PoultryManualMovementInput {
  /** Exactly one of the two. */
  poultryProductId?: number | null
  rawMaterialItemId?: number | null
  movementType: string
  /** Positive; the movement type gives the direction. */
  quantity: number
  unitCost?: number | null
  batchId?: number | null
  /** null with a batch = the batch's birds not placed in a flock (send scope "BatchUnallocated"). */
  flockId?: number | null
  /** 413, birds only: explicit pool. Required for birds with no flock. */
  scope?: "Flock" | "BatchUnallocated" | null
  /** yyyy-MM-dd business date. */
  effectiveDate: string
  reason: string
  /** Birds + Historical Mortality only. */
  disposition?: "Keep" | "Disposed" | null
  note?: string | null
  requestKey?: string | null
  /** 395: an egg movement entered as boxes / crates / pieces (the server converts; quantity is ignored). */
  boxes?: number
  crates?: number
  pieces?: number
}

export interface PoultryManualMovementResult {
  movementId: number
  movementNo: string
  repeated: boolean
  /** 395: eggs posted, and how they were entered ("1 box + 2 crates + 5 pcs"). */
  eggs?: number
  packaging?: string
  itemBefore?: number | null
  itemAfter?: number | null
  farmLiveBirds?: number | null
}

export interface PoultryManualMovementPreview {
  isBirds: boolean
  systemRole: "BrokenEggs" | "DeadBirds" | null
  isEgg: boolean
  itemOnHand: number | null
  flockLiveBirds: number | null
  unplacedBirds: number | null
  farmLiveBirds: number
  deadBirdsOnHand: number
  brokenEggsOnHand: number
  businessDate: string
}

export interface PoultryManualMovement {
  movementId: number
  movementNo: string
  itemKind: "Product" | "Birds" | "RawMaterial"
  poultryProductId: number | null
  rawMaterialItemId: number | null
  itemName: string
  movementType: string
  /** Signed. */
  quantity: number
  unitCost: number | null
  batchId: number | null
  batchCode: string | null
  flockId: number | null
  flockName: string | null
  effectiveDate: string
  reason: string
  disposition: "Keep" | "Disposed" | null
  convertedToBroken: boolean
  note: string | null
  itemBefore: number | null
  itemAfter: number | null
  birdAdjustmentId: number | null
  rawAdjustmentId: number | null
  status: "Posted" | "Reversed"
  createdBy: string | null
  createdAt: string
  reversedAt: string | null
  reversedBy: string | null
  reversalReason: string | null
  /** 395: how an egg movement was entered, with that day's conversion (null otherwise). */
  boxes?: number | null
  crates?: number | null
  pieces?: number | null
  eggsPerCrate?: number | null
  cratesPerBox?: number | null
}

export const listPoultryManualMovements = () =>
  jget<PoultryManualMovement[]>(`/Poultry/stock/manual-movements?farmId=${encodeURIComponent(activeFarmId())}`)
export const previewPoultryManualMovement = (q: { productId?: number | null; rawItemId?: number | null; batchId?: number | null; flockId?: number | null }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (q.productId) qs.append("productId", String(q.productId))
  if (q.rawItemId) qs.append("rawItemId", String(q.rawItemId))
  if (q.batchId) qs.append("batchId", String(q.batchId))
  if (q.flockId) qs.append("flockId", String(q.flockId))
  return jget<PoultryManualMovementPreview>(`/Poultry/stock/manual-movements/preview?${qs.toString()}`)
}
export const postPoultryManualMovement = (input: PoultryManualMovementInput) =>
  jsend<PoultryManualMovementResult>(`/Poultry/stock/manual-movements?farmId=${encodeURIComponent(activeFarmId())}`, "POST", { ...input, farmId: activeFarmId(), createdBy: activeUserId() })
// 440: Batch bird count -- one batch's flocks set to their counted birds in one
// save; each flock's change is posted as its own Stock Count Correction movement.
export interface PoultryBatchBirdCountInput {
  batchId: number
  /** yyyy-MM-dd: the day the birds were counted. */
  effectiveDate: string
  /** currentBirds = the birds ON THE COUNT DATE the page showed, so a flock that changed since is refused. */
  lines: { flockId: number; countedBirds: number; currentBirds: number }[]
  note?: string | null
  requestKey?: string | null
}
export interface PoultryBatchBirdCountResult {
  repeated: boolean
  posted?: number
  totalBefore?: number
  totalAfter?: number
  farmLiveBirds?: number
  movements: { flockId: number; flockName?: string; before?: number; counted?: number; change: number; movementNo: string | null }[]
}
export const postPoultryBatchBirdCount = (input: PoultryBatchBirdCountInput) =>
  jsend<PoultryBatchBirdCountResult>(`/Poultry/stock/bird-count?farmId=${encodeURIComponent(activeFarmId())}`, "POST", { ...input, farmId: activeFarmId(), createdBy: activeUserId() })
/** 441: a batch's open flocks with their birds at the END of the count date, and now. */
export interface PoultryBirdCountSheetRow {
  flockId: number
  flockName: string
  startDate: string | null
  /** null = the flock had not started on the count date. */
  birdsOnDate: number | null
  birdsNow: number
  hasProductionRecord: boolean
}
export const getPoultryBirdCountSheet = (batchId: number, date: string) =>
  jget<PoultryBirdCountSheetRow[]>(`/Poultry/stock/bird-count/sheet?farmId=${encodeURIComponent(activeFarmId())}&batchId=${batchId}&date=${encodeURIComponent(date)}`)

// 374: whether Broken Eggs / Dead Birds are offered in Add Sale.
export interface PoultryByproductSettings {
  brokenEggsInSales: boolean
  deadBirdsInSales: boolean
  cutoverAt?: string | null
}
export const getPoultryByproductSettings = () =>
  jget<PoultryByproductSettings>(`/Poultry/stock/byproduct-settings?farmId=${encodeURIComponent(activeFarmId())}`)
export const setPoultryByproductSettings = (input: { brokenEggsInSales?: boolean; deadBirdsInSales?: boolean }) =>
  jsend<PoultryByproductSettings>(`/Poultry/stock/byproduct-settings`, "PUT", { ...input, farmId: activeFarmId() })

// Broken Eggs / Dead Birds trackers: on hand now, the period by flock (pooled
// entries on a row with no flock), and every movement in the period.
export type ByproductRole = "BrokenEggs" | "DeadBirds"
export type ByproductMovementCategory = "Generated" | "Sold" | "Disposed" | "InternalUse" | "ManualIn" | "ManualOut" | "Reversal"
export interface ByproductTrackerFlockRow {
  flockId: number | null
  flockName: string | null
  batchCode: string | null
  opening: number
  generated: number
  sold: number
  disposed: number
  internalUse: number
  manualIn: number
  manualOut: number
  reversals: number
  closing: number
  revenue: number
}
export interface ByproductTrackerMovement {
  txnId: number
  date: string
  category: ByproductMovementCategory | string
  txnType: string
  quantity: number
  flockId: number | null
  flockName: string | null
  batchCode: string | null
  saleId: number | null
  revenue: number
  manualMovementId: number | null
  movementNo: string | null
  note: string | null
}
export interface ByproductTracker {
  role: ByproductRole
  onHand: number
  flocks: ByproductTrackerFlockRow[]
  movements: ByproductTrackerMovement[]
}
export const getByproductTracker = (role: ByproductRole, opts: { fromDate: string; toDate: string; flockId?: number | null }) => {
  const q = new URLSearchParams({ farmId: activeFarmId(), role, fromDate: opts.fromDate, toDate: opts.toDate })
  if (opts.flockId) q.set("flockId", String(opts.flockId))
  return jget<ByproductTracker>(`/Poultry/stock/byproduct-tracker?${q.toString()}`)
}

export const reversePoultryManualMovement = (movementId: number, reason: string) =>
  jsend<{ movementId: number; movementNo: string; status: string }>(`/Poultry/stock/manual-movements/${movementId}/reverse?farmId=${encodeURIComponent(activeFarmId())}`, "POST", { farmId: activeFarmId(), reason, reversedBy: activeUserId() })

// ===================== Recipes (slice 3) =====================
export interface PoultryRecipeItem {
  poultryProductionRecipeItemId?: number
  poultryRawMaterialItemId: number
  itemName?: string | null
  unitOfMeasure?: string | null
  availableStock?: number
  latestUnitCost?: number
  quantityPerOutputUnit: number
  wasteAllowancePercent: number
  isOptional: boolean
  displayOrder: number
  notes?: string | null
}
export interface PoultryRecipe {
  poultryProductionRecipeId: number
  farmId: string
  poultryProductId: number
  recipeName?: string | null
  isActive: boolean
  notes?: string | null
  items: PoultryRecipeItem[]
}
export const getPoultryRecipe = (productId: number) =>
  jget<PoultryRecipe | null>(`/Poultry/products/${productId}/recipe?farmId=${encodeURIComponent(activeFarmId())}`)
export const upsertPoultryRecipe = (productId: number, input: { recipeName?: string | null; notes?: string | null; items: PoultryRecipeItem[] }) =>
  jsend<{ poultryProductionRecipeId: number }>(`/Poultry/products/${productId}/recipe`, "PUT", { ...input, farmId: activeFarmId() })

// ===================== Production batches (slice 4) =====================
export interface PoultryMaterialUsageInput {
  poultryRawMaterialItemId: number; quantityUsed: number; expectedQuantityUsed?: number | null; unitCost?: number | null
}
export interface PoultryProductionBatch {
  poultryProductionBatchId: number; farmId: string; batchNumber: string; productionDate: string
  poultryProductId: number; productName?: string | null; quantityProduced: number; unit?: string | null
  damagedQuantity: number; laborCost: number; otherCost: number; materialsCost: number; totalCost: number; costPerUnit: number
  status: string; notes?: string | null; approvedBy?: string | null; approvedAt?: string | null; createdAt: string
}
export interface PoultryProductionBatchInput {
  batchNumber: string; productionDate?: string; poultryProductId: number; quantityProduced: number; unit?: string | null
  damagedQuantity?: number; laborCost?: number; otherCost?: number; notes?: string | null; materialsUsed: PoultryMaterialUsageInput[]
}
export const listPoultryProductionBatches = (opts?: { status?: string; fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.status) qs.append("status", opts.status)
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryProductionBatch[]>(`/Poultry/production-batches?${qs.toString()}`)
}
export const getPoultryBatchMaterials = (id: number) =>
  jget<PoultryMaterialUsageInput[]>(`/Poultry/production-batches/${id}/materials?farmId=${encodeURIComponent(activeFarmId())}`)
export const createPoultryProductionBatch = (input: PoultryProductionBatchInput) =>
  jsend<{ poultryProductionBatchId: number }>(`/Poultry/production-batches`, "POST", { ...input, farmId: activeFarmId() })
export const updatePoultryProductionBatch = (id: number, input: PoultryProductionBatchInput) =>
  jsend<void>(`/Poultry/production-batches/${id}`, "PUT", { ...input, poultryProductionBatchId: id, farmId: activeFarmId() })
export const approvePoultryProductionBatch = (id: number) =>
  jsend<void>(`/Poultry/production-batches/${id}/approve?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export const cancelPoultryProductionBatch = (id: number) =>
  jsend<void>(`/Poultry/production-batches/${id}/cancel?farmId=${encodeURIComponent(activeFarmId())}`, "POST")

// ===================== Losses (slice 5) =====================
export interface PoultryProductionLoss {
  poultryProductionLossId: number; farmId: string; sourceType: string; sourceId?: number | null; lossDate: string
  poultryProductId?: number | null; productName?: string | null; quantityLost: number; estimatedValue?: number | null; reason?: string | null
}
export interface PoultryLossRecord {
  poultryLossRecordId: number; farmId: string; lossDate: string; lossType: string
  poultryProductId?: number | null; productName?: string | null; quantity?: number | null; estimatedValue?: number | null
  reason?: string | null; status: string; approvedBy?: string | null; notes?: string | null
}
export interface PoultryLossRecordInput {
  lossDate?: string; lossType: string; poultryProductId?: number | null; quantity?: number | null; estimatedValue?: number | null; reason?: string | null; notes?: string | null
}
export const listPoultryProductionLosses = (opts?: { fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryProductionLoss[]>(`/Poultry/production-losses?${qs.toString()}`)
}
/** 405: damaged eggs from production records, driver returns and egg sorting, read server-side. */
export const listPoultryAutoDamage = (opts?: { fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<import("@/lib/poultry/auto-loss-entries").AutoDamageApiRow[]>(`/Poultry/loss-records/auto-damage?${qs.toString()}`)
}
export const listPoultryLossRecords = (opts?: { lossType?: string; fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.lossType) qs.append("lossType", opts.lossType)
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryLossRecord[]>(`/Poultry/loss-records?${qs.toString()}`)
}
export const createPoultryLossRecord = (input: PoultryLossRecordInput) =>
  jsend<{ poultryLossRecordId: number }>(`/Poultry/loss-records`, "POST", { ...input, farmId: activeFarmId() })
export const updatePoultryLossRecord = (id: number, input: PoultryLossRecordInput) =>
  jsend<void>(`/Poultry/loss-records/${id}`, "PUT", { ...input, poultryLossRecordId: id, farmId: activeFarmId() })
export const approvePoultryLossRecord = (id: number) =>
  jsend<void>(`/Poultry/loss-records/${id}/approve?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export const unapprovePoultryLossRecord = (id: number) =>
  jsend<void>(`/Poultry/loss-records/${id}/unapprove?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export const deletePoultryLossRecord = (id: number) =>
  jsend<void>(`/Poultry/loss-records/${id}?farmId=${encodeURIComponent(activeFarmId())}`, "DELETE")

// ===================== Daily closing (slice 6) =====================
export interface PoultryDailyClosing {
  poultryDailyClosingId: number; farmId: string; closingDate: string
  quantityProduced: number; quantityDamaged: number; totalProductionCost: number; closingStock: number
  cashAtHand: number; actualCashCounted: number; cashDifference: number; managerNotes?: string | null
  status: string; rejectionReason?: string | null; submittedAt?: string | null; approvedAt?: string | null
  // Enriched live figures (migration 148)
  eggsSold?: number; eggsReturned?: number; mortality?: number; feedUsedQty?: number; medUsedQty?: number
  totalIncome?: number; totalExpenses?: number; creditSales?: number; customerCollections?: number
  cashCollected?: number; moMoCollected?: number; bankCollected?: number
  cashBalance?: number; moMoBalance?: number; bankBalance?: number
}
export const listPoultryDailyClosings = (opts?: { status?: string; fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.status) qs.append("status", opts.status)
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryDailyClosing[]>(`/Poultry/daily-closings?${qs.toString()}`)
}
export const getPoultryDailyClosing = (id: number) =>
  jget<PoultryDailyClosing>(`/Poultry/daily-closings/${id}?farmId=${encodeURIComponent(activeFarmId())}`)
export const createPoultryDailyClosing = (input: { closingDate: string; managerNotes?: string | null }) =>
  jsend<{ poultryDailyClosingId: number }>(`/Poultry/daily-closings`, "POST", { ...input, farmId: activeFarmId() })
export const submitPoultryDailyClosing = (id: number, input: { actualCashCounted: number; managerNotes?: string | null }) =>
  jsend<void>(`/Poultry/daily-closings/${id}/submit`, "POST", { ...input, farmId: activeFarmId() })
export const approvePoultryDailyClosing = (id: number) =>
  jsend<void>(`/Poultry/daily-closings/${id}/approve?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export const rejectPoultryDailyClosing = (id: number, reason: string) =>
  jsend<void>(`/Poultry/daily-closings/${id}/reject?farmId=${encodeURIComponent(activeFarmId())}&reason=${encodeURIComponent(reason)}`, "POST")
export const deletePoultryDailyClosing = (id: number) =>
  jsend<void>(`/Poultry/daily-closings/${id}?farmId=${encodeURIComponent(activeFarmId())}`, "DELETE")
// Migration 333: reopening needs a reason, which is kept in the day's history.
export const reopenPoultryDailyClosing = (id: number, reason: string) =>
  jsend<void>(`/Poultry/daily-closings/${id}/reopen?farmId=${encodeURIComponent(activeFarmId())}`, "POST", { reason })
export const recreatePoultryDailyClosing = (id: number) =>
  jsend<void>(`/Poultry/daily-closings/${id}/recreate?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export const savePoultryDailyClosingNotes = (id: number, input: { actualCashCounted?: number; managerNotes?: string | null }) =>
  jsend<void>(`/Poultry/daily-closings/${id}/notes`, "POST", { ...input, farmId: activeFarmId() })

// ===================== Closing report (doc 6) =====================
export const getPoultryClosingReport = (fromDate: string, toDate: string) =>
  jget<Record<string, any>>(`/Poultry/closing-report?farmId=${encodeURIComponent(activeFarmId())}&fromDate=${fromDate}&toDate=${toDate}`)

// ===================== Delivery (doc 9) =====================
export interface PoultryDelivery {
  poultryDeliveryId: number; farmId: string; deliveryDate: string
  driverName?: string | null; vehicleName?: string | null; route?: string | null
  poultryProductId: number; productName?: string | null
  quantityLoaded: number; unit?: string | null; unitPrice: number
  quantitySold: number; quantityReturned: number; quantityBroken: number; quantityShort: number
  cashCollected: number; creditSales: number; deliveryExpenses: number; totalSales: number; cashVariance: number
  status: string; notes?: string | null; reconciledAt?: string | null
}
export const listPoultryDeliveries = (opts?: { status?: string; fromDate?: string; toDate?: string }) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  if (opts?.status) qs.append("status", opts.status)
  if (opts?.fromDate) qs.append("fromDate", opts.fromDate)
  if (opts?.toDate) qs.append("toDate", opts.toDate)
  return jget<PoultryDelivery[]>(`/Poultry/deliveries?${qs.toString()}`)
}
export const loadPoultryDelivery = (input: { poultryProductId: number; quantityLoaded: number; unit?: string | null; unitPrice?: number; driverName?: string | null; vehicleName?: string | null; route?: string | null; deliveryDate?: string | null; notes?: string | null }) =>
  jsend<{ poultryDeliveryId: number }>(`/Poultry/deliveries/load`, "POST", { ...input, farmId: activeFarmId(), createdBy: activeUserId() })
export const reconcilePoultryDelivery = (id: number, input: { quantitySold: number; quantityReturned: number; quantityBroken?: number; quantityShort?: number; cashCollected?: number; creditSales?: number; deliveryExpenses?: number; paymentMethod?: string }) =>
  jsend<void>(`/Poultry/deliveries/${id}/reconcile`, "POST", { ...input, farmId: activeFarmId(), reconciledBy: activeUserId() })
export const reversePoultryDelivery = (id: number) =>
  jsend<void>(`/Poultry/deliveries/${id}/reverse?farmId=${encodeURIComponent(activeFarmId())}`, "POST")
export const cancelPoultryDelivery = (id: number) =>
  jsend<void>(`/Poultry/deliveries/${id}/cancel?farmId=${encodeURIComponent(activeFarmId())}`, "POST")

// ---------------------------------------------------------------------------
// Deferred inventory costs (migration 288).
//
// The read side of cost recognition: which purchases still hold cost that has
// not reached Profit & Loss, which consumptions moved it there, and how any one
// consumption's cost was worked out.
//
// Read-only by design. What has been recognised is DERIVED from the cost layers
// and their allocations -- there is no writer here, and adding one would create
// a second answer that immediately disagreed with the P&L.
// ---------------------------------------------------------------------------

/**
 * DEFERRED   cost still waiting to reach P&L. The default view.
 * RECOGNIZED lots that WERE deferred and are now fully expensed. Deliberately
 *            excludes expense-at-purchase lots: they were never deferred.
 * EXCEPTION  rows whose two independent counts disagree, or with cost stranded
 *            on a lot that has no stock left.
 * ALL        every purchase, however it was recognised.
 */
export type DeferredCostScope = "DEFERRED" | "RECOGNIZED" | "EXCEPTION" | "ALL"

export interface PoultryDeferredPurchase {
  poultryRawMaterialPurchaseId: number
  purchaseDate: string
  poultryRawMaterialItemId: number
  itemName?: string | null
  category?: string | null
  unitOfMeasure?: string | null
  productionUnit?: string | null
  supplierId?: number | null
  supplierName?: string | null

  /** All three in PRODUCTION units — the unit the stock is consumed in. */
  purchasedQuantity: number
  consumedQuantity: number
  remainingQuantity: number

  /** What the stock cost. NOT the deferred basis. */
  operationalCost: number
  /** What this lot deferred when it was created. */
  deferredTotalCost: number
  /** How much of that has reached P&L. Already net of reversals. */
  recognizedCost: number
  /** How much is still waiting. */
  deferredRemainingCost: number
  recognitionPercent: number

  /** The same figure recounted from the individual allocations. */
  allocatedRecognizedCost: number
  /** Gap between the two counts. Non-zero ⇒ Exception. */
  recognitionDrift: number

  costRecognitionMethod?: string | null
  recognitionMethodLabel?: string | null
  /** Expensed at purchase | Not yet expensed | Partly expensed | Fully expensed | Exception */
  status?: string | null
  /** Plain-language reason, set only on Exception rows. */
  exceptionReason?: string | null

  sourceFeedProductionBatchId?: number | null
  feedProductionBatchNumber?: string | null
  /** Produced by feed production rather than bought — has a batch, not a supplier. */
  isLotProduced: boolean

  recognitionEvents: number
  lastRecognitionDate?: string | null

  // ---- 289: the consumption queue -----------------------------------------
  /** FIFO | LIFO | HIFO — decides draw order, and therefore everything below. */
  costingMethod?: string | null
  /** Place in the queue for this item, 1 = drawn next. NULL when the lot has no
   *  stock left, so it is not queued at all. */
  queuePosition?: number | null
  /** Stock (production units) consumed before this lot is reached. 0 = next.
   *  This is why a deferred cost can sit still while stock is consumed. */
  quantityAheadInQueue?: number | null
}

/** One consumption that drew on a purchase lot. */
export interface PoultryDeferredRecognition {
  poultryRawMaterialUsageId: number
  usedDate: string
  sourceType?: string | null
  /** Ready-made label, built server-side so the UI never assembles one. */
  sourceLabel?: string | null
  productionRecordId?: number | null
  poultryProductionBatchId?: number | null
  productionBatchNumber?: string | null
  flockId?: number | null
  flockName?: string | null
  poultryFeedProductionBatchId?: number | null
  feedProductionBatchNumber?: string | null

  itemName?: string | null
  productionUnit?: string | null
  quantityDrawn: number
  unitCostAtDraw: number
  operationalCost: number
  /** THIS allocation's share. Zero on a lot expensed at purchase. */
  recognizedCost: number
  recognitionOutcome?: string | null

  isReversed: boolean
  reversedAt?: string | null
  expenseId?: number | null
  /** The whole record's expense, NOT this row's share. See recognizedCost. */
  expenseAmount?: number | null
  expenseStatus?: string | null
}

/** One cost layer a consumption drew from. */
export interface PoultryConsumptionCostLayer {
  poultryRawMaterialUsageId: number
  poultryRawMaterialItemId: number
  itemName?: string | null
  category?: string | null
  usedDate: string
  totalQuantityUsed: number
  productionUnit?: string | null

  poultryRawMaterialPurchaseId: number
  purchaseDate: string
  supplierName?: string | null
  sourceFeedProductionBatchId?: number | null
  feedProductionBatchNumber?: string | null

  quantityDrawn: number
  unitCostAtDraw: number
  operationalCost: number
  recognizedCost: number
  /** The LOT's snapshot, not the item's current setting. */
  lotRecognitionMethod?: string | null
  recognitionLabel?: string | null
  isReversed: boolean
}

export interface PoultryDeferredCostSummary {
  remainingDeferredCost: number
  recognizedCost: number
  deferredBasis: number
  operationalCost: number
  purchaseCount: number
  deferredPurchases: number
  fullyRecognized: number
  notRecognized: number
  exceptions: number
  exceptionDrift: number
  recognitionPercent: number
  /** 289. Lots that cannot be reached yet because older stock is in front. */
  blockedPurchases: number
  blockedCost: number
}

export interface PoultryDeferredCostResponse {
  summary: PoultryDeferredCostSummary
  purchases: PoultryDeferredPurchase[]
}

export interface DeferredCostFilters {
  scope?: DeferredCostScope
  itemId?: number
  supplierId?: number
  category?: string
  fromDate?: string
  toDate?: string
  search?: string
}

export const getPoultryDeferredCosts = (f?: DeferredCostFilters) => {
  const qs = new URLSearchParams({ farmId: activeFarmId() })
  qs.append("scope", f?.scope ?? "DEFERRED")
  if (f?.itemId != null) qs.append("itemId", String(f.itemId))
  if (f?.supplierId != null) qs.append("supplierId", String(f.supplierId))
  if (f?.category) qs.append("category", f.category)
  if (f?.fromDate) qs.append("fromDate", f.fromDate)
  if (f?.toDate) qs.append("toDate", f.toDate)
  if (f?.search) qs.append("search", f.search)
  return jget<PoultryDeferredCostResponse>(`/Poultry/deferred-inventory-costs?${qs.toString()}`)
}

/** Every usage that drew on one purchase lot. Empty ⇒ nothing has drawn yet. */
export const getPoultryDeferredCostHistory = (purchaseId: number) =>
  jget<PoultryDeferredRecognition[]>(
    `/Poultry/deferred-inventory-costs/${purchaseId}/history?farmId=${encodeURIComponent(activeFarmId())}`)

/**
 * How one production record's consumption cost was arrived at, lot by lot.
 * Keyed on the production record rather than the usage row because editing a
 * record rewrites its usage rows — the same reason migration 266 links its
 * expense that way.
 */
export const getPoultryConsumptionCostBreakdown = (productionRecordId: number) =>
  jget<PoultryConsumptionCostLayer[]>(
    `/Poultry/deferred-inventory-costs/breakdown/${productionRecordId}?farmId=${encodeURIComponent(activeFarmId())}`)
