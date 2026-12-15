// Garage quick-adds (user, 10 Dec): add a service or a part without leaving the job card, and a part
// bought outside for one job. Everything goes through the normal Generic records, so stock, cash,
// supplier balances and profit see it like any other purchase:
//
//   quickAddService  one Generic service (Setup -> Products & services can edit it later)
//   quickAddPart     one Generic product with its opening stock (Products can edit it later)
//   buyPartForJob    the part (existing or new) + the shop (supplier) + one Generic purchase, approved:
//                    stock goes up, cash goes out (or the shop is owed, Supplier balances). The job's
//                    part line then takes it out of stock again when the job is billed.

import {
  approvePurchase, createGenericProduct, createPurchase, createService,
  type GenericProduct, type GenericService,
} from "@/lib/api/generic"
import { ensureSupplier } from "@/lib/generic/car-actions"

export async function quickAddService(s: { name: string; price: number; perHour: boolean; description?: string | null }): Promise<GenericService> {
  const created = await createService({
    serviceName: s.name.trim(), defaultPrice: s.price, pricingUnit: s.perHour ? "Per Hour" : "Per Job",
    description: s.description?.trim() || null, isActive: true,
  })
  if (!created) throw new Error("The service was not saved. Try again.")
  return created
}

export interface QuickPart {
  name: string; partNumber?: string | null; costPrice: number; sellingPrice: number; openingStock: number; lowStockAlert: number
}

export async function quickAddPart(p: QuickPart): Promise<GenericProduct> {
  const created = await createGenericProduct({
    productName: p.name.trim(), sku: p.partNumber?.trim() || null, itemType: "Product", unitOfMeasure: "piece",
    purchaseUnit: "piece", salesUnit: "piece", costPrice: p.costPrice, sellingPrice: p.sellingPrice,
    openingStock: p.openingStock, minimumStockAlert: p.lowStockAlert, trackInventory: true, isActive: true,
    canSell: true, canUseInProduction: false, canUseInternally: false, notes: "Added from a garage job card",
  })
  if (!created) throw new Error("The part was not saved. Try again.")
  return created
}

export interface BoughtPart {
  /** An existing part, or null with newName for a part not in the list yet. */
  productId: number | null
  newName?: string
  partNumber?: string | null
  shopId: number | null
  shopName?: string
  quantity: number
  costEach: number
  priceEach: number
  /** Paid now: from this cash account, by this method. Null = owed to the shop (Supplier balances). */
  paid: { cashAccountId: number; method: string } | null
  date: string
  jobNumber: string
}

/** Records the purchase of a part bought outside for one job. Returns the part (now in stock) for the job line. */
export async function buyPartForJob(b: BoughtPart): Promise<{ productId: number; purchaseId: number }> {
  if (!(b.quantity > 0)) throw new Error("Enter how many you bought.")
  let productId = b.productId
  if (productId == null) {
    if (!b.newName?.trim()) throw new Error("Write the name of the part.")
    productId = (await quickAddPart({ name: b.newName, partNumber: b.partNumber, costPrice: b.costEach, sellingPrice: b.priceEach, openingStock: 0, lowStockAlert: 0 })).genericProductId
  }
  let supplierId = b.shopId
  if (supplierId == null) {
    if (!b.shopName?.trim()) throw new Error("Write the shop you bought it from.")
    supplierId = await ensureSupplier(b.shopName.trim())
  }
  const total = b.quantity * b.costEach
  const purchase = await createPurchase({
    purchaseDate: b.date, genericSupplierId: supplierId, headerDiscountAmount: 0, taxAmount: 0,
    amountPaid: b.paid ? total : 0, paymentMethod: b.paid ? b.paid.method : null, genericCashAccountId: b.paid ? b.paid.cashAccountId : null,
    invoiceNumber: null, notes: `Bought for garage job ${b.jobNumber}`,
    items: [{ genericProductId: productId, quantity: b.quantity, unitCost: b.costEach, discountAmount: 0, purchaseUnit: null, unitFactor: 1 }],
  })
  if (!purchase) throw new Error("The purchase was not saved. Try again.")
  try { await approvePurchase(purchase.genericPurchaseId) } catch (e: any) {
    throw new Error(`Purchase #${purchase.genericPurchaseId} was saved but not approved (${e?.message ?? "error"}), so the part is not in stock yet. Approve it on the Purchases page, then add the part to the job from stock.`)
  }
  return { productId, purchaseId: purchase.genericPurchaseId }
}
