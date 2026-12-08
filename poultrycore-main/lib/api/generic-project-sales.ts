// 608-611: project-aware sales and what follows from them.
//  * sale returns against the actual sale line (609)
//  * paying one project's part of a sale or purchase (610)
//  * stock flow by scope (610) and the project dashboard (611)
// Every amount comes from the database (the return preview runs the real
// return and rolls it back), so nothing here is recomputed in the browser.
import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

/** A refused request. `code` is ScopeShort / ReturnTooMuch / StockLineSplit ... when the server set one. */
export class ProjectSaleError extends Error {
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
    throw new ProjectSaleError(msg ?? explainHttpError(method, path, res.status, t), code)
  }
  return (await res.json()) as T
}

const root = () => `/generic-company/${farm()}`

/**
 * Split a database rule message ("ScopeShort: Contract 1 has only ...") into
 * its code and the sentence to show. Approve and save errors arrive this way.
 */
export function splitRuleMessage(message: string | null | undefined): { code: string | null; text: string } {
  const m = String(message ?? "")
  const i = m.indexOf(": ")
  if (i > 0 && !m.slice(0, i).includes(" ")) return { code: m.slice(0, i), text: m.slice(i + 2) }
  return { code: null, text: m }
}

// ---------------------------------------------------------------- sale returns (609)
export type ReturnCondition = "Resaleable" | "Damaged"
export type ReturnHandling = "Credit" | "Refund"

export interface ReturnableLine {
  saleItemId: number
  itemType: string
  productId: number | null
  description: string
  unit: string
  quantity: number
  returned: number
  returnable: number
  unitPrice: number
  lineTotal: number
  project: string | null
  /** revenue + tax given back per unit, after the sale's own header discount */
  creditPerUnit: number
}
export interface SaleReturnLine {
  saleItemId: number
  description: string
  quantity: number
  condition: ReturnCondition
  lineAmount: number
  headerDiscount: number
  revenueAmount: number
  taxAmount: number
  creditAmount: number
  scopes: string[] | null
  cost: number
}
export interface SaleReturn {
  returnId: number | null
  reference: string | null
  saleId: number
  date: string
  handling: ReturnHandling
  cashAccountId: number | null
  revenueAmount: number
  taxAmount: number
  creditAmount: number
  reason: string | null
  notes: string | null
  createdBy: string | null
  createdAt: string | null
  lines: SaleReturnLine[]
  preview?: boolean
  duplicate?: boolean
}
export interface SaleReturnable {
  saleId: number
  status: string
  customerId: number | null
  hasCustomer: boolean
  paid: number
  refunded: number
  lines: ReturnableLine[]
  returns: SaleReturn[]
}
export interface SaleReturnInput {
  lines: { saleItemId: number; quantity: number; condition: ReturnCondition }[]
  handling: ReturnHandling
  cashAccountId?: number | null
  reason: string
  notes?: string | null
  date?: string | null
  requestKey?: string | null
}

export const getSaleReturnable = (saleId: number) => call<SaleReturnable>("GET", `${root()}/sales/${saleId}/returns`)
export const previewSaleReturn = (saleId: number, input: SaleReturnInput) =>
  call<SaleReturn>("POST", `${root()}/sales/${saleId}/returns/preview`, input)
export const postSaleReturn = (saleId: number, input: SaleReturnInput) =>
  call<SaleReturn>("POST", `${root()}/sales/${saleId}/returns`, input)

// ---------------------------------------------------------------- payment project parts (610)
export type PaymentSide = "Customer" | "Supplier"
export interface PaymentSplitDocument {
  documentType: "Sale" | "Purchase"
  documentId: number
  applied: number
  status: string
  /** the document's projects and their share of it (the rest is General) */
  projects: { projectId: number; share: number; label: string }[]
  /** explicit parts; empty = the payment follows the document's lines in proportion */
  splits: { projectId: number | null; amount: number; label: string }[]
}
export interface PaymentSplits { paymentId: number; side: PaymentSide; documents: PaymentSplitDocument[] }

const payPath = (side: PaymentSide, id: number) =>
  `${root()}/${side === "Customer" ? "customer-payments" : "supplier-payments"}/${id}/project-split`
export const getPaymentSplits = (side: PaymentSide, paymentId: number) => call<PaymentSplits>("GET", payPath(side, paymentId))
/** `splits` empty = back to proportional. */
export const setPaymentSplit = (side: PaymentSide, paymentId: number, documentId: number,
                                splits: { projectId: number | null; amount: number }[]) =>
  call<PaymentSplits>("PUT", payPath(side, paymentId), { documentId, splits })

// ---------------------------------------------------------------- stock flow by scope (610)
export interface ScopeFlow {
  scopeKind: "General" | "Project" | "Unassigned"
  projectId: number | null
  scope: string
  acquired: number
  transferredIn: number
  transferredOut: number
  sold: number
  lost: number
  used: number
  returnedToSupplier: number
  held: number
  acquisitionValue: number
  deferredValue: number
}
export const getScopeFlows = (productId: number) =>
  call<ScopeFlow[]>("GET", `${root()}/stock-movements/scope-flows/${productId}`)

// ---------------------------------------------------------------- project dashboard (611)
export interface ProjectDashboard {
  projectId: number | null
  scope: string
  from: string
  to: string
  revenue: number
  directCosts: number
  operatingExpenses: number
  netProfit: number
  receivables: number
  payables: number
  customerAdvances: number
  supplierAdvances: number
  stockValue: number
  stockNotYetExpensed: number
  stockItems: number
}
/** projectId null = General (what no project carries). */
export function getProjectDashboard(projectId: number | null, from: string, to: string): Promise<ProjectDashboard> {
  const q = new URLSearchParams({ from, to })
  if (projectId != null) q.set("projectId", String(projectId))
  return call<ProjectDashboard>("GET", `${root()}/projects/financials/dashboard?${q}`)
}
