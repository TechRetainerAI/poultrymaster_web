// Car dealership rules shared by the car pages (migration 553). Pure functions only, so they
// are tested in cars.test.ts.
//
// Ghana import rules used for warnings (shown, never enforced: the dealer may already own the car):
//   - The Ghana Standards Authority bars used vehicles more than 15 years old from 1 Oct 2026.
//   - Customs charges an over-age penalty on used vehicles more than 10 years old.
//   - Right-hand-drive vehicles may not be imported.
//   - A Ghana number plate does not prove duty was paid (GRA): check the customs status before
//     buying a locally used car.

import type {
  CarAcquisition, CarCondition, CarCostType, CarInstalment, CarStatus, CarVehicle,
} from "@/lib/api/generic-cars"

import { companyToday } from "@/lib/regional/business-time"
export const CONDITIONS: { value: CarCondition; label: string; hint: string }[] = [
  { value: "BrandNew",    label: "Brand new",                  hint: "Never registered or used" },
  { value: "ForeignUsed", label: "Foreign used",   hint: "Used abroad, shipped in" },
  { value: "GhanaUsed",   label: "Local used",  hint: "Already registered locally" },
]

export const ACQUISITIONS: { value: CarAcquisition; label: string; hint: string }[] = [
  { value: "Import",        label: "Imported by us",       hint: "Bought abroad (auction / dealer) and shipped in" },
  { value: "Distributor",   label: "From a distributor",   hint: "Brand new from a local distributor or the maker" },
  { value: "LocalPurchase", label: "Bought from a person", hint: "Bought outright from a local owner" },
  { value: "TradeIn",       label: "Trade-in",             hint: "Taken from a buyer as part payment" },
  { value: "Consignment",   label: "Consignment",          hint: "Sold for the owner; not our stock until sold" },
]

export const STATUSES: { value: CarStatus; label: string; tone: string }[] = [
  { value: "Draft",           label: "Draft",               tone: "bg-slate-100 text-slate-600" },
  { value: "Ordered",         label: "Ordered",             tone: "bg-sky-50 text-sky-700" },
  { value: "AwaitingShipment",label: "Awaiting shipment",   tone: "bg-sky-50 text-sky-700" },
  { value: "InTransit",       label: "In transit",          tone: "bg-sky-100 text-sky-800" },
  { value: "AtPort",          label: "At port",             tone: "bg-sky-100 text-sky-800" },
  { value: "Clearing",        label: "Clearing",            tone: "bg-amber-100 text-amber-800" },
  { value: "Received",        label: "Received",            tone: "bg-teal-100 text-teal-800" },
  { value: "InPrep",          label: "In prep / repairs",   tone: "bg-amber-100 text-amber-800" },
  { value: "Available",       label: "Available on lot",    tone: "bg-emerald-100 text-emerald-800" },
  { value: "Reserved",        label: "Reserved / deposit",  tone: "bg-violet-100 text-violet-800" },
  { value: "SoldPendingDvla", label: "Sold, DVLA pending",  tone: "bg-indigo-100 text-indigo-800" },
  { value: "Delivered",       label: "Delivered / closed",  tone: "bg-slate-200 text-slate-700" },
  { value: "Withdrawn",       label: "Withdrawn",           tone: "bg-slate-100 text-slate-500" },
  { value: "Returned",        label: "Returned",            tone: "bg-slate-100 text-slate-500" },
  { value: "WrittenOff",      label: "Written off",         tone: "bg-rose-100 text-rose-700" },
]
/** Stages a user may pick by hand (the sold stages follow the sale). */
export const MANUAL_STATUSES: CarStatus[] = ["InTransit", "AtPort", "Clearing", "InPrep", "Available", "Withdrawn", "Returned"]
export const IN_STOCK: CarStatus[] = ["Ordered", "AwaitingShipment", "InTransit", "AtPort", "Clearing", "Received", "InPrep", "Available"]

