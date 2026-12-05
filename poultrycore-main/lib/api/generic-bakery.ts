// Generic Bakery API client (migration 556): /api/generic-company/{farmId}/bakery/...

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

// ---- Types ----

export interface RecipeIngredient {
  genericbakeryrecipeingredientid: number
  genericbakeryrecipeid: number
  ingredientname: string
  genericproductid?: number | null
  quantity: number; unit: string; unitcost: number; totalcost: number
}

export interface BakeryRecipe {
  genericbakeryrecipeid: number; farmid: string; recipename: string
  category: string; yieldsquantity: number; yieldsunit: string
  prepminutes: number; bakeminutes: number
  totalcostperunbatch: number; costperunit: number; sellingprice: number; profitperunit: number
  instructions?: string | null; isactive: boolean; createdat: string
  ingredients: RecipeIngredient[]
}

export interface ProductionBatch {
  genericbakeryproductionid: number; farmid: string
  genericbakeryrecipeid?: number | null; batchnumber?: string | null
  recipename: string; productiondate: string; shiftname?: string | null
  plannedqty: number; actualqty: number; wasteqty: number
  unitcost: number; totalcost: number; status: string
  bakernames?: string | null; notes?: string | null; createdat: string
  recipeCategory?: string | null
}

export interface CustomOrder {
  genericbakerycustomorderid: number; farmid: string
  ordernumber?: string | null; customerid?: number | null
  customername: string; customerphone?: string | null
  orderdate: string; deliverydate?: string | null; deliverytime?: string | null
  productdescription: string; category: string; quantity: number
  unitprice: number; totalprice: number; deposit: number; balancedue: number
  status: string; specialinstructions?: string | null
  deliveryaddress?: string | null; notes?: string | null; createdat: string
  genericsaleid?: number | null; customerNameLinked?: string | null
}

export interface WasteEntry {
  genericbakerywasteid: number; farmid: string
  wastedate: string; genericproductid?: number | null
  productname: string; quantity: number; unitcost: number; totalcost: number
  reason: string; notes?: string | null; createdat: string
}

export interface BakeryDashboard {
  totalRecipes: number; todayBatches: number; todayProduced: number
  todayWaste: number; todayWasteCost: number; pendingOrders: number
  todayDeliveries: number; orderRevenue: number; orderBalance: number
  avgCostPerUnit: number; avgProfitMargin: number
}

export interface BakeryReport {
  productionByRecipe: Array<{ recipename: string; produced: number; wasted: number; cost: number }>
  wasteByReason: Array<{ reason: string; qty: number; cost: number }>
  ordersByStatus: Array<{ status: string; count: number; revenue: number }>
  totalProduced: number; totalProductionCost: number
  totalWaste: number; totalWasteCost: number
  totalOrders: number; totalOrderRevenue: number
}

// ---- Helpers ----

function base(): string {
  const { farmId } = getUserContext()
  return `/generic-company/${encodeURIComponent(farmId)}/bakery`
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext()
  const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), {
    method, headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }),
  })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text()
  return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

// ---- Recipes ----
export const getRecipes = () => send<BakeryRecipe[]>("GET", "/recipes")
export const createRecipe = (data: Partial<BakeryRecipe>) => send<{ id: number }>("POST", "/recipes", data)
export const updateRecipe = (id: number, data: Partial<BakeryRecipe>) => send<void>("PUT", `/recipes/${id}`, data)
export const deleteRecipe = (id: number) => send<void>("DELETE", `/recipes/${id}`)
export const addIngredient = (recipeId: number, data: Partial<RecipeIngredient>) => send<{ id: number }>("POST", `/recipes/${recipeId}/ingredients`, data)
export const deleteIngredient = (id: number) => send<void>("DELETE", `/ingredients/${id}`)

// ---- Production ----
export const getProduction = () => send<ProductionBatch[]>("GET", "/production")
export const createBatch = (data: Partial<ProductionBatch>) => send<{ id: number }>("POST", "/production", data)
export const updateBatch = (id: number, data: Partial<ProductionBatch>) => send<void>("PUT", `/production/${id}`, data)
export const deleteBatch = (id: number) => send<void>("DELETE", `/production/${id}`)

// ---- Custom orders ----
export const getOrders = () => send<CustomOrder[]>("GET", "/orders")
export const createOrder = (data: Partial<CustomOrder>) => send<{ id: number }>("POST", "/orders", data)
export const updateOrder = (id: number, data: Partial<CustomOrder>) => send<void>("PUT", `/orders/${id}`, data)
export const deleteOrder = (id: number) => send<void>("DELETE", `/orders/${id}`)

// ---- Waste ----
export const getWaste = () => send<WasteEntry[]>("GET", "/waste")
export const createWaste = (data: Partial<WasteEntry>) => send<{ id: number }>("POST", "/waste", data)
export const updateWaste = (id: number, data: Partial<WasteEntry>) => send<void>("PUT", `/waste/${id}`, data)
export const deleteWaste = (id: number) => send<void>("DELETE", `/waste/${id}`)

// ---- Dashboard & reports ----
export const getBakeryDashboard = () => send<BakeryDashboard>("GET", "/dashboard")
export const getBakeryReport = (from: string, to: string) =>
  send<BakeryReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
