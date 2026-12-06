import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface SalonTreatment { id: number; farmid: string; genericproductid?: number | null; productNameLinked?: string | null; productPrice?: number | null; treatmentname: string; category: string; duration: number; price: number; description?: string | null; isactive: boolean; createdat: string }
export interface SalonAppointment { id: number; farmid: string; genericcustomerid?: number | null; clientname?: string | null; clientphone?: string | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; treatmentid?: number | null; treatmentname?: string | null; treatmentprice?: number | null; stylistname?: string | null; appointmentdate: string; appointmenttime?: string | null; status: string; specialrequests?: string | null; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null }
export interface SalonStylist { id: number; farmid: string; fullname: string; phone?: string | null; specialties?: string | null; hiredate?: string | null; isactive: boolean; notes?: string | null; createdat: string }
export interface SalonDashboard { todayAppointments: number; completedToday: number; cancelledToday: number; todayRevenue: number; activeTreatments: number; activeStylists: number; upcomingThisWeek: number; topTreatment?: string | null }
export interface SalonReport { treatmentBreakdown: Array<{ treatmentname: string; count: number; revenue: number }>; stylistPerformance: Array<{ stylistname: string; count: number; revenue: number }> }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/salon` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getTreatments = () => send<SalonTreatment[]>("GET", "/treatments")
export const createTreatment = (d: Partial<SalonTreatment>) => send<{ id: number }>("POST", "/treatments", d)
export const updateTreatment = (id: number, d: Partial<SalonTreatment>) => send<void>("PUT", `/treatments/${id}`, d)
export const deleteTreatment = (id: number) => send<void>("DELETE", `/treatments/${id}`)
export const getSalonAppointments = () => send<SalonAppointment[]>("GET", "/appointments")
export const createSalonAppointment = (d: Partial<SalonAppointment>) => send<{ id: number }>("POST", "/appointments", d)
export const updateSalonAppointment = (id: number, d: Partial<SalonAppointment>) => send<void>("PUT", `/appointments/${id}`, d)
export const deleteSalonAppointment = (id: number) => send<void>("DELETE", `/appointments/${id}`)
export const getStylists = () => send<SalonStylist[]>("GET", "/stylists")
export const createStylist = (d: Partial<SalonStylist>) => send<{ id: number }>("POST", "/stylists", d)
export const updateStylist = (id: number, d: Partial<SalonStylist>) => send<void>("PUT", `/stylists/${id}`, d)
export const deleteStylist = (id: number) => send<void>("DELETE", `/stylists/${id}`)
export const getSalonDashboard = () => send<SalonDashboard>("GET", "/dashboard")
export const getSalonReport = (from: string, to: string) => send<SalonReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