/** Cost types, each with the expense category it is posted to (spgenericcar_setup adds them). */
export const COST_TYPES: { value: CarCostType; label: string; category: string | null; group: "Buying" | "Import" | "Prep" | "Other" }[] = [
  { value: "Purchase",       label: "Purchase price",                 category: null,                               group: "Buying" },
  { value: "Freight",        label: "Freight / shipping",             category: "Vehicle Shipping & Insurance",     group: "Import" },
  { value: "Insurance",      label: "Marine insurance",               category: "Vehicle Shipping & Insurance",     group: "Import" },
  { value: "ImportDuty",     label: "Import duty",                    category: "Customs Duty & Levies",            group: "Import" },
  { value: "VatLevies",      label: "VAT / NHIL / GETFund & levies",  category: "Customs Duty & Levies",            group: "Import" },
  { value: "OveragePenalty", label: "Over-age penalty",               category: "Customs Duty & Levies",            group: "Import" },
  { value: "ClearingAgent",  label: "Clearing agent fees",            category: "Clearing & Port Charges",          group: "Import" },
  { value: "PortCharges",    label: "Port / terminal charges",        category: "Clearing & Port Charges",          group: "Import" },
  { value: "Demurrage",      label: "Demurrage",                      category: "Clearing & Port Charges",          group: "Import" },
  { value: "Haulage",        label: "Haulage / towing",               category: "Transport & Towing",               group: "Import" },
  { value: "Registration",   label: "DVLA registration / papers",     category: "Vehicle Registration & Paperwork", group: "Prep" },
  { value: "Repairs",        label: "Mechanical repairs",             category: "Vehicle Repairs & Reconditioning", group: "Prep" },
  { value: "Bodywork",       label: "Bodywork / spraying",            category: "Vehicle Repairs & Reconditioning", group: "Prep" },
  { value: "Tyres",          label: "Tyres",                          category: "Vehicle Repairs & Reconditioning", group: "Prep" },
  { value: "Detailing",      label: "Cleaning / detailing",           category: "Vehicle Preparation & Cleaning",   group: "Prep" },
  { value: "Inspection",     label: "Inspection / roadworthy",        category: "Vehicle Registration & Paperwork", group: "Prep" },
  { value: "Other",          label: "Other",                          category: "Other Vehicle Costs",              group: "Other" },
]

export const COMMISSION_CATEGORY = "Sales Agent Commission"
export const CONSIGN_PAYOUT_CATEGORY = "Consignment Payouts to Owners"
/** The non-cash account a trade-in passes through (in from the buyer, straight out on the purchase). */
export const TRADE_IN_ACCOUNT = "Trade-ins (no cash)"

