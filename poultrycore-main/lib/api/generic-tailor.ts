import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface TailorOrder { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; genericproductid?: number | null; productNameLinked?: string | null; productStock?: number | null; ordernumber?: string | null; customername?: string | null; customerphone?: string | null; garmenttype: string; fabricsource?: string | null; fabricname?: string | null; fabriccost: number; quantity: number; unitprice: number; totalprice: number; deposit: number; balance: number; orderdate: string; fittingdate?: string | null; duedate?: string | null; completiondate?: string | null; status: string; specialnotes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null }
export interface TailorMeasurement { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; customername?: string | null; customerphone?: string | null; chest?: number | null; waist?: number | null; hips?: number | null; shoulder?: number | null; armlength?: number | null; inseam?: number | null; outseam?: number | null; neck?: number | null; thigh?: number | null; notes?: string | null; createdat: string; updatedat?: string | null }
export interface TailorDashboard { activeOrders: number; readyForPickup: number; overdueOrders: number; monthlyRevenue: number; monthlyOrders: number; pendingDeposits: number; avgTurnaroundDays: number; topGarmentType?: string | null }
export interface TailorReport { ordersByGarment: Array<{ garmenttype: string; count: number; revenue: number }>; ordersByStatus: Array<{ status: string; count: number }> }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/tailor` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getOrders = () => send<TailorOrder[]>("GET", "/orders")
export const createOrder = (d: Partial<TailorOrder>) => send<{ id: number }>("POST", "/orders", d)
export const updateOrder = (id: number, d: Partial<TailorOrder>) => send<void>("PUT", `/orders/${id}`, d)
export const deleteOrder = (id: number) => send<void>("DELETE", `/orders/${id}`)
export const getMeasurements = () => send<TailorMeasurement[]>("GET", "/measurements")
export const createMeasurement = (d: Partial<TailorMeasurement>) => send<{ id: number }>("POST", "/measurements", d)
export const updateMeasurement = (id: number, d: Partial<TailorMeasurement>) => send<void>("PUT", `/measurements/${id}`, d)
export const deleteMeasurement = (id: number) => send<void>("DELETE", `/measurements/${id}`)
export const getTailorDashboard = () => send<TailorDashboard>("GET", "/dashboard")
export const getTailorReport = (from: string, to: string) => send<TailorReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
