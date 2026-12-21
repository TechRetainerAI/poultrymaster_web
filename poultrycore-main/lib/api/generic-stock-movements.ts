// 574: Generic Stock Movements -- manual movements (add / remove / physical
// count / opening inventory), the server-computed financial impact preview,
// exact reversal and purchase inventory usage.
// api/generic-company/{farmId}/stock-movements, IAM generic.stock.
// Every figure here comes from the database: the preview runs the real
// posting and rolls it back, so it is never recomputed in the browser.
import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

export type ManualOperation = "Add" | "Remove" | "Count" | "Opening"
export type CostSource = "Actual" | "Estimated" | "ProductDefault" | "Unknown" | "Zero"
export type RecognitionStatus = "NotRecognized" | "AlreadyRecognized" | "Unknown"
/** 587: who stock belongs to. "All" (removals only) = take it from any scope. */
export type ScopeKind = "General" | "Project" | "Unassigned"
export interface StockScope { kind: ScopeKind | "All"; projectId?: number | null }
export interface StockSplitPart { kind: "General" | "Project"; projectId?: number | null; quantity: number }
/** What one scope gained or lost in a movement. */
export interface ScopeImpact {
  scopeKind: ScopeKind
  projectId: number | null
  scope: string
  quantity: number
  acquisitionValue: number
  newlyRecognized: number
  previouslyRecognized: number
  createsExpense: boolean
}

export type RemoveReason =
  | "Damaged" | "Missing" | "Theft" | "Expired" | "CountShortage"
  | "IncorrectOpening" | "RecordingError" | "OtherCorrection"
export type AddReason = "Found" | "CountSurplus" | "OtherAddition"

export const REMOVE_REASONS: { value: RemoveReason; label: string; hint: string }[] = [
  { value: "Damaged", label: "Damaged inventory", hint: "A loss: its cost reaches the P&L if not already expensed." },
  { value: "Missing", label: "Missing inventory", hint: "A loss: its cost reaches the P&L if not already expensed." },
  { value: "Theft", label: "Theft", hint: "A loss: its cost reaches the P&L if not already expensed." },
  { value: "Expired", label: "Expired inventory", hint: "A loss: its cost reaches the P&L if not already expensed." },
  { value: "CountShortage", label: "Physical stock count shortage", hint: "A loss found at stocktaking." },
  { value: "IncorrectOpening", label: "Incorrect opening inventory", hint: "The opening entry was wrong. Choose the opening stock it corrects. No P&L effect." },
  { value: "RecordingError", label: "Inventory recording error", hint: "An opening or manual entry was wrong. Choose the entry it corrects. No P&L effect." },
  { value: "OtherCorrection", label: "Other authorised correction", hint: "Treated as a loss. Explain it below." },
]
export const ADD_REASONS: { value: AddReason; label: string; hint: string }[] = [
  { value: "Found", label: "Found inventory", hint: "Stock that turned up. To undo an earlier loss exactly, reverse that loss instead." },
  { value: "CountSurplus", label: "Physical stock count surplus", hint: "More on the shelf than recorded." },
  { value: "OtherAddition", label: "Other authorised addition", hint: "Explain it below." },
]

export const COST_SOURCE_LABEL: Record<string, string> = {
  Actual: "Actual cost",
  Estimated: "Estimated cost",
  ProductDefault: "Product default cost (estimate)",
  Unknown: "Cost unknown",
  Zero: "Genuinely free (zero cost)",
  Recorded: "Recorded cost",
}
export const RECOGNITION_STATUS_LABEL: Record<string, string> = {
  NotRecognized: "Not yet expensed (expense when sold or used)",
  AlreadyRecognized: "Already expensed in earlier books",
  Unknown: "Not known (treated as not yet expensed)",
}

export interface StockMovementRow {
  genericStockMovementId: number
  genericProductId: number
  productName: string
  unitOfMeasure: string
  movementDate: string
  createdAt: string | null
  movementType: string
  quantity: number
  unitCost: number | null
  totalCostValue: number | null
  referenceType: string | null
  referenceId: number | null
  reason: string | null
  notes: string | null
  createdBy: string | null
  approvedBy: string | null
  runningBalance: number
  isManual: boolean
  adjustmentId: number | null
  reference: string | null
  operation: ManualOperation | null
  reasonCode: string | null
  reasonLabel: string | null
  isCorrection: boolean
  reversesMovementId: number | null
  reversedByMovementId: number | null
  reversalReason: string | null
  /** Active (manual), Reversed, Reversal, or null for system movements. */
  status: "Active" | "Reversed" | "Reversal" | null
  acquisitionValue: number | null
  recognizedExpense: number
  costSource: string | null
  needsValuation: boolean
  recognitionStatus: string | null
  /** 589: a transfer between projects (quantity 0: company stock unchanged) */
  isTransfer?: boolean
  transferId?: number | null
  transferFrom?: string | null
  transferTo?: string | null
  transferQuantity?: number | null
  /** 587: per-scope change (a movement touching three projects is one row with three parts). */
  scopes?: { scopeKind: ScopeKind; projectId: number | null; scope: string; quantity: number; value: number; recognized: number }[]
  /** 709: which batches / individual items moved (first five; count = all) */
  tracking?: { count: number; rows: { batchId: number | null; unitId: number | null; quantity: number; label: string }[] } | null
}

