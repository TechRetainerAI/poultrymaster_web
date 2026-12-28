// Generic Car dealership API client (migration 553): /api/generic-company/{farmId}/cars/...
// Shown only to Generic companies whose industry template is "CarDealership".
// Cost and profit fields come back null for staff: only the owner / an admin sees them.

import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"

export type CarCondition = "BrandNew" | "ForeignUsed" | "GhanaUsed"
export type CarAcquisition = "Import" | "Distributor" | "LocalPurchase" | "TradeIn" | "Consignment"
export type CarStatus =
  | "Draft" | "Ordered" | "AwaitingShipment" | "InTransit" | "AtPort" | "Clearing" | "Received" | "InPrep" | "Available"
  | "Reserved" | "SoldPendingDvla" | "Delivered" | "Withdrawn" | "Returned" | "WrittenOff"
export type CarCostType =
  | "Purchase" | "Freight" | "Insurance" | "ImportDuty" | "VatLevies" | "OveragePenalty" | "ClearingAgent"
  | "PortCharges" | "Demurrage" | "Haulage" | "Registration" | "Repairs" | "Bodywork" | "Tyres" | "Detailing"
  | "Inspection" | "Other"
export type CarPaymentPlan = "Full" | "Instalment" | "BankFinance"

/** What a car record holds (also the body of create / update). */
export interface CarVehicleInput {
  stockNumber?: string | null
  vin: string
  make: string
  model: string
  trimLevel?: string | null
  yearMade?: number | null
  engineCc?: number | null
  fuelType?: string | null
  transmission?: string | null
  drivetrain?: string | null
  bodyType?: string | null
  steering?: "LHD" | "RHD"
  exteriorColour?: string | null
  interiorColour?: string | null
  mileage?: number | null
  mileageUnit?: "km" | "miles"
  plateNo?: string | null
  plateCountry?: string | null
  keyCount?: number | null
  condition: CarCondition
  acquisition: CarAcquisition
  status?: CarStatus | null
  askingPrice?: number | null
  floorPrice?: number | null
  sourceName?: string | null
  sourceCountry?: string | null
  purchaseDate?: string | null
  genericProductId?: number | null
  genericSupplierId?: number | null
  genericPurchaseId?: number | null
  foreignPrice?: number | null
  currency?: string | null
  exchangeRate?: number | null
  blNumber?: string | null
  vesselName?: string | null
  containerNo?: string | null
  icumsRef?: string | null
  ccvrRef?: string | null
  eta?: string | null
  arrivedDate?: string | null
  clearedDate?: string | null
  ownerName?: string | null
  ownerPhone?: string | null
  ownerGhanaCard?: string | null
  ownerAddress?: string | null
  hasVrc?: boolean
  hasTitle?: boolean
  hasCustomsPapers?: boolean
  roadworthyExpiry?: string | null
  insuranceExpiry?: string | null
  customsVerified?: boolean
  lienCleared?: boolean
  policeCleared?: boolean
  consignOwnerPrice?: number | null
  consignCommissionPct?: number | null
  photoUrl?: string | null
  notes?: string | null
  dateReceived?: string | null
}

export interface CarInstalment { dueNo: number; dueDate: string; amount: number }

export interface CarCheque {
  genericCarChequeId: number
  chequeNo: string
  bankName?: string | null
  chequeDate: string
  amount: number
  status: "Pending" | "Cleared" | "Bounced"
  paymentRef?: string | null
  statusDate?: string | null
  notes?: string | null
}

export interface CarGatePass {
  keys?: number | null
  spareTyre?: boolean
  jackAndTools?: boolean
  triangle?: boolean
  fireExtinguisher?: boolean
  manual?: boolean
  documents?: string[]
  fuelLevel?: string | null
  mileageOut?: number | null
  remarks?: string | null
}

