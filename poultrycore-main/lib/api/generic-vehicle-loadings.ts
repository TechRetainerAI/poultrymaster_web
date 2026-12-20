/**
 * Generic Vehicles & Vehicle Loadings API (migration 636).
 */
import { buildApiUrl, getAuthHeaders } from "./config"

// ============================================================================
// Types
// ============================================================================

export interface GenericVehicle {
  genericVehicleId: number
  farmId: string
  vehicleName: string
  vehicleType: string
  registrationNumber?: string | null
  capacityUnits?: number | null
  capacityDescription?: string | null
  fuelType?: string | null
  defaultDriverId?: number | null
  defaultDriverName?: string | null
  status: string
  notes?: string | null
  createdAt: string
}

export interface GenericVehicleInput {
  genericVehicleId?: number | null
  vehicleName: string
  vehicleType: string
  registrationNumber?: string | null
  capacityUnits?: number | null
  capacityDescription?: string | null
  fuelType?: string | null
  defaultDriverId?: number | null
  status: string
  notes?: string | null
}

export interface VehicleLoadingItem {
  genericVehicleLoadingItemId?: number
  genericProductId: number
  productName?: string | null
  quantityLoaded: number
  unit?: string | null
  unitPrice: number
  expectedAmount?: number
  notes?: string | null
  /** 694 */
  genericProjectId?: number | null
  projectName?: string | null
  /** Direct = stock for direct sales; Order = a customer order's stock (base units). */
  loadPurpose?: "Direct" | "Order" | string
  genericDeliveryAssignmentItemId?: number | null
}

export interface VehicleLoading {
  genericVehicleLoadingId: number
  farmId: string
  loadDate: string
  genericVehicleId?: number | null
  genericDriverId?: number | null
  genericRouteId?: number | null
  driverAssistantName?: string | null
  openingCashWithDriver: number
  totalExpectedSales: number
  status: string
  notes?: string | null
  createdBy?: string | null
  createdAt: string
  approvedBy?: string | null
  approvedAt?: string | null
  driverName?: string | null
  vehicleName?: string | null
  routeName?: string | null
  vehicleRegistration?: string | null
  itemCount?: number
  totalQuantityLoaded?: number
  items?: VehicleLoadingItem[]
}

export interface VehicleLoadingCreateInput {
  loadDate?: string | null
  genericVehicleId?: number | null
  genericDriverId?: number | null
  genericRouteId?: number | null
  driverAssistantName?: string | null
  openingCashWithDriver: number
  notes?: string | null
  items: VehicleLoadingItem[]
}

export interface VehicleLoadingReloadInput {
  openingCashWithDriver?: number | null
  notes?: string | null
  /** Omit / empty = keep the current lines (header-only edit). */
  items?: VehicleLoadingItem[]
  genericDriverId?: number | null
  genericVehicleId?: number | null
  genericRouteId?: number | null
  driverAssistantName?: string | null
  loadDate?: string | null
}

/** 694: a run with direct stock and/or customer orders, saved (and loaded) in one transaction. */
export interface VehicleLoadingCreateWithOrdersInput {
  loadDate?: string | null
  genericVehicleId?: number | null
  genericDriverId?: number | null
  genericRouteId?: number | null
  driverAssistantName?: string | null
  openingCashWithDriver: number
  notes?: string | null
  deliveryType: "DirectSales" | "CustomerOrder" | "Mixed" | string
  items: VehicleLoadingItem[]
  orders: { genericCustomerOrderId: number; items?: { genericCustomerOrderItemId: number; quantity: number }[] | null }[]
  /** true (default) = load now: stock leaves the warehouse. */
  approve?: boolean
}

export const VEHICLE_TYPES = ["Truck", "Van", "Tricycle", "Motorcycle", "MotorKing", "Bicycle", "Other"] as const
export const FUEL_TYPES = ["Petrol", "Diesel", "Electric", "None"] as const
export const VEHICLE_STATUSES = ["Active", "Inactive", "UnderMaintenance"] as const

