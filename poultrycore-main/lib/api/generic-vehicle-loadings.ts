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
  items: VehicleLoadingItem[]
}

export const VEHICLE_TYPES = ["Truck", "Van", "Tricycle", "Motorcycle", "MotorKing", "Bicycle", "Other"] as const
export const FUEL_TYPES = ["Petrol", "Diesel", "Electric", "None"] as const
export const VEHICLE_STATUSES = ["Active", "Inactive", "UnderMaintenance"] as const

// ============================================================================
// API Functions
// ============================================================================

const base = (farmId: string) => `/generic-company/${farmId}`

async function get<T>(endpoint: string): Promise<T> {
  const res = await fetch(buildApiUrl(endpoint), { headers: getAuthHeaders() })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

async function post<T>(endpoint: string, body: unknown): Promise<T> {
  const res = await fetch(buildApiUrl(endpoint), {
    method: "POST",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await res.text())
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
  items?: string | null
}

export interface DeliveryExpense {
  expenseCategory: string
  amount: number
  description?: string | null
  notes?: string | null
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
export const reverseDriverReturn = (farmId: string, id: number) => post<{ reversed: boolean }>(`${base(farmId)}/driver-returns/${id}/reverse`, {})
export const uncancelDriverReturn = (farmId: string, id: number) => post<{ uncancelled: boolean }>(`${base(farmId)}/driver-returns/${id}/uncancel`, {})
export const deleteDriverReturn = (farmId: string, id: number) =>
  fetch(buildApiUrl(`${base(farmId)}/driver-returns/${id}`), { method: "DELETE", headers: getAuthHeaders() }).then(r => { if (!r.ok) throw new Error(r.statusText); return r.json() })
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
