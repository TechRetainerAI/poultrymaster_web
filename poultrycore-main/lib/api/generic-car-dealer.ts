// Car dealership on the Generic engine (Phase 4, migrations 724-727): /api/generic-company/{farmId}/cars/...
// Each car is a serial unit (VIN) of a model product. Buying is a Generic purchase, selling a Generic
// sale, a deposit a customer credit, a consignment owner's share a customer + supplier debt, a trade-in
// a non-cash settlement. Every rule and amount is in the database; this file only passes JSON through.
// Cost / profit fields come back null when the user may not see cost.

import { send, qs } from "./generic-cars"

export type Json = Record<string, unknown>
const key = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)
/** Every money action carries a request key, so a double click or a retry never posts twice. */
const withKey = (b: Json) => ({ requestKey: key(), ...b })

// ---- permissions + module -------------------------------------------------------------------
export interface CarPermissions { canSeeCost: boolean; canOverride: boolean; isAdmin: boolean }
export const getCarPermissions = () => send<CarPermissions>("GET", "/permissions")
export const setCarModuleEnabled = (enabled: boolean) => send<Json>("PUT", "/enabled", { enabled })
export interface CarReconcile { issues: { code: string; vehicleId: number | null; detail: string }[]; tracking: Json[] }
export const reconcileCars = () => send<CarReconcile>("GET", "/reconcile")

// ---- models ------------------------------------------------------------------------------------
export interface CarModel {
  productId: number; productName: string; make: string; model: string; year: number | null; trim: string | null
  bodyType: string | null; fuelType: string | null; engineCc: number | null; drivetrain: string | null
  inStock: number; isActive: boolean; familyId: number | null
}
export const getCarModels = () => send<CarModel[]>("GET", "/models")

// ---- acquisition + receiving --------------------------------------------------------------------
export interface AcquireVehicle {
  vin: string; cost: number; stage?: string; stockNumber?: string | null
  model: { make: string; model: string; year?: number | null; trim?: string | null; bodyType?: string | null; fuelType?: string | null; engineCc?: number | null; transmission?: string | null; drivetrain?: string | null }
  condition?: string; acquisition?: string; colour?: string | null; interiorColour?: string | null; mileage?: number | null; mileageUnit?: string
  steering?: string; plate?: string | null; keyCount?: number | null; askingPrice?: number | null; floorPrice?: number | null
  location?: string | null; currency?: string | null; foreignPrice?: number | null; exchangeRate?: number | null
  sourceCountry?: string | null; originCity?: string | null; blNumber?: string | null; vesselName?: string | null; containerNo?: string | null
  eta?: string | null; destinationPort?: string | null; shipmentId?: number | null; notes?: string | null
  taxMode?: string | null; taxRate?: number | null; discount?: number | null
  /** 747: who sold it to us, and the papers handed over */
  owner?: Json | null; papers?: Json | null
}
export interface AcquireInput {
  supplier?: { name: string; phone?: string | null } | null; supplierId?: number | null
  purchaseDate?: string; invoiceNumber?: string | null; amountPaid?: number; paymentMethod?: string | null; cashAccountId?: number | null
  receiptUrl?: string | null; notes?: string | null; projects?: Json | null; vehicles: AcquireVehicle[]
  /** 750: yes, we sold this car before and are buying it back */
  buyBack?: boolean
}
export interface AcquireResult { approved: boolean; purchaseId: number; supplierId: number; vehicles: { vin: string; status: string; unitId: number; vehicleId: number; stockNumber: string }[] }
export const acquireCars = (b: AcquireInput) => send<AcquireResult>("POST", "/acquire", withKey(b as unknown as Json))
export const receiveCars = (b: { vehicleIds: number[]; date?: string; location?: string | null; stage?: string }) => send<Json>("POST", "/receive", b)
export const setCarStage = (id: number, stage: string, b: { date?: string; location?: string | null; note?: string | null; clearingAgent?: string | null; icumsRef?: string | null
  eta?: string | null; blNumber?: string | null; vesselName?: string | null; containerNo?: string | null } = {}) =>
  send<Json>("POST", `/vehicles/${id}/stage`, { stage, ...b })

export interface CarShipment {
  shipmentId: number; reference: string; status: string | null; late: boolean | null; vesselName: string | null; blNumber: string | null; containerNo: string | null
  shippingCompany: string | null; originCountry: string | null; originPort: string | null; destinationPort: string | null
  shippedDate: string | null; eta: string | null; arrivedDate: string | null; clearedDate: string | null; clearanceStatus: string | null
  clearingAgent: string | null; notes: string | null; destinationCountry?: string | null
  vehicles: { vehicleId: number; vin: string; label: string; stockNumber: string; status: string }[] | null
}
export const getCarShipments = () => send<CarShipment[]>("GET", "/shipments")
export const saveCarShipment = (b: Json) => send<{ shipmentId: number }>("POST", "/shipments", b)
export const setShipmentStage = (id: number, stage: string) => send<Json>("POST", `/shipments/${id}/stage`, { stage })

