// API utility functions for Sale management

import { farmApiUrl, getAuthHeaders, getUserContext } from './config'
import type { SaleLine } from './types'

export type { SaleLine }

export interface Sale {
  farmId: string
  userId: string
  saleId: number
  saleDate: string
  product: string
  quantity: number
  unitPrice: number
  totalAmount: number
  paymentMethod: string
  customerName: string
  /** Link to the customer (migration 223); null for a walk-in. */
  customerId?: number | null
  flockId: number
  /** 366: the bird batch the sale is attributed to (optional; a flock implies its batch). */
  batchId?: number | null
  saleDescription: string
  paid?: boolean
  /** Running total of payments recorded against this sale (migration 145). */
  amountPaid?: number
  /** Egg size for sales tracked by size (e.g. "Inside", "Tee", "Serum"). Added by migration 018. */
  size?: string | null
  /** Optional cash account this sale is received into (posts a cash-in when paid). */
  poultryCashAccountId?: number | null
  /** Egg class sold (migration 341): a sized egg product, null = Unsorted / General. */
  eggProductId?: number | null
  /** The sale number (SG-00001) of a sale entered through Add Sale with lines. */
  saleGroupNo?: string | null
  createdDate: string
  /** 351: Posted | Reversed. A sale posts when it is saved and is never edited afterwards. */
  status?: "Posted" | "Reversed"
  reversedAt?: string | null
  reversedBy?: string | null
  reversalReason?: string | null
  saleReversalId?: number | null
  /** On a corrected sale: the reversed sale it replaces. */
  correctsSaleId?: number | null
  /** On a reversed sale: the sale that corrected it. */
  correctedBySaleId?: number | null
  /** 358: number of lines (1 for an ordinary sale). */
  lineCount?: number
  /** 358: what was sold inside the sale, in entry order. */
  lines?: SaleLine[]
}

export interface SaleInput {
  farmId: string
  userId: string
  saleId?: number
  saleDate: string
  product: string
  quantity: number
  unitPrice: number
  totalAmount: number
  paymentMethod: string
  customerName: string
  flockId: number
  /** 366: optional batch attribution. */
  batchId?: number | null
  saleDescription: string
  paid?: boolean
  size?: string | null
  /** Optional cash account to receive this sale into (posts a cash-in when paid). */
  poultryCashAccountId?: number | null
  /**
   * Egg class (migration 341): a sized egg product id, or 0 for Unsorted /
   * General. Leave it out on an edit to keep the sale's current class.
   */
  eggProductId?: number | null
  /** Joins a new line to an existing multi-size sale (SG-00001). Null keeps the current number. */
  saleGroupNo?: string | null
  createdDate?: string
  /** 351: Correct Sale -- the reversed sale this new one replaces. */
  correctsSaleId?: number | null
}

export interface ApiResponse<T = any> {
  success: boolean
  data?: T
  message?: string
  errors?: string[]
}

// Mock data for development
const mockSales: Sale[] = [
  {
    farmId: "farm-1",
    userId: "user-1",
    saleId: 1,
    saleDate: "2024-01-15T00:00:00.000Z",
    product: "Fresh Eggs",
    quantity: 120,
    unitPrice: 0.50,
    totalAmount: 60.00,
    paymentMethod: "Cash",
    customerName: "Local Market",
    flockId: 1,
    saleDescription: "Regular weekly egg delivery",
    paid: true,
    createdDate: "2024-01-15T08:30:00.000Z",
  },
  {
    farmId: "farm-1",
    userId: "user-1",
    saleId: 2,
    saleDate: "2024-01-20T00:00:00.000Z",
    product: "Chicken Meat",
    quantity: 10,
    unitPrice: 8.00,
    totalAmount: 80.00,
    paymentMethod: "Credit Card",
    customerName: "Restaurant ABC",
    flockId: 2,
    saleDescription: "Whole chicken sale",
    paid: true,
    createdDate: "2024-01-20T14:15:00.000Z",
  },
  {
    farmId: "farm-1",
    userId: "user-1",
    saleId: 3,
    saleDate: "2024-02-01T00:00:00.000Z",
    product: "Fresh Eggs",
    quantity: 200,
    unitPrice: 0.45,
    totalAmount: 90.00,
    paymentMethod: "Bank Transfer",
    customerName: "Grocery Store XYZ",
    flockId: 1,
    saleDescription: "Bulk egg order",
    paid: true,
    createdDate: "2024-02-01T10:45:00.000Z",
  },
  // Add some current month sales for dashboard display
  {
    farmId: "farm-1",
    userId: "user-1",
    saleId: 4,
    saleDate: new Date().toISOString().split('T')[0] + "T00:00:00.000Z", // Today
    product: "Fresh Eggs",
    quantity: 150,
    unitPrice: 0.55,
    totalAmount: 82.50,
    paymentMethod: "Cash",
    customerName: "Farmers Market",
    flockId: 1,
    saleDescription: "Weekly farmers market sale",
    paid: true,
    createdDate: new Date().toISOString(),
  },
  {
    farmId: "farm-1",
    userId: "user-1",
    saleId: 5,
    saleDate: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0] + "T00:00:00.000Z", // 1 week ago
    product: "Chicken Meat",
    quantity: 15,
    unitPrice: 7.50,
    totalAmount: 112.50,
    paymentMethod: "Credit Card",
    customerName: "Local Butcher",
    flockId: 2,
    saleDescription: "Processed chicken meat",
    paid: true,
    createdDate: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
  },
]

