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
  }).then(r => { if (!r.ok) throw new Error(r.statusText); return r.json() })

export const confirmCustomerOrder = (farmId: string, id: number) =>
  post<{ confirmed: boolean }>(`${base(farmId)}/${id}/confirm`, {})

export const cancelCustomerOrder = (farmId: string, id: number, reason?: string) =>
  post<{ cancelled: boolean }>(`${base(farmId)}/${id}/cancel`, { reason })

export const recordCustomerOrderAdvance = (farmId: string, id: number, amount: number, paymentMethod?: string, reference?: string) =>
  post<{ recorded: boolean }>(`${base(farmId)}/${id}/advance`, { amount, paymentMethod, reference })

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
}

export interface FulfillmentItemInput {
  genericDeliveryAssignmentItemId: number
  deliveredQuantity: number
  returnedQuantity: number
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

export const fulfillDeliveryAssignment = (farmId: string, assignmentId: number, body: {
  outcome: string; recipientName?: string; recipientContact?: string; driverNotes?: string;
  items: FulfillmentItemInput[];
}) => post<{ fulfilled: boolean }>(`${abase(farmId)}/${assignmentId}/fulfill`, body)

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
