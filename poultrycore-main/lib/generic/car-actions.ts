// Car dealership (553): the steps that tie a car action to the normal Generic records, kept in
// one place so the buy page, the sale desk and the car file all do it the same way.
//
//   receiveCar   Phase 4: spgenericcar_acquire (one approved Generic purchase, the car a serial unit of its
//                model product) or spgenericcar_consignment_receive (held for the owner, not our stock).
//   postCarCost  older one-car records only (not yet connected to Generic stock): one Generic expense,
//                then the car cost line(s). Connected cars use Additional inventory costs / vehicle expenses.
//   sellCar      Phase 4: spgenericcar_sell - one sale, deposit applied, trade-in settled without cash,
//                commission owed, all in one database transaction.

import {
  approveExpense, approvePurchase, approveSale, approveStockAdjustment, createCashAccount, createCustomer,
  createExpense, createGenericProduct, createPurchase, deleteGenericProduct, createSale, createStockAdjustment, createSupplier,
  getCashAccounts, getCustomers, getProducts, getSuppliers, submitStockAdjustment,
  type GenericCashAccount,
} from "@/lib/api/generic"
import { recordPayment } from "@/lib/api/balances"
import {
  addCarCost, createCar, deleteCar, getCar, saveCarSale, updateCar,
  type CarCostInput, type CarCostType, type CarSaleInput, type CarVehicleInput,
} from "@/lib/api/generic-cars"
import { COST_TYPES, TRADE_IN_ACCOUNT, cleanVin } from "./cars"
import { acquireCars, receiveConsignment, sellCars } from "@/lib/api/generic-car-dealer"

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

/** Phase 4: one car's details in the shape the database reads (spgenericcar_acquire / _consignment_receive). */
export function carDetails(v: CarVehicleInput) {
  return {
    vin: cleanVin(v.vin), stockNumber: v.stockNumber || null, condition: v.condition, acquisition: v.acquisition,
    model: { make: v.make.trim(), model: v.model.trim(), year: v.yearMade ?? null, trim: v.trimLevel || null, bodyType: v.bodyType || null,
             fuelType: v.fuelType || null, engineCc: v.engineCc ?? null, transmission: v.transmission || null, drivetrain: v.drivetrain || null },
    make: v.make.trim(), year: v.yearMade ?? null, trim: v.trimLevel || null, bodyType: v.bodyType || null, fuelType: v.fuelType || null,
    engineCc: v.engineCc ?? null, transmission: v.transmission || null, drivetrain: v.drivetrain || null,
    colour: v.exteriorColour || null, interiorColour: v.interiorColour || null, mileage: v.mileage ?? null, mileageUnit: v.mileageUnit ?? "km",
    steering: v.steering ?? "LHD", plate: v.plateNo || null, keyCount: v.keyCount ?? null, askingPrice: v.askingPrice ?? null,
    floorPrice: v.floorPrice ?? null, currency: v.currency || null, foreignPrice: v.foreignPrice ?? null, exchangeRate: v.exchangeRate ?? null,
    sourceCountry: v.sourceCountry || null, blNumber: v.blNumber || null, vesselName: v.vesselName || null, containerNo: v.containerNo || null,
    eta: v.eta || null, notes: v.notes || null,
    // 747: a car bought from a person (seller, trade-in): who they are and the papers they handed over
    ...(v.acquisition === "LocalPurchase" || v.acquisition === "TradeIn" ? {
      owner: { name: v.ownerName?.trim() || null, phone: v.ownerPhone || null, ghanaCard: v.ownerGhanaCard || null, address: v.ownerAddress || null },
      papers: {
        hasVrc: !!v.hasVrc, hasTitle: !!v.hasTitle, hasCustomsPapers: !!v.hasCustomsPapers, customsVerified: !!v.customsVerified,
        lienCleared: !!v.lienCleared, policeCleared: !!v.policeCleared,
        roadworthyExpiry: v.roadworthyExpiry || null, insuranceExpiry: v.insuranceExpiry || null,
      },
    } : {}),
  }
}

/** Records a car coming into stock (Phase 4). Bought: one approved Generic purchase with the car as a
 *  serial unit (VIN) of its model product, in one database transaction: nothing is half-saved.
 *  Consignment: the car is held for its owner, never counted as our stock. */
export async function receiveCar(v: CarVehicleInput, pay: ReceivePayment | null, extra?: { projects?: Record<string, unknown> | null; buyBack?: boolean }): Promise<ReceiveResult> {
  const details = carDetails(v)
  const stage = v.status ?? (v.acquisition === "Import" ? "InTransit" : "InPrep")
  if (!pay) {
    const r = await receiveConsignment({
      vehicle: { ...details, ...details.model }, stage, startDate: v.purchaseDate ?? today(),
      owner: { name: v.ownerName ?? "", phone: v.ownerPhone ?? null, ghanaCard: v.ownerGhanaCard ?? null, address: v.ownerAddress ?? null },
      askingPrice: v.askingPrice ?? null, minimumPrice: v.floorPrice ?? null,
      ...(v.consignCommissionPct != null ? { commissionType: "Percent", commissionRate: v.consignCommissionPct }
        : { commissionType: "OwnerPrice", ownerPrice: v.consignOwnerPrice ?? null }),
    })
    return { vehicleId: Number(r.vehicleId), productId: 0, purchaseId: null, todo: [] }
  }
  const r = await acquireCars({
    supplier: { name: pay.supplierName, phone: pay.supplierPhone ?? null }, purchaseDate: pay.date,
    invoiceNumber: pay.invoiceNumber ?? null, amountPaid: pay.amountPaid,
    paymentMethod: pay.amountPaid > 0 ? pay.paymentMethod : null, cashAccountId: pay.amountPaid > 0 ? pay.cashAccountId : null,
    projects: extra?.projects ?? null, buyBack: extra?.buyBack ?? false,
    vehicles: [{ ...details, cost: pay.price, stage }],
  })
  const car = r.vehicles[0]
  const todo = r.approved ? [] : [`Approve purchase #${r.purchaseId} on the Purchases page, so the car is in stock.`]
  return { vehicleId: car.vehicleId, productId: 0, purchaseId: r.purchaseId, todo }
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
  /** Phase 4: more cars on the same sale, and the reservation it converts. */
  moreCars?: { vehicleId: number; price: number; discount?: number }[]
  reservationId?: number | null
  /** Tax % typed for this sale (0 = no tax); empty = each car's usual tax. */
  taxRate?: number | null
  /** true = the prices already include the tax (the server otherwise uses the company default) */
  taxInclusive?: boolean
  /** The total the screen showed. */
  expectedTotal?: number
}

