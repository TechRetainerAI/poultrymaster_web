// Generic Auto repair garage API client (migration 616): /api/generic-company/{farmId}/garage/...
// Job cards for cars and motorbikes. Every rule (stages, approval, stock reservation, the bill,
// the release rule) is checked by the server; a broken rule comes back as a plain message.

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export type VehicleType = "Car" | "Motorbike"
export type JobStatus =
  | "CheckedIn" | "Diagnosing" | "AwaitingApproval" | "InRepair" | "WaitingParts"
  | "QualityCheck" | "Ready" | "Delivered" | "Cancelled"
export type LineType = "Labour" | "Part" | "OwnerPart" | "Outside"

export interface GarageSettings {
  /** False until the owner saves the settings once. */
  saved: boolean
  jobPrefix: string
  vehicleTypes: VehicleType[]
  labourRate: number
  requireApproval: boolean
  depositPct: number
  allowCredit: boolean
  taxPct: number
  taxOnLabour: boolean
  taxOnParts: boolean
  warrantyDays: number
  warrantyKm: number | null
  serviceDays: number | null
  serviceKm: number | null
  invoiceNote: string | null
}

export interface GarageVehicle {
  vehicleId: number
  vehicleType: VehicleType
  plateNumber: string
  make: string | null
  model: string | null
  year: number | null
  vin: string | null
  colour: string | null
  fuelType: string | null
  lastMileage: number | null
  notes: string | null
  customerId: number | null
  customerName: string | null
  customerPhone: string | null
  jobCount: number
  lastVisit: string | null
  openJobId: number | null
}

export interface GarageVehicleInput {
  vehicleId?: number | null
  vehicleType: VehicleType
  plateNumber: string
  make?: string | null
  model?: string | null
  year?: number | null
  vin?: string | null
  colour?: string | null
  fuelType?: string | null
  lastMileage?: number | null
  notes?: string | null
  customerId?: number | null
}

export interface VehicleHistoryItem {
  jobId: number
  jobNumber: string
  status: JobStatus
  checkinDate: string
  deliveredDate: string | null
  mileageIn: number | null
  complaint: string
  diagnosis: string | null
  isWarranty: boolean
  comebackOfJobNumber: string | null
  total: number
  work: string | null
}

export interface GarageTotals {
  parts: number
  labour: number
  partsDiscount: number
  labourDiscount: number
  tax: number
  taxPct: number
  total: number
  /** Value of extra work still waiting for the customer's approval. */
  pendingExtras: number
  partsCost: number
  outsideCost: number
  deposits: number
  paid: number
  balance: number
  suggestedDeposit: number
}

export interface GarageJobCard {
  jobId: number
  jobNumber: string
  status: JobStatus
  vehicleId: number
  vehicleType: VehicleType
  plateNumber: string
  make: string | null
  model: string | null
  year: number | null
  customerId: number
  customerName: string | null
  customerPhone: string | null
  complaint: string
  checkinDate: string
  promisedDate: string | null
  deliveredDate: string | null
  statusChangedAt: string
  leadStaffId: number | null
  leadStaffName: string | null
  isWarranty: boolean
  isComeback: boolean
  billed: boolean
  extrasPending: boolean
  totals: GarageTotals
}

export interface GarageLine {
  lineId: number
  lineType: LineType
  description: string
  productId: number | null
  serviceId: number | null
  supplierId: number | null
  supplierName: string | null
  quantity: number
  unitPrice: number
  unitCost: number
  amount: number
  staffId: number | null
  staffName: string | null
  done: boolean
  isExtra: boolean
  approved: boolean
  expenseId: number | null
  sku: string | null
  currentStock: number | null
  trackInventory: boolean | null
  reservedElsewhere: number | null
}

export interface GarageLineInput {
  lineId?: number | null
  lineType: LineType
  description?: string | null
  productId?: number | null
  serviceId?: number | null
  supplierId?: number | null
  quantity: number
  unitPrice: number
  unitCost?: number
  staffId?: number | null
}

export interface GaragePayment {
  id: number
  paymentId: number
  kind: "Deposit" | "Payment"
  amount: number
  method: string | null
  date: string
  reference: string | null
  by: string | null
}

export interface GarageHistoryItem {
  from: JobStatus | null
  to: JobStatus | null
  note: string | null
  by: string | null
  at: string
}

export interface GarageJob {
  jobId: number
  jobNumber: string
  status: JobStatus
  /** Where the job may go next (Delivered goes through Deliver). */
  next: JobStatus[]
  checkinDate: string
  promisedDate: string | null
  mileageIn: number | null
  fuelLevel: string | null
  complaint: string
  conditionNotes: string | null
  itemsLeft: string | null
  diagnosis: string | null
  leadStaffId: number | null
  partsDiscount: number
  labourDiscount: number
  isWarranty: boolean
  comebackOfJobId: number | null
  comebackOfJobNumber: string | null
  approvedTotal: number | null
  approvedAt: string | null
  approvedBy: string | null
  approvalNote: string | null
  saleId: number | null
  receiptNumber: string | null
  billedAt: string | null
  billedDate: string | null
  billedBy: string | null
  creditApplied: number
  deliveredDate: string | null
  deliveredBy: string | null
  mileageOut: number | null
  onCredit: boolean
  warrantyUntil: string | null
  warrantyKm: number | null
  nextServiceDate: string | null
  nextServiceMileage: number | null
  cancelReason: string | null
  statusChangedAt: string
  createdBy: string | null
  createdAt: string
  customerId: number
  customerName: string | null
  customerPhone: string | null
  vehicle: GarageVehicle
  totals: GarageTotals
  lines: GarageLine[]
  payments: GaragePayment[]
  history: GarageHistoryItem[]
  comebacks: { jobId: number; jobNumber: string; status: JobStatus; isWarranty: boolean }[]
}