export const FUEL_TYPES = ["Petrol", "Diesel", "Hybrid", "Electric", "LPG / CNG"]
export const TRANSMISSIONS = ["Automatic", "Manual", "CVT"]
export const DRIVETRAINS = ["FWD", "RWD", "AWD", "4WD"]
export const BODY_TYPES = ["Saloon", "Hatchback", "SUV", "Pickup", "Bus / Van", "Coupe", "Truck", "Other"]
export const CURRENCIES: { code: string; symbol: string; name: string }[] = [
  { code: "USD", symbol: "$", name: "US Dollar" },
  { code: "EUR", symbol: "€", name: "Euro" },
  { code: "GBP", symbol: "£", name: "British Pound" },
  { code: "GHS", symbol: "GH₵", name: "Ghanaian Cedi" },
  { code: "NGN", symbol: "₦", name: "Nigerian Naira" },
  { code: "KES", symbol: "KSh", name: "Kenyan Shilling" },
  { code: "ZAR", symbol: "R", name: "South African Rand" },
  { code: "TZS", symbol: "TSh", name: "Tanzanian Shilling" },
  { code: "UGX", symbol: "USh", name: "Ugandan Shilling" },
  { code: "XOF", symbol: "CFA", name: "West African CFA Franc" },
  { code: "XAF", symbol: "FCFA", name: "Central African CFA Franc" },
  { code: "ETB", symbol: "Br", name: "Ethiopian Birr" },
  { code: "EGP", symbol: "E£", name: "Egyptian Pound" },
  { code: "MAD", symbol: "MAD", name: "Moroccan Dirham" },
  { code: "CNY", symbol: "¥", name: "Chinese Yuan" },
  { code: "JPY", symbol: "¥", name: "Japanese Yen" },
  { code: "KRW", symbol: "₩", name: "South Korean Won" },
  { code: "INR", symbol: "₹", name: "Indian Rupee" },
  { code: "AED", symbol: "د.إ", name: "UAE Dirham" },
  { code: "SAR", symbol: "﷼", name: "Saudi Riyal" },
  { code: "CAD", symbol: "CA$", name: "Canadian Dollar" },
  { code: "AUD", symbol: "A$", name: "Australian Dollar" },
  { code: "NZD", symbol: "NZ$", name: "New Zealand Dollar" },
  { code: "CHF", symbol: "CHF", name: "Swiss Franc" },
  { code: "SEK", symbol: "kr", name: "Swedish Krona" },
  { code: "NOK", symbol: "kr", name: "Norwegian Krone" },
  { code: "DKK", symbol: "kr", name: "Danish Krone" },
  { code: "PLN", symbol: "zł", name: "Polish Zloty" },
  { code: "CZK", symbol: "Kč", name: "Czech Koruna" },
  { code: "HUF", symbol: "Ft", name: "Hungarian Forint" },
  { code: "TRY", symbol: "₺", name: "Turkish Lira" },
  { code: "BRL", symbol: "R$", name: "Brazilian Real" },
  { code: "MXN", symbol: "MX$", name: "Mexican Peso" },
  { code: "ARS", symbol: "AR$", name: "Argentine Peso" },
  { code: "CLP", symbol: "CL$", name: "Chilean Peso" },
  { code: "COP", symbol: "CO$", name: "Colombian Peso" },
  { code: "THB", symbol: "฿", name: "Thai Baht" },
  { code: "MYR", symbol: "RM", name: "Malaysian Ringgit" },
  { code: "SGD", symbol: "S$", name: "Singapore Dollar" },
  { code: "PHP", symbol: "₱", name: "Philippine Peso" },
  { code: "IDR", symbol: "Rp", name: "Indonesian Rupiah" },
  { code: "VND", symbol: "₫", name: "Vietnamese Dong" },
  { code: "TWD", symbol: "NT$", name: "New Taiwan Dollar" },
  { code: "HKD", symbol: "HK$", name: "Hong Kong Dollar" },
  { code: "ILS", symbol: "₪", name: "Israeli Shekel" },
  { code: "QAR", symbol: "QR", name: "Qatari Riyal" },
  { code: "KWD", symbol: "KD", name: "Kuwaiti Dinar" },
  { code: "BHD", symbol: "BD", name: "Bahraini Dinar" },
  { code: "OMR", symbol: "OMR", name: "Omani Rial" },
  { code: "RWF", symbol: "RF", name: "Rwandan Franc" },
  { code: "BWP", symbol: "P", name: "Botswana Pula" },
  { code: "MWK", symbol: "MK", name: "Malawian Kwacha" },
  { code: "ZMW", symbol: "ZK", name: "Zambian Kwacha" },
]
/** Flat currency code list for backward compat (e.g. car settings). */
export const CURRENCY_CODES = CURRENCIES.map((c) => c.code)

export const SOURCE_COUNTRIES = [
  "USA", "Canada", "Germany", "Belgium", "Netherlands", "UK", "France", "Italy", "Spain",
  "South Korea", "China", "Japan", "UAE", "India", "Australia",
  "Ghana", "Nigeria", "Kenya", "South Africa", "Tanzania", "Uganda", "Cameroon",
  "Côte d'Ivoire", "Senegal", "Ethiopia", "Egypt", "Morocco", "Rwanda", "Botswana",
  "Brazil", "Mexico", "Argentina", "Chile", "Colombia",
  "Thailand", "Malaysia", "Singapore", "Philippines", "Indonesia", "Vietnam",
  "Turkey", "Saudi Arabia", "Qatar", "Kuwait", "Bahrain", "Oman",
  "Sweden", "Norway", "Denmark", "Poland", "Czech Republic", "Hungary", "Switzerland",
  "New Zealand", "Israel", "Taiwan", "Hong Kong",
]
export const PLATE_COUNTRIES = SOURCE_COUNTRIES
export const PAY_METHODS = ["Cash", "Bank", "MoMo", "Cheque"] as const
export const DOC_TYPES = [
  "Bill of Lading", "Customs entry / ICUMS", "CCVR", "Purchase invoice (abroad)", "Vehicle Registration Certificate (VRC)",
  "Certificate of Title", "Roadworthy certificate", "Insurance", "Sale agreement (signed)", "Buyer Ghana Card",
  "Seller Ghana Card", "Transfer letter", "Gate pass (signed)", "Photo", "Other",
]
export const GATE_PASS_DOCS = ["VRC", "Certificate of Title", "Roadworthy sticker", "Insurance", "Customs papers", "Spare key", "Service book"]

