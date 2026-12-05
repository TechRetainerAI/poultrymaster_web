// Generic Wholesaler / distributor API client (migration 555):
//   /api/generic-company/{farmId}/wholesaler/...
// Shown only to Generic companies whose industry template is "Wholesaler".

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

// ---- Types ----

export interface TierPrice {
  genericwholesalertierpriceId: number
  genericwholesalerpricetierId: number
  genericproductid: number
  tierprice: number
  minquantity: number
}

export interface PriceTier {
  genericwholesalerpricetierId: number
  farmid: string
  tiername: string
  discountpercent: number
  description?: string | null
  sortorder: number
  isdefault: boolean
  isactive: boolean
  createdat: string
  prices: TierPrice[]
}

export interface ReturnItem {
  genericwholesalerreturnitemid: number
  genericwholesalerreturnid: number
  genericproductid?: number | null
  productname: string
  quantity: number
  unitprice: number
  totalvalue: number
  condition: string
  action: string
}

export interface GoodsReturn {
  genericwholesalerreturnid: number
  farmid: string
  returnnumber?: string | null
  customerid?: number | null
  customername?: string | null
  returndate: string
  reason: string
  status: string
  totalvalue: number
  creditnoteamount: number
  restockcount: number
  notes?: string | null
  approvedby?: string | null
  createdat: string
  customerNameLinked?: string | null
  items: ReturnItem[]
}

export interface SalesRep {
  genericwholesalerrepid: number
  farmid: string
  repname: string
  phone?: string | null
  email?: string | null
  territoryid?: number | null
  commissionpercent: number
  monthlytarget: number
  isactive: boolean
  createdat: string
  territoryName?: string | null
}

export interface Territory {
  genericwholesalerterritoryid: number
  farmid: string
  territoryname: string
  region?: string | null
  description?: string | null
  assignedrepid?: number | null
  customercount: number
  isactive: boolean
  createdat: string
  assignedRepName?: string | null
}

export interface LoadoutItem {
  genericwholesalerloadoutitemid: number
  genericwholesalerloadoutid: number
  genericproductid?: number | null
  productname: string
  qtyloaded: number
  qtysold: number
  qtyreturned: number
  qtydamaged: number
  unitprice: number
  totalrevenue: number
}

export interface Loadout {
  genericwholesalerloadoutid: number
  farmid: string
  loadoutnumber?: string | null
  loadoutdate: string
  repid?: number | null
  repname?: string | null
  drivername?: string | null
  vehicleinfo?: string | null
  status: string
  totalloaded: number
  totalsold: number
  totalreturned: number
  totalrevenue: number
  totalcollected: number
  notes?: string | null
  createdat: string
  items: LoadoutItem[]
}

export interface ReorderRule {
  genericwholesalerreorderruleid: number
  farmid: string
  genericproductid: number
  productname: string
  reorderpoint: number
  reorderquantity: number
  preferredsupplierid?: number | null
  leadtimedays: number
  isactive: boolean
  currentstock: number
  sellingprice: number
  costprice: number
  supplierName?: string | null
  needsreorder: boolean
}

export interface WholesalerDashboard {
  totalCustomers: number
  activeReps: number
  territories: number
  priceTiers: number
  pendingReturns: number
  returnsValue: number
  activeLoadouts: number
  loadoutRevenue: number
  needsReorder: number
  productCount: number
}

export interface WholesalerReport {
  returnsByReason: Array<{ reason: string; count: number; value: number }>
  loadoutSummary: Array<{ loadoutnumber: string; loadoutdate: string; repname?: string; totalloaded: number; totalsold: number; totalreturned: number; totalrevenue: number; status: string }>
  topProducts: Array<{ productname: string; totalsold: number; revenue: number }>
  totalReturnsValue: number
  totalLoadoutRevenue: number
  totalLoadouts: number
  totalReturns: number
}

export interface WholesalerCustomerHistory {
  returns: GoodsReturn[]
  totalReturnsValue: number
  returnCount: number
}

export interface PriceLookup {
  productid: number; productname: string; retailprice: number
  tierprice: number; discount: number; tierid: number; tiername: string
}

// ---- Helpers ----