let nextSaleId = 6

// Get all sales
/**
 * Active sales. A reversed sale (351) is not a sale, so dashboards, trackers
 * and reports never see one; the Sales page passes includeReversed to list
 * them under its Reversed / All filters.
 */
export async function getSales(userId?: string, farmId?: string, opts?: { includeReversed?: boolean }): Promise<ApiResponse<Sale[]>> {
  try {
    const params = new URLSearchParams()
    if (userId) params.append('userId', userId)
    if (farmId) params.append('farmId', farmId)
    if (opts?.includeReversed) params.append('includeReversed', 'true')
    
    const url = farmApiUrl(`Sale${params.toString() ? "?" + params.toString() : ""}`)
    console.log("[v0] Fetching sales:", url)

    const response = await fetch(url, {
      method: "GET",
      headers: {
        ...getAuthHeaders(),
        Accept: "application/json",
      },
    })

    console.log("[v0] Sales response status:", response.status)

    if (!response.ok) {
      const errorText = await response.text()
      console.error("[v0] Sales fetch error:", errorText)
      console.warn("[v0] Using mock data for sales due to API error.")
      
      const filteredMockData = mockSales.filter(sale => 
        (!userId || sale.userId === userId) && 
        (!farmId || sale.farmId === farmId)
      )
      return {
        success: true,
        message: "Using mock data (API error)",
        data: filteredMockData,
      }
    }

    const contentType = response.headers.get("content-type")
    if (!contentType || !contentType.includes("application/json")) {
      console.error("[v0] Non-JSON response received")
      console.warn("[v0] Using mock data for sales due to non-JSON response.")
      const filteredMockData = mockSales.filter(sale => 
        (!userId || sale.userId === userId) && 
        (!farmId || sale.farmId === farmId)
      )
      return {
        success: true,
        message: "Using mock data",
        data: filteredMockData,
      }
    }

    const data = await response.json()
    console.log("[v0] Sales data received:", data)

    if (!Array.isArray(data)) {
      console.error("[v0] Expected array but got:", typeof data)
      console.warn("[v0] Using mock data for sales due to unexpected data format.")
      const filteredMockData = mockSales.filter(sale => 
        (!userId || sale.userId === userId) && 
        (!farmId || sale.farmId === farmId)
      )
      return {
        success: true,
        message: "Using mock data",
        data: filteredMockData,
      }
    }

    return {
      success: true,
      message: "Sales fetched successfully",
      data: data as Sale[],
    }
  } catch (error) {
    console.error("[v0] Sales fetch error:", error)
    console.warn("[v0] Using mock data for sales due to error.")
    const filteredMockData = mockSales.filter(sale => 
      (!userId || sale.userId === userId) && 
      (!farmId || sale.farmId === farmId)
    )
    return {
      success: true,
      message: "Using mock data",
      data: filteredMockData,
    }
  }
}

