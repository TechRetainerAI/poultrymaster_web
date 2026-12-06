import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export interface FreelancerProject { id: number; farmid: string; genericcustomerid?: number | null; customerNameLinked?: string | null; customerPhoneLinked?: string | null; projectname?: string | null; clientname?: string | null; clientemail?: string | null; clientphone?: string | null; description?: string | null; projecttype: string; startdate?: string | null; deadline?: string | null; completeddate?: string | null; budget: number; amountpaid: number; balance: number; status: string; notes?: string | null; createdby?: string | null; createdat: string; genericsaleid?: number | null; totalhours?: number }
export interface FreelancerTimeLog { id: number; farmid: string; projectid: number; projectname?: string | null; logdate: string; hours: number; hourlyrate: number; description?: string | null; billable: boolean; createdat: string }
export interface FreelancerMilestone { id: number; farmid: string; projectid: number; projectname?: string | null; title?: string | null; description?: string | null; duedate?: string | null; amount: number; status: string; completeddate?: string | null; createdat: string }
export interface FreelancerDashboard { activeProjects: number; totalClients: number; thisMonthHours: number; thisMonthRevenue: number; overdueProjects: number; pendingPayments: number; avgProjectValue: number; completedThisMonth: number }
export interface FreelancerReport { projectsByStatus: Array<{ status: string; count: number; value: number }>; hoursByProject: Array<{ projectname: string; hours: number; revenue: number }> }

function base() { const { farmId } = getUserContext(); return `/generic-company/${encodeURIComponent(farmId)}/freelancer` }
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext(); const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }) })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) { const text = await r.text().catch(() => ""); throw new Error(explainHttpError(method, endpoint, r.status, text)) }
  const txt = await r.text(); return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

export const getProjects = () => send<FreelancerProject[]>("GET", "/projects")
export const createProject = (d: Partial<FreelancerProject>) => send<{ id: number }>("POST", "/projects", d)
export const updateProject = (id: number, d: Partial<FreelancerProject>) => send<void>("PUT", `/projects/${id}`, d)
export const deleteProject = (id: number) => send<void>("DELETE", `/projects/${id}`)
export const getTimelogs = (projectId?: number | null) => send<FreelancerTimeLog[]>("GET", `/timelog${projectId ? `?projectId=${projectId}` : ""}`)
export const createTimelog = (d: Partial<FreelancerTimeLog>) => send<{ id: number }>("POST", "/timelog", d)
export const updateTimelog = (id: number, d: Partial<FreelancerTimeLog>) => send<void>("PUT", `/timelog/${id}`, d)
export const deleteTimelog = (id: number) => send<void>("DELETE", `/timelog/${id}`)
export const getMilestones = (projectId?: number | null) => send<FreelancerMilestone[]>("GET", `/milestones${projectId ? `?projectId=${projectId}` : ""}`)
export const createMilestone = (d: Partial<FreelancerMilestone>) => send<{ id: number }>("POST", "/milestones", d)
export const updateMilestone = (id: number, d: Partial<FreelancerMilestone>) => send<void>("PUT", `/milestones/${id}`, d)
export const deleteMilestone = (id: number) => send<void>("DELETE", `/milestones/${id}`)
export const getFreelancerDashboard = () => send<FreelancerDashboard>("GET", "/dashboard")
export const getFreelancerReport = (from: string, to: string) => send<FreelancerReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