function base(): string {
  const { farmId } = getUserContext()
  return `/generic-company/${encodeURIComponent(farmId)}/wholesaler`
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext()
  const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }),
  })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) {
    const text = await r.text().catch(() => "")
    throw new Error(explainHttpError(method, endpoint, r.status, text))
  }
  const txt = await r.text()
  return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

// ---- Price tiers ----
export const getTiers = () => send<PriceTier[]>("GET", "/tiers")
export const createTier = (data: Partial<PriceTier>) => send<{ id: number }>("POST", "/tiers", data)
export const updateTier = (id: number, data: Partial<PriceTier>) => send<void>("PUT", `/tiers/${id}`, data)
export const deleteTier = (id: number) => send<void>("DELETE", `/tiers/${id}`)
export const saveTierPrice = (tierId: number, data: Partial<TierPrice>) => send<{ id: number }>("POST", `/tiers/${tierId}/prices`, data)
export const deleteTierPrice = (id: number) => send<void>("DELETE", `/tier-prices/${id}`)
export const getPrice = (tierId: number, productId: number, qty = 1) =>
  send<PriceLookup>("GET", `/price?tierId=${tierId}&productId=${productId}&qty=${qty}`)

// ---- Goods returns ----
export const getReturns = () => send<GoodsReturn[]>("GET", "/returns")
export const createReturn = (data: Partial<GoodsReturn>) => send<{ id: number }>("POST", "/returns", data)
export const updateReturn = (id: number, data: Partial<GoodsReturn>) => send<void>("PUT", `/returns/${id}`, data)
export const addReturnItem = (returnId: number, data: Partial<ReturnItem>) => send<{ id: number }>("POST", `/returns/${returnId}/items`, data)
export const deleteReturn = (id: number) => send<void>("DELETE", `/returns/${id}`)

// ---- Sales reps ----
export const getReps = () => send<SalesRep[]>("GET", "/reps")
export const createRep = (data: Partial<SalesRep>) => send<{ id: number }>("POST", "/reps", data)
export const updateRep = (id: number, data: Partial<SalesRep>) => send<void>("PUT", `/reps/${id}`, data)
export const deleteRep = (id: number) => send<void>("DELETE", `/reps/${id}`)

// ---- Territories ----
export const getTerritories = () => send<Territory[]>("GET", "/territories")
export const createTerritory = (data: Partial<Territory>) => send<{ id: number }>("POST", "/territories", data)
export const updateTerritory = (id: number, data: Partial<Territory>) => send<void>("PUT", `/territories/${id}`, data)
export const deleteTerritory = (id: number) => send<void>("DELETE", `/territories/${id}`)

// ---- Load-outs ----
export const getLoadouts = () => send<Loadout[]>("GET", "/loadouts")
export const createLoadout = (data: Partial<Loadout>) => send<{ id: number }>("POST", "/loadouts", data)
export const updateLoadout = (id: number, data: Partial<Loadout>) => send<void>("PUT", `/loadouts/${id}`, data)
export const addLoadoutItem = (loadoutId: number, data: Partial<LoadoutItem>) => send<{ id: number }>("POST", `/loadouts/${loadoutId}/items`, data)
export const updateLoadoutItem = (loadoutId: number, itemId: number, data: Partial<LoadoutItem>) => send<void>("PUT", `/loadouts/${loadoutId}/items/${itemId}`, data)
export const deleteLoadout = (id: number) => send<void>("DELETE", `/loadouts/${id}`)

// ---- Reorder rules ----
export const getReorderRules = () => send<ReorderRule[]>("GET", "/reorder")
export const createReorderRule = (data: Partial<ReorderRule>) => send<{ id: number }>("POST", "/reorder", data)
export const updateReorderRule = (id: number, data: Partial<ReorderRule>) => send<void>("PUT", `/reorder/${id}`, data)
export const deleteReorderRule = (id: number) => send<void>("DELETE", `/reorder/${id}`)

// ---- Dashboard, reports, customer history ----
export const getWholesalerDashboard = () => send<WholesalerDashboard>("GET", "/dashboard")
export const getWholesalerReport = (from: string, to: string) =>
  send<WholesalerReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
export const getWholesalerCustomerHistory = (customerId: number) =>
  send<WholesalerCustomerHistory>("GET", `/customer-history/${customerId}`)
