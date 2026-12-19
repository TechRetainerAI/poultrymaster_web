// Generic Cleaning service API client (migration 678): /api/generic-company/{farmId}/cleaning/...
// Bookings and jobs for cleaning companies. Every rule (who may start, what a contract covers,
// the bill, deposits, supplies) is checked by the server; a broken rule comes back as a plain message.

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export type CleanStatus = "Booked" | "InProgress" | "Completed" | "Cancelled"
export type CleanLineType = "Package" | "AddOn" | "Extra"
export type SiteType = "Home" | "Office" | "Shop" | "Church" | "School" | "Other"
export type RepeatEvery = "None" | "Weekly" | "Fortnightly" | "Monthly"

export interface CleanSettings {
  /** False until the owner saves the settings once. */
  saved: boolean
  jobPrefix: string
  depositPct: number
  taxPct: number
  startTime: string
  invoiceNote: string | null
}

export interface CleanService {
  serviceId: number
  serviceName: string
  price: number
  pricingUnit: string | null
  durationMinutes: number | null
  description: string | null
  tasks: string[]
}

export interface CleanSite {
  siteId: number
  customerId: number
  customerName: string | null
  customerPhone: string | null
  siteName: string
  siteType: SiteType
  address: string | null
  landmark: string | null
  rooms: number | null
  sizeNote: string | null
  accessNotes: string | null
  contactName: string | null
  contactPhone: string | null
  jobCount: number
  lastVisit: string | null
  nextVisit: string | null
}

export type CleanSiteInput = {
  [K in keyof Omit<CleanSite, "customerName" | "customerPhone" | "jobCount" | "lastVisit" | "nextVisit">]?: CleanSite[K] | null
} & {
  customerId: number
  siteName: string
}

export interface CleanTotals {
  subtotal: number
  /** Value of the lines paid by a Service Contract (or a free re-clean): shown, not charged. */
  covered: number
  /** Extras added on site (already inside subtotal). */
  extras: number
  discount: number
  tax: number
  taxPct: number
  total: number
  deposits: number
  paid: number
  balance: number
  suppliesCost: number
  suggestedDeposit: number
}

export interface CrewMember { staffId: number; isLead: boolean; name: string }

export interface CleanJobCard {
  jobId: number
  jobNumber: string
  status: CleanStatus
  scheduledDate: string
  startTime: string | null
  endTime: string | null
  customerId: number
  customerName: string | null
  customerPhone: string | null
  siteId: number | null
  siteName: string | null
  siteType: SiteType | null
  address: string | null
  landmark: string | null
  subscriptionId: number | null
  seriesId: number | null
  isReclean: boolean
  billed: boolean
  services: string | null
  crew: CrewMember[]
  tasksDone: number
  tasksTotal: number
  totals: CleanTotals
}

export interface CleanLine {
  lineId: number
  lineType: CleanLineType
  serviceId: number | null
  description: string
  quantity: number
  unitPrice: number
  amount: number
  covered: boolean
  isExtra: boolean
}

export interface CleanTask { taskId: number; task: string; done: boolean; doneBy: string | null; doneAt: string | null }

export interface CleanSupply {
  supplyId: number; productId: number; productName: string | null; unit: string | null; quantity: number
  costPrice: number; currentStock: number | null; trackInventory: boolean | null
}

export interface CleanPayment {
  id: number; paymentId: number; kind: "Deposit" | "Payment"; amount: number; method: string | null
  date: string; reference: string | null; by: string | null
}

export interface CleanHistoryItem { from: CleanStatus | null; to: CleanStatus | null; note: string | null; by: string | null; at: string }

export interface CleanJob extends CleanJobCard {
  instructions: string | null
  discount: number
  recleanOfJobId: number | null
  recleanOfJobNumber: string | null
  subscriptionNumber: string | null
  site: CleanSite | null
  startedAt: string | null
  startedBy: string | null
  completedAt: string | null
  completedBy: string | null
  completionNote: string | null
  saleId: number | null
  receiptNumber: string | null
  billedDate: string | null
  creditApplied: number
  internalUsageId: number | null
  cancelReason: string | null
  createdBy: string | null
  createdAt: string
  seriesCount: number
  lines: CleanLine[]
  tasks: CleanTask[]
  supplies: CleanSupply[]
  payments: CleanPayment[]
  history: CleanHistoryItem[]
  recleans: { jobId: number; jobNumber: string; status: CleanStatus }[]
}

export interface CleanLineInput {
  lineType: CleanLineType
  serviceId?: number | null
  description?: string | null
  quantity?: number
  unitPrice?: number | null
}

export interface CleanJobInput {
  customerId: number
  siteId?: number | null
  subscriptionId?: number | null
  scheduledDate: string
  startTime?: string | null
  endTime?: string | null
  instructions?: string | null
  discount?: number
  recleanOfJobId?: number | null
  lines: CleanLineInput[]
  crew: { staffId: number; isLead?: boolean }[]
  repeat?: { every: RepeatEvery; count: number }
}

