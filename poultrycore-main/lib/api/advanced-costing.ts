// Advanced Flock Costing & Profitability (migrations 509+) -- API client.
//
// An analytical layer: the server only reads business records and stores the
// feature's own settings, batch participation, laying starts and allocation
// decisions. Nothing here changes the P&L, cash, stock or any sale/expense.

import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"

export interface ApiResult<T> { success: boolean; data?: T; message?: string }

async function call<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const { farmId } = getUserContext()
    if (!farmId) return { success: false, message: "No company selected." }
    const sep = path.includes("?") ? "&" : "?"
    const res = await fetch(farmApiUrl(`/poultry/advanced-costing/${path}${sep}farmId=${encodeURIComponent(farmId)}`), {
      ...init,
      headers: { ...getAuthHeaders(), ...(init?.headers ?? {}) },
    })
    const text = await res.text()
    let body: any = null
    try { body = text ? JSON.parse(text) : null } catch { body = text }
    if (!res.ok) {
      const message = (body && typeof body === "object" && (body.message || body.title)) || (typeof body === "string" && body) ||
        (res.status === 403 ? "You do not have permission to do this." : `Request failed (${res.status}).`)
      return { success: false, message }
    }
    return { success: true, data: body as T }
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : "Network error" }
  }
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } })

// ------------------------------------------------------------------ settings
export type AllocationMode = "Manual" | "Assisted" | "Automatic"
export type ParticipationScope = "AllBatches" | "SelectedBatches"
export type MortalityPolicy = "AbsorbNormalWriteOffExcess" | "WriteOffAll" | "AbsorbAll"
export type AmortisationMethod = "StraightLine" | "Production"

export interface AdvancedCostingSettings {
  enabled: boolean
  allocationMode: AllocationMode
  participationScope: ParticipationScope
  newBatchesDefault: boolean
  mortalityPolicy: MortalityPolicy
  amortisationMethod: AmortisationMethod
  /** 510: how much a rearing / laying bird-day counts when costs are split by bird-days (farmer-set). */
  rearingWeight: number
  layingWeight: number
  /** 511: cost categories that count as flock establishment cost before laying (company policy). */
  establishmentCategories: string[]
  enabledAt: string | null
  enabledBy: string | null
  version: number
  updatedBy: string | null
  updatedAt: string | null
  isDefault: boolean
}

export const getAdvancedCostingSettings = () => call<AdvancedCostingSettings>("settings")
export const saveAdvancedCostingSettings = (s: Partial<AdvancedCostingSettings>) =>
  call<AdvancedCostingSettings>("settings", json("PUT", s))

// ------------------------------------------------------------------ batches & flocks
export type LayingBasis = "Stated" | "StatedEstimate" | "FirstEggRecord" | "Unknown" | "NotApplicable"

export interface AdvancedCostingFlock {
  flockId: number
  name: string
  flockType: string
  startDate: string | null
  closedDate: string | null
  active: boolean
  originallyPlaced: number | null
  liveBirds: number | null
  firstEggDate: string | null
  layingStartDate: string | null
  layingBasis: LayingBasis
  layingIsEstimated: boolean
  layingReason: string | null
}

export interface AdvancedCostingBatch {
  batchId: number
  batchCode: string
  batchName: string
  breed: string | null
  startDate: string
  numberOfBirds: number
  totalCost: number
  isHistorical: boolean
  participates: boolean
  participationBasis: string
  participationNotes: string | null
  flocks: AdvancedCostingFlock[]
}

export const getAdvancedCostingBatches = () =>
  call<{ settings: AdvancedCostingSettings; batches: AdvancedCostingBatch[] }>("batches")
export const saveBatchParticipation = (batchId: number, participates: boolean | null, notes?: string | null) =>
  call<void>(`batches/${batchId}/participation`, json("PUT", { participates, notes: notes ?? null }))