export interface ImpactLayer {
  effect: "NewLayer" | "Draw" | "Retire" | "Restore" | "Provisional" | "Settle" | string
  layerId: number | null
  source: string
  quantity: number
  unitCost: number | null
  cost: number
  deferredCost: number
  recognizedCost: number
  previouslyRecognized: number
  policy: string | null
  costSource: string | null
  recognitionStatus: string | null
  needsValuation: boolean
  acquired: string | null
  scopeKind?: ScopeKind | null
  projectId?: number | null
  scope?: string | null
}

export interface MovementImpact {
  movementId: number | null
  productId: number
  productName: string
  unit: string
  movementType: string
  quantity: number
  movementDate: string
  balanceBefore: number
  balanceAfter: number
  layers: ImpactLayer[]
  acquisitionValue: number
  newlyRecognized: number
  previouslyRecognized: number
  deferredChange: number
  removedWithoutExpense: number
  unknownCost: boolean
  estimatedCost: boolean
  provisional: boolean
  plImpact: number
  cashImpact: number
  revenueImpact: number
  fingerprint: string
  /** 587: one entry per project / General / Unassigned touched */
  byScope?: ScopeImpact[]
  /** 587: how many automatic loss expense rows this makes (one per scope with new expense) */
  expenseEntries?: number
  references?: string[]
  parts?: number
  // post / preview extras
  preview?: boolean
  pending?: boolean
  duplicate?: boolean
  approvalRequired?: boolean
  adjustmentId?: number | null
  reference?: string | null
  currentStock?: number
  resultingStock?: number
  reasonCode?: string
  reasonLabel?: string
  isCorrection?: boolean
  costSource?: CostSource
  recognitionStatus?: RecognitionStatus
  unitCostUsed?: number | null
}

export interface ReversalBlocker { code: string; message: string }
export interface Dependency {
  category: string
  label: string
  movementId: number
  date: string
  referenceType: string | null
  referenceId: number | null
  quantity: number
}
export interface ReversalState {
  found: boolean
  eligible: boolean
  movementId: number
  adjustmentId: number | null
  reference: string | null
  productId: number
  productName: string
  unit: string
  movementType: string
  operation: ManualOperation | null
  reasonCode: string | null
  reasonLabel: string | null
  reason: string | null
  quantity: number
  movementDate: string
  currentStock: number
  quantityChange: number
  resultingStock: number
  blockers: ReversalBlocker[]
  dependencies: Dependency[]
}
export interface ReversalImpact extends MovementImpact {
  state: ReversalState
  original: MovementImpact
}
export type MovementDetail = MovementImpact & { reversal: ReversalState }

export interface StockSource {
  layerId: number
  source: string
  sourceType: string
  referenceType: string | null
  referenceId: number | null
  acquired: string
  original: number
  remaining: number
  unitCost: number
  remainingCost: number
  deferredRemaining: number
  costSource: string | null
  needsValuation: boolean
  policy: string | null
  recognitionStatus: string | null
  correctableAsOpening: boolean
  correctableAsRecordingError: boolean
  scopeKind?: ScopeKind
  projectId?: number | null
  scope?: string
  originalScope?: string
  untouched?: boolean
}

export interface PurchaseUsageUse {
  category: "Sold" | "Adjustment" | "InternalUse" | "Production" | "PurchaseReversal" | "Converted" | "Other" | string
  label: string
  movementId: number
  date: string
  referenceType: string | null
  referenceId: number | null
  adjustmentReference: string | null
  quantity: number
  grossQuantity: number
  restoredQuantity: number
}
export interface PurchaseUsage {
  productId: number
  productName: string
  unit: string
  purchased: number
  remaining: number
  soldGross: number
  returnedByCustomers: number
  sold: number
  adjusted: number
  internalUse: number
  production: number
  reversed: number
  other: number
  consumedOtherThanSale: number
  status: string
  uses: PurchaseUsageUse[]
}

