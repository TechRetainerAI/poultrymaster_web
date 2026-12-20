/**
 * Generic Customer Orders API (migration 642).
 */
import { buildApiUrl, getAuthHeaders } from "./config"

// ============================================================================
// Types
// ============================================================================

export interface CustomerOrder {
  genericCustomerOrderId: number
  farmId: string
  orderDate: string
  genericCustomerId?: number | null
  customerName?: string | null
  orderReference?: string | null
  customerPOReference?: string | null
  billingAddress?: string | null
  deliveryAddress?: string | null
  contactPerson?: string | null
  contactPhone?: string | null
  requestedDeliveryDate?: string | null
  fulfillmentMethod?: string | null
  deliveryInstructions?: string | null
  subtotalAmount: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  advancePaymentAmount: number
  paymentTerms?: string | null
  orderStatus: string
  fulfillmentStatus: string
  paymentStatus: string
  genericVehicleLoadingId?: number | null
  genericDriverId?: number | null
  genericRouteId?: number | null
  genericProjectId?: number | null
  specialInstructions?: string | null
  internalNotes?: string | null
  cancelledReason?: string | null
  createdBy?: string | null
  createdAt: string
  confirmedBy?: string | null
  confirmedAt?: string | null
  itemCount?: number
  totalOrderedQuantity?: number
  driverName?: string | null
  deliveryDate?: string | null
  deliveryRunDate?: string | null
  /** 694: derived from the deposits, sales and runs */
  advanceReceived?: number
  depositAvailable?: number
  fulfilledValue?: number
  salesBalance?: number
  taxInclusive?: boolean
  openAssignments?: number
}

export interface CustomerOrderItem {
  genericCustomerOrderItemId: number
  genericCustomerOrderId: number
  itemType?: string | null
  genericProductId?: number | null
  genericServiceId?: number | null
  description?: string | null
  productName?: string | null
  orderedQuantity: number
  salesUnit?: string | null
  unitFactor: number
  agreedUnitPrice: number
  discountAmount: number
  taxRate: number
  taxAmount: number
  lineTotal: number
  reservedQuantity: number
  assignedQuantity: number
  loadedQuantity: number
  fulfilledQuantity: number
  cancelledQuantity: number
  remainingQuantity: number
  genericProjectId?: number | null
  notes?: string | null
  /** 694: still to be put on a delivery run */
  unassignedQuantity?: number
  projectName?: string | null
}

export interface CustomerOrderSummary {
  pendingOrders: number
  confirmedOrders: number
  readyToLoad: number
  outForDelivery: number
  partiallyFulfilled: number
  fulfilledOrders: number
  cancelledOrders: number
  outstandingOrderValue: number
}

export interface CustomerOrderItemInput {
  itemType: string
  genericProductId?: number | null
  genericServiceId?: number | null
  description?: string | null
  orderedQuantity: number
  salesUnit?: string | null
  unitFactor?: number
  agreedUnitPrice: number
  discountAmount?: number
  taxRate?: number
  taxAmount?: number
  genericProjectId?: number | null
  notes?: string | null
}

export interface CustomerOrderCreateInput {
  orderDate?: string | null
  genericCustomerId?: number | null
  orderReference?: string | null
  customerPOReference?: string | null
  billingAddress?: string | null
  deliveryAddress?: string | null
  contactPerson?: string | null
  contactPhone?: string | null
  requestedDeliveryDate?: string | null
  fulfillmentMethod?: string | null
  deliveryInstructions?: string | null
  paymentTerms?: string | null
  advancePaymentAmount?: number
  genericProjectId?: number | null
  specialInstructions?: string | null
  internalNotes?: string | null
  /** 694: prices already include the tax */
  taxInclusive?: boolean
  items: CustomerOrderItemInput[]
}

export const FULFILLMENT_METHODS = [
  "CompanyDelivery", "CustomerCollection", "ThirdParty", "ServiceFulfillment", "Other",
] as const

export const ORDER_STATUSES = [
  "Draft", "Confirmed", "Processing", "ReadyToLoad", "OutForDelivery",
  "PartiallyFulfilled", "Fulfilled", "Cancelled",
] as const

