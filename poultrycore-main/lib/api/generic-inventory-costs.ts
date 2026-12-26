// 717: additional inventory costs — shipping, duty, clearing, transport,
// insurance, preparation… added to stock already bought. The share on stock
// still owned waits in Deferred Inventory Costing; the share on stock already
// sold or gone is recognised on the cost date. Every rule is enforced in the
// database; this module only carries requests and shapes.
// api/generic-company/{farmId}/inventory-costs and .../books-lock
import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

export class InventoryCostError extends Error {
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
    throw new InventoryCostError(msg ?? explainHttpError(method, full, res.status, t), code)
  }
  return (await res.json()) as T
}

export type AllocationMethod =
  | "EqualPerItem" | "EqualPerTarget" | "ByQuantity" | "ByValue" | "ByWeight" | "ByVolume" | "ManualAmount" | "ManualPercent"

export const ALLOCATION_METHODS: { value: AllocationMethod; label: string; hint: string }[] = [
  { value: "ByQuantity", label: "By quantity", hint: "Each choice carries its share by how many it holds (same unit only)." },
  { value: "ByValue", label: "By purchase value", hint: "Dearer stock carries more. Works across different units." },
  { value: "EqualPerTarget", label: "Equally per choice", hint: "Each item, batch or purchase you picked carries the same amount." },
  { value: "EqualPerItem", label: "Equally per piece", hint: "Every piece carries the same amount (same unit only)." },
  { value: "ByWeight", label: "By weight", hint: "Enter the weight of each choice." },
  { value: "ByVolume", label: "By volume", hint: "Enter the volume of each choice." },
  { value: "ManualAmount", label: "Amounts by hand", hint: "Type the amount for each; they must add up to the cost." },
  { value: "ManualPercent", label: "Percentages by hand", hint: "Type a percentage for each; they must add up to 100%." },
]

export type Recoverability = "NoTax" | "FullyRecoverable" | "PartiallyRecoverable" | "NonRecoverable"

export type TargetType = "Unit" | "Batch" | "PurchaseLine" | "Layer" | "Product"

export interface CostTarget {
  type: TargetType
  unitId?: number
  batchId?: number
  purchaseId?: number
  purchaseItemId?: number
  layerId?: number
  productId?: number
  label?: string
  /** Screen only (not sent): the item this stock belongs to, and the batch a purchase line is in. */
  ofProduct?: number
  ofBatch?: number | null
  weight?: number | null
  volume?: number | null
  manualAmount?: number | null
  manualPercent?: number | null
}

export interface InventoryCostInput {
  costId?: number
  requestKey?: string
  costDate: string
  categoryId: number | null
  sourceKind?: "New" | "ExistingExpense"
  sourceExpenseId?: number | null
  supplierId?: number | null
  reference?: string
  description?: string
  amount: number
  taxAmount?: number
  taxRate?: number | null
  taxInclusive?: boolean
  recoverability?: Recoverability
  recoveryPercent?: number | null
  amountPaid?: number
  paymentMethod?: string
  cashAccountId?: number | null
  dueDate?: string | null
  allocationMethod: AllocationMethod
  notes?: string
  targets: CostTarget[]
}

export interface CostMoney {
  net: number; tax: number; recoverable: number; nonRecoverable: number; capital: number; total: number
  recoverability: Recoverability; sourceKind: string; paid?: number
}

export interface PreviewLine {
  lineNumber: number; targetGroup: number; targetType: TargetType; label: string
  layerId: number; productId: number; batchId: number | null; unitId: number | null; purchaseId: number | null
  basis: number | null; sharePercent: number | null; amount: number; unit: string
  quantity: number; onHand: number; gone: number; purchaseCost: number; costBefore: number
  deferredNow: number; recognizedNow: number; lateRecognized: number; immediate: number
}

export interface CostPreview {
  money: CostMoney
  lines: PreviewLine[]
  totals: { allocated: number; deferredNow: number; lateRecognized: number; immediate: number }
  unallocated: number
  impact: { inventoryIncrease: number; recognizedNow: number; cashOut: number; supplierBalance: number; taxCredit: number; lockedUpTo: string | null }
}

export type CostState = "Draft" | "Deferred" | "PartiallyRecognized" | "FullyRecognized" | "Adjusted" | "Credit" | "Reversed"

export const STATE_LABEL: Record<CostState, string> = {
  Draft: "Draft",
  Deferred: "Deferred",
  PartiallyRecognized: "Partly recognised",
  FullyRecognized: "Fully recognised",
  Adjusted: "Adjusted by credit",
  Credit: "Supplier credit",
  Reversed: "Reversed",
}