export interface CarSale {
  genericCarSaleId: number
  genericSaleId: number
  genericCustomerId?: number | null
  saleDate: string
  buyerType: "Individual" | "Company"
  buyerName: string
  buyerPhone?: string | null
  buyerEmail?: string | null
  buyerAddress?: string | null
  buyerGhanaCard?: string | null
  companyName?: string | null
  companyTin?: string | null
  companyRegNo?: string | null
  contactPerson?: string | null
  askingPrice?: number | null
  agreedPrice: number
  discount: number
  saleTotal: number
  tradeInValue: number
  tradeInVehicleId?: number | null
  tradeInLabel?: string | null
  deposit: number
  depositMethod?: string | null
  paymentPlan: CarPaymentPlan
  bankName?: string | null
  bankFacilityRef?: string | null
  bankAmount?: number | null
  bankDisbursedOn?: string | null
  bankPaymentRef?: string | null
  agentName?: string | null
  agentPhone?: string | null
  commissionType?: "Flat" | "Percent" | null
  commissionRate?: number | null
  commissionAmount: number
  commissionExpenseId?: number | null
  consignPayout: number
  consignPayoutExpenseId?: number | null
  registrationBy: "Dealer" | "Buyer"
  deliveredDate?: string | null
  receivedBy?: string | null
  gatePass?: CarGatePass | null
  notes?: string | null
  saleStatus?: string | null
  /** 735: saleTotal is what the buyer pays for this car, tax included; amountPaid and balance are the whole sale's. */
  taxAmount?: number | null
  upfrontPaid?: number | null
  wholeSaleTotal?: number | null
  carsOnSale?: number | null
  quoteNumber?: string | null
  receiptNumber?: string | null
  amountPaid: number
  balance: number
  /** Owner / admin only. */
  landedCostAtSale?: number | null
  /** Owner / admin only: sale total - landed cost - commission - consignment payout. */
  profit?: number | null
  instalments: CarInstalment[]
  cheques: CarCheque[]
}

export interface CarVehicle extends CarVehicleInput {
  genericCarVehicleId: number
  stockNumber: string
  status: CarStatus
  productName?: string | null
  inStock: number
  daysInStock: number
  /** Owner / admin only (null for staff). */
  landedCost?: number | null
  dvlaDone: number
  dvlaSteps: number
  documentCount: number
  createdAt: string
  sale?: CarSale | null
  // ---- Phase 4 (724-727): the car as a serial unit of Generic stock ----
  /** True once the car is a VIN unit of a model product (bought here, or an older car connected). */
  linked?: boolean
  legacy?: boolean
  unitId?: number | null
  modelName?: string | null
  /** Owned | Consignment | NotOwned. A consignment car is never our stock. */
  ownership?: string | null
  stockOwnership?: string | null
  physical?: string | null
  availability?: string | null
  /** 747: why it is unavailable (only while it is), and the damage noted on it. */
  unavailableReason?: string | null
  damage?: string | null
  /** 747: invoice number of the purchase the car came in on. */
  purchaseInvoice?: string | null
  disposition?: string | null
  sellable?: boolean
  location?: string | null
  supplierName?: string | null
  acquiredDate?: string | null
  shipmentId?: number | null
  shipmentRef?: string | null
  clearingAgent?: string | null
  identifierType?: string | null
  inspected?: boolean
  openPrepTasks?: number
  missingDocs?: string[]
  /** Owner / cost permission only. */
  stockValue?: number | null
  /** In the list: the unit's Generic cost (CarUnitCosts). On one car's page: the older cost ledger. */
  costs?: CarUnitCosts | CarCost[] | null
  profit?: Record<string, unknown> | null
  reservation?: { reservationId: number; reservationNumber: string; customerId: number; customerName: string; expiryDate: string | null; agreedPrice: number | null; depositPaid: number; depositLeft: number; reservedDate: string } | null
  consignment?: Record<string, unknown> | null
  tradeInFrom?: Record<string, unknown> | null
  release?: Record<string, unknown> | null
}

export interface CarCost {
  genericCarCostId: number
  costType: CarCostType
  description?: string | null
  costDate: string
  amount: number
  foreignAmount?: number | null
  currency?: string | null
  exchangeRate?: number | null
  genericExpenseId?: number | null
  genericPurchaseId?: number | null
  shareGroup?: string | null
  shareBasis?: string | null
  status: "Posted" | "Reversed"
  /** False when reversed here, or when the expense / purchase that paid it was cancelled. */
  live: boolean
  sharedWith: number
}

export interface CarDvlaStep {
  genericCarDvlaStepId?: number
  stepNo?: number
  step: string
  isDone: boolean
  doneDate?: string | null
  reference?: string | null
  notes?: string | null
}