/** Records a car sale (Phase 4): one Generic sale, one line per car (its VIN unit), approved, with the
 *  deposit applied, the trade-in settled without cash and the agent's commission owed - all in one
 *  database transaction (spgenericcar_sell). A consignment car is sold from Consignment instead. */
export async function sellCar(s: SellInput): Promise<{ carSaleId: number; saleId: number; warnings: string[] }> {
  const company = s.sale.buyerType === "Company"
  const r = await sellCars({
    vehicles: [{ vehicleId: s.car.genericCarVehicleId, price: s.sale.agreedPrice, discount: s.sale.discount }, ...(s.moreCars ?? [])]
      .map((l) => ({ ...l, ...(s.taxRate != null ? { taxMode: "OverrideRate", taxRate: s.taxRate } : {}), taxInclusive: !!s.taxInclusive })),
    expectedTotal: s.expectedTotal,
    reservationId: s.reservationId ?? null,
    buyer: {
      name: company ? (s.sale.companyName || s.sale.buyerName) : s.sale.buyerName, phone: s.sale.buyerPhone ?? null,
      buyerType: s.sale.buyerType, buyerName: s.sale.buyerName, buyerPhone: s.sale.buyerPhone ?? null, buyerEmail: s.sale.buyerEmail ?? null,
      buyerAddress: s.sale.buyerAddress ?? null, buyerGhanaCard: s.sale.buyerGhanaCard ?? null, companyName: s.sale.companyName ?? null,
      companyTin: s.sale.companyTin ?? null, companyRegNo: s.sale.companyRegNo ?? null, contactPerson: s.sale.contactPerson ?? null,
      email: s.sale.buyerEmail ?? null, address: s.sale.buyerAddress ?? null, company,
    },
    saleDate: s.saleDate, amountPaid: s.sale.deposit, paymentMethod: s.sale.deposit > 0 ? (s.sale.depositMethod ?? "Cash") : null,
    cashAccountId: s.sale.deposit > 0 ? s.depositAccountId : null, receiptNumber: s.receiptNumber,
    paymentPlan: s.sale.paymentPlan, instalments: s.sale.instalments,
    bank: s.sale.paymentPlan === "BankFinance" ? { name: s.sale.bankName ?? "", facilityRef: s.sale.bankFacilityRef ?? null, amount: s.sale.bankAmount ?? null } : null,
    commission: s.sale.agentName ? { agentName: s.sale.agentName, agentPhone: s.sale.agentPhone ?? null, type: (s.sale.commissionType ?? "Flat") as "Percent" | "Flat",
      rate: s.sale.commissionRate ?? null, amount: s.sale.commissionType === "Flat" ? s.sale.commissionRate ?? s.sale.commissionAmount : s.sale.commissionAmount } : null,
    // the trade-in is acquired like any bought car: its model stays an object ({ make, model, ... })
    tradeIns: s.tradeIn && s.sale.tradeInValue > 0 ? [{ value: s.sale.tradeInValue, vehicle: carDetails(s.tradeIn.vehicle) }] : [],
    registrationBy: s.sale.registrationBy, notes: s.sale.notes ?? null,
  })
  const warnings: string[] = []
  if (r.balance > 0) warnings.push(`The buyer still owes ${r.balance.toLocaleString()}.`)
  if (r.depositApplied > 0) warnings.push(`Deposit of ${r.depositApplied.toLocaleString()} applied to the sale.`)
  // the car sale record of the first car (the cheque and the printouts hang off it)
  const detail = await getCar(s.car.genericCarVehicleId).catch(() => null)
  return { carSaleId: detail?.sale?.genericCarSaleId ?? 0, saleId: r.saleId, warnings }
}

/** A payment on a car sale (instalment, bank disbursement, cleared cheque) through the normal Record payment. */
export async function payOnCarSale(p: { customerId: number; saleId: number; amount: number; method: string; cashAccountId: number; date: string; reference?: string | null; notes?: string | null }): Promise<string> {
  return recordPayment("generic", "customer", {
    partyId: p.customerId, amount: p.amount, paymentDate: p.date, paymentMethod: p.method, cashAccountId: p.cashAccountId,
    reference: p.reference ?? null, notes: p.notes ?? null, allocations: [{ documentId: p.saleId, amount: p.amount }],
  })
}
