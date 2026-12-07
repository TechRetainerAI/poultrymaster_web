// Car dealership (553): the steps that tie a car action to the normal Generic records, kept in
// one place so the buy page, the sale desk and the car file all do it the same way.
//
//   receiveCar   car record -> Generic product (stock unit "vehicle") -> Generic purchase,
//                approved (stock 1, supplier, cash, P&L) -> "Purchase" line on the car's cost
//                ledger. A consignment car has no purchase: it enters stock with a stock
//                adjustment at no cost, and its owner is paid when it sells.
//   postCarCost  one Generic expense (the real bill), approved, then the car cost line(s) -
//                one bill may be shared over several cars.
//   sellCar      Generic sale of the car (deposit = amount paid), approved -> trade-in (the
//                buyer's car is received and its value applied to the sale through the
//                "Trade-ins (no cash)" account, so no cash moves) -> agent commission and
//                consignment payout as expenses owed -> the car sale record.

import {
  approveExpense, approvePurchase, approveSale, approveStockAdjustment, createCashAccount, createCustomer,
  createExpense, createGenericProduct, createPurchase, deleteGenericProduct, createSale, createStockAdjustment, createSupplier,
  getCashAccounts, getCustomers, getProducts, getSuppliers, submitStockAdjustment,
  type GenericCashAccount,
} from "@/lib/api/generic"
import { recordPayment } from "@/lib/api/balances"
import {
  addCarCost, createCar, deleteCar, saveCarSale, updateCar,
  type CarCostInput, type CarCostType, type CarSaleInput, type CarVehicleInput,
} from "@/lib/api/generic-cars"
import { COMMISSION_CATEGORY, CONSIGN_PAYOUT_CATEGORY, COST_TYPES, TRADE_IN_ACCOUNT, productNameFor } from "./cars"

import { companyToday } from "@/lib/regional/business-time"
const today = () => companyToday()
const norm = (s: string) => s.trim().toLowerCase()

/** The supplier with this name, created when there is none (a person selling us a car is a supplier). */
export async function ensureSupplier(name: string, phone?: string | null): Promise<number> {
  const all = await getSuppliers()
  const hit = all.find((s) => norm(s.supplierName) === norm(name))
  if (hit) return hit.genericSupplierId
  const s = await createSupplier({
    supplierName: name.trim(), supplierType: "ProductSupplier", phoneNumber: phone ?? null, email: null, location: null,
    address: null, paymentTermsDays: 0, openingBalance: 0, isActive: true, notes: "Added from the car pages",
  })
  if (!s) throw new Error("Could not create the supplier.")
  return s.genericSupplierId
}

/** The customer with this name and phone, created when there is none. */
export async function ensureCustomer(c: { name: string; phone?: string | null; email?: string | null; address?: string | null; company: boolean; notes?: string | null }): Promise<number> {
  const all = await getCustomers()
  const hit = all.find((x) => norm(x.customerName) === norm(c.name) && (!c.phone || !x.phoneNumber || x.phoneNumber.replace(/\D/g, "") === c.phone.replace(/\D/g, "")))
  if (hit) return hit.genericCustomerId
  const created = await createCustomer({
    customerName: c.name.trim(), customerType: c.company ? "Business" : "Individual", phoneNumber: c.phone ?? null,
    email: c.email ?? null, address: c.address ?? null, location: null, creditLimit: 0, paymentTermsDays: 0,
    openingBalance: 0, isActive: true, notes: c.notes ?? "Car buyer",
  })
  if (!created) throw new Error("Could not create the customer.")
  return created.genericCustomerId
}

/** The non-cash account a trade-in passes through; created the first time. */
export async function ensureTradeInAccount(accounts?: GenericCashAccount[]): Promise<number> {
  const all = accounts ?? (await getCashAccounts())
  const hit = all.find((a) => norm(a.accountName) === norm(TRADE_IN_ACCOUNT))
  if (hit) return hit.genericCashAccountId
  const a = await createCashAccount({
    accountName: TRADE_IN_ACCOUNT, accountType: "Other", openingBalance: 0, allowNegativeBalance: true,
    notes: "Car trade-ins: the buyer's car comes in here as payment and goes straight out as our purchase of it. Always nets to zero.",
  })
  if (!a) throw new Error("Could not create the trade-in account.")
  return a.genericCashAccountId
}