export interface CarDocument {
  genericCarDocumentId: number
  docType: string
  title?: string | null
  fileUrl: string
  createdAt: string
  createdBy?: string | null
}

/** Phase 4: what the car's Generic serial unit holds (purchase + additional inventory costs). */
export interface CarUnitCosts {
  held: number; complete: number; purchase: number; additional: number; recognized: number; deferredHeld: number
  projectId: number | null; scopeKind: string; acquiredOn: string | null; breakdown: Record<string, unknown>[]
}
/** The list's unit costs, when present. */
export const unitCostsOf = (c: CarVehicle): CarUnitCosts | null => (c.costs && !Array.isArray(c.costs) ? c.costs : null)

export interface CarVehicleDetail extends CarVehicle {
  costs: CarCost[]
  /** Additional inventory costs on this car (Phase 2), cost permission only. */
  genericCosts?: { inventoryCostId: number; costNumber: string; costDate: string; category: string; description: string | null; amount: number; status: string; sharedWith: number; afterSale: boolean }[]
  inspections?: Record<string, unknown>[]
  prepTasks?: Record<string, unknown>[]
  stages?: Record<string, unknown>[]
  linkedExpenses?: Record<string, unknown>[]
  unitDetail?: Record<string, unknown> | null
  dvla: CarDvlaStep[]
  documents: CarDocument[]
}

export interface CarSetup {
  /** Expense category name -> id (the car categories are added when missing). */
  categories: Record<string, number>
  /** True for the account owner / an admin: cost and profit are shown. */
  canSeeCost: boolean
}

export interface CarCostInput {
  costType: CarCostType
  description?: string | null
  costDate?: string | null
  genericExpenseId?: number | null
  genericPurchaseId?: number | null
  currency?: string | null
  exchangeRate?: number | null
  shareBasis?: string | null
  lines: { vehicleId: number; amount: number; foreignAmount?: number | null }[]
}

export interface CarSaleInput {
  genericCarVehicleId: number
  genericSaleId: number
  genericCustomerId?: number | null
  saleDate?: string | null
  buyerType: "Individual" | "Company"
  buyerName: string
  buyerPhone?: string | null
  buyerEmail?: string | null
  buyerAddress?: string | null
  buyerGhanaCard?: string | null
  companyName?: string | null
  companyTin?: string | null
  companyRegNo?: string | null
  contactPerson?: string | null
  agreedPrice: number
  discount: number
  tradeInValue: number
  tradeInVehicleId?: number | null
  deposit: number
  depositMethod?: string | null
  paymentPlan: CarPaymentPlan
  bankName?: string | null
  bankFacilityRef?: string | null
  bankAmount?: number | null
  agentName?: string | null
  agentPhone?: string | null
  commissionType?: "Flat" | "Percent" | null
  commissionRate?: number | null
  commissionAmount: number
  commissionExpenseId?: number | null
  consignPayoutExpenseId?: number | null
  registrationBy: "Dealer" | "Buyer"
  notes?: string | null
  instalments: CarInstalment[]
}

export interface CarReport {
  from: string
  to: string
  sold: CarVehicle[]
  stock: CarVehicle[]
  open: CarVehicle[]
}

// ---------------------------------------------------------------------------

function base(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("Missing farmId in user context.")
  return `/generic-company/${encodeURIComponent(farmId)}/cars`
}

export async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const endpoint = `${base()}${path}`
  const { farmId } = getUserContext()
  const r = await fetch(buildApiUrl(endpoint), {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify({ farmId, ...(body as object) }),
  })
  if (!r.ok) {
    const text = await r.text().catch(() => "")
    throw new Error(explainHttpError(method, endpoint, r.status, text))
  }
  const txt = r.status === 204 ? "" : await r.text()
  return (txt ? JSON.parse(txt) : null) as T
}

export const qs = (o: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined && v !== "") p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ""
}

export const getCarSetup = () => send<CarSetup>("GET", "/setup")

