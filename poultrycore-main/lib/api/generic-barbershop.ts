import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface BarbershopService { id: number; farmid: string; genericproductid?: number | null; productNameLinked?: string | null; productPrice?: number | null; productStock?: number | null; servicename: string; category: string; duration: number; price: number; description?: string | null; isactive: boolean; createdat: string }
export interface BarbershopAppointment { id: number; farmid: string; genericcustomerid?: number | null; customername?: string | null; customerphone?: string | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; serviceid?: number | null; servicename?: string | null; serviceprice?: number | null; appointmentdate: string; appointmenttime?: string | null; chairnumber?: number | null; status: string; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null }
export interface BarbershopWalkin { id: number; farmid: string; genericcustomerid?: number | null; customername?: string | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; serviceid?: number | null; servicename?: string | null; serviceprice?: number | null; chairnumber?: number | null; starttime: string; endtime?: string | null; amountcharged: number; tip: number; status: string; notes?: string | null; createdat: string; genericsaleid?: number | null }
export interface BarbershopDashboard { todayAppointments: number; todayWalkins: number; todayRevenue: number; todayTips: number; activeServices: number; avgServiceDuration: number; completedToday: number; cancelledToday: number }
export interface BarbershopReport { serviceBreakdown: Array<{ servicename: string; count: number; revenue: number }>; dailyRevenue: Array<{ date: string; appointments: number; walkins: number }> }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/barbershop` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getServices = () => send<BarbershopService[]>("GET", "/services")
export const createService = (d: Partial<BarbershopService>) => send<{ id: number }>("POST", "/services", d)
export const updateService = (id: number, d: Partial<BarbershopService>) => send<void>("PUT", `/services/${id}`, d)
export const deleteService = (id: number) => send<void>("DELETE", `/services/${id}`)
export const getAppointments = () => send<BarbershopAppointment[]>("GET", "/appointments")
export const createAppointment = (d: Partial<BarbershopAppointment>) => send<{ id: number }>("POST", "/appointments", d)
export const updateAppointment = (id: number, d: Partial<BarbershopAppointment>) => send<void>("PUT", `/appointments/${id}`, d)
export const deleteAppointment = (id: number) => send<void>("DELETE", `/appointments/${id}`)
export const getWalkins = () => send<BarbershopWalkin[]>("GET", "/walkins")
export const createWalkin = (d: Partial<BarbershopWalkin>) => send<{ id: number }>("POST", "/walkins", d)
export const updateWalkin = (id: number, d: Partial<BarbershopWalkin>) => send<void>("PUT", `/walkins/${id}`, d)
export const deleteWalkin = (id: number) => send<void>("DELETE", `/walkins/${id}`)
export const getBarbershopDashboard = () => send<BarbershopDashboard>("GET", "/dashboard")
export const getBarbershopReport = (from: string, to: string) => send<BarbershopReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)

// Loyalty (745)
export interface BarbershopLoyalty { id: number; totalvisits: number; lastvisitdate?: string | null; rewardearned: boolean; rewardredeemed: boolean; visitsforreward: number; rewardtype: string; rewarddescription?: string | null; discountpercent: number; visitsremaining: number; loyaltyactive: boolean }
export interface BarbershopLoyaltySettings { id: number; visitsforreward: number; rewardtype: string; rewarddescription?: string | null; discountpercent: number; isactive: boolean }
export interface BarbershopLoyaltyRecord { id: number; genericcustomerid: number; customername: string; phonenumber?: string | null; totalvisits: number; lastvisitdate?: string | null; rewardearned: boolean; rewardredeemed: boolean; visitsforreward: number; visitsremaining: number }
export const getLoyalty = (customerId: number) => send<BarbershopLoyalty>("GET", `/loyalty/${customerId}`)
export const incrementLoyalty = (customerId: number) => send<{ totalvisits: number; rewardearned: boolean; visitsremaining: number }>("POST", `/loyalty/${customerId}/increment`)
export const redeemLoyalty = (customerId: number) => send<void>("POST", `/loyalty/${customerId}/redeem`)
export const getLoyaltySettings = () => send<BarbershopLoyaltySettings>("GET", "/loyalty/settings")
export const saveLoyaltySettings = (d: Partial<BarbershopLoyaltySettings>) => send<{ id: number }>("POST", "/loyalty/settings", d)
export const getLoyaltyList = () => send<BarbershopLoyaltyRecord[]>("GET", "/loyalty")

// Memberships (746)
export interface BarbershopMembershipPlan { id: number; farmid: string; planname: string; description?: string | null; price: number; perioddays: number; visitlimit?: number | null; includedservices?: string | null; isactive: boolean; createdat: string }
export interface BarbershopMembership { id: number; farmid: string; genericcustomerid: number; planid: number; planname: string; planprice: number; visitlimit?: number | null; perioddays: number; customername: string; phonenumber?: string | null; startdate: string; enddate: string; visitsused: number; status: string; effectivestatus: string; visitsremaining?: number | null; notes?: string | null }
export interface BarbershopMembershipCheck { hasMembership: boolean; membershipId?: number; planname?: string; enddate?: string; visitlimit?: number | null; visitsused?: number; visitsremaining?: number | null; includedservices?: string | null; isValid?: boolean }
export const getMembershipPlans = () => send<BarbershopMembershipPlan[]>("GET", "/membership-plans")
export const saveMembershipPlan = (id: number | null, d: Partial<BarbershopMembershipPlan>) => send<{ id: number }>(id ? "PUT" : "POST", id ? `/membership-plans/${id}` : "/membership-plans", d)
export const deleteMembershipPlan = (id: number) => send<void>("DELETE", `/membership-plans/${id}`)
export const getMemberships = () => send<BarbershopMembership[]>("GET", "/memberships")
export const saveMembership = (id: number | null, d: Record<string, unknown>) => send<{ id: number }>(id ? "PUT" : "POST", id ? `/memberships/${id}` : "/memberships", d)
export const checkMembership = (customerId: number) => send<BarbershopMembershipCheck>("GET", `/memberships/check/${customerId}`)
export const useMembershipVisit = (membershipId: number) => send<void>("POST", `/memberships/${membershipId}/use-visit`)
