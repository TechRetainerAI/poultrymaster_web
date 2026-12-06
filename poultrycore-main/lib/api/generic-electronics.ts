// Generic Electronics / phone shop API client (migration 553):
//   /api/generic-company/{farmId}/electronics/...
// Shown only to Generic companies whose industry template is "ElectronicsShop".

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

// ---- Types ----

export type DeviceCondition = "New" | "Used" | "Refurbished" | "Faulty"
export type DeviceStatus = "InStock" | "Sold" | "Reserved" | "Returned" | "TradeIn"
export type RepairStatus = "Received" | "Diagnosing" | "AwaitingParts" | "Repairing" | "Ready" | "Collected" | "Cancelled"
export type RepairPriority = "Low" | "Normal" | "High" | "Urgent"
export type WarrantyType = "Shop" | "Supplier" | "Manufacturer"
export type WarrantyStatus = "Active" | "Expired" | "Claimed" | "Voided"
export type TradeInGrade = "A" | "B" | "C" | "D" | "ForParts"
export type TradeInStatus = "Received" | "Testing" | "Refurbishing" | "ForSale" | "Sold" | "Rejected"
export type InstallmentStatus = "Active" | "Completed" | "Defaulted" | "Cancelled"
export type InstallmentFrequency = "Weekly" | "BiWeekly" | "Monthly"

export interface ElectronicsDevice {
  genericelectronicsdeviceid: number
  farmid: string
  genericproductid?: number | null
  imei?: string | null
  imei2?: string | null
  serialnumber?: string | null
  devicename: string
  brand?: string | null
  model?: string | null
  color?: string | null
  storage?: string | null
  ram?: string | null
  condition: DeviceCondition
  status: DeviceStatus
  costprice: number
  sellingprice: number
  supplierid?: number | null
  customerid?: number | null
  saleid?: number | null
  purchasedate?: string | null
  solddate?: string | null
  notes?: string | null
  createdat: string
  updatedat?: string | null
  customerName?: string | null
  supplierName?: string | null
}

export interface RepairPart {
  genericelectronicsrepairpartid: number
  genericelectronicsrepairid: number
  partname: string
  genericproductid?: number | null
  quantity: number
  unitcost: number
  totalcost: number
}

export interface ElectronicsRepair {
  genericelectronicsrepairid: number
  farmid: string
  ticketnumber?: string | null
  customerid?: number | null
  deviceid?: number | null
  devicename: string
  brand?: string | null
  model?: string | null
  imei?: string | null
  faultdescription: string
  diagnosis?: string | null
  status: RepairStatus
  priority: RepairPriority
  receiveddate: string
  estimateddate?: string | null
  completeddate?: string | null
  collecteddate?: string | null
  labourcost: number
  totalpartscost: number
  totalcharge: number
  amountpaid: number
  technicianname?: string | null
  customername?: string | null
  customerphone?: string | null
  notes?: string | null
  createdat: string
  genericsaleid?: number | null
  customerName?: string | null
  parts: RepairPart[]
}

export interface ElectronicsWarranty {
  genericelectronicswarrantyid: number
  farmid: string
  deviceid?: number | null
  customerid?: number | null
  warrantytype: WarrantyType
  startdate: string
  enddate: string
  status: WarrantyStatus
  coveragenotes?: string | null
  devicename?: string | null
  imei?: string | null
  claimcount: number
  maxclaims: number
  createdat: string
  linkedDeviceName?: string | null
  linkedImei?: string | null
  customerName?: string | null
}

export interface ElectronicsTradeIn {
  genericelectronicstradeinid: number
  farmid: string
  customerid?: number | null
  devicename: string
  brand?: string | null
  model?: string | null
  imei?: string | null
  serialnumber?: string | null
  storage?: string | null
  conditiongrade: TradeInGrade
  conditionnotes?: string | null
  offeredprice: number
  resaleprice: number
  status: TradeInStatus
  receiveddate: string
  solddate?: string | null
  createddeviceid?: number | null
  customername?: string | null
  customerphone?: string | null
  notes?: string | null
  createdat: string
  genericsaleid?: number | null
  customerName?: string | null
}

export interface InstallmentPayment {
  genericelectronicsinstallmentpaymentid: number
  genericelectronicsinstallmentid: number
  amount: number
  paymentdate: string
  paymentmethod?: string | null
  reference?: string | null
  notes?: string | null
}

export interface ElectronicsInstallment {
  genericelectronicsinstallmentid: number
  farmid: string
  customerid?: number | null
  deviceid?: number | null
  saleid?: number | null
  customername?: string | null
  customerphone?: string | null
  devicename: string
  totalprice: number
  downpayment: number
  balancedue: number
  totalpaid: number
  numberofinstallments: number
  installmentamount: number
  frequency: InstallmentFrequency
  startdate: string
  nextduedate?: string | null
  status: InstallmentStatus
  notes?: string | null
  createdat: string
  customerName?: string | null
  customerPhoneLinked?: string | null
  deviceImei?: string | null
  payments: InstallmentPayment[]
}

export interface CustomerHistory {
  devices: ElectronicsDevice[]
  repairs: ElectronicsRepair[]
  warranties: ElectronicsWarranty[]
  tradeins: ElectronicsTradeIn[]
  installments: ElectronicsInstallment[]
}

export interface ElectronicsDashboard {
  devicesInStock: number
  devicesSold: number
  stockValue: number
  retailValue: number
  activeRepairs: number
  readyRepairs: number
  activeWarranties: number
  expiringWarranties: number
  pendingTradeIns: number
  activeInstallments: number
  overdueInstallments: number
  installmentBalance: number
}