export interface ReceivePayment {
  supplierName: string
  supplierPhone?: string | null
  /** Cedis. */
  price: number
  amountPaid: number
  paymentMethod: string
  cashAccountId: number | null
  invoiceNumber?: string | null
  date: string
}

export interface ReceiveResult {
  vehicleId: number; productId: number; purchaseId: number | null; warning?: string
  /** Steps that failed after the car, its stock item and its purchase were saved: the car is kept
   *  and the page says "Car saved, please finish ..." with these. Empty when everything went through. */
  todo: string[]
}

/** Records a car coming into stock. See the file header.
 *  All or nothing up to the purchase: if the stock item, the supplier or the purchase fails, the car
 *  (and its stock item) are taken back off, so the same chassis number can be saved again. After that,
 *  a failed step does not undo the car: it is listed in `todo` for the user to finish. */
export async function receiveCar(v: CarVehicleInput, pay: ReceivePayment | null): Promise<ReceiveResult> {
  // 1. The car first: the server checks the chassis number is new before anything else is written.
  const { genericCarVehicleId: vehicleId } = await createCar({ ...v, purchaseDate: pay?.date ?? v.purchaseDate ?? today() })
  const barcode = v.vin.replace(/\s/g, "").toUpperCase()
  const todo: string[] = []

  let productId: number | null = null
  // Takes the car (and its stock item, if made) back off. Throws the message for the user.
  const undo = async (why: string): Promise<never> => {
    if (productId != null) { try { await deleteGenericProduct(productId) } catch { /* left as an unused item */ } }
    try { await deleteCar(vehicleId) } catch {
      throw new Error(`${why} The car ${v.vin} was saved without its purchase: open Vehicle stock, delete it, and save it again.`)
    }
    throw new Error(`${why} Nothing was saved; fix this and save the car again.`)
  }

  // 2. Its product (one stock unit = this car). If the server saved it but could not send it back,
  //    find it by its barcode (the chassis number) rather than leave a stray item behind.
  let productError: string | null = null
  try {
    const product = await createGenericProduct({
      productName: productNameFor(v), sku: v.stockNumber ?? null, barcode,
      description: `Chassis ${v.vin}`, unitOfMeasure: "vehicle", purchaseUnit: "vehicle", salesUnit: "vehicle",
      itemType: "Product", costPrice: pay?.price ?? 0, sellingPrice: v.askingPrice ?? 0, openingStock: 0,
      minimumStockAlert: 0, trackInventory: true, isActive: true, canSell: true, canUseInProduction: false,
      canUseInternally: false, notes: "Car dealership vehicle",
    })
    productId = product?.genericProductId ?? null
  } catch (e: any) { productError = e?.message ?? "error" }
  if (productId == null) {
    try {
      const hit = (await getProducts()).find((p) => (p.barcode ?? "").replace(/\s/g, "").toUpperCase() === barcode)
      if (hit) productId = hit.genericProductId
    } catch { /* fall through */ }
  }
  if (productId == null) return undo(`The car's stock item could not be created (${productError ?? "no reply"}).`)

  let supplierId: number | null = null
  let purchaseId: number | null = null
  let warning: string | undefined

  if (pay) {
    // 3. The purchase, approved: stock in, supplier owed / cash paid, P&L inventory purchase.
    try { supplierId = await ensureSupplier(pay.supplierName, pay.supplierPhone) }
    catch (e: any) { return undo(`The supplier could not be saved: ${e?.message ?? "error"}.`) }
    const purchase = await createPurchase({
      purchaseDate: pay.date, genericSupplierId: supplierId, headerDiscountAmount: 0, taxAmount: 0,
      amountPaid: pay.amountPaid, paymentMethod: pay.amountPaid > 0 ? pay.paymentMethod : null,
      genericCashAccountId: pay.amountPaid > 0 ? pay.cashAccountId : null, invoiceNumber: pay.invoiceNumber ?? null,
      notes: `Car ${productNameFor(v)} (chassis ${v.vin})`,
      items: [{ genericProductId: productId, quantity: 1, unitCost: pay.price, discountAmount: 0, purchaseUnit: "vehicle", unitFactor: 1 }],
    }).catch((e: any) => undo(`The purchase was refused: ${e?.message ?? "error"}.`))
    if (!purchase) return undo("The purchase was not created.")
    purchaseId = purchase.genericPurchaseId
    try { await approvePurchase(purchaseId) } catch (e: any) {
      warning = `Purchase #${purchaseId} was saved as a draft and not approved (${e?.message ?? "error"}). Approve it on the Purchases page so the car is in stock.`
      todo.push(`Approve purchase #${purchaseId} on the Purchases page, so the car is in stock.`)
    }
    try {
      await addCarCost({
        costType: "Purchase", costDate: pay.date, genericPurchaseId: purchaseId, description: `Bought from ${pay.supplierName}`,
        currency: v.acquisition === "Import" ? v.currency ?? null : null,
        exchangeRate: v.acquisition === "Import" ? v.exchangeRate ?? null : null,
        lines: [{ vehicleId, amount: pay.price, foreignAmount: v.acquisition === "Import" ? v.foreignPrice ?? null : null }],
      })
    } catch (e: any) {
      todo.push(`Add the purchase price as a "Purchase" cost on the car's page (${e?.message ?? "error"}).`)
    }
  } else {
    // Consignment: in stock at no cost; the owner is paid from the sale.
    try {
      const adj = await createStockAdjustment({
        genericProductId: productId, adjustmentType: "Increase", quantity: 1,
        reason: "Consignment car received", adjustmentDate: v.purchaseDate ?? today(),
        notes: `Consignment from ${v.ownerName ?? "owner"} (chassis ${v.vin})`,
      })
      if (adj) {
        try { await submitStockAdjustment(adj.genericStockAdjustmentId) } catch { /* may auto-submit */ }
        try { await approveStockAdjustment(adj.genericStockAdjustmentId) } catch (e: any) {
          warning = `Stock adjustment #${adj.genericStockAdjustmentId} needs approving on Stock adjustments before the car can be sold (${e?.message ?? "error"}).`
          todo.push(`Approve stock adjustment #${adj.genericStockAdjustmentId} on Stock adjustments, so the car can be sold.`)
        }
      } else todo.push("Add the car to stock with a stock adjustment (Increase, 1) on Stock adjustments.")
    } catch (e: any) {
      todo.push(`Add the car to stock with a stock adjustment (Increase, 1) on Stock adjustments (${e?.message ?? "error"}).`)
    }
  }

  // 4. Link the product / supplier / purchase back onto the car (tried twice).
  const link = () => updateCar(vehicleId, { ...v, genericProductId: productId, genericSupplierId: supplierId, genericPurchaseId: purchaseId, purchaseDate: pay?.date ?? v.purchaseDate ?? today() })
  try { await link() } catch {
    try { await link() } catch (e: any) {
      todo.push(`The car could not be linked to its stock item #${productId}${purchaseId ? ` and purchase #${purchaseId}` : ""} (${e?.message ?? "error"}). Tell your administrator before selling this car.`)
    }
  }
  return { vehicleId, productId, purchaseId, warning, todo }
}

export interface CostPost {
  costType: CarCostType
  description?: string | null
  date: string
  /** Total of the bill in cedis. */
  total: number
  /** Per car, adding up to total. */
  lines: { vehicleId: number; amount: number; foreignAmount?: number | null }[]
  currency?: string | null
  exchangeRate?: number | null
  shareBasis?: string | null
  paidTo?: string | null
  supplierName?: string | null
  /** Paid now from this account; null = owed to the supplier. */
  cashAccountId: number | null
  paymentMethod: string
  receiptUrl?: string | null
}

/** One expense for the bill, approved, then the cost line(s) on the car(s). Returns a warning when approval is left pending. */
export async function postCarCost(p: CostPost, categories: Record<string, number>): Promise<string | undefined> {
  const catName = COST_TYPES.find((c) => c.value === p.costType)?.category ?? "Other Vehicle Costs"
  const catId = categories[catName]
  if (!catId) throw new Error(`Expense category "${catName}" is missing. Reload the page.`)
  const owed = p.cashAccountId == null
  const supplierId = p.supplierName?.trim() ? await ensureSupplier(p.supplierName) : null
  if (owed && !supplierId) throw new Error("To leave a bill unpaid, name who it is owed to.")
  const exp = await createExpense({
    expenseDate: p.date, genericExpenseCategoryId: catId, genericSupplierId: supplierId,
    description: p.description || COST_TYPES.find((c) => c.value === p.costType)?.label || p.costType,
    amount: p.total, paidTo: p.paidTo ?? p.supplierName ?? null, paymentMethod: owed ? "Credit" : p.paymentMethod,
    genericCashAccountId: owed ? null : p.cashAccountId, amountPaid: owed ? 0 : null, receiptUrl: p.receiptUrl ?? null,
    notes: p.lines.length > 1 ? `Shared over ${p.lines.length} cars` : null,
  })
  if (!exp) throw new Error("The expense was not created.")
  let warning: string | undefined
  try { await approveExpense(exp.genericExpenseId) } catch (e: any) {
    warning = `Expense #${exp.genericExpenseId} is waiting for approval (${e?.message ?? "error"}). It counts on the car now; approve it on the Expenses page to post the money.`
  }
  const input: CarCostInput = {
    costType: p.costType, description: p.description ?? null, costDate: p.date, genericExpenseId: exp.genericExpenseId,
    currency: p.currency ?? null, exchangeRate: p.exchangeRate ?? null, shareBasis: p.shareBasis ?? null, lines: p.lines,
  }
  await addCarCost(input)
  return warning
}

export interface SellInput {
  car: { genericCarVehicleId: number; genericProductId: number; productName: string; acquisition: string; ownerName?: string | null }
  sale: Omit<CarSaleInput, "genericSaleId" | "genericCustomerId" | "genericCarVehicleId" | "commissionExpenseId" | "consignPayoutExpenseId">
  saleDate: string
  depositAccountId: number | null
  receiptNumber: string
  /** The buyer's car taken in part payment (already filled in). */
  tradeIn?: { vehicle: CarVehicleInput } | null
  consignPayout: number
  categories: Record<string, number>
}

/** Records a car sale. Returns the car sale id, the Generic sale id and any warnings. */
export async function sellCar(s: SellInput): Promise<{ carSaleId: number; saleId: number; warnings: string[] }> {
  const warnings: string[] = []
  const total = s.sale.agreedPrice - s.sale.discount
  const company = s.sale.buyerType === "Company"
  const customerId = await ensureCustomer({
    name: company ? (s.sale.companyName || s.sale.buyerName) : s.sale.buyerName, phone: s.sale.buyerPhone,
    email: s.sale.buyerEmail, address: s.sale.buyerAddress, company,
  })

  // 1. The Generic sale of the car; the deposit is paid at the sale.
  const sale = await createSale({
    saleDate: s.saleDate, genericCustomerId: customerId, salesType: "CustomerSale", salesChannel: "Car sale desk",
    headerDiscountAmount: s.sale.discount, taxAmount: 0, amountPaid: s.sale.deposit,
    paymentMethod: s.sale.deposit > 0 ? (s.sale.depositMethod ?? "Cash") : "Credit",
    genericCashAccountId: s.sale.deposit > 0 ? s.depositAccountId : null, receiptNumber: s.receiptNumber,
    notes: [`Car ${s.car.productName}`, s.sale.tradeInValue > 0 ? `Trade-in ${s.sale.tradeInValue}` : null,
      s.sale.paymentPlan === "BankFinance" ? `Financed by ${s.sale.bankName}` : null].filter(Boolean).join(" · "),
    items: [{
      itemType: "Product", genericProductId: s.car.genericProductId, description: s.car.productName, quantity: 1,
      unitPrice: s.sale.agreedPrice, discountAmount: 0, saleUnit: "vehicle", unitFactor: 1, notes: null,
    }],
  })
  if (!sale) throw new Error("The sale was not created.")
  await approveSale(sale.genericSaleId)

  // 2. Trade-in: receive the buyer's car, then apply its value to this sale. Both legs go through
  //    the "Trade-ins (no cash)" account, which nets to zero.
  let tradeInVehicleId: number | null = null
  if (s.tradeIn && s.sale.tradeInValue > 0) {
    const acct = await ensureTradeInAccount()
    await recordPayment("generic", "customer", {
      partyId: customerId, amount: s.sale.tradeInValue, paymentDate: s.saleDate, paymentMethod: "Trade-in",
      cashAccountId: acct, reference: `Trade-in for ${s.receiptNumber}`, notes: "Value of the buyer's car taken in part payment",
      allocations: [{ documentId: sale.genericSaleId, amount: s.sale.tradeInValue }],
    })
    const got = await receiveCar(s.tradeIn.vehicle, {
      supplierName: s.sale.buyerName, supplierPhone: s.sale.buyerPhone, price: s.sale.tradeInValue,
      amountPaid: s.sale.tradeInValue, paymentMethod: "Trade-in", cashAccountId: acct,
      invoiceNumber: `TRADE-IN ${s.receiptNumber}`, date: s.saleDate,
    })
    tradeInVehicleId = got.vehicleId
    if (got.warning) warnings.push(got.warning)
  }

  // 3. Agent commission and consignment payout: costs of this sale, owed until paid.
  const owe = async (category: string, amount: number, to: string, what: string) => {
    if (!(amount > 0)) return null
    const catId = s.categories[category]
    if (!catId) { warnings.push(`Expense category "${category}" is missing; record the ${what} by hand.`); return null }
    const supplierId = await ensureSupplier(to)
    const exp = await createExpense({
      expenseDate: s.saleDate, genericExpenseCategoryId: catId, genericSupplierId: supplierId,
      description: `${what}: ${s.car.productName} (${s.receiptNumber})`, amount, paidTo: to,
      paymentMethod: "Credit", genericCashAccountId: null, amountPaid: 0, notes: null,
    })
    if (!exp) return null
    try { await approveExpense(exp.genericExpenseId) } catch (e: any) {
      warnings.push(`The ${what} expense #${exp.genericExpenseId} is waiting for approval (${e?.message ?? "error"}).`)
    }
    return exp.genericExpenseId
  }
  const commissionExpenseId = s.sale.agentName ? await owe(COMMISSION_CATEGORY, s.sale.commissionAmount, s.sale.agentName, "Agent commission") : null
  const consignPayoutExpenseId = s.car.acquisition === "Consignment"
    ? await owe(CONSIGN_PAYOUT_CATEGORY, s.consignPayout, s.car.ownerName || "Consignment owner", "Consignment payout")
    : null

  // 4. The car sale record (KYC, plan, bank, agent...). Moves the car to Reserved / Sold.
  const { genericCarSaleId } = await saveCarSale({
    ...s.sale, genericCarVehicleId: s.car.genericCarVehicleId, genericSaleId: sale.genericSaleId, genericCustomerId: customerId,
    saleDate: s.saleDate, tradeInVehicleId, commissionExpenseId, consignPayoutExpenseId,
  })
  if (total <= 0) warnings.push("The sale total is zero.")
  return { carSaleId: genericCarSaleId, saleId: sale.genericSaleId, warnings }
}

/** A payment on a car sale (instalment, bank disbursement, cleared cheque) through the normal Record payment. */
export async function payOnCarSale(p: { customerId: number; saleId: number; amount: number; method: string; cashAccountId: number; date: string; reference?: string | null; notes?: string | null }): Promise<string> {
  return recordPayment("generic", "customer", {
    partyId: p.customerId, amount: p.amount, paymentDate: p.date, paymentMethod: p.method, cashAccountId: p.cashAccountId,
    reference: p.reference ?? null, notes: p.notes ?? null, allocations: [{ documentId: p.saleId, amount: p.amount }],
  })
}
