// 613: project-aware inventory visibility and the project change of an
// approved purchase that also moves its eligible remaining stock.
//   GET  inventory/scope-stock                    every item's stock per scope (generic.inventory)
//   GET  inventory/products/{id}/details          Inventory Details (read-only)
//   GET  project-allocations/purchases/{id}       lines, their stock position, history
//   PUT  project-allocations/purchases/{id}/preview   impact, nothing saved
//   PUT  project-allocations/purchases/{id}           post (generic.project-allocations.edit)
// Every figure comes from the database (cost layers); nothing is recomputed here.
import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"
import type { ScopeHolding, ScopeKind, StockByScope } from "./generic-stock-movements"
import type { ProjectFilterValue } from "@/lib/generic/project-math"

export class InventoryVisibilityError extends Error {
  constructor(message: string, public code: string | null = null) { super(message) }
}

async function call<T>(method: "GET" | "PUT", path: string, body?: unknown): Promise<T> {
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
    throw new InventoryVisibilityError(msg ?? explainHttpError(method, path, res.status, t), code)
  }
  return (await res.json()) as T
}

const base = () => `/generic-company/${encodeURIComponent(getUserContext().farmId ?? "")}`

// ---------------------------------------------------------------- inventory

export interface InventorySource {
  layerId: number
  source: string
  referenceType: string | null
  referenceId: number | null
  purchaseId: number | null
  purchaseLineId: number | null
  supplier: string | null
  acquired: string
  scopeKind: ScopeKind
  projectId: number | null
  scope: string
  originalScope: string
  original: number
  remaining: number
  unitCost: number
  remainingCost: number
  deferredRemaining: number
  recognitionPolicy: string | null
  costStatus: "Actual" | "Estimated"
  costSource: string | null
  arrivedBy: "Transfer" | "PurchaseReassign" | null
  transferId: number | null
  transferReference: string | null
  transferredFrom: string | null
}

export interface InventoryDetails {
  productId: number
  productName: string
  sku: string | null
  unit: string
  tracksStock: boolean
  minimumStockAlert: number | null
  costingMethod: string
  companyStock: number
  onLayers: number
  notOnLayers: number
  acquisitionValue: number
  deferredValue: number
  projectsHolding: number
  general: number
  unassigned: number
  scopes: (ScopeHolding & { sources: number })[]
  sources: InventorySource[]
}

export const getScopeStock = () => call<StockByScope[]>("GET", `${base()}/inventory/scope-stock`)
export const getInventoryDetails = (productId: number) =>
  call<InventoryDetails>("GET", `${base()}/inventory/products/${productId}/details`)

// ---------------------------------------------------------------- purchase project change

export interface AllocationPart {
  scopeKind: "General" | "Project"
  projectId: number | null
  scope: string
  share: number
  quantity: number | null
}

export interface LinePosition {
  traceable: boolean
  acquired: number
  acquiredValue: number
  used: number
  remaining: number
  eligible: number
  eligibleValue: number
  eligibleDeferred: number
  heldElsewhere: number
  scopes: { eligible: boolean; scopeKind: ScopeKind; projectId: number | null; scope: string; quantity: number; acquisitionValue: number; deferredValue: number }[]
  transfers: { transferId: number; reference: string; to: string; quantity: number }[]
  uses: { category: string; label: string; quantity: number }[]
}

export interface PurchaseProjectLine {
  lineId: number
  productId: number | null
  product: string
  unit: string
  quantity: number
  purchaseUnit: string | null
  amount: number
  tracksStock: boolean
  allocation: AllocationPart[]
  position: LinePosition
}

export interface ReassignmentMove {
  transferId: number
  reference: string
  movementId: number
  from: string
  to: string
  quantity: number
  acquisitionValue: number
  deferredValue: number
  alreadyExpensed: number
}

export interface ReassignmentLine {
  lineId: number
  productId: number
  product: string
  unit: string
  lineQuantity: number
  purchaseUnit: string | null
  lineAmount: number
  linePaid: number
  lineOwed: number
  recognitionPolicy: string | null
  expensedAtPurchase: number
  from: AllocationPart[]
  to: AllocationPart[]
  fromLabel: string
  toLabel: string
  position: LinePosition
  moves: ReassignmentMove[]
  movedQuantity: number
  movedValue: number
  movedDeferred: number
  note: string | null
}

export interface Reassignment {
  reassignmentId: number | null
  purchaseId: number
  moveStock: boolean
  reason: string
  effectiveDate: string
  createdBy: string | null
  createdAt: string
  purchaseTotal: number
  purchasePaid: number
  purchaseBalance: number
  cashImpact: number
  companyStockChange: number
  companyValueChange: number
  companyExpenseChange: number
  supplierBalanceChange: number
  lines: ReassignmentLine[]
  fingerprint: string
  preview?: boolean
  duplicate?: boolean
}

export interface PurchaseProjects {
  purchaseId: number
  lines: PurchaseProjectLine[]
  history: Reassignment[]
}

export interface ProjectChangeLine {
  lineId: number
  /** [] = General. A quantity per project splits the line by units. */
  splits: { projectId: number; quantity?: number; share?: number }[]
  /** optional: how the stock left is divided (base units); must add up to what is left */
  stockSplit?: { projectId: number | null; quantity: number }[]
}

export interface ProjectChangeInput {
  lines: ProjectChangeLine[]
  moveStock: boolean
  reason: string
  requestKey?: string
  expectedFingerprint?: string | null
}

export const getPurchaseProjects = (purchaseId: number) =>
  call<PurchaseProjects>("GET", `${base()}/project-allocations/purchases/${purchaseId}`)
export const previewPurchaseProjectChange = (purchaseId: number, input: ProjectChangeInput) =>
  call<Reassignment>("PUT", `${base()}/project-allocations/purchases/${purchaseId}/preview`, input)
export const postPurchaseProjectChange = (purchaseId: number, input: ProjectChangeInput) =>
  call<Reassignment>("PUT", `${base()}/project-allocations/purchases/${purchaseId}`, input)

// ---------------------------------------------------------------- scope math for the Items tab

/** What the selected scope holds of one item, from its scope rows. */
export function heldInScope(row: StockByScope | undefined, f: ProjectFilterValue): { quantity: number; value: number; deferred: number } {
  const zero = { quantity: 0, value: 0, deferred: 0 }
  if (!row) return zero
  if (f.kind === "all") return { quantity: Number(row.onLayers || 0), value: Number(row.acquisitionValue || 0), deferred: Number(row.deferredValue || 0) }
  return row.scopes
    .filter((h) => f.kind === "general" ? h.scopeKind === "General" : h.scopeKind === "Project" && h.projectId != null && f.ids.includes(h.projectId))
    .reduce((t, h) => ({ quantity: t.quantity + Number(h.quantity || 0), value: t.value + Number(h.acquisitionValue || 0), deferred: t.deferred + Number(h.deferredValue || 0) }), zero)
}