// ---- inspections + preparation ---------------------------------------------------------------------
export const saveCarInspection = (vehicleId: number, b: Json) => send<{ inspectionId: number }>("POST", `/vehicles/${vehicleId}/inspections`, b)
export const saveCarPrepTask = (vehicleId: number, b: Json) => send<{ taskId: number }>("POST", `/vehicles/${vehicleId}/prep-tasks`, b)

// ---- older cars ---------------------------------------------------------------------------------------
export interface LegacyCar {
  vehicleId: number; stockNumber: string; vin: string; label: string; status: string; productId: number | null; productName: string | null
  inStock: number | null; trackingMethod: string | null; otherCarsOnProduct: number; oldCarCosts: number; matchingModel: string | null
  /** "Connect" when it can be linked as it is, else "Check" with the reason. */
  proposal: string; reason: string | null
}
export const getLegacyCars = () => send<LegacyCar[]>("GET", "/legacy")
export const connectLegacyCar = (id: number, preview: boolean) => send<Json>("POST", `/legacy/${id}/connect${preview ? "?preview=true" : ""}`, {})

// ---- reservations + deposits -----------------------------------------------------------------------------
export interface CarReservation {
  reservationId: number; reservationNumber: string; vehicleId: number; vin: string; vehicle: string; stockNumber: string; status: string
  customerId: number; customerName: string; customerPhone: string | null; reservedDate: string; expiryDate: string | null; expiringSoon: boolean
  agreedPrice: number | null; askingPrice: number | null; depositRequired: number | null; depositPaid: number; depositLeft: number
  depositHandling: string | null; closeReason: string | null; salesperson: string | null
  saleId: number | null; refundId: number | null; retainedSaleId: number | null; notes: string | null
  /** 748: how the deposit was split when the reservation ended (depositLeft = still the customer's credit) */
  refundedAmount?: number; refundAccount?: string | null; retainedAmount?: number; retainedReceipt?: string | null
  payments: Json[]
}
export const getCarReservations = (status?: string) => send<CarReservation[]>("GET", `/reservations${qs({ status })}`)
export const reserveCar = (b: Json) => send<Json>("POST", "/reservations", withKey(b))
export const addReservationDeposit = (id: number, b: { amount: number; cashAccountId: number; paymentMethod?: string; date?: string; reference?: string | null }) =>
  send<Json>("POST", `/reservations/${id}/deposit`, withKey(b))
export const cancelReservation = (id: number, b: { handling: "Refund" | "Retain" | "Keep"; reason?: string; refundAmount?: number; retainAmount?: number; cashAccountId?: number | null; paymentMethod?: string }) =>
  send<{ refunded: number; retained: number; keptAsCredit: number }>("POST", `/reservations/${id}/cancel`, withKey(b))
export const expireReservations = () => send<{ expired: number }>("POST", "/reservations/expire", {})

// ---- Car Sales Counter --------------------------------------------------------------------------------------
export interface SellVehicleLine { vehicleId: number; price: number; discount?: number; taxMode?: string | null; taxRate?: number | null; taxInclusive?: boolean | null }
export interface SellInput {
  vehicles: SellVehicleLine[]
  customerId?: number | null
  buyer?: Json
  reservationId?: number | null
  saleDate?: string; amountPaid?: number; paymentMethod?: string | null; cashAccountId?: number | null; receiptNumber?: string | null
  paymentPlan?: "Full" | "Instalment" | "BankFinance"; instalments?: { dueNo: number; dueDate: string; amount: number }[]
  bank?: { name: string; facilityRef?: string | null; amount?: number | null } | null
  commission?: { agentName: string; agentPhone?: string | null; type: "Percent" | "Flat"; rate?: number | null; amount?: number | null } | null
  extras?: { description: string; price: number; taxRate?: number | null }[]
  tradeIns?: { value: number; vehicle: Json; projects?: Json | null }[]
  registrationBy?: "Dealer" | "Buyer"; salespersonStaffId?: number | null; notes?: string | null; projects?: Json | null
  quotation?: boolean; quoteExpiry?: string | null; taxInclusive?: boolean
  /** What the screen showed: the server refuses to save another total. */
  expectedTotal?: number
}
export interface SellResult { saleId: number; receiptNumber: string; customerId: number; quotation: boolean; total: number; paidNow: number; depositApplied: number; balance: number; vehicles: number[] }
export const sellCars = (b: SellInput) => send<SellResult>("POST", "/sell", withKey(b as unknown as Json))
export const confirmQuote = (saleId: number, b: { amountPaid?: number; cashAccountId?: number | null; paymentMethod?: string; saleDate?: string }) =>
  send<SellResult>("POST", `/quotes/${saleId}/confirm`, withKey(b))