export const labelOf = <T extends string>(list: { value: T; label: string }[], v: T | null | undefined) =>
  list.find((x) => x.value === v)?.label ?? (v ?? "")

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** "2018 Toyota Corolla LE" */
export function carTitle(v: Pick<CarVehicle, "yearMade" | "make" | "model" | "trimLevel">): string {
  return [v.yearMade, v.make, v.model, v.trimLevel].filter(Boolean).join(" ")
}

/** Upper case, no spaces, without a pasted "VIN" / "Chassis no." label in front (same rule as fngenericcar_cleanvin). */
export function cleanVin(raw: string): string {
  return raw.replace(/\s/g, "").toUpperCase().replace(/^(VIN|CHASSIS)(NUMBER|NO)?[^A-Z0-9]*(?=[A-Z0-9-]{8,}$)/, "")
}

/** The Generic product name for a car: title + the last 6 of the chassis number, so it is unique and findable. */
export function productNameFor(v: { yearMade?: number | null; make: string; model: string; trimLevel?: string | null; vin: string }): string {
  const tail = v.vin.replace(/\s/g, "").toUpperCase().slice(-6)
  return `${carTitle(v)} · ${tail}`.slice(0, 200)
}

/** A chassis number: 17 letters/digits for modern cars (no I, O, Q); older or local frames may be shorter. */
export function vinProblem(raw: string): string | null {
  const vin = cleanVin(raw)
  if (vin.length < 5) return "Enter the chassis number (VIN)."
  if (!/^[A-Z0-9-]+$/.test(vin)) return "A chassis number has only letters and digits."
  if (vin.length === 17 && /[IOQ]/.test(vin)) return "A 17-character VIN never contains I, O or Q. Check for 1 / 0."
  return null
}

/** Age warnings for an imported car (none for one already in Ghana). */
export function importWarnings(
  v: { yearMade?: number | null; steering?: string | null; acquisition: CarAcquisition; condition: CarCondition },
  today: Date = new Date(),
): string[] {
  if (v.acquisition !== "Import") return []
  const out: string[] = []
  if (v.steering === "RHD") out.push("Right-hand-drive vehicles may not be imported into Ghana.")
  if (v.yearMade) {
    const age = today.getFullYear() - v.yearMade
    if (age > 15) out.push(`This car is about ${age} years old. Used vehicles over 15 years old are barred from import (Ghana Standards Authority, from 1 Oct 2026).`)
    else if (age > 10) out.push(`This car is about ${age} years old. Customs charges an over-age penalty on used vehicles over 10 years old.`)
  }
  return out
}

/** Checks before buying a car already in Ghana. */
export function localBuyWarnings(v: { acquisition: CarAcquisition; condition: CarCondition; customsVerified?: boolean; hasVrc?: boolean; hasTitle?: boolean; ownerGhanaCard?: string | null }): string[] {
  if (!["LocalPurchase", "TradeIn", "Consignment"].includes(v.acquisition)) return []
  const out: string[] = []
  if (!v.customsVerified) out.push("Duty status not verified. A Ghana number plate does not prove duty was paid: check with Customs (GRA) before paying.")
  if (v.condition === "GhanaUsed" && !v.hasVrc) out.push("The seller has not handed over the VRC.")
  if (v.condition === "GhanaUsed" && !v.hasTitle) out.push("The seller has not handed over the Certificate of Title.")
  if (!v.ownerGhanaCard?.trim()) out.push("Record the seller's Ghana Card number.")
  return out
}

/** Ghana Card PIN: GHA-123456789-0. Accepts it without dashes too. */
export function ghanaCardProblem(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toUpperCase()
  if (!s) return null
  return /^GHA-?\d{9}-?\d$/.test(s) ? null : "A Ghana Card PIN looks like GHA-123456789-0."
}

/** Share one bill over several cars: equally, or in proportion to each car's weight (e.g. its price). Cents add up exactly. */
export function splitCost(total: number, weights: number[]): number[] {
  const n = weights.length
  if (n === 0) return []
  const cents = Math.round(total * 100)
  const sum = weights.reduce((a, b) => a + (b > 0 ? b : 0), 0)
  const w = sum > 0 ? weights.map((x) => (x > 0 ? x : 0) / sum) : weights.map(() => 1 / n)
  const raw = w.map((x) => cents * x)
  const base = raw.map(Math.floor)
  let left = cents - base.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f)
  for (let k = 0; left > 0; k = (k + 1) % n, left--) base[order[k].i] += 1
  return base.map((c) => c / 100)
}

