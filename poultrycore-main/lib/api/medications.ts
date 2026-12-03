// Medications & Vaccinations (migrations 538 + 539).
//
// Field names are the database's own (lower case): the API hands the rows
// through as Postgres builds them, so these types mirror the SQL functions.
// Buying medicine is NOT here: it is the ordinary Record Purchase
// (/poultry-supply-purchases?purchase=1&itemId=).

import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

export class InsufficientStockError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InsufficientStockError"
  }
}

function farmId(): string {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No active company. Pick a company first.")
  return farmId
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(farmApiUrl(path), {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    if (res.status === 401) forceReauth()
    const raw = await res.text().catch(() => "")
    let message: string | undefined
    let code: string | undefined
    try { const j = JSON.parse(raw); message = j?.message; code = j?.code } catch { /* not JSON */ }
    if (res.status === 409 && code === "InsufficientStock") throw new InsufficientStockError(message ?? "Not enough usable stock.")
    if ((res.status === 400 || res.status === 403 || res.status === 404 || res.status === 409) && message) throw new Error(message)
    throw new Error(explainHttpError(method, path, res.status, raw))
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

const base = "/Poultry/medications"
const q = () => `farmId=${encodeURIComponent(farmId())}`
const opt = (k: string, v: string | number | boolean | null | undefined) =>
  v === null || v === undefined || v === "" ? "" : `&${k}=${encodeURIComponent(String(v))}`

// ---- types -------------------------------------------------------------------

export interface MedicationSummary {
  today: string
  expiryWarningDays: number
  stockValue: number
  products: number
  lowStock: number
  expiringLots: number
  expiredLots: number
  blockedLots: number
  lotsWithoutExpiry: number
  vaccinationsDueToday: number
  vaccinationsDue: number
  vaccinationsOverdue: number
  vaccinationsUpcoming: number
  administrationsThisMonth: number
  consumedThisMonth: number
  activeWithdrawals: number
  unverifiedWithdrawals: number
}

export interface MedicineStockRow {
  itemid: number
  itemname: string
  category: string
  unitofmeasure: string | null
  purchaseunit: string | null
  usagemethod: string
  isactive: boolean
  minimumstockalert: number
  onhand: number
  usable: number
  lotqty: number
  stockvalue: number
  earliestexpiry: string | null
  lotcount: number
  expiredqty: number
  expiringqty: number
  blockedqty: number
  noexpirylots: number
  status: string
  isadministrable: boolean
  dosequantity: number | null
  dosebasis: string | null
  eggwithdrawaldays: number | null
  meatwithdrawaldays: number | null
  withdrawalnotes: string | null
  withdrawalsource: string | null
  manufacturer: string | null
  productform: string | null
  strength: string | null
  storageinstructions: string | null
  labelreference: string | null
}

export interface ProductDetailsInput {
  manufacturer: string | null
  productForm: string | null
  strength: string | null
  storageInstructions: string | null
  labelReference: string | null
  eggWithdrawalDays: number | null
  meatWithdrawalDays: number | null
  withdrawalSource: string | null
  withdrawalNotes: string | null
}

export interface MedicineLot {
  lotid: number
  itemid: number
  itemname: string
  category: string
  unitofmeasure: string | null
  purchaseunit: string | null
  unitsperpack: number
  purchasedate: string
  suppliername: string | null
  lotnumber: string | null
  expirydate: string | null
  storagelocation: string | null
  lotstatus: "Available" | "Quarantined" | "Recalled" | "Disposed"
  lotstatusreason: string | null
  /** Derived: Available, Expiring soon, Expired, Quarantined, Recalled, Disposed, Used up. */
  state: string
  daystoexpiry: number | null
  purchasedqty: number
  remainingqty: number
  unitcost: number
  remainingvalue: number
  deferredremainingcost: number
  costrecognitionmethod: string
  isreversed: boolean
}

export interface UsableLot {
  lotid: number
  lotnumber: string | null
  expirydate: string | null
  purchasedate: string
  availableqty: number
  unitcost: number
  drawrank: number
  issuggested: boolean
}

export interface LotEvent {
  eventtype: string
  fromstatus: string | null
  tostatus: string | null
  detail: Record<string, unknown> | null
  reason: string | null
  actor: string | null
  createdatutc: string
}

export interface FlockOption {
  flockid: number
  flockname: string
  batchid: number | null
  batchname: string | null
  housename: string | null
  /** None (no record yet), Recorded, FeedOnly, Duplicate ... */
  recordstatus: string
  productionrecordid: number | null
  birds: number | null
}

export interface AdministrationRow {
  id: number
  adminno: string
  administereddate: string
  administeredtime: string | null
  admintype: string
  route: string | null
  reason: string | null
  healthrecordid: number | null
  scope: string
  batchid: number | null
  batchname: string | null
  responsible: string | null
  veterinarian: string | null
  notes: string | null
  status: "Posted" | "Reversed"
  totalcost: number
  flockcount: number
  createdrecords: number
  products: string | null
  flocks: string | null
  lifecyclemilestoneid: number | null
  postedby: string
  postedatutc: string
  reversedby: string | null
  reversedatutc: string | null
  reversalreason: string | null
}

export interface AdministrationDetail {
  lines: {
    lineId: number
    itemId: number
    itemName: string
    unit: string | null
    lotId: number | null
    lotNumber: string | null
    lotChoiceReason: string | null
    quantity: number
    birdsTreated: number | null
    doseInstructions: string | null
    eggWithdrawalDays: number | null
    meatWithdrawalDays: number | null
    withdrawalSource: string
    totalCost: number
    lotsDrawn: string[]
    targets: {
      flockId: number
      flockName: string
      batchId: number | null
      batchName: string | null
      productionRecordId: number
      createdRecord: boolean
      quantity: number
      birds: number | null
      unitCost: number | null
      totalCost: number | null
      reversalNote: string | null
    }[]
  }[]
}

export interface AdministrationPayload {
  date: string
  time?: string | null
  type: "Vaccination" | "Medication" | "Vitamin/Supplement" | "Other"
  route?: string | null
  reason?: string | null
  healthRecordId?: number | null
  scope: "Flock" | "Batch" | "Flocks"
  batchId?: number | null
  splitBasis?: "ByBirds" | "Equally" | "Manual" | "Percent" | null
  responsible?: string | null
  veterinarian?: string | null
  notes?: string | null
  requestKey: string
  lifecycle?: { flockId: number; milestoneId: number; occurrence: number } | null
  lines: {
    itemId: number
    lotId?: number | null
    lotReason?: string | null
    birdsTreated?: number | null
    doseInstructions?: string | null
    eggWithdrawalDays?: number | null
    meatWithdrawalDays?: number | null
    targets: { flockId: number; quantity: number; birds?: number | null }[]
  }[]
}

export interface VaccinationPlanRow {
  flockid: number
  flockname: string
  batchid: number | null
  batchcode: string | null
  templateid: number
  templatename: string
  milestoneid: number
  occurrence: number
  title: string
  description: string | null
  category: string | null
  duedate: string
  duewindowend: string
  visiblefrom: string
  daysuntildue: number
  currentagedays: number | null
  agedays: number
  /** Scheduled, Upcoming, Due, Overdue, Completed, Skipped */
  status: string
  note: string | null
  actedby: string | null
  actedat: string | null
  isestimated: boolean
  planneditemid: number | null
  planneditemname: string | null
  planneditemavailable: number | null
  planneditemunit: string | null
  administrationid: number | null
  administrationno: string | null
}

export interface VaccinationHistoryRow {
  taskid: number
  flockid: number
  flockname: string
  batchid: number | null
  milestoneid: number
  occurrence: number
  title: string
  duedate: string
  status: string
  note: string | null
  actedby: string | null
  actedat: string | null
  administrationid: number | null
  administrationno: string | null
  administereddate: string | null
}

export interface WithdrawalRow {
  flockid: number
  flockname: string
  batchid: number | null
  itemname: string
  /** Eggs, Meat or Not verified */
  kind: string
  lastdosedate: string
  withdrawaldays: number | null
  withdrawaluntil: string | null
  source: string
}

export interface CostByFlockRow {
  batchid: number | null
  batchname: string | null
  flockid: number
  flockname: string
  flocktype: string | null
  stage: string
  vaccinationcost: number | null
  treatmentcost: number | null
  othercost: number | null
  totalcost: number
  directcost: number | null
  sharedcost: number | null
  lines: number
}

export interface CostSummaryRow {
  itemid: number
  itemname: string
  category: string
  purchasedvalue: number
  consumedvalue: number
  disposedvalue: number
  stockvalue: number
  recognisedonconsumption: number
}

export interface UnallocatedRow {
  movementid: number
  movementno: string
  effectivedate: string
  itemname: string
  reason: string
  note: string | null
  quantity: number
  value: number
  islotdisposal: boolean
}

export interface TimelineRow {
  eventdate: string
  kind: string
  title: string
  detail: string | null
  sourcetype: string
  sourceid: number
  cost: number | null
}

// ---- calls ---------------------------------------------------------------------

export const getMedicationSummary = () => call<MedicationSummary>("GET", `${base}/summary?${q()}`)
export const listMedicineStock = () => call<MedicineStockRow[]>("GET", `${base}/stock?${q()}`)
export const listMedicineLots = (itemId?: number | null, includeEmpty = false) =>
  call<MedicineLot[]>("GET", `${base}/lots?${q()}${opt("itemId", itemId)}${opt("includeEmpty", includeEmpty || null)}`)
export const listUsableLots = (itemId: number, date: string) =>
  call<UsableLot[]>("GET", `${base}/lots/usable?${q()}&itemId=${itemId}&date=${date}`)
export const listLotHistory = (lotId: number) => call<LotEvent[]>("GET", `${base}/lots/${lotId}/history?${q()}`)

export const saveLotDetails = (lotId: number, d: { lotNumber: string | null; expiryDate: string | null; storageLocation: string | null }) =>
  call<void>("PUT", `${base}/lots/${lotId}/details`, { farmId: farmId(), ...d })
export const setLotStatus = (lotId: number, status: "Available" | "Quarantined" | "Recalled", reason: string | null) =>
  call<void>("PUT", `${base}/lots/${lotId}/status`, { farmId: farmId(), status, reason })
export const disposeLot = (lotId: number, d: { quantity: number; kind: string; note: string | null; date: string | null; requestKey: string }) =>
  call<{ movementId: number; movementNo?: string; repeated: boolean; value?: number }>("POST", `${base}/lots/${lotId}/disposals`, { farmId: farmId(), ...d })
export const saveProductDetails = (itemId: number, d: ProductDetailsInput) =>
  call<void>("PUT", `${base}/products/${itemId}/details?${q()}`, d)
/** 552: medicine pictures — up to 3 each (data URLs, JPG/PNG/WebP, max 2 MB), sortorder 1 = main. */
export const MAX_MEDICINE_IMAGES = 3
export const listMedicineImages = () => call<{ itemid: number; sortorder: number; imageurl: string }[]>("GET", `${base}/images?${q()}`)
export const setMedicineImages = (itemId: number, imageUrls: string[]) =>
  call<void>("POST", `${base}/products/${itemId}/images?${q()}`, { farmId: farmId(), imageUrls })

export const saveMedicationSettings = (expiryWarningDays: number) =>
  call<void>("PUT", `${base}/settings`, { farmId: farmId(), expiryWarningDays })

export const listFlockOptions = (date: string) => call<FlockOption[]>("GET", `${base}/flock-options?${q()}&date=${date}`)
export const listAdministrations = (f: { from?: string; to?: string; flockId?: number | null; healthRecordId?: number | null } = {}) =>
  call<AdministrationRow[]>("GET", `${base}/administrations?${q()}${opt("from", f.from)}${opt("to", f.to)}${opt("flockId", f.flockId)}${opt("healthRecordId", f.healthRecordId)}`)
export const getAdministrationDetail = (id: number) => call<AdministrationDetail>("GET", `${base}/administrations/${id}?${q()}`)
export const postAdministration = (p: AdministrationPayload) =>
  call<{ administrationId: number }>("POST", `${base}/administrations?${q()}`, p)
export const reverseAdministration = (id: number, reason: string) =>
  call<void>("POST", `${base}/administrations/${id}/reversal`, { farmId: farmId(), reason })

export const listVaccinationPlan = () => call<VaccinationPlanRow[]>("GET", `${base}/vaccination-plan?${q()}`)
export const listVaccinationHistory = (from?: string, to?: string) =>
  call<VaccinationHistoryRow[]>("GET", `${base}/vaccination-history?${q()}${opt("from", from)}${opt("to", to)}`)
export const setMilestoneItem = (milestoneId: number, itemId: number | null) =>
  call<void>("PUT", `${base}/milestones/${milestoneId}/item`, { farmId: farmId(), itemId })

export const listWithdrawalStatus = (date?: string) => call<WithdrawalRow[]>("GET", `${base}/withdrawal?${q()}${opt("date", date)}`)
export const listEggWithdrawal = (date: string) =>
  call<{ flockid: number; flockname: string; itemname: string; lastdosedate: string; withdrawaldays: number; withdrawaluntil: string; source: string }[]>(
    "GET", `${base}/egg-withdrawal?${q()}&date=${date}`)

export const getCostByFlock = (from: string, to: string) => call<CostByFlockRow[]>("GET", `${base}/reports/cost-by-flock?${q()}&from=${from}&to=${to}`)
export const getCostSummary = (from: string, to: string) => call<CostSummaryRow[]>("GET", `${base}/reports/cost-summary?${q()}&from=${from}&to=${to}`)
export const getUnallocated = (from: string, to: string) => call<UnallocatedRow[]>("GET", `${base}/reports/unallocated?${q()}&from=${from}&to=${to}`)
export const getFlockTimeline = (flockId: number, from?: string, to?: string) =>
  call<TimelineRow[]>("GET", `${base}/flocks/${flockId}/timeline?${q()}${opt("from", from)}${opt("to", to)}`)

// ---- pure helpers (unit-tested) -------------------------------------------------

export const HEALTH_STOCK_RE = /(medic|vaccin|drug|supplement|vitamin|disinfect|biosecur|sanitis|sanitiz)/i
export const ADMINISTRABLE_RE = /(medic|vaccin|drug|supplement|vitamin)/i
export const isHealthStockCategory = (c?: string | null) => !!c && HEALTH_STOCK_RE.test(c)
export const isAdministrableCategory = (c?: string | null) => !!c && ADMINISTRABLE_RE.test(c)

export const DISPOSAL_KINDS = [
  "Expired", "Damaged or broken", "Spoiled in storage", "Cold-chain failure", "Unusable after mixing", "Lost", "Other",
] as const

export const ADMIN_TYPES = ["Vaccination", "Medication", "Vitamin/Supplement", "Other"] as const

export const PRODUCT_FORMS = ["Liquid", "Powder", "Tablet", "Injection", "Vaccine vial (freeze-dried)", "Vaccine vial (liquid)", "Spray", "Other"] as const
/** Common places medicine is kept; places a farm has already used are added to these. */
export const STORAGE_LOCATIONS = ["Fridge (2–8 °C)", "Freezer", "Store room", "Medicine cabinet", "Farm office", "Pen / house"] as const

export const WITHDRAWAL_SOURCES = ["Product label", "Veterinarian", "Farm instruction"] as const

export const ROUTES = [
  "Drinking water", "Feed", "Injection", "Eye drop", "Nasal drop", "Spray", "Wing web", "Oral (beak)", "Other",
] as const

/**
 * Split a quantity across flocks. ByBirds = in proportion to birds; Equally;
 * Percent = by the shares given (must total 100). Rounds to 4 dp and puts any
 * rounding remainder on the largest share, so the parts always add up to the
 * whole exactly once.
 */
export function splitQuantity(
  total: number,
  flocks: { flockId: number; birds: number | null; percent?: number | null }[],
  basis: "ByBirds" | "Equally" | "Percent",
): { flockId: number; quantity: number }[] {
  if (!(total > 0) || flocks.length === 0) return flocks.map((f) => ({ flockId: f.flockId, quantity: 0 }))
  const weights = flocks.map((f) =>
    basis === "Equally" ? 1 : basis === "ByBirds" ? Math.max(0, f.birds ?? 0) : Math.max(0, f.percent ?? 0))
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) return flocks.map((f) => ({ flockId: f.flockId, quantity: 0 }))
  const r4 = (n: number) => Math.round(n * 10000) / 10000
  const parts = weights.map((w) => r4((total * w) / sum))
  const diff = r4(total - parts.reduce((a, b) => a + b, 0))
  if (diff !== 0) {
    let big = 0
    weights.forEach((w, i) => { if (w > weights[big]) big = i })
    parts[big] = r4(parts[big] + diff)
  }
  return flocks.map((f, i) => ({ flockId: f.flockId, quantity: parts[i] }))
}

/** Tone for a lot state or stock status. */
export function stateTone(state: string): "ok" | "warn" | "bad" | "muted" {
  switch (state) {
    case "Available": return "ok"
    case "Expiring soon": case "Low stock": case "Has expired lots": return "warn"
    case "Expired": case "Quarantined": case "Recalled": case "Out of stock": return "bad"
    default: return "muted"
  }
}

/** Tone for a vaccination status. */
export function planTone(status: string): "ok" | "warn" | "bad" | "muted" | "info" {
  switch (status) {
    case "Completed": return "ok"
    case "Due": return "warn"
    case "Overdue": return "bad"
    case "Upcoming": return "info"
    default: return "muted"
  }
}

export function newRequestKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}
