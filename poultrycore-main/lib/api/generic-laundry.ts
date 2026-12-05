import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface LaundryTicket { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; ticketnumber?: string | null; customername?: string | null; customerphone?: string | null; servicetype: string; items: number; weight?: number | null; price: number; expressfee: number; totalprice: number; deposit: number; balance: number; dropoffdate: string; dropofftime?: string | null; promiseddate?: string | null; promisedtime?: string | null; pickupdate?: string | null; status: string; specialinstructions?: string | null; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null }
export interface LaundryPricing { id: number; farmid: string; servicetype?: string | null; itemtype: string; price: number; expressmultiplier: number; isactive: boolean; createdat: string }
export interface LaundryDashboard { todayReceived: number; inProgress: number; readyForPickup: number; deliveredToday: number; todayRevenue: number; pendingBalance: number; avgTurnaroundDays: number; overdueTickets: number }
export interface LaundryReport { ticketsByService: Array<{ servicetype: string; count: number; revenue: number }> }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/laundry` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getTickets = () => send<LaundryTicket[]>("GET", "/tickets")
export const createTicket = (d: Partial<LaundryTicket>) => send<{ id: number }>("POST", "/tickets", d)
export const updateTicket = (id: number, d: Partial<LaundryTicket>) => send<void>("PUT", `/tickets/${id}`, d)
export const deleteTicket = (id: number) => send<void>("DELETE", `/tickets/${id}`)
export const getPricing = () => send<LaundryPricing[]>("GET", "/pricing")
export const createPricing = (d: Partial<LaundryPricing>) => send<{ id: number }>("POST", "/pricing", d)
export const updatePricing = (id: number, d: Partial<LaundryPricing>) => send<void>("PUT", `/pricing/${id}`, d)
export const deletePricing = (id: number) => send<void>("DELETE", `/pricing/${id}`)
export const getLaundryDashboard = () => send<LaundryDashboard>("GET", "/dashboard")
export const getLaundryReport = (from: string, to: string) => send<LaundryReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