export interface GarageJobInput {
  vehicleId: number
  customerId?: number | null
  checkinDate?: string | null
  promisedDate?: string | null
  mileageIn?: number | null
  fuelLevel?: string | null
  complaint: string
  conditionNotes?: string | null
  itemsLeft?: string | null
  leadStaffId?: number | null
  comebackOfJobId?: number | null
  isWarranty?: boolean
}

export interface GarageReports {
  summary: {
    checkedIn: number; delivered: number; open: number; cancelled: number; avgDays: number | null
    billed: number; profit: number; comebacks: number; owed: number
  }
  byStatus: Partial<Record<JobStatus, number>>
  mechanics: { staffId: number; name: string; jobs: number; tasks: number; labour: number; commissionRate: number; commission: number }[]
  jobs: { jobId: number; jobNumber: string; billedDate: string; plateNumber: string; customerName: string | null
    revenue: number; partsCost: number; outsideCost: number; profit: number; isWarranty: boolean }[]
  comebacks: { jobId: number; jobNumber: string; checkinDate: string; originalJobId: number; originalJobNumber: string
    originalDelivered: string | null; plateNumber: string; complaint: string; isWarranty: boolean; mechanic: string | null; status: JobStatus }[]
  balances: { jobId: number; jobNumber: string; customerName: string | null; customerPhone: string | null; plateNumber: string
    total: number; balance: number; status: JobStatus; deliveredDate: string | null }[]
  serviceDue: { vehicleId: number; plateNumber: string; vehicleType: VehicleType; make: string | null; model: string | null
    customerName: string | null; customerPhone: string | null; lastJobNumber: string; dueDate: string; dueMileage: number | null
    lastMileage: number | null; overdue: boolean }[]
}

// ---------------------------------------------------------------------------

function base(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("Missing farmId in user context.")
  return `/generic-company/${encodeURIComponent(farmId)}/garage`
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

export const getGarageSettings = () => send<GarageSettings>("GET", "/settings")
export const saveGarageSettings = (s: Omit<GarageSettings, "saved">) => send<void>("PUT", "/settings", s)
export const garageSetup = () => send<{ workmanshipServiceId: number; outsideServiceId: number; outsideCategoryId: number }>("POST", "/setup", {})

export const getGarageVehicles = () => send<GarageVehicle[]>("GET", "/vehicles")
export const getGarageVehicle = (id: number) => send<GarageVehicle & { history: VehicleHistoryItem[] }>("GET", `/vehicles/${id}`)
export const saveGarageVehicle = (v: GarageVehicleInput) => send<{ vehicleId: number }>("POST", "/vehicles", v)
export const deleteGarageVehicle = (id: number) => send<void>("DELETE", `/vehicles/${id}`)

export const getGarageJobs = (openOnly = false) => send<GarageJobCard[]>("GET", `/jobs${openOnly ? "?openOnly=true" : ""}`)
export const getGarageJob = (id: number) => send<GarageJob>("GET", `/jobs/${id}`)
export const createGarageJob = (j: GarageJobInput) => send<{ jobId: number }>("POST", "/jobs", j)
export const updateGarageJob = (id: number, data: Record<string, unknown>) => send<void>("PUT", `/jobs/${id}`, data)
export const moveGarageJob = (id: number, status: JobStatus, note?: string | null) =>
  send<void>("POST", `/jobs/${id}/move`, { status, note: note ?? null })
export const approveGarageExtras = (id: number, note?: string | null) =>
  send<void>("POST", `/jobs/${id}/approve-extras`, { note: note ?? null })
export const billGarageJob = (id: number) =>
  send<{ saleId: number | null; total: number; creditApplied: number }>("POST", `/jobs/${id}/bill`, {})
export const payGarageJob = (id: number, p: { amount: number; method: string; date: string; cashAccountId: number; reference?: string | null }) =>
  send<{ paymentId: number }>("POST", `/jobs/${id}/pay`, p)
export const deliverGarageJob = (id: number, d: { mileageOut?: number | null; onCredit?: boolean; nextServiceDate?: string | null; nextServiceMileage?: number | null; note?: string | null }) =>
  send<void>("POST", `/jobs/${id}/deliver`, d)

export const saveGarageLine = (jobId: number, l: GarageLineInput) => send<{ lineId: number }>("POST", `/jobs/${jobId}/lines`, l)
export const deleteGarageLine = (jobId: number, lineId: number) => send<void>("DELETE", `/jobs/${jobId}/lines/${lineId}`)
export const setGarageLineDone = (jobId: number, lineId: number, done: boolean) =>
  send<void>("POST", `/jobs/${jobId}/lines/${lineId}/done`, { done })

export const getGarageReports = (from: string, to: string) =>
  send<GarageReports>("GET", `/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
