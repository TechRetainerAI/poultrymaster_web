import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface HardwareQuote { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; quotenumber?: string | null; customername?: string | null; customerphone?: string | null; projectdescription?: string | null; items: Array<{ productname: string; quantity: number; unitprice: number; total: number }>; subtotal: number; discount: number; total: number; validuntil?: string | null; status: string; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null }
export interface HardwareRental { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; toolname?: string | null; customername?: string | null; customerphone?: string | null; rentaldate: string; returndate?: string | null; actualreturndate?: string | null; dailyrate: number; deposit: number; totalcharge: number; condition: string; status: string; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null }
export interface HardwareSpecialOrder { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; customername?: string | null; customerphone?: string | null; productdescription?: string | null; quantity: number; estimatedcost: number; sellingprice: number; deposit: number; supplierinfo?: string | null; orderdate: string; expectedarrival?: string | null; arrivaldate?: string | null; status: string; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null }
export interface HardwareDashboard { activeQuotes: number; quotesValue: number; activeRentals: number; overdueRentals: number; pendingSpecialOrders: number; monthlyQuoteRevenue: number; rentalRevenue: number; specialOrderRevenue: number }
export interface HardwareReport { quotesByStatus: Array<{ status: string; count: number; value: number }>; rentalsByTool: Array<{ toolname: string; count: number; revenue: number }> }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/hardware` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getQuotes = () => send<HardwareQuote[]>("GET", "/quotes")
export const createQuote = (d: Partial<HardwareQuote>) => send<{ id: number }>("POST", "/quotes", d)
export const updateQuote = (id: number, d: Partial<HardwareQuote>) => send<void>("PUT", `/quotes/${id}`, d)
export const deleteQuote = (id: number) => send<void>("DELETE", `/quotes/${id}`)
export const getRentals = () => send<HardwareRental[]>("GET", "/rentals")
export const createRental = (d: Partial<HardwareRental>) => send<{ id: number }>("POST", "/rentals", d)
export const updateRental = (id: number, d: Partial<HardwareRental>) => send<void>("PUT", `/rentals/${id}`, d)
export const deleteRental = (id: number) => send<void>("DELETE", `/rentals/${id}`)
export const getSpecialOrders = () => send<HardwareSpecialOrder[]>("GET", "/specialorders")
export const createSpecialOrder = (d: Partial<HardwareSpecialOrder>) => send<{ id: number }>("POST", "/specialorders", d)
export const updateSpecialOrder = (id: number, d: Partial<HardwareSpecialOrder>) => send<void>("PUT", `/specialorders/${id}`, d)
export const deleteSpecialOrder = (id: number) => send<void>("DELETE", `/specialorders/${id}`)
export const getHardwareDashboard = () => send<HardwareDashboard>("GET", "/dashboard")
export const getHardwareReport = (from: string, to: string) => send<HardwareReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
