// Generic Fashion studio API client (migration 693): /api/generic-company/{farmId}/fashion/...
// Fabric sold by the yard / piece and sewing orders for "Tailor / fashion designer" companies.
// Every rule (stock, stages, deposit, balance) is checked by the server; a broken rule comes
// back as a plain message.

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export type FashionKind = "Fabric" | "Sewing" | "Combo"
export type FashionStage =
  | "PendingCut" | "Cutting" | "Sewing" | "ReadyForFitting" | "Alterations" | "ReadyForPickup" | "Delivered" | "Cancelled"
export type FashionLineType = "Fabric" | "Trim" | "Sewing" | "Extra"

export interface FashionSettings {
  /** False until the owner saves the settings once. */
  saved: boolean
  orderPrefix: string
  depositPct: number
  fittingDays: number
  pickupDays: number
  measureUnit: "in" | "cm"
  measureFields: string[]
  orderNote: string | null
}

export interface FabricUnit { unit: string; yards: number; price: number }

export interface Fabric {
  productId: number
  name: string
  kind: string
  colour: string | null
  widthInches: number | null
  notes: string | null
  imageUrl: string | null
  pricePerYard: number
  costPerYard: number
  yardsInStock: number
  minYards: number
  isActive: boolean
  units: FabricUnit[]
}

export interface FabricInput {
  productId?: number | null
  name: string
  kind: string
  colour?: string | null
  widthInches?: number | null
  notes?: string | null
  imageUrl?: string | null
  pricePerYard: number
  costPerYard: number
  /** New fabrics only: what is on the shelf today. */
  openingYards?: number | null
  minYards?: number | null
  units: { unit: string; yards: number; price?: number | null }[]
}

export interface FashionCatalog {
  fabrics: Fabric[]
  trims: { productId: number; name: string; unit: string | null; price: number; inStock: number; trackInventory: boolean }[]
  styles: { serviceId: number; name: string; price: number; unit: string | null }[]
}

export interface Measurement {
  measurementId: number
  customerId: number
  title: string | null
  unit: "in" | "cm"
  measures: Record<string, number>
  notes: string | null
  takenOn: string
  takenBy: string | null
  createdAt: string
}

export interface FashionClient {
  customerId: number
  name: string
  phone: string | null
  balance: number
  latest: Measurement | null
  measureCount: number
  openOrders: number
}

export interface FashionTotals {
  total: number
  tax: number
  discount: number
  paid: number
  balance: number
  bills: number
}

export interface FashionOrderCard {
  orderId: number
  orderNumber: string
  kind: FashionKind
  stage: FashionStage
  orderDate: string
  fittingDate: string | null
  pickupDate: string | null
  customerId: number | null
  customerName: string | null
  customerPhone: string | null
  staffId: number | null
  staffName: string | null
  styleName: string | null
  hasPhoto: boolean
  summary: string | null
  overdue: boolean
  totals: FashionTotals
}

export interface FashionOrderLine {
  lineId: number
  lineType: FashionLineType
  productId: number | null
  serviceId: number | null
  description: string
  quantity: number
  unit: string | null
  unitFactor: number
  unitPrice: number
  amount: number
  isExtra: boolean
  saleId: number | null
}

export interface FashionOrder extends FashionOrderCard {
  styleNotes: string | null
  photoUrl: string | null
  ownFabric: string | null
  measurementId: number | null
  measurement: Measurement | null
  deliveredAt: string | null
  deliveredBy: string | null
  cancelReason: string | null
  cancelledAt: string | null
  createdBy: string | null
  createdAt: string
  saleId: number | null
  nextStages: FashionStage[]
  lines: FashionOrderLine[]
  bills: { saleId: number; receiptNumber: string | null; date: string; total: number; tax: number; discount: number; balance: number; status: string }[]
  payments: { id: number; paymentId: number | null; kind: "Deposit" | "Payment"; amount: number; method: string | null; date: string; reference: string | null; by: string | null }[]
  history: { from: string | null; to: string | null; note: string | null; by: string | null; at: string }[]
}

export interface FashionLineInput {
  lineType: FashionLineType
  productId?: number | null
  serviceId?: number | null
  description?: string | null
  quantity: number
  unit?: string | null
  /** Empty = the price from the fabric / item / style. */
  unitPrice?: number | null
}