// Get single sale by ID
export async function getSale(id: number, userId?: string, farmId?: string): Promise<ApiResponse<Sale | null>> {
  try {
    const params = new URLSearchParams()
    if (userId) params.append('userId', userId)
    if (farmId) params.append('farmId', farmId)
    
    const url = farmApiUrl(`Sale/${id}${params.toString() ? "?" + params.toString() : ""}`)
    console.log("[v0] Fetching sale:", url)

    const response = await fetch(url, {
      method: "GET",
      headers: {
        ...getAuthHeaders(),
        Accept: "application/json",
      },
    })

    console.log("[v0] Sale response status:", response.status)

    if (!response.ok) {
      const errorText = await response.text()
      console.error("[v0] Sale fetch error:", errorText)
      console.warn("[v0] Using mock data for sale due to API error.")
      
      const mockSale = mockSales.find(s => s.saleId === id)
      if (mockSale) {
        return {
          success: true,
          message: "Using mock data",
          data: mockSale,
        }
      }
      
      return {
        success: false,
        message: "Sale not found",
        data: null,
      }
    }

    const contentType = response.headers.get("content-type")
    if (!contentType || !contentType.includes("application/json")) {
      console.error("[v0] Non-JSON response received")
      console.warn("[v0] Using mock data for sale due to non-JSON response.")
      const mockSale = mockSales.find(s => s.saleId === id)
      if (mockSale) {
        return {
          success: true,
          message: "Using mock data",
          data: mockSale,
        }
      }
      return {
        success: false,
        message: "Sale not found",
        data: null,
      }
    }

    const data = await response.json()
    console.log("[v0] Sale data received:", data)

    return {
      success: true,
      message: "Sale fetched successfully",
      data: data as Sale,
    }
  } catch (error) {
    console.error("[v0] Sale fetch error:", error)
    console.warn("[v0] Using mock data for sale due to error.")
    const mockSale = mockSales.find(s => s.saleId === id)
    if (mockSale) {
      return {
        success: true,
        message: "Using mock data",
        data: mockSale,
      }
    }
    return {
      success: false,
      message: "Sale not found",
      data: null,
    }
  }
}

// Get sales by flock ID
export async function getSalesByFlock(flockId: number, userId?: string, farmId?: string): Promise<ApiResponse<Sale[]>> {
  try {
    const params = new URLSearchParams()
    if (userId) params.append('userId', userId)
    if (farmId) params.append('farmId', farmId)
    
    const url = farmApiUrl(`Sale/ByFlock/${flockId}${params.toString() ? "?" + params.toString() : ""}`)
    console.log("[v0] Fetching sales by flock:", url)

    const response = await fetch(url, {
      method: "GET",
      headers: {
        ...getAuthHeaders(),
        Accept: "application/json",
      },
    })

    console.log("[v0] Sales by flock response status:", response.status)

    if (!response.ok) {
      const errorText = await response.text()
      console.error("[v0] Sales by flock fetch error:", errorText)
      // Mock data fallback
      console.warn("[v0] Using mock data for sales by flock due to API error.")
      const filteredMockData = mockSales.filter(sale => 
        sale.flockId === flockId &&
        (!userId || sale.userId === userId) && 
        (!farmId || sale.farmId === farmId)
      )
      return {
        success: true,
        message: "Using mock data",
        data: filteredMockData,
      }
    }

    const contentType = response.headers.get("content-type")
    if (!contentType || !contentType.includes("application/json")) {
      console.error("[v0] Non-JSON response received")
      console.warn("[v0] Using mock data for sales by flock due to non-JSON response.")
      const filteredMockData = mockSales.filter(sale => 
        sale.flockId === flockId &&
        (!userId || sale.userId === userId) && 
        (!farmId || sale.farmId === farmId)
      )
      return {
        success: true,
        message: "Using mock data",
        data: filteredMockData,
      }
    }

    const data = await response.json()
    console.log("[v0] Sales by flock data received:", data)

    if (!Array.isArray(data)) {
      console.error("[v0] Expected array but got:", typeof data)
      console.warn("[v0] Using mock data for sales by flock due to unexpected data format.")
      const filteredMockData = mockSales.filter(sale => 
        sale.flockId === flockId &&
        (!userId || sale.userId === userId) && 
        (!farmId || sale.farmId === farmId)
      )
      return {
        success: true,
        message: "Using mock data",
        data: filteredMockData,
      }
    }

    return {
      success: true,
      message: "Sales by flock fetched successfully",
      data: data as Sale[],
    }
  } catch (error) {
    console.error("[v0] Sales by flock fetch error:", error)
    console.warn("[v0] Using mock data for sales by flock due to error.")
    const filteredMockData = mockSales.filter(sale => 
      sale.flockId === flockId &&
      (!userId || sale.userId === userId) && 
      (!farmId || sale.farmId === farmId)
    )
    return {
      success: true,
      message: "Using mock data",
      data: filteredMockData,
    }
  }
}