/** 554: the dealership's own settings, filled in once at setup (like Clothing's stock mode). */
export interface CarSettings {
  /** False until the owner saves the settings form once; the pages then ask them to. */
  saved: boolean
  dealsIn: CarCondition[]
  acquisitions: CarAcquisition[]
  importCurrency: string
  registrationBy: "Dealer" | "Buyer"
  instalmentCount: number
  /** Smallest deposit staff may take on instalments / a bank loan, as % of the price. */
  minDepositPct: number
  commissionPct: number | null
  slowDays: number
  warrantyText: string | null
  agreementTerms: string | null
  // Phase 4 (724): the module switch and what the dealership uses; pages it does not use are hidden.
  enabled?: boolean
  importTracking?: boolean
  allowReservations?: boolean
  allowDeposits?: boolean
  allowPartialPayments?: boolean
  enforceFloorPrice?: boolean
  releaseRequiresFullPayment?: boolean
  releaseRequiresApproval?: boolean
  consignmentTreatment?: "Agency" | "Principal"
  reservationDays?: number
  transitDelayDays?: number
  locations?: string[]
  stockPrefix?: string
  vinStrict?: boolean
  sellStages?: string[]
  requiredDocs?: string[]
  requiredFields?: string[]
  defaultCostCategories?: string[]
}
export const getCarSettings = () => send<CarSettings>("GET", "/settings")
export const saveCarSettings = (s: Omit<CarSettings, "saved">) => send<void>("PUT", "/settings", s)

export const getCars = () => send<CarVehicle[]>("GET", "/vehicles")
export const getCar = (id: number) => send<CarVehicleDetail>("GET", `/vehicles/${id}`)
export const createCar = (v: CarVehicleInput) => send<{ genericCarVehicleId: number }>("POST", "/vehicles", v)
export const updateCar = (id: number, v: CarVehicleInput) => send<{ genericCarVehicleId: number }>("PUT", `/vehicles/${id}`, v)
export const setCarStatus = (id: number, status: CarStatus) => send<void>("POST", `/vehicles/${id}/status`, { status })
export const deleteCar = (id: number) => send<void>("DELETE", `/vehicles/${id}`)
export const saveCarDvla = (id: number, steps: CarDvlaStep[]) => send<void>("PUT", `/vehicles/${id}/dvla`, { steps })
export const addCarDocument = (id: number, d: { docType: string; title?: string | null; fileUrl: string }) =>
  send<{ genericCarDocumentId: number }>("POST", `/vehicles/${id}/documents`, d)
export const deleteCarDocument = (docId: number) => send<void>("DELETE", `/vehicles/documents/${docId}`)

export const addCarCost = (c: CarCostInput) => send<{ lines: number }>("POST", "/costs", c)
export const reverseCarCost = (id: number) => send<void>("POST", `/costs/${id}/reverse`, {})

export const saveCarSale = (s: CarSaleInput) => send<{ genericCarSaleId: number }>("POST", "/sales", s)
export const updateCarSale = (id: number, d: Partial<{
  bankDisbursedOn: string | null; bankPaymentRef: string | null; commissionExpenseId: number | null
  consignPayoutExpenseId: number | null; registrationBy: "Dealer" | "Buyer"; deliveredDate: string | null
  receivedBy: string | null; gatePass: CarGatePass; notes: string | null; instalments: CarInstalment[]
}>) => send<void>("PUT", `/sales/${id}`, d)
export const refreshCarSale = (id: number) => send<void>("POST", `/sales/${id}/refresh`, {})
export const voidCarSale = (id: number, reason: string) => send<void>("POST", `/sales/${id}/void`, { reason })

export const addCarCheque = (c: { genericCarSaleId: number; chequeNo: string; bankName?: string | null; chequeDate?: string | null; amount: number; notes?: string | null }) =>
  send<{ genericCarChequeId: number }>("POST", "/cheques", c)
export const setCarCheque = (id: number, status: "Cleared" | "Bounced", paymentRef?: string | null) =>
  send<void>("POST", `/cheques/${id}/status`, { status, paymentRef })

export const getCarReport = (from: string, to: string) => send<CarReport>("GET", `/report${qs({ from, to })}`)

export interface CarDashboard {
  vehiclesInStock: number; vehiclesInTransit: number; vehiclesSold: number
  totalVehicles: number; pendingDvla: number; avgDaysInStock: number
  pendingCheques: number; chequesValue: number
}
export const getCarDashboard = () => send<CarDashboard>("GET", "/dashboard")