// 731: open quotations (Draft VQ- sales) for the Car Sales Counter
export interface CarQuote {
  saleId: number; quoteNumber: string; customerId: number | null; customerName: string | null; quoteDate: string | null; expiryDate: string | null
  expired: boolean; total: number; taxAmount: number | null
  vehicles: { vehicleId: number; stockNumber: string; vin: string; vehicle: string; price: number; status: string; stillSellable: boolean; cost: number | null }[]
}
export const getCarQuotes = () => send<CarQuote[]>("GET", "/quotes")
export const cancelQuote = (saleId: number, reason: string) => send<Json>("POST", `/quotes/${saleId}/cancel`, { reason })
export const addTradeIn = (saleId: number, b: { value: number; vehicle: Json; projects?: Json | null }) => send<Json>("POST", `/sales/${saleId}/trade-ins`, withKey(b))
export const reverseTradeIn = (id: number, reason: string) => send<Json>("POST", `/trade-ins/${id}/reverse`, { reason })

// ---- release --------------------------------------------------------------------------------------------------
export const releaseCar = (vehicleId: number, b: { receivedBy?: string; gatePass?: unknown; deliveredDate?: string; override?: boolean; overrideReason?: string }) =>
  send<Json>("POST", `/vehicles/${vehicleId}/release`, b)
export const approveCarRelease = (vehicleId: number) => send<Json>("POST", `/vehicles/${vehicleId}/release/approve`, {})

// ---- consignment ------------------------------------------------------------------------------------------------
export interface CarConsignment {
  consignmentId: number; consignmentNumber: string; vehicleId: number; vin: string; vehicle: string; stockNumber: string; status: string; vehicleStatus: string
  ownerName: string; ownerPhone: string | null; ownerGhanaCard: string | null; ownerSupplierId: number | null; treatment: "Agency" | "Principal"
  commissionType: string; commissionRate: number | null; commissionAmount: number | null; ownerPrice: number | null; minimumPrice: number | null
  askingPrice: number | null; costResponsibility: string; startDate: string | null; endDate: string | null; daysOnLot: number | null
  agreementUrl: string | null; notes: string | null; returnedDate: string | null; returnReason: string | null
  saleId: number | null; salePrice: number | null; commissionEarned: number | null; costsRecovered: number | null; ownerShare: number | null
  ownerStillOwed: number | null; buyerStillOwes: number | null
  /** 748: costs charged to the owner, not yet recovered or billed; and the bill made when the car went back */
  ownerCostsDue?: number; ownerBill?: { saleId: number; receiptNumber: string | null; total: number; balance: number } | null
  costs: { expenseId: number; date: string; description: string; amount: number; chargeToOwner: boolean; recovered: boolean }[] | null
}
export const getConsignments = (status?: string) => send<CarConsignment[]>("GET", `/consignments${qs({ status })}`)
export const receiveConsignment = (b: Json) => send<Json>("POST", "/consignments", withKey(b))
export const addConsignmentCost = (id: number, b: Json) => send<Json>("POST", `/consignments/${id}/costs`, b)
export const sellConsignment = (id: number, b: Json) => send<Json>("POST", `/consignments/${id}/sell`, withKey(b))
export const settleConsignment = (id: number, b: { amount: number; cashAccountId: number; paymentMethod?: string; date?: string }) =>
  send<Json>("POST", `/consignments/${id}/settle`, withKey(b))
export const returnConsignment = (id: number, b: { reason: string; date?: string; billOwner?: boolean }) =>
  send<{ billedToOwner: number; saleId: number | null; receiptNumber?: string | null }>("POST", `/consignments/${id}/return`, b)

// ---- vehicle expenses, availability, write-off, return, project transfer -------------------------------------------
export interface CarExpenseInput {
  vehicleIds: number[]; amount: number; costType: string; category?: string | null; categoryId?: number | null; description?: string | null
  cashAccountId?: number | null; paymentMethod?: string | null; supplierName?: string | null; supplierId?: number | null; paidTo?: string | null
  shares?: Record<string, number> | null; projects?: Json | null; date?: string; receiptUrl?: string | null
}
export const addCarExpense = (b: CarExpenseInput) => send<Json>("POST", "/expenses", withKey(b as unknown as Json))
export const setCarAvailability = (id: number, b: { unavailable: boolean; reason?: string; condition?: string | null; damage?: string | null; documentUrl?: string | null; documentTitle?: string | null }) =>
  send<Json>("POST", `/vehicles/${id}/availability`, b)