// Create new sale
export async function createSale(sale: SaleInput, opts?: { pendingSaleId?: number | null }): Promise<ApiResponse<Sale>> {
  try {
    // 527: editing a sale that waits for approval sends the same body to it.
    const url = opts?.pendingSaleId ? farmApiUrl(`Sale/pending/${opts.pendingSaleId}/single`) : farmApiUrl("Sale")
    console.log("[v0] Creating sale:", url)
    console.log("[v0] Sale input:", sale)

    // Try to get userId and farmId from localStorage as fallback
    let farmId = sale.farmId
    let userId = sale.userId
    
    console.log("[v0] Initial values - farmId:", farmId, "userId:", userId)
    
    if (!farmId && typeof window !== "undefined") {
      farmId = localStorage.getItem("farmId") || ""
      console.log("[v0] Got farmId from localStorage:", farmId)
    }
    
    if (!userId && typeof window !== "undefined") {
      userId = localStorage.getItem("userId") || ""
      console.log("[v0] Got userId from localStorage:", userId)
    }

    // Validate required fields
    if (!farmId) {
      console.error("[v0] FarmId is required but not provided. Sale:", sale)
      return {
        success: false,
        message: "Farm ID is required. Please log in again.",
        data: null as any,
      }
    }

    if (!userId) {
      console.error("[v0] userId is required but not provided. Sale:", sale)
      return {
        success: false,
        message: "User ID is required. Please log in again.",
        data: null as any,
      }
    }

    // Create the request body with proper field names that match the API expectations
    const requestBody = {
      farmId: farmId,
      userId: userId,
      saleId: 0, // Server will assign the ID
      saleDate: sale.saleDate,
      product: sale.product,
      quantity: sale.quantity,
      unitPrice: sale.unitPrice,
      totalAmount: sale.totalAmount,
      paymentMethod: sale.paymentMethod,
      customerName: sale.customerName,
      flockId: sale.flockId,
      batchId: sale.batchId ?? null,
      saleDescription: sale.saleDescription,
      paid: sale.paid ?? true,
      size: sale.size ?? null,
      poultryCashAccountId: sale.poultryCashAccountId ?? null,
      eggProductId: sale.eggProductId ?? 0,
      saleGroupNo: sale.saleGroupNo ?? null,
      // 351: a Correct Sale re-entry is linked to the sale it replaces.
      correctsSaleId: sale.correctsSaleId ?? null,
      createdDate: new Date().toISOString(),
    }

    console.log("[v0] Sale request body:", requestBody)

    const response = await fetch(url, {
      method: opts?.pendingSaleId ? "PUT" : "POST",
      headers: {
        ...getAuthHeaders(),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(requestBody),
    })

    console.log("[v0] Sale create response status:", response.status)

    // Read response text once
    const responseText = await response.text()
    
    if (!response.ok) {
      console.error("[v0] Sale create error:", responseText)
      // SECURITY: Removed mock data modification - no client-side data creation
      // All data operations must go through backend for proper validation and security
      return {
        success: false,
        message: responseText || "Failed to create sale. Backend validation required.",
        data: null as any,
      }
    }

    // Try to parse JSON, but handle empty responses
    let data: any = null
    const contentType = response.headers.get("content-type")
    
    if (contentType && contentType.includes("application/json") && responseText.trim()) {
      try {
        data = JSON.parse(responseText)
      } catch (e) {
        console.error("[v0] Failed to parse JSON response:", e)
      }
    }
    

    // 527: not posted -- it waits for approval. No sale id, nothing to follow up.
    if (data?.pending) return { success: true, data: data as any }

    // If no data returned but successful, create sale object from request
    if (!data && response.ok) {
      console.log("[v0] Create successful (empty response)")
      data = {
        ...requestBody,
        saleId: nextSaleId++, // Generate a temporary ID
        createdDate: new Date().toISOString(),
      }
    }

    // SECURITY: Removed mock data fallback - all operations must succeed through backend
    if (!data) {
      console.error("[v0] Sale creation failed - no data returned")
      return {
        success: false,
        message: "Failed to create sale. No response from server.",
        data: null as any,
      }
    }

    console.log("[v0] Created sale data:", data)

    return {
      success: true,
      message: "Sale created successfully",
      data: data as Sale,
    }
  } catch (error) {
    console.error("[v0] Sale create error:", error)
    // SECURITY: Removed mock data modification - no client-side data creation
    return {
      success: false,
      message: "Network error. Please try again.",
      data: null as any,
    }
  }
}

// Update sale
export async function updateSale(id: number, sale: Partial<SaleInput>): Promise<ApiResponse<Sale>> {
  try {
    const url = farmApiUrl(`Sale/${id}`)
    console.log("[v0] Updating sale:", url)

    // Create the request body with proper field names that match the API expectations
    const requestBody: any = {}
    if (sale.farmId) requestBody.farmId = sale.farmId
    if (sale.userId) requestBody.userId = sale.userId
    if (sale.saleId !== undefined) requestBody.saleId = sale.saleId
    if (sale.saleDate) requestBody.saleDate = sale.saleDate
    if (sale.product) requestBody.product = sale.product
    if (sale.quantity !== undefined) requestBody.quantity = sale.quantity
    if (sale.unitPrice !== undefined) requestBody.unitPrice = sale.unitPrice
    if (sale.totalAmount !== undefined) requestBody.totalAmount = sale.totalAmount
    if (sale.paymentMethod) requestBody.paymentMethod = sale.paymentMethod
    if (sale.customerName) requestBody.customerName = sale.customerName
    if (sale.flockId !== undefined) requestBody.flockId = sale.flockId
    if (sale.saleDescription) requestBody.saleDescription = sale.saleDescription
    if (sale.paid !== undefined) requestBody.paid = sale.paid
    if (Object.prototype.hasOwnProperty.call(sale, "size")) requestBody.size = sale.size ?? null
    if (Object.prototype.hasOwnProperty.call(sale, "poultryCashAccountId")) requestBody.poultryCashAccountId = sale.poultryCashAccountId ?? null
    if (Object.prototype.hasOwnProperty.call(sale, "eggProductId")) requestBody.eggProductId = sale.eggProductId ?? 0
    if (sale.createdDate) requestBody.createdDate = sale.createdDate

    console.log("[v0] Sale update request body:", requestBody)

    const response = await fetch(url, {
      method: "PUT",
      headers: {
        ...getAuthHeaders(),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(requestBody),
    })

    console.log("[v0] Sale update response status:", response.status)

    // Read response text once
    const responseText = await response.text()
    
    if (!response.ok) {
      console.error("[v0] Sale update error:", responseText)
      return {
        success: false,
        message: "Failed to update sale",
        data: null as any,
      }
    }

    // Try to parse JSON, but handle empty responses
    let data: any = null
    const contentType = response.headers.get("content-type")
    
    if (contentType && contentType.includes("application/json") && responseText.trim()) {
      try {
        data = JSON.parse(responseText)
      } catch (e) {
        console.error("[v0] Failed to parse JSON response:", e)
      }
    }
    
    // If no data returned, assume success (some APIs return 200 with no body for updates)
    if (!data && response.ok) {
      console.log("[v0] Update successful (empty response)")
      // Return the original sale data as indication of success
      data = { ...requestBody, saleId: id }
    }

    console.log("[v0] Updated sale data:", data)

    return {
      success: true,
      message: "Sale updated successfully",
      data: data as Sale,
    }
  } catch (error) {
    console.error("[v0] Sale update error:", error)
    return {
      success: false,
      message: "Failed to update sale",
      data: null as any,
    }
  }
}

// Delete sale
export async function deleteSale(id: number, userId?: string, farmId?: string): Promise<ApiResponse> {
  try {
    // SECURITY: Validate required parameters before proceeding
    if (!userId || !farmId) {
      console.error("[v0] Security: Missing userId or farmId for sale deletion")
      return {
        success: false,
        message: "Authorization required. Please log in again.",
      }
    }
    
    if (!id || !Number.isFinite(id) || id <= 0) {
      console.error("[v0] Security: Invalid sale ID")
      return {
        success: false,
        message: "Invalid sale ID",
      }
    }
    
    const params = new URLSearchParams()
    params.append('userId', userId)
    params.append('farmId', farmId)
    
    const url = farmApiUrl(`Sale/${id}?${params.toString()}`)
    console.log("[v0] Deleting sale:", url)

    const response = await fetch(url, {
      method: "DELETE",
      headers: {
        Accept: "application/json",
        ...getAuthHeaders(),
      },
    })

    console.log("[v0] Sale delete response status:", response.status)

    if (!response.ok) {
      const errorText = await response.text()
      console.error("[v0] Sale delete error:", errorText)
      return {
        success: false,
        message: errorText || "Failed to delete sale",
      }
    }

    // SECURITY: Removed mock data manipulation - no client-side data modification
    return {
      success: true,
      message: "Sale deleted successfully",
    }
  } catch (error) {
    console.error("[v0] Sale delete error:", error)
    return {
      success: false,
      message: "Failed to delete sale",
    }
  }
}


/** One line of a multi-size sale. quantity is in eggs for egg lines. */
export interface SaleGroupLineInput {
  product: string
  /** Egg class product; null = Unsorted / General. */
  eggProductId: number | null
  quantity: number
  /** Per crate for egg lines. */
  unitPrice: number
  totalAmount: number
  // 394: an egg line entered as Boxes / Crates / Pieces. Send all three (0 for
  // none) and the server converts them with the company's packaging; leave
  // them out for the old crates + loose path.
  boxes?: number
  crates?: number
  pieces?: number
  pricePerBox?: number | null
  pricePerPiece?: number | null
  /** The total override set this line's amount (it may differ from the calculation). */
  amountOverridden?: boolean
  // 401: a live-bird line. Per kg, the server checks the amount against
  // liveWeightKg x pricePerKg and stores amount / birds as the unit price.
  pricingBasis?: "PerBird" | "PerKg"
  liveWeightKg?: number | null
  pricePerKg?: number | null
}

export interface SaleGroupInput {
  farmId: string
  userId: string
  saleDate: string
  customerName: string | null
  paymentMethod: string | null
  poultryCashAccountId: number | null
  paid: boolean
  saleDescription: string | null
  flockId: number | null
  /** 366: optional batch attribution; the server checks the flock belongs to it. */
  batchId?: number | null
  /** 351: Correct Sale -- the reversed sale this new one replaces. */
  correctsSaleId?: number | null
  /** 358: one id per Add Sale form; a retry with the same key returns the sale already posted. */
  requestKey?: string | null
  /** Part payment: with paid = false, what the customer paid now. The rest stays owed. */
  amountPaidNow?: number | null
  /**
   * Pay with customer credit: with paid = false, how much of the customer's
   * held credit settles this sale. Allocation only -- no new payment, no cash.
   * Applied in the same transaction as the sale.
   */
  customerCreditAmount?: number | null
  lines: SaleGroupLineInput[]
}

export interface SaleGroupResult {
  /** 527: true when the sale was NOT posted but waits for approval (no sale id). */
  pending?: boolean
  pendingSaleId?: number
  message?: string
  saleGroupNo: string
  /** The ONE sale created (358), whatever the number of lines. */
  saleId: number
  /** Older shape, always [saleId] since 358. */
  saleIds: number[]
  totalAmount: number
  lineCount: number
  /** 360: sales created. Above 1 when different products were split, one sale each. */
  saleCount?: number
  /** The request key matched a sale already posted: nothing new was saved. */
  duplicate: boolean
}

/**
 * One sale with several lines (343, 358): ONE sale with one line per egg
 * class, one stock movement per line and -- paid now by a known customer --
 * ONE payment allocated to the sale. All or nothing.
 */
export async function createSaleGroup(input: SaleGroupInput, opts?: { pendingSaleId?: number | null }): Promise<ApiResponse<SaleGroupResult>> {
  try {
    // 527: editing a sale that waits for approval sends the same body to it.
    const response = await fetch(opts?.pendingSaleId ? farmApiUrl(`Sale/pending/${opts.pendingSaleId}/group`) : farmApiUrl("Sale/group"), {
      method: opts?.pendingSaleId ? "PUT" : "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(input),
    })
    const text = await response.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { /* not JSON */ }
    if (!response.ok) {
      return { success: false, message: data?.message || text || "Failed to create sale" }
    }
    return { success: true, data }
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Network error" }
  }
}

// ---------------------------------------------------------------------------
// 351: a posted sale is immutable. A wrong one is REVERSED (and, if needed,
// entered again as a corrected sale linked to it).
// ---------------------------------------------------------------------------

export type PaymentAction = "KeepAsCredit" | "ReversePayment"

/** One payment (group) applied to the sale, and what reversing the sale can do with it. */
export interface ReversalPaymentItem {
  /** Payment group id, or "AT-SALE" for money received at the sale with no payment record. */
  key: string
  paymentGroupId: string | null
  paymentNumbers: string | null
  /** SaleEntry | CustomerBalances | Backfill | AtSale */
  source: string
  /** Created by this sale and wholly its own: it may be kept as credit OR reversed. */
  saleGenerated: boolean
  allocated: number
  paymentTotal: number
  paymentDate: string | null
  paymentMethod: string | null
  cashAccountId: number | null
  cashAccountName: string | null
  customerId: number | null
  recordedAtReversal: boolean
  allowed: PaymentAction[]
  default: PaymentAction
  /** Why ReversePayment is not offered, when it is not. */
  reverseUnavailableReason: string | null
}

export interface ReversalLine {
  saleId: number
  product: string
  quantity: number
  unitPrice: number
  total: number
  size: string | null
  eggProductId: number | null
  restoreProductId: number | null
  restoreProductName: string | null
  restoreQuantity: number
  restoreUnit: "eggs" | "birds" | null
}

/** Computed by the server from the database -- never from what the browser holds. */
export interface SaleReversalPreview {
  found: boolean
  saleId: number
  saleIds: number[]
  saleGroupNo: string | null
  saleDate: string
  customerId: number | null
  customerName: string | null
  total: number
  paid: number
  outstanding: number
  lines: ReversalLine[]
  payments: ReversalPaymentItem[]
  customerCreditNow: number
  /** 458 (water): customer credit applied to the sale -- always given back. */
  creditApplied?: number
  blockers: { code: string; message: string }[]
  fingerprint: string
  defaultCreditCreated: number
  defaultCashOut: number
}

export interface SaleReversalRecord {
  salereversalid: number
  reversalNumber: string
  saleIds: number[]
  reasonCode: string | null
  reason: string
  businessDate: string
  occurredAt: string
  reversedBy: string | null
  paymentHandling: "None" | "KeepAsCredit" | "ReversePayment" | "Mixed"
  total: number
  paid: number
  outstanding: number
  creditCreated: number
  cashReversed: number
  correctionSaleId: number | null
  payments: { paymentGroupId: string; paymentNumbers: string | null; source: string | null; amount: number; action: PaymentAction; recordedAtReversal: boolean }[]
  lines: ReversalLine[] | null
}

export const REVERSAL_REASONS = [
  "Wrong customer",
  "Wrong quantity",
  "Wrong price",
  "Duplicate sale",
  "Wrong product",
  "Entered by mistake",
  "Other",
] as const

async function readJson(response: Response): Promise<any> {
  const text = await response.text()
  try { return text ? JSON.parse(text) : null } catch { return text }
}

export async function getSaleReversalPreview(saleId: number, farmId: string): Promise<ApiResponse<SaleReversalPreview>> {
  try {
    const response = await fetch(farmApiUrl("Sale/" + saleId + "/reversal-preview?farmId=" + encodeURIComponent(farmId)), {
      headers: getAuthHeaders(),
    })
    const data = await readJson(response)
    if (!response.ok) return { success: false, message: data?.message || "Could not work out what reversing this sale would do." }
    return { success: true, data }
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Network error" }
  }
}

export async function getSaleReversal(saleId: number, farmId: string): Promise<ApiResponse<SaleReversalRecord>> {
  try {
    const response = await fetch(farmApiUrl("Sale/" + saleId + "/reversal?farmId=" + encodeURIComponent(farmId)), {
      headers: getAuthHeaders(),
    })
    const data = await readJson(response)
    if (!response.ok) return { success: false, message: data?.message || "Reversal not found" }
    return { success: true, data }
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Network error" }
  }
}

export interface ReverseSaleInput {
  farmId: string
  userId?: string
  reasonCode?: string | null
  reason: string
  paymentHandling: Record<string, PaymentAction>
  expectedFingerprint: string
  /** One per confirmation dialog, so a double-click cannot reverse twice. */
  idempotencyKey: string
}

/** stale: the sale changed after the preview was shown -- reload it and confirm again. */
export async function reverseSale(
  saleId: number,
  input: ReverseSaleInput,
): Promise<ApiResponse<{ salereversalid: number; reversal: SaleReversalRecord | null }> & { stale?: boolean }> {
  try {
    const response = await fetch(farmApiUrl("Sale/" + saleId + "/reverse?farmId=" + encodeURIComponent(input.farmId)), {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(input),
    })
    const data = await readJson(response)
    if (!response.ok) {
      return { success: false, stale: !!data?.stale, message: data?.message || (typeof data === "string" ? data : "The sale was not reversed.") }
    }
    return { success: true, data }
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Network error" }
  }
}

// ---------------------------------------------------------------------------
// 401: flocks still inside a meat withdrawal period on a date (inclusive).
// A WARNING for the sale form -- the server never refuses a sale over it.
// ---------------------------------------------------------------------------

export interface MeatWithdrawal {
  flockId: number
  flockName: string
  itemName: string
  lastDoseDate: string
  withdrawalDays: number
  /** Inclusive: a sale dated on or before this day is inside the period. */
  withdrawalUntil: string
  source: "Treatment campaign" | "Production record" | string
}

export async function getMeatWithdrawal(date: string): Promise<MeatWithdrawal[]> {
  const { farmId } = getUserContext()
  if (!farmId || !date) return []
  const res = await fetch(farmApiUrl(`Sale/meat-withdrawal?farmId=${encodeURIComponent(farmId)}&date=${encodeURIComponent(date.slice(0, 10))}`), {
    headers: getAuthHeaders(),
  })
  if (!res.ok) return []        // a warning that cannot load must not block selling
  return (await res.json().catch(() => [])) as MeatWithdrawal[]
}

// =============================================================================
// 527: poultry sales waiting for approval.
//
// A sale recorded by someone who may not approve sales is not posted: the API
// answers 202 { pending: true, pendingSaleId } and keeps the request. Approving
// it posts it exactly as an ordinary sale, as the person who entered it.
// =============================================================================

export interface SaleApprovalInfo {
  /** The company's switch, "Sales by staff need approval". */
  needApproval: boolean
  /** The switch applies (it is on and per-company page access is live). */
  active: boolean
  isApprover: boolean
  isOwner: boolean
  /** A sale this person records will wait for approval. */
  mySalesWait: boolean
  waitingCount: number
}

export type PendingSaleStatus = "Waiting" | "Approving" | "Approved" | "Rejected" | "Withdrawn"

/** 528: the same approval step serves Poultry (api/Sale) and Water (api/Water/sales). */
export type SalesModule = "poultry" | "water" | "livestock"
// 593: livestock answers the same approval routes under api/Livestock/sales.
const approvalBase = (m: SalesModule) => (m === "water" ? "Water/sales" : m === "livestock" ? "Livestock/sales" : "Sale")

export interface PendingSale {
  pendingSaleId: number
  /** single / group = a poultry request; water = a water request; livestock (593). */
  kind: "single" | "group" | "water" | "livestock"
  /** The request exactly as it will be posted (SaleInput or SaleGroupInput). */
  payload: any
  saleDate: string | null
  customerName: string | null
  summary: string | null
  totalAmount: number
  lineCount: number
  status: PendingSaleStatus
  submittedBy: string
  submittedByName: string | null
  submittedAt: string
  updatedAt: string | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: string | null
  rejectionReason: string | null
  /** Why the last approval attempt did not post. */
  lastError: string | null
  postedSaleId: number | null
  postedSaleLabel: string | null
}

async function approvalCall<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(farmApiUrl(path), {
    ...init,
    headers: { ...getAuthHeaders(), "Content-Type": "application/json", Accept: "application/json", ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (!res.ok) throw new Error(data?.message || (typeof data === "string" ? data : "") || `Request failed (${res.status}).`)
  return data as T
}

export const getSaleApproval = (farmId: string, m: SalesModule = "poultry") =>
  approvalCall<SaleApprovalInfo>(`${approvalBase(m)}/approval?farmId=${encodeURIComponent(farmId)}`)

export const setSaleApproval = (farmId: string, needApproval: boolean, m: SalesModule = "poultry") =>
  approvalCall<SaleApprovalInfo>(`${approvalBase(m)}/approval`, { method: "PUT", body: JSON.stringify({ farmId, needApproval }) })

export const listPendingSales = (farmId: string, status?: PendingSaleStatus | null, m: SalesModule = "poultry") =>
  approvalCall<PendingSale[]>(`${approvalBase(m)}/pending?farmId=${encodeURIComponent(farmId)}${status ? `&status=${status}` : ""}`)

export const approvePendingSale = (farmId: string, pendingSaleId: number, m: SalesModule = "poultry") =>
  approvalCall<{ pendingSaleId: number; saleId: number; saleLabel: string; warning?: string | null }>(
    `${approvalBase(m)}/pending/${pendingSaleId}/approve`, { method: "POST", body: JSON.stringify({ farmId }) })

export const rejectPendingSale = (farmId: string, pendingSaleId: number, reason: string, m: SalesModule = "poultry") =>
  approvalCall<void>(`${approvalBase(m)}/pending/${pendingSaleId}/reject`, { method: "POST", body: JSON.stringify({ farmId, reason }) })

export const withdrawPendingSale = (farmId: string, pendingSaleId: number, m: SalesModule = "poultry") =>
  approvalCall<void>(`${approvalBase(m)}/pending/${pendingSaleId}/withdraw`, { method: "POST", body: JSON.stringify({ farmId }) })
