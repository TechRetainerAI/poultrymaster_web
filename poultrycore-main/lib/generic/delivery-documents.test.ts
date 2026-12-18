import { describe, expect, it } from "vitest"
import { writeFileSync } from "node:fs"
import {
  customerOrderDoc, loadingSheetDoc, manifestDoc, deliveryNoteDoc, directStockSheetDoc, driverReturnSummaryDoc,
  DELIVERY_DOC_SCREEN_STYLES, type RunStop,
} from "./delivery-documents"
import type { CustomerOrder, CustomerOrderItem } from "@/lib/api/generic-customer-orders"
import type { VehicleLoading, VehicleLoadingItem, DriverReturn, DriverReturnItem } from "@/lib/api/generic-vehicle-loadings"

const money = (n: number) => `GHS ${n.toFixed(2)}`
const company = { name: "Acme <Supplies>", address: "12 Ring Rd, Accra", phone: "020 000 0000", email: null }

const order = {
  genericCustomerOrderId: 7, farmId: "f", orderDate: "2026-12-18", customerName: "Ama's Shop", orderReference: "ORD-0007",
  deliveryAddress: "Madina <market>", subtotalAmount: 600, discountAmount: 0, taxAmount: 24, totalAmount: 624,
  advancePaymentAmount: 200, advanceReceived: 200, depositAvailable: 200, orderStatus: "Confirmed", fulfillmentStatus: "Unfulfilled",
  paymentStatus: "Unpaid", createdAt: "2026-12-18",
} as CustomerOrder
const orderItems = [{
  genericCustomerOrderItemId: 1, genericCustomerOrderId: 7, productName: "Water <500ml>", orderedQuantity: 6, unitFactor: 1,
  agreedUnitPrice: 100, discountAmount: 0, taxRate: 4, taxAmount: 24, lineTotal: 600, reservedQuantity: 6, assignedQuantity: 0,
  loadedQuantity: 0, fulfilledQuantity: 0, cancelledQuantity: 0, remainingQuantity: 6, projectName: "Contract A",
}] as CustomerOrderItem[]
const run = {
  genericVehicleLoadingId: 3, farmId: "f", loadDate: "2026-12-18", openingCashWithDriver: 50, totalExpectedSales: 0,
  status: "Loaded", createdAt: "2026-12-18", driverName: "Kofi", vehicleName: "Van 1", routeName: "East",
} as VehicleLoading
const loadItems = [
  { genericProductId: 1, productName: "Water <500ml>", quantityLoaded: 6, unitPrice: 100, loadPurpose: "Order", projectName: "Contract A", genericProjectId: 1 },
  { genericProductId: 1, productName: "Water <500ml>", quantityLoaded: 2, unitPrice: 100, loadPurpose: "Direct", projectName: "Contract A", genericProjectId: 1 },
] as VehicleLoadingItem[]
const stop: RunStop = {
  assignment: {
    genericDeliveryAssignmentId: 11, farmId: "f", genericVehicleLoadingId: 3, genericCustomerOrderId: 7, deliverySequence: 1,
    assignmentStatus: "Assigned", plannedOrderValue: 624, actualDeliveredValue: 0, customerPaymentAmount: 0,
    customerName: "Ama's Shop", orderReference: "ORD-0007", deliveryAddress: "Madina <market>", depositAvailable: 200,
  },
  items: [{
    genericDeliveryAssignmentItemId: 21, genericDeliveryAssignmentId: 11, productName: "Water <500ml>", assignedQuantity: 6,
    loadedQuantity: 6, deliveredQuantity: 0, returnedQuantity: 0, damagedQuantity: 0, unitPrice: 100, assignedGross: 624,
  }],
}

describe("delivery documents", () => {
  const pages = [
    customerOrderDoc(company, order, orderItems, money),
    customerOrderDoc(company, order, orderItems, money, "proforma"),
    loadingSheetDoc(company, run, loadItems, money),
    manifestDoc(company, run, [stop], money),
    deliveryNoteDoc(company, run, stop, money, 1),
    directStockSheetDoc(company, run, loadItems, money),
    driverReturnSummaryDoc(company, run, {
      genericDriverReturnId: 5, farmId: "f", genericVehicleLoadingId: 3, returnDate: "2026-12-18", totalQuantitySold: 2,
      totalQuantityReturned: 0, totalQuantityDamaged: 0, totalQuantityShort: 0, cashCollected: 208, moMoCollected: 0,
      bankCollected: 0, creditSalesAmount: 0, cashReturnedByDriver: 50, approvedDeliveryExpenses: 0, totalExpectedCash: 0,
      totalAccountedFor: 0, shortageAmount: 0, overageAmount: 0, salesPostingMode: "Summary", status: "Draft", createdAt: "2026-12-18",
    } as DriverReturn, [{ genericProductId: 1, productName: "Water", quantityLoaded: 8, quantitySold: 2, quantityReturned: 0,
      quantityDamaged: 0, unitPrice: 100, orderDelivered: 6 }] as DriverReturnItem[], [], [], [stop], money),
  ]

  it("escapes what users typed", () => {
    for (const p of pages) {
      expect(p).not.toContain("<500ml>")
      expect(p).not.toContain("<Supplies>")
      expect(p).not.toContain("<market>")
    }
    expect(pages[0]).toContain("Ama&#39;s Shop")
  })

  it("shows the deposit and what is left to collect", () => {
    expect(pages[0]).toContain("GHS 624.00")
    expect(pages[0]).toContain("Balance on delivery")
    expect(pages[0]).toContain("GHS 424.00")
    expect(pages[3]).toContain("GHS 424.00") // manifest: 624 − deposit 200
  })

  it("marks the pro forma as not a tax invoice", () => {
    expect(pages[1]).toContain("not a tax invoice")
  })

  it("splits the loading sheet into order and direct stock", () => {
    expect(pages[2]).toMatch(/For orders[\s\S]*>6<[\s\S]*>2<[\s\S]*>8</)
  })

  it("leaves the delivery note blank until the outcome is recorded", () => {
    expect(pages[4]).toContain("For signature")
    expect(pages[4]).toContain("doc-blank")
  })

  it("adds up the cash the driver must hand over", () => {
    // float 50 + direct cash 208 + order cash 0 − expenses 0
    expect(pages[6]).toContain("GHS 258.00")
  })

  // Preview for a human eye: DOC_PREVIEW=path npx vitest run lib/generic/delivery-documents.test.ts
  it("writes a preview when asked", () => {
    const out = process.env.DOC_PREVIEW
    if (out) writeFileSync(out, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{background:#f1f5f9;padding:24px}${DELIVERY_DOC_SCREEN_STYLES}</style></head><body>${pages.join("")}</body></html>`)
    expect(true).toBe(true)
  })
})