export const saveLayingStart = (flockId: number, layingStartDate: string | null, isEstimated: boolean, reason?: string | null) =>
  call<void>(`flocks/${flockId}/laying-start`, json("PUT", { layingStartDate, isEstimated, reason: reason ?? null }))

// ------------------------------------------------------------------ source costs
export type SourceType = "ProductionFeed" | "ProductionMedication" | "BirdAcquisition" | "HistoricalCost" | "Expense"
export type AttributionStatus =
  | "Direct" | "Allocated" | "PartlyAllocated" | "Suggested" | "Excluded" | "LeftUnallocated" | "Unallocated" | "NeedsReview" | "NotEligible"

export interface SourceCostRow {
  sourceType: SourceType
  sourceId: number
  sourceLineId: number
  date: string
  category: string
  description: string
  amount: number
  eligible: boolean
  exclusionReason: string | null
  batchId: number | null
  batchCode: string | null
  flockId: number | null
  flockName: string | null
  batchParticipates: boolean | null
  status: AttributionStatus
  attribution: "Actual" | "UserDefined" | "SystemEstimated" | null
  decisionId: number | null
  pendingDecisionId: number | null
  allocated: number
  unallocated: number
  reviewReason: string | null
}

export interface SourceSummaryRow {
  category: string
  eligible: boolean
  count: number
  amount: number
  direct: number
  allocated: number
  excluded: number
  unallocated: number
  needsReview: number
}

export interface SourceCosts {
  farmId: string
  startDate: string
  endDate: string
  settings: AdvancedCostingSettings
  rows: SourceCostRow[]
  summary: SourceSummaryRow[]
  orphans: { decisionId: number; sourceType: SourceType; sourceId: number; amount: number; date: string; category: string }[]
  generatedAt: string
}

export const getSourceCosts = (startDate: string, endDate: string) =>
  call<SourceCosts>(`sources?startDate=${startDate}&endDate=${endDate}`)

// ------------------------------------------------------------------ decisions
export interface AllocationLineInput {
  batchId: number
  flockId?: number | null
  amount: number
  pct?: number | null
  quantity?: number | null
  unit?: string | null
  measure?: number | null
}

export interface DecisionInput {
  sourceType: SourceType
  sourceId: number
  sourceLineId?: number
  decision: "Allocate" | "Exclude" | "LeaveUnallocated"
  method?: string
  attribution?: "UserDefined" | "SystemEstimated"
  lines?: AllocationLineInput[]
  basis?: Record<string, unknown> | null
  reason?: string | null
}

/** A suggestion that counts only once approved (create right). */
export const suggestDecision = (d: DecisionInput) => call<{ decisionId: number }>("decisions", json("POST", d))
/** A decision that takes effect now (approve right). */
export const decide = (d: DecisionInput) => call<{ decisionId: number }>("decisions/approve", json("POST", d))
export const reviewDecision = (decisionId: number, approve: boolean, reason?: string) =>
  call<{ decisionId: number }>(`decisions/${decisionId}/approve`, json("POST", { approve, reason: reason ?? null }))
export const reopenDecision = (decisionId: number, reason: string) =>
  call<void>(`decisions/${decisionId}/reverse`, json("POST", { reason }))

export interface DecisionDetail {
  decisionid: number
  sourcetype: SourceType
  sourceid: number
  sourceamount: number
  sourcedate: string
  costcategory: string
  decision: string
  method: string
  attribution: string
  status: string
  basis: Record<string, unknown> | null
  reason: string | null
  createdby: string | null
  createdat: string
  approvedby: string | null
  approvedat: string | null
  lines: { allocationlineid: number; batchid: number; batchCode: string | null; flockid: number | null; flockName: string | null; amount: number; pct: number | null; quantity: number | null; unit: string | null; measure: number | null }[]
  history: { decisionId: number; status: string; decision: string; method: string; createdBy: string | null; createdAt: string; approvedBy: string | null; approvedAt: string | null; supersededBy: string | null; supersededAt: string | null; reason: string | null }[]
}
export const getDecision = (decisionId: number) => call<DecisionDetail>(`decisions/${decisionId}`)