export interface CrewDayRow {
  staffId: number; name: string; role: string | null
  jobs: { jobId: number; jobNumber: string; startTime: string | null; endTime: string | null; status: CleanStatus }[]
}

export interface CleanReports {
  summary: {
    booked: number; completed: number; cancelled: number; open: number; overdue: number
    billed: number; revenue: number; supplies: number; covered: number; recleans: number; owed: number
  }
  crew: { staffId: number; name: string; jobs: number; led: number; value: number; recleans: number }[]
  services: { description: string; jobs: number; value: number; covered: number }[]
  jobs: { jobId: number; jobNumber: string; billedDate: string; customerName: string | null; siteName: string | null
    revenue: number; supplies: number; margin: number; balance: number; isReclean: boolean }[]
  balances: { jobId: number; jobNumber: string; customerName: string | null; customerPhone: string | null
    billedDate: string; total: number; balance: number }[]
}

// ---------------------------------------------------------------------------

function base(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("Missing farmId in user context.")
  return `/generic-company/${encodeURIComponent(farmId)}/cleaning`
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) {
    const text = await r.text().catch(() => "")
    throw new Error(explainHttpError(method, endpoint, r.status, text))
  }
  const txt = r.status === 204 ? "" : await r.text()
  return (txt ? JSON.parse(txt) : null) as T
}

const q = (s: string) => encodeURIComponent(s)

export const getCleanSettings = () => send<CleanSettings>("GET", "/settings")
export const saveCleanSettings = (s: Omit<CleanSettings, "saved">) => send<void>("PUT", "/settings", s)
export const getCleanServices = () => send<CleanService[]>("GET", "/services")
export const saveCleanChecklist = (serviceId: number, tasks: string[]) => send<void>("PUT", `/services/${serviceId}/tasks`, tasks)

export const getCleanSites = () => send<CleanSite[]>("GET", "/sites")
export const saveCleanSite = (s: CleanSiteInput) => send<{ siteId: number }>("POST", "/sites", s)
export const deleteCleanSite = (id: number) => send<void>("DELETE", `/sites/${id}`)

export const getCleanJobs = (from: string, to: string) => send<CleanJobCard[]>("GET", `/jobs?from=${q(from)}&to=${q(to)}`)
export const getCrewDay = (date: string) => send<CrewDayRow[]>("GET", `/crew-day?date=${q(date)}`)
export const getCleanJob = (id: number) => send<CleanJob>("GET", `/jobs/${id}`)
export const createCleanJob = (j: CleanJobInput) => send<{ jobId: number }>("POST", "/jobs", j)
export const updateCleanJob = (id: number, data: Record<string, unknown>) => send<void>("PUT", `/jobs/${id}`, data)
export const startCleanJob = (id: number) => send<void>("POST", `/jobs/${id}/start`, {})
export const cancelCleanJob = (id: number, reason: string) => send<void>("POST", `/jobs/${id}/cancel`, { note: reason })
export const completeCleanJob = (id: number, note?: string | null) =>
  send<{ saleId: number | null; total: number; creditApplied: number; internalUsageId: number | null }>("POST", `/jobs/${id}/complete`, { note: note ?? null })
export const payCleanJob = (id: number, p: { amount: number; method: string; date: string; cashAccountId: number; reference?: string | null }) =>
  send<{ paymentId: number }>("POST", `/jobs/${id}/pay`, p)

export const addCleanLine = (jobId: number, l: CleanLineInput) => send<{ lineId: number }>("POST", `/jobs/${jobId}/lines`, l)
export const deleteCleanLine = (jobId: number, lineId: number) => send<void>("DELETE", `/jobs/${jobId}/lines/${lineId}`)
export const addCleanTask = (jobId: number, task: string) => send<{ taskId: number }>("POST", `/jobs/${jobId}/tasks`, { task })
export const setCleanTaskDone = (jobId: number, taskId: number, done: boolean) =>
  send<void>("POST", `/jobs/${jobId}/tasks/${taskId}/done`, { done })
export const deleteCleanTask = (jobId: number, taskId: number) => send<void>("DELETE", `/jobs/${jobId}/tasks/${taskId}`)
export const saveCleanSupply = (jobId: number, productId: number, quantity: number) =>
  send<void>("POST", `/jobs/${jobId}/supplies`, { productId, quantity })
export const deleteCleanSupply = (jobId: number, supplyId: number) => send<void>("DELETE", `/jobs/${jobId}/supplies/${supplyId}`)

export const getCleanReports = (from: string, to: string) =>
  send<CleanReports>("GET", `/reports?from=${q(from)}&to=${q(to)}`)