export interface CostListRow {
  costId: number; number: string | null; kind: "Cost" | "Credit"; parentCostId: number | null
  costDate: string; category: string | null; categoryId: number | null; supplier: string | null
  reference: string | null; description: string | null; products: string | null; targets: string | null
  lineCount: number; capital: number; total: number; tax: number; recoverable: number
  amountPaid: number; balance: number; allocated: number; remainingDeferred: number; recognized: number
  status: "Draft" | "Approved" | "Reversed"; state: CostState; sourceKind: "New" | "ExistingExpense"; allocationMethod: AllocationMethod
}

export interface CostList {
  rows: CostListRow[]
  summary: { count: number; allocated: number; remainingDeferred: number; recognized: number; unpaid: number }
}

export interface CostDetailLine {
  lineId: number; lineNumber: number; targetType: TargetType; label: string; product: string
  layerId: number; batchId: number | null; unitId: number | null; purchaseId: number | null
  basis: number | null; sharePercent: number | null; amount: number; quantity: number
  onHandAtApproval: number; goneAtApproval: number; deferredAtApproval: number; recognizedAtApproval: number
  remainingDeferred: number; onHandNow: number
}

export interface CostDetail extends Omit<CostListRow, "products" | "targets" | "lineCount"> {
  parentNumber: string | null; supplierId: number | null
  net: number; taxRate: number | null; taxInclusive: boolean; recoverability: Recoverability; recoveryPercent: number | null
  nonRecoverable: number; paidNow: number; paymentMethod: string | null; cashAccountId: number | null; dueDate: string | null
  sourceExpenseId: number | null; notes: string | null; createdBy: string | null; createdAt: string
  approvedBy: string | null; approvedAt: string | null; reversedBy: string | null; reversedAt: string | null
  reversalDate: string | null; reversalReason: string | null; creditHandling: string | null
  lines: CostDetailLine[]
  events: { eventId: number; type: string; date: string; by: string | null; at: string; deferred: number; recognized: number
            expenses: { expenseId: number; amount: number; description: string; type: string }[] }[]
  payments: { paymentId: number; amount: number; status: string; date: string; method: string | null; fromCredit: boolean; reference: string | null }[]
  credits: { costId: number; number: string; amount: number; date: string; status: string; reason: string | null }[]
  receipts: { url: string; fileName: string | null }[]
  taxEntries: { type: string; amount: number; status: string }[]
}

export interface CostCategory { categoryId: number; name: string; description: string | null; isActive: boolean; isSystem: boolean }

export interface BooksLock {
  lockedDate: string | null
  reason: string | null
  updatedBy: string | null
  updatedAt: string | null
  history: { from: string | null; to: string | null; reason: string | null; by: string | null; at: string }[]
}

export interface CandidateProduct { productId: number; name: string; unit: string; tracking: "Quantity" | "Batch" | "Serial"; onHand: number; acquisitions?: number }

export interface Acquisition {
  layerId: number; sourceType: string; date: string | null; purchaseId: number | null; purchaseItemId: number | null
  invoice: string | null; supplier: string | null; quantity: number; onHand: number; unitCost: number; totalCost: number
  policy: string; batchId: number | null; batch: string | null; unitId: number | null; identifier: string | null
}

export interface ProductCandidates {
  product: CandidateProduct
  acquisitions: Acquisition[]
  batches: { batchId: number; lot: string; expiry: string | null; onHand: number }[]
  units: { unitId: number; identifier: string; owned: boolean; disposition: string; cost: number | null }[]
}

export interface ReportLine {
  costId: number; number: string | null; kind: "Cost" | "Credit"; parentNumber: string | null; costDate: string
  categoryId: number | null; category: string | null; supplierId: number | null; supplier: string | null; sourceKind: "New" | "ExistingExpense"
  productId: number; product: string; label: string; targetType: TargetType
  amount: number; remainingDeferred: number; recognized: number; recognizedAtRecording: number
  status: "Approved" | "Reversed"; state: CostState; costTotal: number; costTax: number; costRecoverable: number; costOwed: number
}

export interface RelatedExpenses {
  total: number
  rows: { expenseId: number; date: string; description: string | null; category: string | null; amount: number; share: number }[]
}

export interface ExpenseLink {
  linkId: number; productId: number; product: string; batchId: number | null; batch: string | null
  unitId: number | null; identifier: string | null; share: number; amount: number; note: string | null
}

