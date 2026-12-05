// Generic Grocery / mini-mart API client (migration 557)

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface ExpiryBatch {
  genericgroceryexpirybatchid: number; farmid: string; genericproductid: number
  productname?: string | null; batchnumber?: string | null; expirydate: string
  quantity: number; costprice: number; status: string; receiveddate?: string | null
  supplierid?: number | null; notes?: string | null; createdat: string
  productNameLinked?: string | null; supplierName?: string | null
}
export interface Promotion {
  genericgrocerypromotionid: number; farmid: string; promotionname: string
  promotiontype: string; discountpercent: number; discountamount: number
  buyquantity: number; getquantity: number; genericproductid?: number | null
  categoryname?: string | null; startdate: string; enddate?: string | null
  isactive: boolean; createdat: string; productNameLinked?: string | null
  isCurrentlyActive?: boolean
}
export interface StockTakeItem {
  genericgrocerystocktakeitemid: number; genericgrocerystocktakeid: number
  genericproductid?: number | null; productname: string
  systemqty: number; countedqty: number; variance: number
  unitcost: number; variancevalue: number
}
export interface StockTake {
  genericgrocerystocktakeid: number; farmid: string; takenumber?: string | null
  takedate: string; status: string; totalitems: number; totalvariance: number
  variancevalue: number; countedby?: string | null; notes?: string | null
  createdat: string; items: StockTakeItem[]
}
export interface ShrinkageEntry {
  genericgroceryshrinkageid: number; farmid: string; shrinkagedate: string
  genericproductid?: number | null; productname: string; quantity: number
  unitcost: number; totalcost: number; reason: string; notes?: string | null
}
export interface ReorderTemplateItem {
  genericgroceryreordertemplateitemid: number; genericgroceryreordertemplateid: number
  genericproductid?: number | null; productname: string; defaultqty: number; unitcost: number
}
export interface ReorderTemplate {
  genericgroceryreordertemplateid: number; farmid: string; templatename: string
  supplierid?: number | null; suppliername?: string | null; frequency: string
  lastused?: string | null; isactive: boolean; createdat: string; items: ReorderTemplateItem[]
}
export interface GroceryDashboard {
  totalProducts: number; expiringIn7Days: number; expiringIn14Days: number
  expiredBatches: number; activePromos: number; monthlyShrinkage: number
  monthlyShrinkageCount: number; lastStockTake?: string | null; reorderTemplates: number
}
export interface GroceryReport {
  shrinkageByReason: Array<{ reason: string; qty: number; cost: number }>
  expiryByMonth: Array<{ month: string; batches: number; qty: number }>
  stockTakeSummary: Array<{ takenumber: string; takedate: string; totalitems: number; totalvariance: number; variancevalue: number; status: string }>
  totalShrinkageCost: number; totalShrinkageQty: number
}

function base(): string { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/grocery` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getExpiryBatches = () => send<ExpiryBatch[]>("GET", "/expiry")
export const createExpiryBatch = (d: Partial<ExpiryBatch>) => send<{ id: number }>("POST", "/expiry", d)
export const updateExpiryBatch = (id: number, d: Partial<ExpiryBatch>) => send<void>("PUT", `/expiry/${id}`, d)
export const deleteExpiryBatch = (id: number) => send<void>("DELETE", `/expiry/${id}`)

export const getPromotions = () => send<Promotion[]>("GET", "/promotions")
export const createPromotion = (d: Partial<Promotion>) => send<{ id: number }>("POST", "/promotions", d)
export const updatePromotion = (id: number, d: Partial<Promotion>) => send<void>("PUT", `/promotions/${id}`, d)
export const deletePromotion = (id: number) => send<void>("DELETE", `/promotions/${id}`)

export const getStockTakes = () => send<StockTake[]>("GET", "/stock-takes")
export const createStockTake = (d: Partial<StockTake>) => send<{ id: number }>("POST", "/stock-takes", d)
export const updateStockTake = (id: number, d: Partial<StockTake>) => send<void>("PUT", `/stock-takes/${id}`, d)
export const addStockTakeItem = (takeId: number, d: Partial<StockTakeItem>) => send<{ id: number }>("POST", `/stock-takes/${takeId}/items`, d)
export const deleteStockTake = (id: number) => send<void>("DELETE", `/stock-takes/${id}`)

export const getShrinkage = () => send<ShrinkageEntry[]>("GET", "/shrinkage")
export const createShrinkage = (d: Partial<ShrinkageEntry>) => send<{ id: number }>("POST", "/shrinkage", d)
export const updateShrinkage = (id: number, d: Partial<ShrinkageEntry>) => send<void>("PUT", `/shrinkage/${id}`, d)
export const deleteShrinkage = (id: number) => send<void>("DELETE", `/shrinkage/${id}`)

export const getReorderTemplates = () => send<ReorderTemplate[]>("GET", "/reorder-templates")
export const createReorderTemplate = (d: Partial<ReorderTemplate>) => send<{ id: number }>("POST", "/reorder-templates", d)
export const updateReorderTemplate = (id: number, d: Partial<ReorderTemplate>) => send<void>("PUT", `/reorder-templates/${id}`, d)
export const addReorderItem = (templateId: number, d: Partial<ReorderTemplateItem>) => send<{ id: number }>("POST", `/reorder-templates/${templateId}/items`, d)
export const deleteReorderTemplate = (id: number) => send<void>("DELETE", `/reorder-templates/${id}`)

export const getGroceryDashboard = () => send<GroceryDashboard>("GET", "/dashboard")
export const getGroceryReport = (from: string, to: string) => send<GroceryReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