export const writeOffCar = (id: number, b: { reasonCode: string; reason: string; condition?: string | null; damage?: string | null; date?: string; documentUrl?: string | null }) =>
  send<Json>("POST", `/vehicles/${id}/write-off`, withKey(b))
export const returnCarFromCustomer = (id: number, b: { reason: string; handling: "Credit" | "Refund"; cashAccountId?: number | null; condition?: string; damage?: string | null; date?: string; afterRelease?: boolean }) =>
  send<Json>("POST", `/vehicles/${id}/customer-return`, withKey(b))
export const transferCarProject = (id: number, b: { toProjectId: number | null; reason: string; date?: string }) =>
  send<Json>("POST", `/vehicles/${id}/transfer-project`, withKey(b))

// ---- overview, profitability, reports ------------------------------------------------------------------------------
export interface CarAlert { key: string; label: string; count: number; filter?: string | null }
export interface CarOverview {
  from: string; to: string; asOf: string; canSeeCost: boolean
  stock: { ownedStock: number; consignment: number; availableOwned: number; inTransit: number; reservedOwned: number; ownedValue: number | null }
  period: { vehiclesSold: number; revenue: number; grossProfit: number | null; profitAfterDirect: number | null; cashIn: number; cashOut: number }
  balances: { customerBalances: number; supplierBalances: number; ownerSettlementsDue: number; depositsHeld: number }
  alerts: CarAlert[]
  recentSales: Json[]
}
export const getCarOverview = (p: { from?: string; to?: string; projectId?: number | null } = {}) =>
  send<CarOverview>("GET", `/overview${qs({ from: p.from, to: p.to, projectId: p.projectId ?? undefined })}`)

export interface CarProfit {
  kind: "Actual" | "Estimated"; vehicleId?: number; vin: string; vehicle: string; status: string; note?: string
  revenue?: number; cogs?: number | null; purchase?: number | null; additional?: number | null; lateCosts?: number | null
  grossProfit?: number | null; directExpenses?: number | null; commission?: number | null; profitAfterDirect?: number | null; marginPct?: number | null
  salePaid?: number; saleBalance?: number; buyer?: string; saleDate?: string; saleId?: number
  askingPrice?: number | null; floorPrice?: number | null; completeCost?: number | null; purchaseCost?: number | null; additionalCosts?: number | null
  estimatedGrossProfit?: number | null; estimatedProfitAfterDirect?: number | null; projectName?: string | null
  directExpenseRows?: Json[]; pastSales?: Json[]
}
export const getCarProfit = (id: number) => send<CarProfit>("GET", `/vehicles/${id}/profit`)

export const CAR_REPORTS = [
  { kind: "stock",                  label: "Vehicle stock",                    group: "Stock" },
  { kind: "available",              label: "Vehicles available for sale",      group: "Stock" },
  { kind: "aging",                  label: "Vehicle aging",                    group: "Stock" },
  { kind: "pipeline",               label: "Import & arrival pipeline",        group: "Stock" },
  { kind: "acquisitions",           label: "Vehicle acquisitions",             group: "Buying" },
  { kind: "landedcost",             label: "Landed cost by vehicle",           group: "Buying", cost: true },
  { kind: "sales",                  label: "Vehicle sales",                    group: "Selling" },
  { kind: "profitability",          label: "Vehicle profitability",            group: "Selling", cost: true },
  { kind: "salesperson",            label: "Sales by salesperson",             group: "Selling" },
  { kind: "projects",               label: "Profit by project / contract",     group: "Selling", cost: true },
  { kind: "deposits",               label: "Customer deposits",                group: "Money" },
  { kind: "reservations",           label: "Reservations",                     group: "Money" },
  { kind: "balances",               label: "Buyer balances",                   group: "Money" },
  { kind: "consignmentstock",       label: "Consignment stock",                group: "Consignment" },
  { kind: "consignmentsettlements", label: "Consignment owner settlements",    group: "Consignment" },
  { kind: "release",                label: "Vehicle release & delivery",       group: "Selling" },
] as const
export type CarReportKind = (typeof CAR_REPORTS)[number]["kind"]
export interface CarReport { kind: string; from: string; to: string; canSeeCost: boolean; rows: Json[]; totals?: Json; buckets?: Json[]; [k: string]: unknown }
export const getCarReport = (kind: CarReportKind, p: { from?: string; to?: string; projectId?: number | null } = {}) =>
  send<CarReport>("GET", `/reports/${kind}${qs({ from: p.from, to: p.to, projectId: p.projectId ?? undefined })}`)