export interface FashionMoneyInput {
  amountPaid?: number | null
  cashAccountId?: number | null
  method?: string | null
  reference?: string | null
  discount?: number | null
}

export interface FashionOrderInput extends FashionMoneyInput {
  customerId?: number | null
  kind: FashionKind
  lines: FashionLineInput[]
  orderDate?: string | null
  fittingDate?: string | null
  pickupDate?: string | null
  staffId?: number | null
  measurementId?: number | null
  styleName?: string | null
  styleNotes?: string | null
  photoUrl?: string | null
  ownFabric?: string | null
}

export interface FashionReports {
  summary: {
    placed: number; fabricOnly: number; delivered: number; cancelled: number; inProgress: number; overdue: number
    billed: number; fabricSales: number; sewing: number; trims: number; yards: number; owed: number
  }
  stages: Partial<Record<FashionStage, number>>
  fabrics: { productId: number; name: string; yards: number; value: number; inStock: number }[]
  styles: { description: string; pieces: number; value: number }[]
  tailors: { staffId: number; name: string | null; delivered: number; inProgress: number; pieces: number }[]
  overdue: { orderId: number; orderNumber: string; customerName: string | null; customerPhone: string | null; stage: FashionStage; pickupDate: string | null; balance: number }[]
  balances: { orderId: number; orderNumber: string; customerName: string | null; customerPhone: string | null; stage: FashionStage; total: number; balance: number }[]
}

// ---------------------------------------------------------------------------

function base(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("Missing farmId in user context.")
  return `/generic-company/${encodeURIComponent(farmId)}/fashion`
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) {
    const text = await r.text().catch(() => "")
    throw new Error(explainHttpError(method, endpoint, r.status, text))
  }
  const txt = r.status === 204 ? "" : await r.text()
  return (txt ? JSON.parse(txt) : null) as T
}

const q = (s: string) => encodeURIComponent(s)

export const getFashionSettings = () => send<FashionSettings>("GET", "/settings")
export const saveFashionSettings = (s: Omit<FashionSettings, "saved">) => send<void>("PUT", "/settings", s)
export const getFashionCatalog = () => send<FashionCatalog>("GET", "/catalog")
export const saveFabric = (f: FabricInput) => send<{ productId: number }>("POST", "/fabrics", f)

export const getFashionClients = () => send<FashionClient[]>("GET", "/clients")
export const getMeasurements = (customerId: number) => send<Measurement[]>("GET", `/clients/${customerId}/measurements`)
export const saveMeasurement = (m: { customerId: number; title?: string | null; unit: string; measures: Record<string, string | number>; notes?: string | null; takenOn?: string | null }) =>
  send<{ measurementId: number }>("POST", "/measurements", m)

export const getFashionOrders = (days = 30) => send<FashionOrderCard[]>("GET", `/orders?days=${days}`)
export const getFashionOrder = (id: number) => send<FashionOrder>("GET", `/orders/${id}`)
export const createFashionOrder = (o: FashionOrderInput) => send<{ orderId: number }>("POST", "/orders", o)
export const updateFashionOrder = (id: number, data: Record<string, unknown>) => send<void>("PUT", `/orders/${id}`, data)
export const moveFashionOrder = (id: number, stage: FashionStage, note?: string | null) =>
  send<void>("POST", `/orders/${id}/move`, { stage, note: note ?? null })
export const addFashionExtras = (id: number, x: FashionMoneyInput & { lines: FashionLineInput[]; note?: string | null }) =>
  send<{ saleId: number }>("POST", `/orders/${id}/extras`, x)
export const payFashionOrder = (id: number, p: { amount: number; method: string; date: string; cashAccountId: number; reference?: string | null }) =>
  send<{ paymentId: number }>("POST", `/orders/${id}/pay`, p)
export const deliverFashionOrder = (id: number, note: string | null, letOwe: boolean) =>
  send<void>("POST", `/orders/${id}/deliver`, { note, letOwe })
export const cancelFashionOrder = (id: number, reason: string, refund: boolean) =>
  send<void>("POST", `/orders/${id}/cancel`, { reason, refund })

export const getFashionReports = (from: string, to: string) =>
  send<FashionReports>("GET", `/reports?from=${q(from)}&to=${q(to)}`)