export interface ManualMovementInput {
  productId: number
  operation: ManualOperation
  quantity?: number | null
  countedQuantity?: number | null
  expectedStock?: number | null
  reasonCode?: string | null
  reason?: string | null
  notes?: string | null
  date?: string | null
  unitCost?: number | null
  costSource?: CostSource | null
  recognitionStatus?: RecognitionStatus | null
  sourceLayers?: { layerId: number; quantity: number }[] | null
  requestKey?: string | null
  expectedFingerprint?: string | null
  /** 587: removals = which stock to take; additions = who it belongs to */
  scope?: StockScope | null
  /** 587: an addition split between General and projects (must add up to quantity) */
  splits?: StockSplitPart[] | null
  /** 706: a Batch / Serial item's batches / items (additions create them; removals name them) */
  tracking?: unknown[] | null
}

// 587: stock held per project / General / Unassigned
export interface ScopeHolding {
  scopeKind: ScopeKind
  projectId: number | null
  scope: string
  quantity: number
  acquisitionValue: number
  deferredValue: number
  alreadyExpensed: number
  layers: number
}
export interface ScopeLayer {
  layerId: number
  source: string
  referenceType: string | null
  acquired: string
  remaining: number
  original: number
  unitCost: number
  remainingCost: number
  scopeKind: ScopeKind
  projectId: number | null
  scope: string
  originalScope: string
  untouched: boolean
  /** 589: stock that arrived by transfer */
  transferId?: number | null
  transferReference?: string | null
  transferredFrom?: string | null
}
export interface StockByScope {
  productId: number
  productName: string
  unit: string
  companyStock: number
  onLayers: number
  /** recorded stock no cost layer explains (shortfalls, history before costing) */
  notOnLayers: number
  acquisitionValue: number
  deferredValue: number
  unassigned: number
  scopes: ScopeHolding[]
  /** only when one product is asked for */
  layers: ScopeLayer[] | null
}

/** A refused request. `code` is StockChanged / ImpactChanged / NoDifference when the server set one. */
export class StockMoveError extends Error {
  code: string | null
  constructor(message: string, code: string | null) { super(message); this.code = code }
}

function farm(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No active company. Pick a company first.")
  return encodeURIComponent(farmId)
}

async function call<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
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
    throw new StockMoveError(msg ?? explainHttpError(method, path, res.status, t), code)
  }
  return (await res.json()) as T
}

const base = () => `/generic-company/${farm()}/stock-movements`

export function getStockMovementRows(fromDate?: string, toDate?: string): Promise<StockMovementRow[]> {
  const qs = new URLSearchParams()
  if (fromDate) qs.append("fromDate", fromDate)
  if (toDate) qs.append("toDate", toDate)
  const q = qs.toString()
  return call<StockMovementRow[]>("GET", `${base()}${q ? `?${q}` : ""}`)
}
export const getMovementDetail = (movementId: number) => call<MovementDetail>("GET", `${base()}/${movementId}`)
export const getStockSources = (productId: number) => call<StockSource[]>("GET", `${base()}/sources/${productId}`)
export const getPurchaseUsage = (purchaseId: number) => call<PurchaseUsage[]>("GET", `${base()}/purchase-usage/${purchaseId}`)
export const previewManualMovement = (input: ManualMovementInput) => call<MovementImpact>("POST", `${base()}/preview`, input)
export const postManualMovement = (input: ManualMovementInput) => call<MovementImpact>("POST", base(), input)
export const getReversalState = (movementId: number) => call<ReversalState>("GET", `${base()}/${movementId}/reversal`)
export const previewReversal = (movementId: number) =>
  call<ReversalImpact>("POST", `${base()}/${movementId}/reverse`, { preview: true })
export const reverseMovement = (movementId: number, reason: string, expectedFingerprint?: string | null) =>
  call<ReversalImpact>("POST", `${base()}/${movementId}/reverse`, { reason, preview: false, expectedFingerprint: expectedFingerprint ?? null })

export function getStockByScope(productId?: number | null): Promise<StockByScope[]> {
  return call<StockByScope[]>("GET", `${base()}/by-scope${productId ? `?productId=${productId}` : ""}`)
}
/** A recording correction: Unassigned stock, or an untouched layer entered under the wrong scope. Not a transfer. */
export const reassignLayerScope = (layerId: number, kind: "General" | "Project", projectId: number | null, reason: string) =>
  call<StockByScope[]>("PUT", `${base()}/layers/${layerId}/scope`, { kind, projectId, reason })