/** Equal monthly instalments for a balance; the last one takes the rounding. */
export function buildInstalments(balance: number, count: number, firstDue: string): CarInstalment[] {
  if (balance <= 0 || count < 1 || !firstDue) return []
  const each = Math.floor((balance / count) * 100) / 100
  const [y, m, d] = firstDue.split("-").map(Number)
  const out: CarInstalment[] = []
  for (let i = 0; i < count; i++) {
    const last = new Date(Date.UTC(y, m - 1 + i + 1, 0)).getUTCDate()
    const due = new Date(Date.UTC(y, m - 1 + i, Math.min(d, last)))
    const amount = i === count - 1 ? round2(balance - each * (count - 1)) : each
    out.push({ dueNo: i + 1, dueDate: due.toISOString().slice(0, 10), amount })
  }
  return out
}

/** The stages a car on its way passes through, in order. */
export const STAGE_ORDER = ["Ordered", "AwaitingShipment", "InTransit", "AtPort", "Clearing", "Received", "InPrep", "Available"] as const
/** The stage after this one (the last stage stays where it is). */
export function nextStage(s: string): string {
  const i = (STAGE_ORDER as readonly string[]).indexOf(s)
  return i < 0 ? "Available" : STAGE_ORDER[Math.min(i + 1, STAGE_ORDER.length - 1)]
}

/** Tax on one sale line, rounded per line like the server: inside the price, or on top of it. */
export function lineTax(net: number, rate: number, inclusive: boolean): number {
  if (!(rate > 0) || !(net > 0)) return 0
  return round2(inclusive ? (net * rate) / (100 + rate) : (net * rate) / 100)
}

/** Money taken when the sale was made: it is the deposit, not an instalment (older records: the saved deposit). */
export const paidAtSale = (s: { upfrontPaid?: number | null; deposit: number }) => s.upfrontPaid ?? s.deposit

/**
 * Which instalments are paid, given what the buyer has paid on the sale in all. The money paid at
 * the sale (deposit + trade-in) comes first; the rest pays instalments in due order.
 */
export function instalmentState(rows: CarInstalment[], totalPaid: number, upfront: number, today = companyToday()) {
  let pot = Math.max(0, round2(totalPaid - upfront))
  return rows.map((r) => {
    const paid = Math.min(r.amount, pot)
    pot = round2(pot - paid)
    const state = paid >= r.amount ? "Paid" : r.dueDate < today ? "Overdue" : paid > 0 ? "Part paid" : "Due"
    return { ...r, paid: round2(paid), state }
  })
}

/** Agent commission from a flat amount or a percentage of the sale total. */
export function commissionFor(type: "Flat" | "Percent" | null | undefined, rate: number, saleTotal: number): number {
  if (!type || !(rate > 0)) return 0
  return type === "Flat" ? round2(rate) : round2((saleTotal * rate) / 100)
}

/** What a consignment owner gets: their fixed price, or the sale total less the dealer's commission. */
export function consignPayoutFor(v: { consignOwnerPrice?: number | null; consignCommissionPct?: number | null }, saleTotal: number): number {
  if (v.consignOwnerPrice != null) return round2(v.consignOwnerPrice)
  if (v.consignCommissionPct != null) return round2(saleTotal * (1 - v.consignCommissionPct / 100))
  return 0
}

/** Foreign amount to cedis. */
export const toCedis = (foreign: number, rate: number) => round2((foreign || 0) * (rate || 0))

/** The same word typed another way: "KIA", "Kia" and "kia " are one make (749). */
export const sameText = (a?: string | null, b?: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase()

/** Each different word once, whatever its capitals or spaces, spelled the way it is used most. Sorted. */
export function distinctText(values: (string | number | null | undefined)[]): string[] {
  const seen = new Map<string, Map<string, number>>()
  for (const v of values) {
    const t = String(v ?? "").trim()
    if (!t) continue
    const spellings = seen.get(t.toLowerCase()) ?? new Map<string, number>()
    spellings.set(t, (spellings.get(t) ?? 0) + 1)
    seen.set(t.toLowerCase(), spellings)
  }
  return [...seen.values()].map((m) => [...m].reduce((best, x) => (x[1] > best[1] ? x : best))[0]).sort((a, b) => a.localeCompare(b))
}