export interface AuditEntry {
  auditId: number
  kind: string
  refId: number | null
  action: string
  reason: string | null
  changedBy: string | null
  changedAt: string
  before: unknown
  after: unknown
}
export const getAdvancedCostingAudit = () => call<AuditEntry[]>("audit")

// ------------------------------------------------------------------ labels
export const CATEGORY_LABELS: Record<string, string> = {
  Feed: "Feed consumed",
  Medication: "Medication consumed",
  BirdAcquisition: "Bird acquisition",
  Labour: "Labour",
  Utilities: "Utilities",
  Overhead: "Overhead",
  Veterinary: "Veterinary & health services",
  FeedExpense: "Feed (expensed directly)",
  Packaging: "Packaging & supplies",
  Depreciation: "Depreciation",
  Other: "Other",
  ExcludedStockFeed: "Feed purchases / consumption entries",
  ExcludedStockMedication: "Medication purchases / consumption entries",
  ExcludedBirdPurchase: "Bird purchase payments",
  ExcludedCapital: "Capital asset acquisitions",
  ExcludedFinancing: "Loan interest & financing",
  ExcludedInternalUse: "Internal use",
}
export const categoryLabel = (c: string) => CATEGORY_LABELS[c] ?? c

export const STATUS_LABELS: Record<AttributionStatus, string> = {
  Direct: "Direct (recorded)",
  Allocated: "Allocated",
  PartlyAllocated: "Partly allocated",
  Suggested: "Suggestion awaiting review",
  Excluded: "Excluded from analysis",
  LeftUnallocated: "Kept at farm level",
  Unallocated: "Unallocated",
  NeedsReview: "Needs review",
  NotEligible: "Not a production cost",
}

// ------------------------------------------------------------------ 510: suggestions
export interface SuggestionMeasure {
  batchId: number
  batchCode: string | null
  measure: number
  share: number
  pct: number
  participates: boolean | null
  rearing?: number
  laying?: number
}

export interface Suggestion {
  method?: string
  attribution?: "UserDefined" | "SystemEstimated"
  ruleId?: number | null
  ruleVersion?: number | null
  autoApply?: boolean
  window?: { from: string; to: string }
  unit?: string
  basisLabel?: string
  total?: number
  measures?: SuggestionMeasure[]
  lines?: AllocationLineInput[]
  allocated?: number
  unallocated?: number
  warnings?: string[]
  explanation?: string
  noBasisReason?: string
}

export const getSuggestion = (sourceType: SourceType, sourceId: number, sourceLineId = 0) =>
  call<Suggestion>(`sources/${sourceType}/${sourceId}/suggestion?sourceLineId=${sourceLineId}`)
export const generateSuggestions = (startDate: string, endDate: string) =>
  call<{ suggested: number; autoApproved: number; noBasis: number }>(`generate?startDate=${startDate}&endDate=${endDate}`, { method: "POST" })
export const approveMany = (decisionIds: number[]) =>
  call<{ approved: number; failed: { decisionId: number; message: string }[] }>("decisions/bulk/approve", json("POST", { decisionIds }))

export const METHOD_LABELS: Record<string, string> = {
  Manual: "Entered by hand", Percentage: "Percentage split", Amount: "Amount split", Quantity: "Quantity split",
  BirdDays: "Live bird-days", WeightedBirdDays: "Weighted live bird-days", FeedKg: "Feed recorded as eaten",
  TreatedBirds: "Birds treated", SaleableEggs: "Saleable eggs", StaffAssignment: "Staff assignment %",
  FixedPercent: "Fixed split (rule)", Rule: "Rule", SingleEligibleBatch: "Only batch with activity",
}

