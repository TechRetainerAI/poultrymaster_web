/**
 * Generic Crop Production & Harvest Management API (migration 668).
 * Farms, fields, production cycles, costs, materials, and dashboard.
 */

import { buildApiUrl, getAuthHeaders } from "./config"

// ============================================================================
// Types
// ============================================================================

export interface CropFarm {
  genericFarmId: number
  farmId: string
  farmName: string
  location?: string | null
  farmSize?: number | null
  areaUnit: string
  description?: string | null
  isActive: boolean
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface CropField {
  genericFieldId: number
  farmId: string
  genericFarmId?: number | null
  farmName?: string | null
  fieldName: string
  location?: string | null
  fieldSize?: number | null
  areaUnit: string
  soilType?: string | null
  description?: string | null
  isActive: boolean
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface ProductionCycle {
  genericProductionCycleId: number
  farmId: string
  cycleName: string
  genericProductId?: number | null
  productName?: string | null
  genericFarmId?: number | null
  farmName?: string | null
  genericFieldId?: number | null
  fieldName?: string | null
  genericProjectId?: number | null
  cropVariety?: string | null
  harvestMethod: string
  productionStartDate?: string | null
  plantingDate?: string | null
  expectedHarvestStartDate?: string | null
  expectedCompletionDate?: string | null
  productionArea?: number | null
  areaUnit: string
  expectedTotalYield?: number | null
  yieldUnit: string
  estimatedProductionBudget: number
  costingMethod: string
  costRecognitionPolicy: string
  continuousPeriodType?: string | null
  actualTotalYield: number
  actualTotalCost: number
  costPerUnit: number
  status: string
  responsibleStaffId?: number | null
  notes?: string | null
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
  completedAt?: string | null
  finalizedAt?: string | null
  finalizedBy?: string | null
  // Aggregates
  totalCosts: number
  totalHarvested: number
  harvestCount: number
}

export interface ProductionCost {
  genericProductionCostId: number
  farmId: string
  genericProductionCycleId: number
  sourceType: string
  sourceId?: number | null
  sourceLineId?: number | null
  description?: string | null
  costCategory?: string | null
  costAmount: number
  allocatedAmount: number
  allocationMethod: string
  allocationPercent?: number | null
  taxAmount: number
  recoverableTax: number
  nonRecoverableTax: number
  recognitionStatus: string
  recognizedAmount: number
  deferredAmount: number
  productionPeriodStart?: string | null
  productionPeriodEnd?: string | null
  costDate?: string | null
  status: string
  approvedBy?: string | null
  approvedAt?: string | null
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface ProductionMaterial {
  genericProductionMaterialId: number
  farmId: string
  genericProductionCycleId: number
  genericProductId: number
  productName?: string | null
  genericProjectId?: number | null
  quantity: number
  unit: string
  unitFactor: number
  acquisitionCost: number
  previouslyExpensedAmount: number
  deferredAmount: number
  usageDate?: string | null
  purpose?: string | null
  notes?: string | null
  status: string
  approvedBy?: string | null
  approvedAt?: string | null
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface CropDashboard {
  activeCycles: number
  draftCycles: number
  completedCycles: number
  totalProductionCost: number
  totalHarvested: number
  cyclesRequiringReconciliation: number
  unclassifiedCosts: number
}

// ============================================================================
// Constants
// ============================================================================

export const HARVEST_METHODS = [
  { value: "Single", label: "Single Harvest" },
  { value: "Multiple", label: "Multiple Harvests" },
  { value: "Continuous", label: "Continuous Production" },
] as const

export const COSTING_METHODS = [
  { value: "Automatic", label: "Automatic Production Cost" },
  { value: "Manual", label: "Manual Production Cost" },
  { value: "Estimated", label: "Estimated Production Cost" },
] as const

export const COST_RECOGNITION_POLICIES = [
  { value: "ExpenseAsIncurred", label: "Expense as Incurred" },
  { value: "DeferredProductionCost", label: "Deferred Production Cost" },
] as const

export const CYCLE_STATUSES = [
  "Draft", "Planned", "Active", "ReadyForHarvest", "Harvesting",
  "HarvestCompleted", "ReconciliationRequired", "Finalized", "Suspended", "Cancelled",
] as const

export const COST_CATEGORIES = [
  "LandPreparation", "Seeds", "Fertilizer", "Chemicals", "Labour",
  "Irrigation", "Machinery", "Harvesting", "Transport", "Other",
] as const

export const AREA_UNITS = ["acres", "hectares", "sqm"] as const

// ============================================================================
// API Functions
// ============================================================================

const base = (farmId: string) => `/generic-company/${farmId}/crop-production`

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

async function del(endpoint: string): Promise<void> {
  const res = await fetch(buildApiUrl(endpoint), { method: "DELETE", headers: getAuthHeaders() })
  if (!res.ok) throw new Error(await res.text())
}

// --- Farms ---
export const getCropFarms = (farmId: string) => get<CropFarm[]>(`${base(farmId)}/farms`)
export const saveCropFarm = (farmId: string, data: Partial<CropFarm>) => post<{ id: number }>(`${base(farmId)}/farms`, data)
export const deleteCropFarm = (farmId: string, id: number) => del(`${base(farmId)}/farms/${id}`)

// --- Fields ---
export const getCropFields = (farmId: string) => get<CropField[]>(`${base(farmId)}/fields`)
export const saveCropField = (farmId: string, data: Partial<CropField>) => post<{ id: number }>(`${base(farmId)}/fields`, data)

// --- Production Cycles ---
export const getProductionCycles = (farmId: string, status?: string) => {
  const qs = status ? `?status=${encodeURIComponent(status)}` : ""
  return get<ProductionCycle[]>(`${base(farmId)}/cycles${qs}`)
}
export const getProductionCycle = (farmId: string, id: number) => get<ProductionCycle>(`${base(farmId)}/cycles/${id}`)
export const saveProductionCycle = (farmId: string, data: Partial<ProductionCycle>) => post<{ id: number }>(`${base(farmId)}/cycles`, data)
export const updateCycleStatus = (farmId: string, id: number, status: string) => post<void>(`${base(farmId)}/cycles/${id}/status`, { status })

// --- Production Costs ---
export const getProductionCosts = (farmId: string, cycleId: number) => get<ProductionCost[]>(`${base(farmId)}/cycles/${cycleId}/costs`)
export const saveProductionCost = (farmId: string, data: Partial<ProductionCost>) => post<{ id: number }>(`${base(farmId)}/costs`, data)

// --- Production Materials ---
export const getProductionMaterials = (farmId: string, cycleId: number) => get<ProductionMaterial[]>(`${base(farmId)}/cycles/${cycleId}/materials`)
export const saveProductionMaterial = (farmId: string, data: Partial<ProductionMaterial>) => post<{ id: number }>(`${base(farmId)}/materials`, data)

// --- Dashboard ---
export const getCropDashboard = (farmId: string) => get<CropDashboard>(`${base(farmId)}/dashboard`)
