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