// ------------------------------------------------------------------ 510: staff assignments
export interface StaffAssignment {
  assignmentId: number
  batchId: number
  batchCode: string | null
  flockId: number | null
  flockName: string | null
  pct: number
  effectiveFrom: string
  effectiveTo: string | null
  notes: string | null
  createdBy: string | null
  createdAt: string
}
export interface StaffWithAssignments { staffId: number; name: string; role: string | null; isActive: boolean; assignments: StaffAssignment[] }

export const getStaffAssignments = () => call<{ staff: StaffWithAssignments[] }>("staff")
export const assignStaff = (a: { staffId: number; batchId: number; flockId?: number | null; pct: number; effectiveFrom: string; effectiveTo?: string | null; notes?: string | null }) =>
  call<{ assignmentId: number }>("staff-assignments", json("POST", a))
export const endStaffAssignment = (assignmentId: number, effectiveTo: string) =>
  call<void>(`staff-assignments/${assignmentId}/end`, json("PUT", { effectiveTo }))

// ------------------------------------------------------------------ 510: rules
export type RuleCategory = "Labour" | "Utilities" | "Overhead" | "Veterinary" | "FeedExpense" | "Packaging" | "Depreciation"
export type RuleMethod = "BirdDays" | "WeightedBirdDays" | "FeedKg" | "TreatedBirds" | "SaleableEggs" | "StaffAssignment" | "FixedPercent"
export interface AllocationRule {
  ruleId: number
  name: string
  costCategory: RuleCategory
  method: RuleMethod
  fixedSplit: { batchId: number; pct: number; batchCode?: string | null }[] | null
  autoApply: boolean
  effectiveFrom: string
  effectiveTo: string | null
  status: "Active" | "Retired"
  version: number
  notes: string | null
  createdBy: string | null
  createdAt: string
  retiredBy: string | null
  retiredAt: string | null
}
export const getRules = () => call<AllocationRule[]>("rules")
export const saveRule = (r: { name: string; costCategory: RuleCategory; method: RuleMethod; fixedSplit?: { batchId: number; pct: number }[] | null; autoApply: boolean; effectiveFrom: string; notes?: string | null }) =>
  call<{ ruleId: number }>("rules", json("POST", r))
export const retireRule = (ruleId: number) => call<void>(`rules/${ruleId}/retire`, { method: "PUT" })

// ------------------------------------------------------------------ 511: establishment & productive life
export const ESTABLISHMENT_CATEGORIES = ["BirdAcquisition", "Feed", "Medication", "Veterinary", "FeedExpense", "Labour", "Utilities", "Overhead", "Depreciation", "Packaging", "Other"] as const
export const saveEstablishmentPolicy = (categories: string[]) =>
  call<AdvancedCostingSettings>("settings/establishment-policy", json("PUT", { categories }))

export interface FlockAssumption {
  assumptionid: number
  kind: "Assumption" | "OpeningPosition"
  effectivefrom: string
  productivelifemonths: number | null
  residualmethod: "None" | "Stated" | "PerBird"
  residualvalue: number | null
  residualperbird: number | null
  sellingcostpct: number | null
  expectedmortalitypct: number | null
  expectedlifetimeeggs: number | null
  openingcarryingvalue: number | null
  isestimate: boolean
  reason: string | null
  status: "Active" | "Withdrawn"
  createdby: string | null
  createdat: string
}

export interface ScheduleRow {
  month: string | null
  charge: number | null
  normaldeaths: number | null
  abnormalbirds: number | null
  abnormalwriteoff: number | null
  disposedbirds: number | null
  disposalcarrying: number | null
  disposalproceeds: number | null
  closurewriteoff: number | null
  saleableeggs: number | null
  cvopen: number | null
  cvclose: number | null
  residualclose: number | null
  birdsclose: number | null
  status: string
  note: string | null
}

export interface EstablishmentFlock {
  flockId: number
  name: string
  flockType: string
  startDate: string
  closedDate: string | null
  layingStartDate: string | null
  layingBasis: LayingBasis
  establishment: { category: string; stage: "Establishment" | "RearingNotEligible"; amount: number; estimated: number | null; entries: number }[]
  assumptions: FlockAssumption[]
  schedule: ScheduleRow[]
}