// ---------------------------------------------------------------- 589 transfers
export interface TransferScope { kind: ScopeKind; projectId?: number | null }
export interface StockTransferInput {
  productId: number
  from: TransferScope
  to: { kind: "General" | "Project"; projectId?: number | null }
  quantity: number
  date?: string | null
  reason: string
  notes?: string | null
  /** omit for costing order (FIFO / LIFO / HIFO within the source) */
  sourceLayers?: { layerId: number; quantity: number }[] | null
  /** move the already-expensed part of the cost with the stock (two non-cash rows, net 0) */
  moveExpensedCost?: boolean
  requestKey?: string | null
  expectedFingerprint?: string | null
  /** 706: the batches / items moved (required for serialized items) */
  tracking?: unknown[] | null
}
export interface StockTransferLine {
  sourceLayerId: number
  newLayerId: number
  wholeLayer: boolean
  source: string
  acquired: string | null
  quantity: number
  unitCost: number
  cost: number
  deferredCost: number
  alreadyExpensed: number
}
export interface TransferReversalState {
  found: boolean
  eligible: boolean
  blockers: ReversalBlocker[]
  dependencies: (Omit<Dependency, "movementId"> & { movementId: number | null })[]
}
export interface StockTransfer {
  transferId: number | null
  reference: string | null
  productId: number
  productName: string
  unit: string
  fromScopeKind: ScopeKind
  fromProjectId: number | null
  fromScope: string
  toScopeKind: "General" | "Project"
  toProjectId: number | null
  toScope: string
  quantity: number
  acquisitionValue: number
  deferredValue: number
  alreadyExpensed: number
  moveExpensedCost: boolean
  expenseMoved: number
  method: string
  transferDate: string
  reason: string
  notes: string | null
  status: "Active" | "Reversed"
  movementId: number | null
  reversalMovementId: number | null
  reversedAt: string | null
  reversedBy: string | null
  reversalReason: string | null
  createdBy: string | null
  createdAt: string
  cashImpact: number
  revenueImpact: number
  expenseImpact: number
  payableImpact: number
  receivableImpact: number
  companyStockChange: number
  lines: StockTransferLine[]
  fingerprint: string
  preview?: boolean
  duplicate?: boolean
  /** preview only: what the source holds now */
  fromAvailable?: number
  reversal?: TransferReversalState
  state?: TransferReversalState
}

export const getStockTransfers = (productId?: number | null) =>
  call<StockTransfer[]>("GET", `${base()}/transfers${productId ? `?productId=${productId}` : ""}`)
export const getStockTransfer = (transferId: number) => call<StockTransfer>("GET", `${base()}/transfers/${transferId}`)
export const previewStockTransfer = (input: StockTransferInput) => call<StockTransfer>("POST", `${base()}/transfers/preview`, input)
export const postStockTransfer = (input: StockTransferInput) => call<StockTransfer>("POST", `${base()}/transfers`, input)
export const previewTransferReversal = (transferId: number) =>
  call<StockTransfer>("POST", `${base()}/transfers/${transferId}/reverse`, { preview: true })
export const reverseStockTransfer = (transferId: number, reason: string) =>
  call<StockTransfer>("POST", `${base()}/transfers/${transferId}/reverse`, { reason, preview: false })

// Setting: require approval for manual inventory adjustments (Financial Settings).
const costing = "/generic-company/costing"
export const getAdjustmentApproval = () =>
  call<{ requireApproval: boolean }>("GET", `${costing}/adjustment-approval?farmId=${farm()}`)
export const saveAdjustmentApproval = (requireApproval: boolean) =>
  call<{ requireApproval: boolean }>("PUT", `${costing}/adjustment-approval?farmId=${farm()}`, { requireApproval })

export const USAGE_STATUS_LABEL: Record<string, string> = {
  FullyAvailable: "Fully available",
  PartiallyConsumed: "Partially consumed",
  FullyConsumed: "Fully consumed",
  FullySold: "Fully sold",
  PartiallySold: "Partially sold",
  DepletedThroughAdjustment: "Depleted through adjustment",
  ConsumedThroughInternalUse: "Consumed through internal use",
  ConsumedThroughMultipleActivities: "Consumed through multiple activities",
  Reversed: "Reversed",
}
export const USAGE_CATEGORY_LABEL: Record<string, string> = {
  Sold: "Sold",
  Adjustment: "Manual adjustment",
  InternalUse: "Internal use",
  Production: "Production",
  PurchaseReversal: "Purchase reversal",
  Converted: "Converted (bale opening)",
  Other: "Other",
}
