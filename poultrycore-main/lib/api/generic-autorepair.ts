import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface RepairPart { id: number; farmid: string; jobid: number; genericproductid?: number | null; productNameLinked?: string | null; productStock?: number | null; partname: string; partnumber?: string | null; quantity: number; unitcost: number; totalcost: number; supplier?: string | null; isstocked: boolean; createdat: string }
export interface RepairJob { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; jobnumber?: string | null; vehiclemake?: string | null; vehiclemodel?: string | null; vehicleyear?: number | null; platenumber?: string | null; ownername?: string | null; ownerphone?: string | null; complaint?: string | null; diagnosis?: string | null; status: string; estimatedcost: number; actualcost: number; laborhours: number; laborrate: number; startdate?: string | null; completiondate?: string | null; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null; parts: RepairPart[] }
export interface AutoRepairDashboard { activeJobs: number; completedThisMonth: number; waitingParts: number; todayReceived: number; monthlyRevenue: number; monthlyPartsCost: number; monthlyLaborRevenue: number; avgCompletionDays: number }
export interface AutoRepairReport { jobsByStatus: Array<{ status: string; count: number }>; totalRevenue: number }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/autorepair` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getJobs = () => send<RepairJob[]>("GET", "/jobs")
export const createJob = (d: Partial<RepairJob>) => send<{ id: number }>("POST", "/jobs", d)
export const updateJob = (id: number, d: Partial<RepairJob>) => send<void>("PUT", `/jobs/${id}`, d)
export const deleteJob = (id: number) => send<void>("DELETE", `/jobs/${id}`)
export const createPart = (d: Partial<RepairPart>) => send<{ id: number }>("POST", "/parts", d)
export const updatePart = (id: number, d: Partial<RepairPart>) => send<void>("PUT", `/parts/${id}`, d)
export const deletePart = (id: number) => send<void>("DELETE", `/parts/${id}`)
export const getAutoRepairDashboard = () => send<AutoRepairDashboard>("GET", "/dashboard")
export const getAutoRepairReport = (from: string, to: string) => send<AutoRepairReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