export interface EstablishmentView {
  batchId: number
  asOf: string
  settings: AdvancedCostingSettings
  flocks: EstablishmentFlock[]
  unplaced: unknown[]
}

export const getEstablishment = (batchId: number, asOf: string) => call<EstablishmentView>(`batches/${batchId}/establishment?asOf=${asOf}`)

export interface FlockCostLine {
  sourcetype: SourceType
  sourceid: number
  sourcedate: string
  costcategory: string
  batchid: number
  flockid: number | null
  amount: number
  attribution: string | null
  isestimate: boolean
  splitbasis: string
  stage: string
  layingstartdate: string | null
}
export const getFlockCostLines = (flockId: number, stage?: string) =>
  call<FlockCostLine[]>(`flocks/${flockId}/cost-lines${stage ? `?stage=${stage}` : ""}`)

export interface AssumptionInput {
  kind?: "Assumption" | "OpeningPosition"
  effectiveFrom?: string | null
  productiveLifeMonths?: number | null
  residualMethod?: "None" | "Stated" | "PerBird"
  residualValue?: number | null
  residualPerBird?: number | null
  sellingCostPct?: number | null
  expectedMortalityPct?: number | null
  expectedLifetimeEggs?: number | null
  openingCarryingValue?: number | null
  isEstimate?: boolean
  reason?: string | null
}
export const saveAssumption = (flockId: number, a: AssumptionInput) => call<{ assumptionId: number }>(`flocks/${flockId}/assumptions`, json("POST", a))
export const withdrawAssumption = (assumptionId: number, reason: string) => call<void>(`assumptions/${assumptionId}/withdraw`, json("PUT", { reason }))

export interface FlockPeriodRow {
  flockid: number
  batchid: number
  pool: number | null
  charge: number
  abnormalwriteoff: number
  disposalcarrying: number
  disposalproceeds: number
  closurewriteoff: number
  saleableeggs: number
  cvclose: number | null
  residualclose: number | null
  birdsclose: number | null
  status: string
  note: string | null
}
export const getFlockPeriod = (startDate: string, endDate: string) => call<FlockPeriodRow[]>(`flock-period?startDate=${startDate}&endDate=${endDate}`)

// ------------------------------------------------------------------ 512: production cost & batch profitability
export interface BatchProfitRow {
  batchId: number
  batchCode: string
  batchName: string
  participates: boolean
  grossEggs: number
  brokenEggs: number
  saleableEggs: number
  eggCost: number
  establishmentCharge: number
  productionCost: number
  costPerEgg: number | null
  costPerCrate: number | null
  estimatedCost: number
  costByCategory: Record<string, number>
  eggsSoldActual: number
  eggsSoldEstimated: number
  eggRevenueActual: number
  eggRevenueEstimated: number
  costOfEggsSold: number
  eggsSoldCostUnknown: number
  otherRevenue: number
  disposalProceeds: number
  disposalCarrying: number
  disposalResult: number
  otherCost: number
  abnormalMortality: number
  closureWriteOff: number
  closingEggInventory: number
  profit: number
  productionCostStatus: "Available" | "Estimated" | "NotAvailable"
  profitStatus: "Actual" | "Estimated" | "Partial" | "NotYetAvailable"
}
export interface BatchProfit {
  startDate: string
  endDate: string
  eggsPerCrate: number
  coverage: { batches: number; analysed: number; notAnalysed: string[] }
  batches: BatchProfitRow[]
  unattributedEggSales: { eggs: number; revenue: number }
  eggSalesTotal: { eggs: number; revenue: number }
}
export const getBatchProfit = (startDate: string, endDate: string) => call<BatchProfit>(`batch-profit?startDate=${startDate}&endDate=${endDate}`)