export interface ElectronicsReport {
  devicesSold: Array<{
    devicename: string; brand?: string; model?: string; imei?: string
    costprice: number; sellingprice: number; solddate: string; condition: string
    customerName?: string
  }>
  repairsCompleted: Array<{
    devicename: string; brand?: string; model?: string
    labourcost: number; totalpartscost: number; totalcharge: number; amountpaid: number
    completeddate: string; customerName?: string
  }>
  totalDeviceRevenue: number
  totalDeviceCost: number
  totalRepairRevenue: number
  totalRepairCosts: number
  installmentCollected: number
}

// ---- Helpers ----

function base(): string {
  const { farmId } = getUserContext()
  return `/generic-company/${encodeURIComponent(farmId)}/electronics`
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext()
  const endpoint = `${base()}${path}`
  const r = await fetch(buildApiUrl(endpoint), {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }),
  })
  if (r.status === 204) return undefined as unknown as T
  if (!r.ok) {
    const text = await r.text().catch(() => "")
    throw new Error(explainHttpError(method, endpoint, r.status, text))
  }
  const txt = await r.text()
  return txt ? (JSON.parse(txt) as T) : (undefined as unknown as T)
}

// ---- Devices ----

export const getDevices = () => send<ElectronicsDevice[]>("GET", "/devices")
export const getDevice = (id: number) => send<ElectronicsDevice>("GET", `/devices/${id}`)
export const searchDevices = (q: string) => send<ElectronicsDevice[]>("GET", `/devices/search?q=${encodeURIComponent(q)}`)
export const createDevice = (data: Partial<ElectronicsDevice>) => send<{ genericelectronicsdeviceid: number }>("POST", "/devices", data)
export const updateDevice = (id: number, data: Partial<ElectronicsDevice>) => send<void>("PUT", `/devices/${id}`, data)
export const deleteDevice = (id: number) => send<void>("DELETE", `/devices/${id}`)
export const quickSellDevice = (id: number, data: { sellingPrice: number; customerName?: string; customerPhone?: string; paymentMethod?: string }) =>
  send<{ deviceid: number; devicename: string; imei?: string; costprice: number; sellingprice: number; profit: number; solddate: string }>("POST", `/devices/${id}/quick-sell`, data)

// ---- Repairs ----

export const getRepairs = () => send<ElectronicsRepair[]>("GET", "/repairs")
export const getRepair = (id: number) => send<ElectronicsRepair>("GET", `/repairs/${id}`)
export const createRepair = (data: Partial<ElectronicsRepair>) => send<{ genericelectronicsrepairid: number }>("POST", "/repairs", data)
export const updateRepair = (id: number, data: Partial<ElectronicsRepair>) => send<void>("PUT", `/repairs/${id}`, data)
export const deleteRepair = (id: number) => send<void>("DELETE", `/repairs/${id}`)
export const addRepairPart = (repairId: number, data: Partial<RepairPart>) => send<{ genericelectronicsrepairpartid: number }>("POST", `/repairs/${repairId}/parts`, data)
export const deleteRepairPart = (partId: number) => send<void>("DELETE", `/repairs/parts/${partId}`)

// ---- Warranties ----

export const getWarranties = () => send<ElectronicsWarranty[]>("GET", "/warranties")
export const createWarranty = (data: Partial<ElectronicsWarranty>) => send<{ genericelectronicswarrantyid: number }>("POST", "/warranties", data)
export const updateWarranty = (id: number, data: Partial<ElectronicsWarranty>) => send<void>("PUT", `/warranties/${id}`, data)
export const claimWarranty = (id: number) => send<void>("POST", `/warranties/${id}/claim`)
export const deleteWarranty = (id: number) => send<void>("DELETE", `/warranties/${id}`)

// ---- Trade-ins ----

export const getTradeIns = () => send<ElectronicsTradeIn[]>("GET", "/trade-ins")
export const createTradeIn = (data: Partial<ElectronicsTradeIn>) => send<{ genericelectronicstradeinid: number }>("POST", "/trade-ins", data)
export const updateTradeIn = (id: number, data: Partial<ElectronicsTradeIn>) => send<void>("PUT", `/trade-ins/${id}`, data)
export const deleteTradeIn = (id: number) => send<void>("DELETE", `/trade-ins/${id}`)

// ---- Installments ----

export const getInstallments = () => send<ElectronicsInstallment[]>("GET", "/installments")
export const createInstallment = (data: Partial<ElectronicsInstallment>) => send<{ genericelectronicsinstallmentid: number }>("POST", "/installments", data)
export const updateInstallment = (id: number, data: Partial<ElectronicsInstallment>) => send<void>("PUT", `/installments/${id}`, data)
export const recordInstallmentPayment = (id: number, data: Partial<InstallmentPayment>) => send<{ genericelectronicsinstallmentpaymentid: number }>("POST", `/installments/${id}/payments`, data)
export const deleteInstallment = (id: number) => send<void>("DELETE", `/installments/${id}`)

// ---- Customer history ----

export const getCustomerHistory = (customerId: number) => send<CustomerHistory>("GET", `/customer-history/${customerId}`)

// ---- Dashboard & reports ----

export const getElectronicsDashboard = () => send<ElectronicsDashboard>("GET", "/dashboard")
export const getElectronicsReport = (from: string, to: string) =>
  send<ElectronicsReport>("GET", `/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