export const inventoryCostsApi = {
  products: (search?: string) =>
    call<{ products: CandidateProduct[] }>("GET", `inventory-costs/candidates${search ? `?search=${encodeURIComponent(search)}` : ""}`),
  productCandidates: (productId: number, search?: string) =>
    call<ProductCandidates>("GET", `inventory-costs/candidates?productId=${productId}${search ? `&search=${encodeURIComponent(search)}` : ""}`),
  categories: () => call<CostCategory[]>("GET", "inventory-costs/categories"),
  saveCategory: (c: { categoryId?: number; name: string; description?: string; isActive?: boolean }) =>
    call<CostCategory[]>("POST", "inventory-costs/categories", c),

  list: (filters: Record<string, string | number | undefined | null> = {}) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v))
    const s = q.toString()
    return call<CostList>("GET", `inventory-costs${s ? `?${s}` : ""}`)
  },
  get: (costId: number) => call<CostDetail>("GET", `inventory-costs/${costId}`),
  preview: (input: InventoryCostInput) => call<CostPreview>("POST", "inventory-costs/preview", input),
  saveDraft: (input: InventoryCostInput) => call<CostDetail>("POST", "inventory-costs/draft", input),
  post: (input: InventoryCostInput) => call<CostDetail>("POST", "inventory-costs", input),
  postDraft: (costId: number) => call<CostDetail>("POST", `inventory-costs/${costId}/record`),
  deleteDraft: (costId: number) => call<{ deleted: boolean }>("DELETE", `inventory-costs/${costId}`),
  reverse: (costId: number, body: { reason: string; date?: string; handling?: "KeepAsCredit" | "Refund"; refundAccountId?: number | null }) =>
    call<CostDetail>("POST", `inventory-costs/${costId}/reverse`, body),
  creditPreview: (costId: number, body: { amount: number; taxAmount?: number; reason: string; date?: string; handling?: "KeepAsCredit" | "Refund"; refundAccountId?: number | null }) =>
    call<{ amount: number; net: number; tax: number; taxRecoverable: number; stockCost: number; offOwed: number; credit: number; refund: number
           free: number; freeTax: number; lines: { label: string; amount: number; deferredNow: number; recognizedNow: number }[] }>(
      "POST", `inventory-costs/${costId}/credit/preview`, body),
  credit: (costId: number, body: { amount: number; taxAmount?: number; reason: string; reference?: string; date?: string; handling?: "KeepAsCredit" | "Refund"; refundAccountId?: number | null; requestKey?: string }) =>
    call<CostDetail>("POST", `inventory-costs/${costId}/credit`, body),
  setReceipts: (costId: number, receipts: { url: string; fileName?: string | null }[]) =>
    call<{ url: string; fileName: string | null }[]>("PUT", `inventory-costs/${costId}/receipts`, receipts),

  report: (from?: string, to?: string) => {
    const q = new URLSearchParams()
    if (from) q.set("from", from)
    if (to) q.set("to", to)
    const s = q.toString()
    return call<ReportLine[]>("GET", `inventory-costs/report${s ? `?${s}` : ""}`)
  },
  relatedExpenses: (productId: number, opts: { batchId?: number; unitId?: number } = {}) =>
    call<RelatedExpenses>("GET", `inventory-costs/related-expenses?productId=${productId}${opts.batchId ? `&batchId=${opts.batchId}` : ""}${opts.unitId ? `&unitId=${opts.unitId}` : ""}`),
  expenseLinks: (expenseId: number) => call<ExpenseLink[]>("GET", `inventory-costs/expense-links/${expenseId}`),
  setExpenseLinks: (expenseId: number, links: { productId: number; batchId?: number | null; unitId?: number | null; share?: number; note?: string }[]) =>
    call<ExpenseLink[]>("PUT", `inventory-costs/expense-links/${expenseId}`, links),
  settings: () => call<{ deferExtraCosts: boolean; lockedDate: string | null }>("GET", "inventory-costs/settings"),
  setSettings: (deferExtraCosts: boolean) => call<{ deferExtraCosts: boolean; lockedDate: string | null }>("PUT", "inventory-costs/settings", { deferExtraCosts }),
  booksLock: () => call<BooksLock>("GET", "books-lock"),
  setBooksLock: (lockedDate: string | null, reason: string) => call<BooksLock>("PUT", "books-lock", { lockedDate, reason }),
}