// ============================================================================
// API Functions
// ============================================================================

const base = (farmId: string) => `/generic-company/${farmId}`

/** Turns an API error body ({ message } / ProblemDetails / text) into a readable message. */
async function errorText(res: Response): Promise<string> {
  const raw = await res.text()
  try {
    const j = JSON.parse(raw)
    if (j?.message) return String(j.message)
    if (j?.title) return String(j.title)
  } catch { /* not JSON */ }
  return raw || res.statusText || `Request failed (${res.status})`
}

async function get<T>(endpoint: string): Promise<T> {
  const res = await fetch(buildApiUrl(endpoint), { headers: getAuthHeaders() })
  if (!res.ok) throw new Error(await errorText(res))
  return res.json()
}

async function post<T>(endpoint: string, body: unknown): Promise<T> {
  const res = await fetch(buildApiUrl(endpoint), {
    method: "POST",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await errorText(res))
  return res.json()
}

// --- Vehicles ---
export const getVehicles = (farmId: string) => get<GenericVehicle[]>(`${base(farmId)}/vehicles`)
export const upsertVehicle = (farmId: string, m: GenericVehicleInput) => post<{ id: number }>(`${base(farmId)}/vehicles`, m)

// --- Vehicle Loadings ---
export const getVehicleLoadings = (farmId: string, status?: string) => {
  const p = new URLSearchParams(); if (status) p.set("status", status)
  return get<VehicleLoading[]>(`${base(farmId)}/vehicle-loadings${p.toString() ? `?${p}` : ""}`)
}
export const getVehicleLoading = (farmId: string, id: number) => get<VehicleLoading>(`${base(farmId)}/vehicle-loadings/${id}`)
export const getVehicleLoadingItems = (farmId: string, id: number) => get<VehicleLoadingItem[]>(`${base(farmId)}/vehicle-loadings/${id}/items`)
export const createVehicleLoading = (farmId: string, m: VehicleLoadingCreateInput) => post<{ id: number }>(`${base(farmId)}/vehicle-loadings`, m)
export const approveVehicleLoading = (farmId: string, id: number) => post<{ approved: boolean }>(`${base(farmId)}/vehicle-loadings/${id}/approve`, {})
export const voidVehicleLoading = (farmId: string, id: number) => post<{ voided: boolean }>(`${base(farmId)}/vehicle-loadings/${id}/void`, {})
export const createVehicleLoadingWithOrders = (farmId: string, m: VehicleLoadingCreateWithOrdersInput) => post<{ id: number }>(`${base(farmId)}/vehicle-loadings/create-with-orders`, m)
export const reloadVehicleLoading = (farmId: string, id: number, m: VehicleLoadingReloadInput) => post<{ reloaded: boolean }>(`${base(farmId)}/vehicle-loadings/${id}/reload`, m)

// ============================================================================
// Driver Returns (migration 637)
// ============================================================================

export interface DriverReturn {
  genericDriverReturnId: number
  farmId: string
  genericVehicleLoadingId: number
  returnDate: string
  totalQuantitySold: number
  totalQuantityReturned: number
  totalQuantityDamaged: number
  totalQuantityShort: number
  cashCollected: number
  moMoCollected: number
  bankCollected: number
  creditSalesAmount: number
  cashReturnedByDriver: number
  approvedDeliveryExpenses: number
  totalExpectedCash: number
  totalAccountedFor: number
  shortageAmount: number
  overageAmount: number
  salesPostingMode: string
  status: string
  notes?: string | null
  createdBy?: string | null
  createdAt: string
  approvedBy?: string | null
  approvedAt?: string | null
  driverName?: string | null
  vehicleName?: string | null
  routeName?: string | null
  loadDate?: string | null
  /** 693 */
  primaryCustomerId?: number | null
  genericDriverId?: number | null
  genericVehicleId?: number | null
  genericRouteId?: number | null
}

export interface DriverReturnItem {
  genericDriverReturnItemId?: number
  genericProductId: number
  productName?: string | null
  quantityLoaded: number
  quantitySold: number
  quantityReturned: number
  quantityDamaged: number
  unitPrice: number
  expectedSales?: number
  notes?: string | null
  /** 694: lines are per product and project; the order part is counted on the orders */
  genericProjectId?: number | null
  projectName?: string | null
  orderDelivered?: number
  orderReturned?: number
  orderDamaged?: number
  /** Loaded minus the customer-order stock: sold + returned + damaged must equal this. */
  directLoaded?: number
}

export interface DriverReturnCustomerSale {
  genericCustomerId?: number | null
  customerLabel?: string | null
  totalAmount: number
  cashPaid: number
  moMoPaid: number
  bankPaid: number
  creditAmount: number
  notes?: string | null
  /** JSON array text: [{ genericProductId, productName, quantity, unitPrice }] */
  items?: string | null
  generatedSaleId?: number | null
}

export interface DeliveryExpense {
  genericDeliveryExpenseId?: number
  expenseCategory: string
  amount: number
  description?: string | null
  isApproved?: boolean
  notes?: string | null
}

/** Customer-sale items come back as JSON text (older rows: JSON text inside a JSON string). */
export function parseCustomerSaleItems(items?: string | null): { genericProductId: number; productName?: string; quantity: number; unitPrice: number }[] {
  if (!items) return []
  try {
    let v: unknown = JSON.parse(items)
    if (typeof v === "string") v = JSON.parse(v)
    return Array.isArray(v) ? (v as any[]) : []
  } catch {
    return []
  }
}

export interface DriverReturnCreateInput {
  genericVehicleLoadingId: number
  returnDate?: string | null
  cashCollected: number
  moMoCollected: number
  bankCollected: number
  creditSalesAmount: number
  cashReturnedByDriver: number
  salesPostingMode: string
  primaryCustomerId?: number | null
  notes?: string | null
  items: DriverReturnItem[]
  customerSales?: DriverReturnCustomerSale[]
  expenses?: DeliveryExpense[]
  /** Editing a Draft: the return this one replaces. */
  replaceReturnId?: number | null
  /** 694: customer-order outcomes (optional when already recorded on the run). */
  orders?: OrderOutcomeInput[]
}

/** 694: what happened at one customer-order stop. Quantities are in the order's units. */
export interface OrderOutcomeInput {
  genericDeliveryAssignmentId: number
  outcome?: string | null
  failureReason?: string | null
  recipientName?: string | null
  recipientContact?: string | null
  driverNotes?: string | null
  deliveryDate?: string | null
  cashPaid: number
  moMoPaid: number
  bankPaid: number
  /** 699: account each payment goes into (null = default for the method) */
  cashAccountId?: number | null
  moMoAccountId?: number | null
  bankAccountId?: number | null
  items: { genericDeliveryAssignmentItemId: number; deliveredQuantity: number; refusedQuantity: number; damagedQuantity: number }[]
}

export const EXPENSE_CATEGORIES = ["Fuel", "ChopMoney", "LoadingBoys", "Toll", "Repair", "PhoneCredit", "Other"] as const

// --- Driver Returns ---
export const getDriverReturns = (farmId: string, status?: string) => {
  const p = new URLSearchParams(); if (status) p.set("status", status)
  return get<DriverReturn[]>(`${base(farmId)}/driver-returns${p.toString() ? `?${p}` : ""}`)
}
export const getDriverReturnItems = (farmId: string, id: number) => get<DriverReturnItem[]>(`${base(farmId)}/driver-returns/${id}/items`)
export const getDriverReturnCustomerSales = (farmId: string, id: number) => get<DriverReturnCustomerSale[]>(`${base(farmId)}/driver-returns/${id}/customer-sales`)
export const getDriverReturnExpenses = (farmId: string, id: number) => get<DeliveryExpense[]>(`${base(farmId)}/driver-returns/${id}/expenses`)
export const getDeliveryExpenses = (farmId: string) => get<DeliveryExpense[]>(`${base(farmId)}/driver-returns/expenses`)
export const createDriverReturn = (farmId: string, m: DriverReturnCreateInput) => post<{ id: number }>(`${base(farmId)}/driver-returns`, m)
export const approveReconcileDriverReturn = (farmId: string, id: number) => post<{ approved: boolean }>(`${base(farmId)}/driver-returns/${id}/approve-reconcile`, {})
export const cancelDriverReturn = (farmId: string, id: number) => post<{ cancelled: boolean }>(`${base(farmId)}/driver-returns/${id}/cancel`, {})
export const reverseDriverReturn = (farmId: string, id: number, reason?: string) => post<{ reversed: boolean }>(`${base(farmId)}/driver-returns/${id}/reverse`, { reason })
export const uncancelDriverReturn = (farmId: string, id: number) => post<{ uncancelled: boolean }>(`${base(farmId)}/driver-returns/${id}/uncancel`, {})
export const deleteDriverReturn = (farmId: string, id: number) =>
  fetch(buildApiUrl(`${base(farmId)}/driver-returns/${id}`), { method: "DELETE", headers: getAuthHeaders() }).then(async r => { if (!r.ok) throw new Error(await errorText(r)); return r.json() })
export const updateDriverReturnPostingMode = (farmId: string, id: number, salesPostingMode: string, primaryCustomerId?: number | null) =>
  post<{ updated: boolean }>(`${base(farmId)}/driver-returns/${id}/posting-mode`, { salesPostingMode, primaryCustomerId })

// --- Driver Shortages (638) ---
export interface DriverShortage {
  genericDriverShortageId: number
  genericDriverId?: number | null
  driverName?: string | null
  genericVehicleLoadingId?: number | null
  genericDriverReturnId?: number | null
  shortageDate: string
  expectedAmount: number
  actualAmount: number
  shortageAmount: number
  status: string
  reason?: string | null
  resolvedBy?: string | null
  resolvedAt?: string | null
  notes?: string | null
}

export const getDriverShortages = (farmId: string, status?: string) => {
  const p = new URLSearchParams(); if (status) p.set("status", status)
  return get<DriverShortage[]>(`${base(farmId)}/driver-returns/shortages${p.toString() ? `?${p}` : ""}`)
}
export const resolveDriverShortage = (farmId: string, id: number, status: string, reason?: string) =>
  post<{ resolved: boolean }>(`${base(farmId)}/driver-returns/shortages/${id}/resolve`, { status, reason })

// --- Reports (639) ---
export const getDriverCollectionReport = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<any[]>(`${base(farmId)}/driver-returns/reports/driver-collection${p.toString() ? `?${p}` : ""}`)
}

// --- Driver-Employee linking (643) ---
export const listDriversForFarm = (farmId: string) => get<any[]>(`${base(farmId)}/drivers/list-for-farm?farmId=${farmId}`)
export const createDriverFromEmployee = (farmId: string, body: {
  farmId: string; employeeUserId: string; role?: string;
  licenseNumber?: string; defaultVehicleId?: number; defaultRouteId?: number;
  basePay?: number; commissionRate?: number; commissionBasis?: string; notes?: string;
}) => post<any>(`${base(farmId)}/drivers/from-employee`, body)
export const getEmployeeJobRoles = (farmId: string, employeeUserId: string) =>
  get<string[]>(`${base(farmId)}/drivers/job-roles?farmId=${farmId}&employeeUserId=${employeeUserId}`)
export const setEmployeeJobRoles = (farmId: string, employeeUserId: string, rolesCsv: string) =>
  post<void>(`${base(farmId)}/drivers/job-roles`, { farmId, employeeUserId, rolesCsv })