export interface EggAttributionRow {
  saleid: number
  salelineid: number
  saledate: string
  product: string
  linequantity: number
  lineamount: number
  batchid: number | null
  batchCode: string | null
  layermonth: string | null
  eggs: number
  revenue: number
  attribution: "Actual" | "ActualNoProduction" | "EstimatedFIFO" | "Unattributed"
}
export const getEggAttribution = (startDate: string, endDate: string) => call<EggAttributionRow[]>(`egg-attribution?startDate=${startDate}&endDate=${endDate}`)

/** Each laying flock's establishment charge by month (the Egg Cost Analyzer's pre-laying source when the feature is on). */
export const getFlockMonths = (startDate: string, endDate: string) =>
  call<{ flockId: number; month: string; charge: number; abnormalWriteOff: number }[]>(`flock-months?startDate=${startDate}&endDate=${endDate}`)

// ------------------------------------------------------------------ 513: Standard vs Advanced, closed months
export interface CompareLine { key: string; label: string; amount: number }
export interface CompareView {
  startDate: string
  endDate: string
  standard: { revenue: number; expenses: number; profit: number; basis: string; lines: { section: string; linekey: string; linelabel: string; amount: number; isinformational: boolean }[] }
  advanced: { basis: string; revenue: number; lines: CompareLine[]; profit: number }
  reconciliation: CompareLine[]
  coverage: { analysed: number; batches: number }
  rearingFlocks: number
  limitations: { code: string; severity: "warning" | "info"; message: string }[]
  disclaimer: string
}
export const getCompare = (startDate: string, endDate: string) => call<CompareView>(`compare?startDate=${startDate}&endDate=${endDate}`)

export interface ClosedPeriod {
  periodId: number
  month: string
  status: "Closed" | "Reopened"
  closedBy: string | null
  closedAt: string
  reopenedBy: string | null
  reopenedAt: string | null
  reopenReason: string | null
  standardProfit: number | null
  advancedProfit: number | null
  currentAdvancedProfit: number | null
}
export const getPeriods = () => call<ClosedPeriod[]>("periods")
export const getPeriodSnapshot = (periodId: number) => call<CompareView & { month: string; status: string; closedBy: string | null; closedAt: string }>(`periods/${periodId}`)
export const closeMonth = (month: string) => call<{ periodId: number }>(`periods/${month}/confirm`, { method: "POST" })
export const reopenMonth = (month: string, reason: string) => call<void>(`periods/${month}/reverse`, json("POST", { reason }))

// ------------------------------------------------------------------ 514: data completeness
export type CompletenessStatus = "Actual" | "UserAllocated" | "Estimated" | "Missing" | "NotApplicable"
export interface CompletenessItem { key: string; label: string; status: CompletenessStatus; note: string | null }
export interface Completeness {
  startDate: string
  endDate: string
  farm: {
    eligibleCost: number; direct: number; allocatedUser: number; allocatedEstimated: number; excluded: number; unallocated: number
    pendingSuggestions: number; needsReview: number; orphans: number
  }
  batches: { batchId: number; batchCode: string; participates: boolean; flocks: number; items: CompletenessItem[] }[]
}
export const getCompleteness = (startDate: string, endDate: string) => call<Completeness>(`completeness?startDate=${startDate}&endDate=${endDate}`)

/** 655: bird cost on the batch records vs what reached the flocks (the establishment tile). */
export type BirdCostReason = "Matches" | "NoFlock" | "FlocksDeleted" | "NotPlacedYet" | "NotEligible" | "Other"
export interface BirdCostCheck {
  asOf: string
  onRecord: number
  inFlocks: number
  difference: number
  batches: { batchId: number; batchCode: string; isHistorical: boolean; onRecord: number; inFlocks: number; difference: number
    liveFlocks: number; deletedFlocks: number; reason: BirdCostReason }[]
}
export const getBirdCostCheck = (asOf: string) => call<BirdCostCheck>(`bird-cost-check?asOf=${asOf}`)

/** A small CSV writer (the page's exports). */
export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const blob = new Blob([rows.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" })
  const a = document.createElement("a")
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}