// ============================================================================
// API Functions
// ============================================================================

const base = (farmId: string) => `/generic-company/${farmId}/customer-orders`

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

async function put<T>(endpoint: string, body: unknown): Promise<T> {
  const res = await fetch(buildApiUrl(endpoint), {
    method: "PUT",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await errorText(res))
  return res.json()
}

// --- Orders ---
export const getCustomerOrders = (farmId: string, status?: string, customerId?: number) => {
  const p = new URLSearchParams()
  if (status) p.set("status", status)
  if (customerId) p.set("customerId", String(customerId))
  return get<CustomerOrder[]>(`${base(farmId)}${p.toString() ? `?${p}` : ""}`)
}

export const getCustomerOrderSummary = (farmId: string) =>
  get<CustomerOrderSummary>(`${base(farmId)}/summary`)

export interface OrderAlert {
  alertType: string
  alertMessage: string
  count: number
  severity: string
}

export const getCustomerOrderAlerts = (farmId: string) =>
  get<OrderAlert[]>(`${base(farmId)}/alerts`)

export const getCustomerOrder = (farmId: string, id: number) =>
  get<CustomerOrder>(`${base(farmId)}/${id}`)

export const getCustomerOrderItems = (farmId: string, id: number) =>
  get<CustomerOrderItem[]>(`${base(farmId)}/${id}/items`)

export const getCustomerOrderDeliveryTracking = (farmId: string, id: number) =>
  get<any[]>(`${base(farmId)}/${id}/delivery-tracking`)

export const createCustomerOrder = (farmId: string, m: CustomerOrderCreateInput) =>
  post<{ id: number }>(`${base(farmId)}`, m)

export const updateCustomerOrder = (farmId: string, id: number, m: CustomerOrderCreateInput) =>
  fetch(buildApiUrl(`${base(farmId)}/${id}`), {
    method: "PUT",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(m),
  }).then(async r => { if (!r.ok) throw new Error(await errorText(r)); return r.json() })

export const confirmCustomerOrder = (farmId: string, id: number) =>
  post<{ confirmed: boolean }>(`${base(farmId)}/${id}/confirm`, {})

export const cancelCustomerOrder = (farmId: string, id: number, reason?: string) =>
  post<{ cancelled: boolean }>(`${base(farmId)}/${id}/cancel`, { reason })

/** 694: a real customer payment into an account, kept as the customer's credit until the order's sales use it. */
export const recordCustomerOrderAdvance = (farmId: string, id: number, amount: number, paymentMethod?: string, reference?: string,
  genericCashAccountId?: number | null, paymentDate?: string | null) =>
  post<{ recorded: boolean; genericCustomerPaymentId: number }>(`${base(farmId)}/${id}/advance`,
    { amount, paymentMethod, reference, genericCashAccountId: genericCashAccountId ?? null, paymentDate: paymentDate ?? null })

export const assignCustomerOrder = (farmId: string, id: number, genericVehicleLoadingId: number) =>
  post<{ assigned: boolean }>(`${base(farmId)}/${id}/assign`, { genericVehicleLoadingId })

// ============================================================================
// Delivery Assignments (migration 644)
// ============================================================================

export interface DeliveryAssignment {
  genericDeliveryAssignmentId: number
  farmId: string
  genericVehicleLoadingId: number
  genericCustomerOrderId: number
  deliverySequence: number
  deliveryAddress?: string | null
  contactPerson?: string | null
  contactPhone?: string | null
  deliveryInstructions?: string | null
  assignmentStatus: string
  deliveryOutcome?: string | null
  failureReason?: string | null
  plannedOrderValue: number
  actualDeliveredValue: number
  customerPaymentAmount: number
  paymentMethod?: string | null
  generatedSaleId?: number | null
  customerName?: string | null
  orderReference?: string | null
  assignedBy?: string | null
  assignedAt?: string | null
  itemCount?: number
  totalAssignedQuantity?: number
  /** 694 */
  genericCustomerId?: number | null
  cashPaid?: number
  moMoPaid?: number
  bankPaid?: number
  /** 699: account each payment goes into (null = default for the method) */
  cashAccountId?: number | null
  moMoAccountId?: number | null
  bankAccountId?: number | null
  recipientName?: string | null
  recipientContact?: string | null
  driverNotes?: string | null
  actualDeliveryDate?: string | null
  outcomeRecordedAt?: string | null
  outcomeRecordedBy?: string | null
  postedAt?: string | null
  genericDriverReturnId?: number | null
  depositAvailable?: number
  specialInstructions?: string | null
  requestedDeliveryDate?: string | null
}

export interface DeliveryAssignmentItem {
  genericDeliveryAssignmentItemId: number
  genericDeliveryAssignmentId: number
  genericProductId?: number | null
  genericServiceId?: number | null
  productName?: string | null
  assignedQuantity: number
  loadedQuantity: number
  deliveredQuantity: number
  returnedQuantity: number
  damagedQuantity: number
  unitPrice: number
  genericProjectId?: number | null
  notes?: string | null
  /** 694 */
  genericCustomerOrderItemId?: number | null
  unitFactor?: number
  salesUnit?: string | null
  refusedQuantity?: number
  orderedQuantity?: number
  taxRate?: number
  projectName?: string | null
  deliveredGross?: number
  assignedGross?: number
}

export interface AggregatedStock {
  genericProductId: number
  productName?: string | null
  totalAssigned: number
  customerCount: number
  unitPrice: number
}

export interface EligibleOrder {
  genericCustomerOrderId: number
  customerName?: string | null
  orderReference?: string | null
  deliveryAddress?: string | null
  contactPerson?: string | null
  contactPhone?: string | null
  requestedDeliveryDate?: string | null
  totalAmount: number
  advancePaymentAmount: number
  orderStatus?: string | null
  fulfillmentStatus?: string | null
  itemCount: number
  remainingQuantity: number
  existingLoadingId?: number | null
  /** 694 */
  genericCustomerId?: number | null
  depositAvailable?: number
  reservedQuantity?: number
  fulfillmentMethod?: string | null
}

export interface FulfillmentItemInput {
  genericDeliveryAssignmentItemId: number
  deliveredQuantity: number
  /** Part of what came back that the customer refused (returned = sent - delivered - damaged). */
  refusedQuantity?: number
  damagedQuantity: number
}

const abase = (farmId: string) => `/generic-company/${farmId}/delivery-assignments`

export const assignOrdersToDelivery = (farmId: string, genericVehicleLoadingId: number, orderIds: number[]) =>
  post<{ assigned: number }>(`${abase(farmId)}/assign`, { genericVehicleLoadingId, orderIds })

export const getDeliveryAssignments = (farmId: string, loadingId: number) =>
  get<DeliveryAssignment[]>(`${abase(farmId)}/by-loading/${loadingId}`)

export const getDeliveryAssignmentItems = (farmId: string, assignmentId: number) =>
  get<DeliveryAssignmentItem[]>(`${abase(farmId)}/${assignmentId}/items`)

export const getAggregatedOrderStock = (farmId: string, loadingId: number) =>
  get<AggregatedStock[]>(`${abase(farmId)}/aggregate-stock/${loadingId}`)

export const getEligibleOrders = (farmId: string) =>
  get<EligibleOrder[]>(`${abase(farmId)}/eligible-orders`)

/** 694: records what happened at the stop; no money is posted until the run is reconciled. */
export const fulfillDeliveryAssignment = (farmId: string, assignmentId: number, body: {
  outcome?: string | null; failureReason?: string | null; recipientName?: string | null; recipientContact?: string | null;
  driverNotes?: string | null; deliveryDate?: string | null; cashPaid?: number; moMoPaid?: number; bankPaid?: number;
  cashAccountId?: number | null; moMoAccountId?: number | null; bankAccountId?: number | null;
  items: FulfillmentItemInput[];
}) => post<{ fulfilled: boolean }>(`${abase(farmId)}/${assignmentId}/fulfill`, body)

/** 694: put (part of) an order on a draft run. items omitted = everything not yet on a run. */
export const assignOrderPartial = (farmId: string, genericVehicleLoadingId: number, genericCustomerOrderId: number,
  items?: { genericCustomerOrderItemId: number; quantity: number }[]) =>
  post<{ genericDeliveryAssignmentId: number }>(`${abase(farmId)}/assign-partial`, { genericVehicleLoadingId, genericCustomerOrderId, items: items ?? null })

/** 694: take an order off a run that is not loaded yet. */
export const cancelDeliveryAssignment = (farmId: string, assignmentId: number) =>
  post<{ cancelled: boolean }>(`${abase(farmId)}/${assignmentId}/cancel`, {})

// --- 696: changes to a run that is already out (vehicle loaded, return not recorded) ---
type LineQty = { genericCustomerOrderItemId: number; quantity: number }

/** Add an order to a loaded run. source: Warehouse (stock leaves now) or Vehicle (from its direct-sale stock). */
export const addOrderToLoadedRun = (farmId: string, genericVehicleLoadingId: number, genericCustomerOrderId: number,
  source: "Warehouse" | "Vehicle", items?: LineQty[]) =>
  post<{ genericDeliveryAssignmentId: number }>(`${abase(farmId)}/add-to-loaded`,
    { genericVehicleLoadingId, genericCustomerOrderId, source, items: items ?? null })

/** Take an order off a loaded run: Return = back to the warehouse, KeepForDirect = stays on the vehicle for direct sales. */
export const unloadDeliveryAssignment = (farmId: string, assignmentId: number, mode: "Return" | "KeepForDirect") =>
  post<{ unloaded: boolean }>(`${abase(farmId)}/${assignmentId}/unload`, { mode })

/** Move one stop's stock to another order on the same run (one step). */
export const reassignDeliveryAssignment = (farmId: string, assignmentId: number, toOrderId: number, items?: LineQty[]) =>
  post<{ genericDeliveryAssignmentId: number }>(`${abase(farmId)}/${assignmentId}/reassign`, { toOrderId, items: items ?? null })

/** Save the order the driver visits the stops in. */
export const saveStopSequence = (farmId: string, genericVehicleLoadingId: number, assignmentIds: number[]) =>
  post<{ saved: boolean }>(`${abase(farmId)}/sequence`, { genericVehicleLoadingId, assignmentIds })

// --- 696: customer order & delivery settings ---
export interface OrderDeliverySettings {
  reserveInventoryOnConfirm: boolean
  allowBackorders: boolean
  allowPartialFulfillment: boolean
  allowMultiRunAssignment: boolean
  allowCreditSalesDuringDelivery: boolean
  defaultDeliveryType: "DirectSales" | "CustomerOrder" | "Mixed" | string
  defaultFulfillmentMethod: string
}
export const getOrderDeliverySettings = (farmId: string) => get<OrderDeliverySettings>(`${base(farmId)}/settings`)
export const saveOrderDeliverySettings = (farmId: string, s: OrderDeliverySettings) =>
  put<OrderDeliverySettings>(`${base(farmId)}/settings`, s)

export const DELIVERY_OUTCOMES = ["Full", "Partial", "Refused", "Unavailable", "Rescheduled", "Damaged"] as const

// --- Order Activity Log & Notes (654) ---
export const getOrderActivityLog = (farmId: string, orderId: number) =>
  get<any[]>(`${base(farmId)}/${orderId}/activity`)

export const getOrderNotes = (farmId: string, orderId: number) =>
  get<any[]>(`${base(farmId)}/${orderId}/notes`)

export const addOrderNote = (farmId: string, orderId: number, text: string) =>
  post<{ id: number }>(`${base(farmId)}/${orderId}/notes`, { text })

export const getOrderAgingReport = (farmId: string) =>
  get<any[]>(`${base(farmId)}/aging`)

export const getCustomerOrderHistory = (farmId: string, customerId: number) =>
  get<any>(`${base(farmId)}/customer-history/${customerId}`)
