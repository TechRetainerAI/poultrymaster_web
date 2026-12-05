// =============================================================================
// Partners & Capital (Generic) — API client. Migrations 545-549.
//
// A partner's money in or out IS an Owner Money row; allocations share a P&L
// result the company already has. Every number comes from the database
// (fngenericpartner_entries); this file only fetches it.
// Routes: /generic-company/{farmId}/partners, partner-balances, partner-statements,
// partner-agreements, partner-capital, partner-allocations, partner-distributions,
// partner-loans, partner-projects, partnership-settings, partner-reports.
// =============================================================================

import { farmApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import type { ProjectAssignment } from "@/lib/api/generic-projects"

// ---------------------------------------------------------------- types

export type PartnerStatus = "Active" | "Inactive" | "Retired" | "Exited"
export type PartnerKind = "Individual" | "Organization"
export type PartnerMovement =
  | "Contribution" | "CapitalWithdrawal" | "ProfitDistribution" | "Drawing" | "Settlement"
  | "LoanToPartner" | "LoanRepayment"
export type LedgerKind =
  | "Opening" | "Contribution" | "CapitalWithdrawal" | "ProfitDistribution" | "Drawing" | "Settlement"
  | "ProfitAllocation" | "LossAllocation" | "Adjustment" | "Transfer" | "LoanToPartner" | "LoanRepayment"

/** "all" (whole company) | "general" | project id as a string. */
export type PartnerScope = string

export interface Partner {
  partnerId: number
  partnerCode: string
  name: string
  kind: PartnerKind
  email?: string | null
  phone?: string | null
  address?: string | null
  joinedDate?: string | null
  role?: string | null
  status: PartnerStatus
  projectOnly: boolean
  agreementRef?: string | null
  documentRef?: string | null
  notes?: string | null
  linkedUserId?: string | null
  exitDate?: string | null
  exitNotes?: string | null
  agreedSettlement?: number | null
  createdBy?: string | null
  createdAt?: string | null
  ownershipPct?: number | null
  profitPct?: number | null
  lossPct?: number | null
  // Money (absent when the viewer lacks Partner Balances)
  openingCapital?: number
  openingCurrent?: number
  contributed?: number
  capitalWithdrawn?: number
  netCapital?: number
  profitAllocated?: number
  lossAllocated?: number
  distributed?: number
  drawings?: number
  settlements?: number
  capitalAdjustments?: number
  currentAdjustments?: number
  currentBalance?: number
  undistributedProfit?: number
  drawnAhead?: number
  balance?: number
  loanFromPartner?: number
  loanToPartner?: number
  agreement?: AgreementSummary | null
  balancesHidden?: boolean
}

export interface AgreementSummary {
  agreementId: number
  agreementNumber: string
  name: string
  scope: "Company" | "Project"
  projectId?: number | null
  projectLabel?: string | null
  method: "Fixed" | "Ratio" | "Contribution"
  contributionBasis?: string | null
  basisCutoff?: string | null
  effectiveFrom: string
  effectiveTo?: string | null
  status: "Draft" | "Approved" | "Cancelled"
  version: number
  supersedesId?: number | null
  documentRef?: string | null
  notes?: string | null
  createdBy?: string | null
  createdAt?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  cancelReason?: string | null
}

export interface AgreementLine {
  partnerId: number
  partnerName?: string
  partnerCode?: string
  ownershipPct?: number | null
  profitUnits: number
  lossUnits: number
  profitPct?: number | null
  lossPct?: number | null
  agreedCapital?: number | null
  basisAmount?: number | null
  note?: string | null
}

export interface Agreement extends AgreementSummary { lines: AgreementLine[] }

export interface PartnerList {
  agreementId?: number | null
  agreement?: AgreementSummary | null
  partners: Partner[]
  balancesHidden?: boolean
}

export interface LedgerRow {
  partnerId: number
  partnerName: string
  partnerCode: string
  projectId?: number | null
  projectLabel: string
  date: string
  kind: LedgerKind
  account: "Capital" | "Current" | "Loan"
  sourceType: "OwnerEntry" | "Allocation" | "Adjustment" | "OpeningBalance"
  sourceId: number
  reference: string
  description: string
  amount: number
  posted: boolean
  status?: string | null
  cashAccount?: string | null
  approvedBy?: string | null
  excessReason?: string | null
}

export interface Movement {
  entryId: number
  date: string
  entryType: "Contribution" | "Draw"
  movement: PartnerMovement
  amount: number
  scopeAmount: number
  partnerId: number
  partnerName: string
  partnerCode: string
  cashAccountId?: number | null
  cashAccount?: string | null
  paymentMethod?: string | null
  reference?: string | null
  notes?: string | null
  status: "Draft" | "Posted" | "Reversed" | "Cancelled"
  createdBy?: string | null
  createdAt?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  reversedBy?: string | null
  reversalReason?: string | null
  excessReason?: string | null
  cancelReason?: string | null
  distributionLineId?: number | null
  partnerLoanId?: number | null
  projects: { projectId: number; label: string; share: number }[]
}

export interface MovementCheck {
  excess: boolean
  limit?: number | null
  cashBalance?: number | null
  allowNegative?: boolean | null
  pendingOut: number
  capitalBalance: number
  currentBalance: number
  balance: number
  warnings: { code: string; message: string }[]
  /** 567: profit-sharing mode and, for a profit distribution, the eligible profit */
  mode?: "AUTOMATIC" | "FORMAL"
  eligible?: number | null
}

export interface AllocationLine { partnerId: number; partnerName: string; partnerCode: string; share: number; amount: number }
export interface AllocationGroup {
  projectId?: number | null
  projectLabel: string
  agreementId: number
  agreementNumber: string
  from: string
  to: string
  result: number
  retained: number
  allocated: number
  basis: "Profit" | "Loss"
  lines: AllocationLine[]
}
export interface AllocationCalc {
  scope: "Company" | "Project"
  projectId?: number | null
  from: string
  to: string
  recognised: number
  alreadyAllocated: number
  retained: number
  allocated: number
  excludedInventoryPurchases: number
  breakdown: { section: string; line: string; amount: number; counted: boolean }[]
  groups: AllocationGroup[]
  partners: { partnerId: number; partnerName: string; partnerCode: string; profit: number; loss: number; net: number }[]
  warnings: { code: string; message: string }[]
  hash: string
  drift?: Drift
}

export interface Allocation {
  allocationId: number
  allocationNumber: string
  kind: "Period" | "Adjustment" | "RetainedRelease"
  scope: "Company" | "Project"
  projectId?: number | null
  projectLabel?: string | null
  from: string
  to: string
  adjustsId?: number | null
  adjustsNumber?: string | null
  recognised: number
  alreadyAllocated: number
  retained: number
  allocated: number
  scopeAmount: number
  status: "Draft" | "Approved" | "Reversed" | "Cancelled"
  hash?: string | null
  notes?: string | null
  createdBy?: string | null
  createdAt?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  reversedBy?: string | null
  reversedAt?: string | null
  reversalReason?: string | null
  partners: { partnerId: number; partnerName: string; amount: number }[]
  calc?: AllocationCalc
  drift?: Drift | null
  reversalCheck?: { corrections: string[]; distributions: string[]; partners: { partnerId: number; partnerName: string; allocated: number; currentBalance: number; after: number }[] } | null
}

export interface Drift {
  allocationId: number
  allocationNumber?: string
  from?: string
  to?: string
  total: number
  groups: { projectId?: number | null; agreementId: number; result: number; was: number; now: number }[]
}

export interface DistributionLine {
  lineId: number
  partnerId: number
  partnerName: string
  partnerCode: string
  amount: number
  excessReason?: string | null
  ownerEntryId?: number | null
  status: "Pending" | "Paid" | "Cancelled" | "PaymentReversed"
}
export interface Distribution {
  distributionId: number
  distributionNumber: string
  allocationId?: number | null
  allocationNumber?: string | null
  projectId?: number | null
  projectLabel?: string | null
  payDate: string
  cashAccountId: number
  cashAccount?: string | null
  paymentMethod?: string | null
  reference?: string | null
  notes?: string | null
  status: "Draft" | "Approved" | "PartPaid" | "Paid" | "Cancelled"
  total: number
  paid: number
  createdBy?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  cancelReason?: string | null
  lines: DistributionLine[]
}

export interface Liquidity {
  cash: number
  accounts: { cashAccountId: number; name: string; balance: number; allowNegative: boolean }[]
  receivables: number
  payables: number
  payrollDue: number
  undistributedProfit: number
  approvedUnpaid: number
  draftPartnerPayments: number
}

export interface DistributionCheck {
  total: number
  liquidity: Liquidity
  cashAccountBalance?: number | null
  lines: { lineId: number; partnerId: number; partnerName: string; amount: number; undistributed: number; otherUnpaid: number; excess: number; excessReason?: string | null
           /** 567: profit this partner may still be paid (mode-aware) and the mode */
           eligible?: number; mode?: "AUTOMATIC" | "FORMAL" }[]
}

export interface Dashboard {
  kpis: {
    activePartners: number
    capitalContributed: number
    capitalWithdrawn: number
    netCapital: number
    profitAllocated: number
    lossAllocated: number
    profitDistributed: number
    undistributedProfit: number
    drawnAhead: number
    accountBalances: number
    loansFromPartners: number
    loansToPartners: number
    pendingAllocations: number
    pendingAllocationAmount: number
    approvedUnpaid: number
    draftMovements: number
    retainedAvailable: number
    driftCount: number
  }
  liquidity: Liquidity
  byPartner: { partnerId: number; name: string; contributed: number; withdrawn: number; profit: number; loss: number; distributed: number; undistributed: number; balance: number }[]
  balancesOverTime: { month: string; partners: Record<string, number> }[]
  flowsByMonth: { month: string; contributions: number; withdrawals: number; distributed: number; allocated: number }[]
  byProject: { projectId?: number | null; label: string; partnerName: string; contributed: number; profit: number }[]
}

export interface Statement {
  partner: Partner
  from?: string | null
  to?: string | null
  scope: string
  projectId?: number | null
  kindsFiltered: boolean
  opening: number
  closing: number
  rows: { date: string; kind: LedgerKind; account: string; description: string; sourceType: string; sourceId: number; reference: string; projectId?: number | null; projectLabel?: string | null; increase: number; decrease: number; balance: number }[]
  pending: { date: string; kind: LedgerKind; description: string; sourceType: string; sourceId: number; reference: string; amount: number }[]
}

export interface PartnerLoans {
  fromPartners: { loanId: number; loanNumber?: string | null; partnerId: number; partnerName: string; principal: number; received: number; interestRate?: number | null; interestType?: string | null; principalPaid: number; interestPaid: number; outstanding: number; loanDate: string; dueDate?: string | null; status: string }[]
  toPartners: { loanId: number; loanNumber: string; partnerId: number; partnerName: string; projectId?: number | null; projectLabel?: string | null; principal: number; interestRate?: number | null; interestTerms?: string | null; repaymentTerms?: string | null; loanDate: string; dueDate?: string | null; cashAccountId: number; status: string; notes?: string | null; outstanding: number; createdBy?: string | null; approvedBy?: string | null; cancelReason?: string | null; repayments: { entryId: number; date: string; amount: number; status: string; reference?: string | null }[] }[]
}

export interface OpeningBalance {
  id: number; partnerId: number; partnerName: string; projectId?: number | null; projectLabel?: string | null
  cutoffDate: string; capital: number; current: number; notes?: string | null; status: "Approved" | "Reversed"
  createdBy?: string | null; createdAt?: string | null; reversalReason?: string | null
}

export interface Adjustment {
  id: number; kind: "Adjustment" | "Transfer"; account: "Capital" | "Current"; partnerId: number; partnerName: string
  toPartnerId?: number | null; toPartnerName?: string | null; projectId?: number | null; projectLabel?: string | null
  amount: number; date: string; reason: string; status: "Draft" | "Approved" | "Reversed" | "Cancelled"
  createdBy?: string | null; approvedBy?: string | null; reversalReason?: string | null
}

export interface LinkCandidate {
  entryId: number; date: string; entryType: "Contribution" | "Draw"; amount: number; ownerName?: string | null
  reference?: string | null; notes?: string | null; cashAccount?: string | null; partnerId?: number | null
  partnerName?: string | null; movement?: PartnerMovement | null; inDistribution: boolean
  projects: { projectId: number; label: string; share: number }[]
}

export interface ProjectPartnership {
  projectId: number
  mode: "Inherit" | "Custom" | "None"
  notes?: string | null
  participants: { partnerId: number; partnerName: string; partnerCode: string; role?: string | null; committedCapital: number; commitmentDate?: string | null; status: "Active" | "Withdrawn"; notes?: string | null }[]
  currentAgreementId?: number | null
  agreements: Agreement[]
  resultToDate: number
  unshared: number
  retainedAvailable: number
  positions: Partner[]
  commitments: Commitment[]
  forecast: Forecast
}

export interface Commitment {
  projectId: number; projectLabel: string; partnerId: number; partnerName: string; role?: string | null
  status: string; committed: number; commitmentDate?: string | null; contributed: number; remaining: number
}

export interface Forecast {
  label: string
  projectId: number
  revenue?: number | null
  revenueSource?: string | null
  cost?: number | null
  costSource?: string | null
  forecastProfit?: number | null
  actualResultToDate: number
  agreementId?: number | null
  agreement?: AgreementSummary | null
  partners: { partnerId: number; partnerName: string; share: number; amount: number }[]
  missing?: string | null
}

export interface Impact {
  sourceType: string
  sourceId: number
  cash: { net: number; rows: { date: string; account: string; amount: number; type: string; description: string }[] }
  cashFlow: { activity: string | null; net: number }
  partnerAccounts: { partnerName: string; account: string; kind: string; project: string; amount: number; posted: boolean }[]
  profitAndLoss: { counted: number; note: string; ownerSection: number }
  projects: { project: string; amount: number }[]
}

export interface Reconciliation {
  from: string
  to: string
  rows: { projectId?: number | null; label: string; result: number; sharedInProjectRuns: number; sharedInCompanyRuns: number; unshared: number; allocatedToPartners: number; retained: number; released: number; corrections: number }[]
  totals: { result: number; projectResult: number; generalResult: number; sharedInProjectRuns: number; sharedInCompanyRuns: number; unshared: number; allocatedToPartners: number; retained: number; released: number; retainedAvailable: number; excludedInventoryPurchases: number }
}

export interface Performance {
  from: string
  to: string
  formula: string
  rows: { partnerId: number; partnerName: string; averageCapital: number; contributedInPeriod: number; withdrawnInPeriod: number; netProfit: number; distributed: number; returnPct?: number | null }[]
}

export interface HistoryRow {
  id: number; action: string; entityType: string; entityId?: number | null; partnerId?: number | null
  partnerName?: string | null; projectId?: number | null; projectLabel?: string | null
  oldValues?: unknown; newValues?: unknown; reason?: string | null; sourceRef?: string | null
  actedBy?: string | null; actedAt: string
}

export interface DisableCheck {
  partnersWithBalance: number; totalBalances: number; draftAllocations: number; unpaidDistributions: number
  draftMovements: number; draftAdjustments: number; activeProjectAgreements: number; activeLoansToPartners: number
  blocking: number
}

// ---------------------------------------------------------------- plumbing

const base = (farmId?: string) => `/generic-company/${encodeURIComponent(farmId ?? getUserContext().farmId ?? "")}`

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(farmApiUrl(path), {
    method,
    headers: getAuthHeaders(),
    ...(body === undefined ? {} : { body: JSON.stringify({ ...(body as object), farmId: getUserContext().farmId }) }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(explainHttpError(method, path, res.status, text))
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

const qs = (o: Record<string, string | number | boolean | null | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.append(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ""
}

type Range = { project?: PartnerScope; from?: string; to?: string }

// ---------------------------------------------------------------- partners

export const listPartners = (project?: PartnerScope, asOf?: string) =>
  call<PartnerList>("GET", `${base()}/partners${qs({ project, asOf })}`)
export const getPartner = (id: number, project?: PartnerScope) =>
  call<Partner>("GET", `${base()}/partners/${id}${qs({ project })}`)
export const createPartner = (data: Partial<Partner>) =>
  call<{ partnerId: number }>("POST", `${base()}/partners`, data)
export const updatePartner = (id: number, data: Partial<Partner> & { reason?: string }) =>
  call<void>("PUT", `${base()}/partners/${id}`, data)
export const setPartnerStatus = (id: number, data: { status: PartnerStatus; exitDate?: string; exitNotes?: string; agreedSettlement?: number | null; reason: string }) =>
  call<void>("PUT", `${base()}/partners/${id}/status`, data)
export const getPartnerHistory = (f: { partnerId?: number; entityType?: string; limit?: number } = {}) =>
  call<HistoryRow[]>("GET", `${base()}/partners/history${qs(f)}`)

// ---------------------------------------------------------------- balances

export const getPartnerDashboard = (r: Range) =>
  call<Dashboard>("GET", `${base()}/partner-balances/dashboard${qs(r)}`)
export const getPartnerTransactions = (r: Range & { partnerId?: number; kinds?: string }) =>
  call<LedgerRow[]>("GET", `${base()}/partner-balances/transactions${qs(r)}`)
export const getPartnerMovements = (r: Range & { direction?: "in" | "out" }) =>
  call<Movement[]>("GET", `${base()}/partner-balances/movements${qs(r)}`)
export const getImpact = (sourceType: string, sourceId: number) =>
  call<Impact>("GET", `${base()}/partner-balances/impact${qs({ sourceType, sourceId })}`)
export const getLiquidity = () => call<Liquidity>("GET", `${base()}/partner-balances/liquidity`)
export const getCommitments = (projectId?: number) =>
  call<Commitment[]>("GET", `${base()}/partner-balances/commitments${qs({ projectId })}`)
export const getPerformance = (r: Range & { from: string; to: string }) =>
  call<Performance>("GET", `${base()}/partner-balances/performance${qs(r)}`)

// ---------------------------------------------------------------- statements

export const getStatement = (partnerId: number, r: Range & { kinds?: string }, forExport = false) =>
  call<Statement>("GET", `${base()}/partner-statements/${partnerId}${forExport ? "/export" : ""}${qs(r)}`)

// ---------------------------------------------------------------- agreements

export const listAgreements = (f: { scope?: "Company" | "Project"; projectId?: number } = {}) =>
  call<Agreement[]>("GET", `${base()}/partner-agreements${qs(f)}`)
export type AgreementInput = {
  name: string; scope: "Company" | "Project"; projectId?: number | null; method: "Fixed" | "Ratio" | "Contribution"
  contributionBasis?: string | null; basisCutoff?: string | null; effectiveFrom: string; effectiveTo?: string | null
  supersedesId?: number | null; documentRef?: string | null; notes?: string | null; reason?: string
  lines: { partnerId: number; ownershipPct?: number | null; profitUnits?: number | null; lossUnits?: number | null; agreedCapital?: number | null; note?: string | null }[]
}
export const createAgreement = (data: AgreementInput) =>
  call<{ agreementId: number }>("POST", `${base()}/partner-agreements`, data)
export const updateAgreement = (id: number, data: AgreementInput) =>
  call<void>("PUT", `${base()}/partner-agreements/${id}`, data)
export const approveAgreement = (id: number) =>
  call<Agreement & { ended: string[] }>("POST", `${base()}/partner-agreements/${id}/approve`, {})
export const cancelAgreement = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-agreements/${id}/cancel`, { reason })

// ---------------------------------------------------------------- capital

export type MovementInput = {
  partnerId: number; movement: PartnerMovement; amount: number; cashAccountId: number; date?: string
  paymentMethod?: string; reference?: string; notes?: string; approve: boolean; excessReason?: string
  projects?: ProjectAssignment
}
export const recordMovement = (data: MovementInput) =>
  call<{ entryId: number; status: "Posted" | "Draft" }>("POST", `${base()}/partner-capital/movements`, data)
export const checkMovement = (data: { partnerId: number; movement: PartnerMovement; amount: number; cashAccountId?: number | null; entryId?: number }) =>
  call<MovementCheck>("POST", `${base()}/partner-capital/check`, data)
export const updateMovement = (id: number, data: { amount: number; cashAccountId: number; date?: string; paymentMethod?: string; reference?: string; notes?: string }) =>
  call<void>("POST", `${base()}/partner-capital/movements/${id}/update`, data)
export const approveMovement = (id: number, excessReason?: string) =>
  call<void>("POST", `${base()}/partner-capital/movements/${id}/approve`, { excessReason })
export const cancelMovement = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-capital/movements/${id}/cancel`, { reason })
export const reverseMovement = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-capital/movements/${id}/reverse`, { reason })

export const getLinkCandidates = (f: { from?: string; to?: string; entryType?: string; linked?: "all" | "linked" | "unlinked" }) =>
  call<LinkCandidate[]>("GET", `${base()}/partner-capital/link-candidates${qs(f)}`)
export const linkOwnerEntries = (data: { entryIds: number[]; partnerId: number | null; drawMovement?: PartnerMovement; reason?: string }) =>
  call<{ changed: number }>("POST", `${base()}/partner-capital/link`, data)

export const listOpenings = () => call<OpeningBalance[]>("GET", `${base()}/partner-capital/openings`)
export const saveOpening = (data: { partnerId: number; projectId?: number | null; cutoffDate: string; capital: number; current: number; notes?: string }) =>
  call<{ id: number }>("POST", `${base()}/partner-capital/openings/approve`, data)
export const reverseOpening = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-capital/openings/${id}/reverse`, { reason })

export const listAdjustments = () => call<Adjustment[]>("GET", `${base()}/partner-capital/adjustments`)
export const createAdjustment = (data: { kind: "Adjustment" | "Transfer"; account: "Capital" | "Current"; partnerId: number; toPartnerId?: number | null; projectId?: number | null; amount: number; date: string; reason: string; approve: boolean }) =>
  call<{ id: number; status: string }>("POST", `${base()}/partner-capital/adjustments`, data)
export const approveAdjustment = (id: number) => call<void>("POST", `${base()}/partner-capital/adjustments/${id}/approve`, {})
export const cancelAdjustment = (id: number, reason: string) => call<void>("POST", `${base()}/partner-capital/adjustments/${id}/cancel`, { reason })
export const reverseAdjustment = (id: number, reason: string) => call<void>("POST", `${base()}/partner-capital/adjustments/${id}/reverse`, { reason })

// ---------------------------------------------------------------- allocations

export const listAllocations = (project?: PartnerScope) =>
  call<Allocation[]>("GET", `${base()}/partner-allocations${qs({ project })}`)
export const getAllocation = (id: number) => call<Allocation>("GET", `${base()}/partner-allocations/${id}`)
export const getDriftList = () => call<Drift[]>("GET", `${base()}/partner-allocations/drift`)
export const getReconciliation = (from: string, to: string) =>
  call<Reconciliation>("GET", `${base()}/partner-allocations/reconciliation${qs({ from, to })}`)
export type AllocationInput = { scope: "Company" | "Project"; projectId?: number | null; from: string; to: string; retained?: number; notes?: string; requestKey?: string }
export const previewAllocation = (data: AllocationInput) =>
  call<AllocationCalc>("POST", `${base()}/partner-allocations/preview`, data)
export const createAllocation = (data: AllocationInput) =>
  call<{ allocationId: number }>("POST", `${base()}/partner-allocations`, data)
export const recalculateAllocation = (id: number, retained?: number) =>
  call<AllocationCalc>("POST", `${base()}/partner-allocations/${id}/recalculate`, { retained })
export const approveAllocation = (id: number, hash?: string | null) =>
  call<AllocationCalc>("POST", `${base()}/partner-allocations/${id}/approve`, { hash })
export const cancelAllocation = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-allocations/${id}/cancel`, { reason })
export const reverseAllocation = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-allocations/${id}/reverse`, { reason })
export const createCorrection = (id: number, notes?: string) =>
  call<{ allocationId: number }>("POST", `${base()}/partner-allocations/${id}/correction`, { notes })
export const createRelease = (data: { scope: "Company" | "Project"; projectId?: number | null; amount: number; date: string; notes?: string }) =>
  call<{ allocationId: number }>("POST", `${base()}/partner-allocations/release`, data)

// ---------------------------------------------------------------- distributions

export const listDistributions = (project?: PartnerScope) =>
  call<Distribution[]>("GET", `${base()}/partner-distributions${qs({ project })}`)
export const getDistributionCheck = (id: number) =>
  call<DistributionCheck>("GET", `${base()}/partner-distributions/${id}/check`)
export const createDistribution = (data: { allocationId?: number | null; projectId?: number | null; payDate: string; cashAccountId: number; paymentMethod?: string; reference?: string; notes?: string; requestKey?: string; lines: { partnerId: number; amount: number; excessReason?: string }[] }) =>
  call<{ distributionId: number }>("POST", `${base()}/partner-distributions`, data)
export const approveDistribution = (id: number, data: { excessReasons?: Record<string, string>; payNow?: boolean; payDate?: string }) =>
  call<{ paid: number }>("POST", `${base()}/partner-distributions/${id}/approve`, data)
export const payDistribution = (id: number, data: { lineIds?: number[]; payDate?: string } = {}) =>
  call<{ paid: number }>("POST", `${base()}/partner-distributions/${id}/post`, data)
export const voidDistribution = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-distributions/${id}/void`, { reason })

// ---------------------------------------------------------------- loans

export const listPartnerLoans = (partnerId?: number) =>
  call<PartnerLoans>("GET", `${base()}/partner-loans${qs({ partnerId })}`)
export const createPartnerLoan = (data: { partnerId: number; projectId?: number | null; principal: number; interestRate?: number | null; interestTerms?: string; repaymentTerms?: string; loanDate: string; dueDate?: string; cashAccountId: number; paymentMethod?: string; reference?: string; notes?: string; approve: boolean }) =>
  call<{ loanId: number; status: string }>("POST", `${base()}/partner-loans`, data)
export const approvePartnerLoan = (id: number) => call<void>("POST", `${base()}/partner-loans/${id}/approve`, {})
export const repayPartnerLoan = (id: number, data: { amount: number; cashAccountId?: number; date?: string; paymentMethod?: string; reference?: string; notes?: string }) =>
  call<{ entryId: number }>("POST", `${base()}/partner-loans/${id}/repay`, data)
export const reversePartnerLoan = (id: number, reason: string) =>
  call<void>("POST", `${base()}/partner-loans/${id}/reverse`, { reason })
export const setLoanLenderPartner = (loanId: number, partnerId: number | null) =>
  call<void>("PUT", `${base()}/partner-loans/from-loans/${loanId}`, { partnerId })

// ---------------------------------------------------------------- projects

export const getProjectPartnership = (projectId: number) =>
  call<ProjectPartnership>("GET", `${base()}/partner-projects/${projectId}`)
export const saveProjectPartnership = (projectId: number, data: { mode: "Inherit" | "Custom" | "None"; notes?: string; reason?: string; participants?: { partnerId: number; role?: string; committedCapital?: number; commitmentDate?: string | null; status?: string; notes?: string }[] }) =>
  call<void>("PUT", `${base()}/partner-projects/${projectId}`, data)
export const getForecast = (projectId: number, revenue?: number, cost?: number) =>
  call<Forecast>("GET", `${base()}/partner-projects/${projectId}/forecast${qs({ revenue, cost })}`)

// ---------------------------------------------------------------- settings

export const getPartnershipSettings = () =>
  call<{ enabled: boolean; disableCheck: DisableCheck }>("GET", `${base()}/partnership-settings`)
export const setPartnershipEnabled = (enabled: boolean, reason?: string) =>
  call<void>("PUT", `${base()}/partnership-settings`, { enabled, reason })

// ------------------------------------------------- 567: profit-sharing mode

export type SharingMode = "AUTOMATIC" | "FORMAL"

export interface SharingModeState {
  mode: SharingMode
  /** false = nobody has chosen yet (behaves as AUTOMATIC) */
  confirmed: boolean
  history: { mode: SharingMode; effectiveFrom: string; reason: string | null; setBy: string | null; setAt: string }[]
}

export interface SharingModePreview {
  currentMode: SharingMode
  newMode: SharingMode
  effectiveFrom: string
  partners: { partnerId: number; name: string; eligibleNow: number; eligibleAfter: number; estimated: number; approved: number; distributed: number }[]
  note: string
}

export interface PartnerSharingRow {
  partnerId: number; partnerCode: string; name: string; status: string
  /** 568: null when several agreements shared the profit in scope (varies) */
  profitPct?: number | null; lossPct?: number | null
  estimated: number; approved: number; retained: number; autoPosted: number
  openingCurrent: number; currentAdjust: number; distributed: number; committed: number
  drift: number; unallocated: number; estimatedUndistributed: number; formalUndistributed: number; eligible: number
  byProject: { projectId: number | null; project: string; estimated: number }[]
}

export interface PartnerSharing {
  mode: SharingMode
  modeConfirmed: boolean
  scope: string
  projectId: number | null
  asOf: string | null
  netResult: number
  unassigned: number
  /** 568: several agreements in scope -> no single percentage */
  percentagesVary?: boolean
  agreements?: { agreementId: number; number: string; name: string; scope: string; days: number; result: number }[]
  byProjectNet?: { projectId: number | null; project: string; result: number }[]
  monthly?: { month: string; partnerId: number; estimated: number }[]
  totals: Record<"estimated" | "approved" | "retained" | "autoPosted" | "distributed" | "committed" | "drift" | "unallocated"
                | "estimatedUndistributed" | "formalUndistributed" | "eligible", number>
  partners: PartnerSharingRow[]
}

export const getSharingMode = () => call<SharingModeState>("GET", `${base()}/partnership-settings/sharing-mode`)
export const previewSharingMode = (mode: SharingMode) =>
  call<SharingModePreview>("GET", `${base()}/partnership-settings/sharing-mode/preview${qs({ mode })}`)
export const setSharingMode = (mode: SharingMode, reason?: string) =>
  call<{ mode: SharingMode; changed: boolean; effectiveFrom?: string }>("PUT", `${base()}/partnership-settings/sharing-mode`, { mode, reason })
export const getPartnerSharing = (f: { project?: string; asOf?: string } = {}) =>
  call<PartnerSharing>("GET", `${base()}/partner-balances/sharing${qs(f)}`)

// ---------------------------------------------------------------- reports

export const getPartnerReport = <T>(name: string, f: Range & { partnerId?: number; kinds?: string } = {}, forExport = false) =>
  call<T>("GET", `${base()}/partner-reports/${name}${forExport ? "/export" : ""}${qs(f)}`)
