/**
 * Generic Tax Configuration API (migration 628).
 * Tax authorities, registrations, profiles, company settings,
 * product/service tax configs, and the centralized tax resolver.
 */

import { buildApiUrl, getAuthHeaders } from "./config"

// ============================================================================
// Types
// ============================================================================

export interface TaxAuthority {
  genericTaxAuthorityId: number
  farmId: string
  authorityName: string
  country?: string | null
  jurisdiction?: string | null
  contactInfo?: string | null
  referenceInfo?: string | null
  isActive: boolean
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface TaxRegistration {
  genericTaxRegistrationId: number
  farmId: string
  genericTaxAuthorityId: number
  authorityName?: string | null
  registrationNumber: string
  taxTypes?: string | null
  reportingCurrency?: string | null
  reportingFrequency: string
  isActive: boolean
  effectiveFrom?: string | null
  effectiveTo?: string | null
  contactInfo?: string | null
  notes?: string | null
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface TaxProfileComponent {
  genericTaxProfileComponentId?: number
  componentName: string
  taxRate: number
  calculationOrder: number
  calculationBasis: string // Independent | Compounded | CustomBase
  isActive: boolean
}

export interface TaxProfile {
  genericTaxProfileId: number
  farmId: string
  profileName: string
  profileType: string // Standard | ZeroRated | Exempt | OutsideScope | Manual
  taxInclusive: boolean
  salesApplicable: boolean
  purchaseApplicable: boolean
  expenseApplicable: boolean
  defaultRecoverability: string
  defaultRecoveryPercent: number
  genericTaxAuthorityId?: number | null
  authorityName?: string | null
  genericTaxRegistrationId?: number | null
  registrationNumber?: string | null
  taxClassification?: string | null
  isActive: boolean
  notes?: string | null
  createdBy?: string | null
  createdAt: string
  updatedAt?: string | null
  components: TaxProfileComponent[]
}

export interface TaxProfileVersion {
  genericTaxProfileVersionId: number
  genericTaxProfileId: number
  farmId: string
  effectiveFrom: string
  effectiveTo?: string | null
  rateSnapshot: string
  changedBy?: string | null
  changeReason?: string | null
  createdAt: string
}

export interface CompanyTaxSettings {
  genericCompanyTaxSettingsId: number
  farmId: string
  taxEnabled: boolean
  taxRegime: string
  taxRegistered: boolean
  defaultSalesTaxProfileId?: number | null
  salesProfileName?: string | null
  defaultPurchaseTaxProfileId?: number | null
  purchaseProfileName?: string | null
  defaultExpenseTaxProfileId?: number | null
  expenseProfileName?: string | null
  defaultPricingMethod: string
  defaultRecoverability: string
  defaultRecoveryPercent: number
  taxReportingBasis: string
  reportingFrequency: string
  filingDeadlineDays: number
  paymentDeadlineDays: number
  taxRoundingRule: string
  taxRoundingLevel: string
  notes?: string | null
  changedBy?: string | null
  createdAt: string
  updatedAt?: string | null
}

export interface CompanyTaxSettingsInput {
  taxEnabled: boolean
  taxRegime: string
  taxRegistered: boolean
  defaultSalesTaxProfileId?: number | null
  defaultPurchaseTaxProfileId?: number | null
  defaultExpenseTaxProfileId?: number | null
  defaultPricingMethod: string
  defaultRecoverability: string
  defaultRecoveryPercent: number
  taxReportingBasis: string
  reportingFrequency: string
  filingDeadlineDays: number
  paymentDeadlineDays: number
  taxRoundingRule: string
  taxRoundingLevel: string
  notes?: string | null
}

export interface ProductTaxConfig {
  genericProductTaxConfigId: number
  farmId: string
  genericProductId: number
  productName?: string | null
  salesTaxMode: string
  salesTaxProfileId?: number | null
  salesProfileName?: string | null
  salesCustomRate?: number | null
  salesTaxClassification?: string | null
  purchaseTaxMode: string
  purchaseTaxProfileId?: number | null
  purchaseProfileName?: string | null
  purchaseCustomRate?: number | null
  recoverabilityMode: string
  recoveryPercent?: number | null
  createdBy?: string | null
  createdAt?: string
  updatedAt?: string | null
}

export interface ProductTaxConfigInput {
  genericProductId: number
  salesTaxMode: string
  salesTaxProfileId?: number | null
  salesCustomRate?: number | null
  salesTaxClassification?: string | null
  purchaseTaxMode: string
  purchaseTaxProfileId?: number | null
  purchaseCustomRate?: number | null
  recoverabilityMode: string
  recoveryPercent?: number | null
}

export interface ServiceTaxConfigInput {
  genericServiceId: number
  salesTaxMode: string
  salesTaxProfileId?: number | null
  salesCustomRate?: number | null
  salesTaxClassification?: string | null
  purchaseTaxMode: string
  purchaseTaxProfileId?: number | null
  purchaseCustomRate?: number | null
  recoverabilityMode: string
  recoveryPercent?: number | null
}

export interface ResolvedTax {
  resolvedMode: string
  resolvedProfileId?: number | null
  resolvedRate: number
  taxInclusive: boolean
  recoverability: string
  recoveryPercent: number
  profileName?: string | null
  profileType?: string | null
  components: string
}

export interface TaxSummary {
  outputTaxCharged: number
  outputTaxCollected: number
  purchaseTaxIncurred: number
  purchaseTaxPaid: number
  recoverableTax: number
  nonRecoverableTax: number
  taxPaymentsMade: number
  outstandingPayable: number
  availableCredits: number
}

export interface TaxResolveRequest {
  transactionType: string // Sale | Purchase | Expense
  itemType: string // Product | Service
  itemId?: number | null
  overrideMode?: string | null
  overrideRate?: number | null
  overrideProfileId?: number | null
}

// ============================================================================
// Constants
// ============================================================================

export const TAX_MODES = [
  { value: "CompanyDefault", label: "Use Company Default" },
  { value: "Profile", label: "Select Tax Profile" },
  { value: "CustomRate", label: "Custom Rate" },
  { value: "ZeroRated", label: "Zero-Rated" },
  { value: "Exempt", label: "Tax Exempt" },
  { value: "OutsideScope", label: "Outside Scope" },
  { value: "Manual", label: "Enter Manually" },
  { value: "NotConfigured", label: "Not Configured" },
] as const

export const TAX_REGIMES = [
  { value: "None", label: "None" },
  { value: "VAT", label: "VAT (Value Added Tax)" },
  { value: "GST", label: "GST (Goods & Services Tax)" },
  { value: "SalesTax", label: "Retail Sales Tax" },
  { value: "Multiple", label: "Multiple Tax Types" },
  { value: "Custom", label: "Custom" },
] as const

export const RECOVERABILITY_OPTIONS = [
  { value: "FullyRecoverable", label: "Fully Recoverable" },
  { value: "NonRecoverable", label: "Non-Recoverable" },
  { value: "PartiallyRecoverable", label: "Partially Recoverable" },
  { value: "RequiresReview", label: "Requires Review" },
] as const

export const REPORTING_FREQUENCIES = [
  { value: "Monthly", label: "Monthly" },
  { value: "Quarterly", label: "Quarterly" },
  { value: "Annual", label: "Annually" },
  { value: "Custom", label: "Custom" },
] as const

export const ROUNDING_RULES = [
  { value: "HalfUp", label: "Half Up (Standard)" },
  { value: "HalfDown", label: "Half Down" },
  { value: "HalfEven", label: "Half Even (Banker's)" },
  { value: "Up", label: "Always Up" },
  { value: "Down", label: "Always Down" },
] as const

// ============================================================================
// API Functions
// ============================================================================

const base = (farmId: string) => `/generic-company/${farmId}/tax`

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

async function put<T>(endpoint: string, body: unknown): Promise<T> {
  const res = await fetch(buildApiUrl(endpoint), {
    method: "PUT",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

async function del<T>(endpoint: string): Promise<T> {
  const res = await fetch(buildApiUrl(endpoint), { method: "DELETE", headers: getAuthHeaders() })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// --- Tax Authorities ---
export const getTaxAuthorities = (farmId: string) => get<TaxAuthority[]>(`${base(farmId)}/authorities`)
export const upsertTaxAuthority = (farmId: string, m: Partial<TaxAuthority>) => post<{ id: number }>(`${base(farmId)}/authorities`, m)

// --- Tax Registrations ---
export const getTaxRegistrations = (farmId: string) => get<TaxRegistration[]>(`${base(farmId)}/registrations`)
export const upsertTaxRegistration = (farmId: string, m: Partial<TaxRegistration>) => post<{ id: number }>(`${base(farmId)}/registrations`, m)

// --- Tax Profiles ---
export const getTaxProfiles = (farmId: string) => get<TaxProfile[]>(`${base(farmId)}/profiles`)
export const upsertTaxProfile = (farmId: string, m: Partial<TaxProfile>) => post<{ id: number }>(`${base(farmId)}/profiles`, m)
export const deleteTaxProfile = (farmId: string, id: number) => del<{ deleted: boolean }>(`${base(farmId)}/profiles/${id}`)

// --- Tax Profile Versions ---
export const getTaxProfileVersions = (farmId: string, profileId: number) => get<TaxProfileVersion[]>(`${base(farmId)}/profiles/${profileId}/versions`)
export const saveTaxProfileVersion = (farmId: string, profileId: number, m: Partial<TaxProfileVersion>) => post<{ id: number }>(`${base(farmId)}/profiles/${profileId}/versions`, m)

// --- Company Tax Settings ---
export const getCompanyTaxSettings = (farmId: string) => get<CompanyTaxSettings>(`${base(farmId)}/settings`)
export const saveCompanyTaxSettings = (farmId: string, m: CompanyTaxSettingsInput) => put<CompanyTaxSettings>(`${base(farmId)}/settings`, m)

// --- Product Tax Configs ---
export const getProductTaxConfigs = (farmId: string) => get<ProductTaxConfig[]>(`${base(farmId)}/product-configs`)
export const getProductTaxConfig = (farmId: string, productId: number) => get<ProductTaxConfig>(`${base(farmId)}/product-configs/${productId}`)
export const saveProductTaxConfig = (farmId: string, m: ProductTaxConfigInput) => post<{ id: number }>(`${base(farmId)}/product-configs`, m)

// --- Service Tax Configs ---
export const saveServiceTaxConfig = (farmId: string, m: ServiceTaxConfigInput) => post<{ id: number }>(`${base(farmId)}/service-configs`, m)

// --- Tax Resolver ---
export const resolveTax = (farmId: string, req: TaxResolveRequest) => post<ResolvedTax>(`${base(farmId)}/resolve`, req)

// --- Tax Management Registers (631) ---
export const getSalesTaxRegister = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<any[]>(`${base(farmId)}/sales-register${p.toString() ? `?${p}` : ""}`)
}
export const getPurchaseTaxRegister = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<any[]>(`${base(farmId)}/purchase-register${p.toString() ? `?${p}` : ""}`)
}
export const getTaxLiabilities = (farmId: string) => get<any[]>(`${base(farmId)}/liabilities`)
export const getTaxCredits = (farmId: string) => get<any[]>(`${base(farmId)}/credits`)
export const getPendingPayments = (farmId: string) => get<{ items: any[]; summary: { totalObligations: number; totalSettled: number; totalCredits: number; netOutstanding: number; pendingCount: number } }>(`${base(farmId)}/pending-payments`)
export const getTaxPaymentsList = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<any[]>(`${base(farmId)}/payments${p.toString() ? `?${p}` : ""}`)
}
export const getTaxHistory = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<any[]>(`${base(farmId)}/history${p.toString() ? `?${p}` : ""}`)
}

export interface TaxPaymentAllocationItem {
  ledgerId: number
  amount: number
}
export interface TaxPaymentInput {
  paymentType: string
  taxAuthorityId?: number | null
  taxRegistrationId?: number | null
  reportingPeriodStart?: string | null
  reportingPeriodEnd?: string | null
  paymentAmount: number
  paymentDate: string
  paymentMethod?: string | null
  genericCashAccountId?: number | null
  governmentReference?: string | null
  notes?: string | null
  // 692: Per-obligation allocations
  allocations?: TaxPaymentAllocationItem[] | null
  creditAmount?: number
}
export const recordTaxPayment = (farmId: string, m: TaxPaymentInput) => post<{ id: number }>(`${base(farmId)}/payments`, m)

// --- Historical Reconciliation (634) ---
export interface OpeningBalanceInput {
  id?: number
  balanceType: string
  amount: number
  effectiveDate: string
  description?: string | null
  supportingDocument?: string | null
  reconciliationNotes?: string | null
  taxAuthorityId?: number | null
  taxRegistrationId?: number | null
}
export const getOpeningBalances = (farmId: string) => get<any[]>(`${base(farmId)}/opening-balances`)
export const upsertOpeningBalance = (farmId: string, m: OpeningBalanceInput) => post<{ id: number }>(`${base(farmId)}/opening-balances`, m)
export const scanHistoricalTax = (farmId: string) => get<any[]>(`${base(farmId)}/historical-scan`)
export const classifyHistoricalTax = (farmId: string, m: { sourceType: string; sourceId: number; recoverability: string; recoveryPercent: number }) => post<{ classified: boolean }>(`${base(farmId)}/classify`, m)
export const linkPaymentToTax = (farmId: string, expenseId: number) => post<{ id: number }>(`${base(farmId)}/link-payment/${expenseId}`, {})

// --- Tax Returns (632) ---
export interface TaxReturnInput {
  genericTaxReturnId?: number
  taxAuthorityId?: number | null
  taxRegistrationId?: number | null
  taxType?: string | null
  periodStart: string
  periodEnd: string
  filingDeadline?: string | null
  paymentDeadline?: string | null
  adjustments: number
  openingCredits: number
  notes?: string | null
}
export const getTaxReturns = (farmId: string) => get<any[]>(`${base(farmId)}/returns`)
export const upsertTaxReturn = (farmId: string, m: TaxReturnInput) => post<{ id: number }>(`${base(farmId)}/returns`, m)
export const fileTaxReturn = (farmId: string, id: number, filingReference?: string) => post<{ filed: boolean }>(`${base(farmId)}/returns/${id}/file`, { filingReference })
export const updateTaxReturnStatus = (farmId: string, id: number, filingStatus: string) => put<{ updated: boolean }>(`${base(farmId)}/returns/${id}/status`, { filingStatus })
export const getTaxReturnData = (farmId: string, id: number) => get<any[]>(`${base(farmId)}/returns/${id}/data`)

// --- Tax Summary (630) + Project filter (633) ---
export const getTaxSummary = (farmId: string, from?: string, to?: string, projectId?: number) => {
  const params = new URLSearchParams()
  if (from) params.set("from", from)
  if (to) params.set("to", to)
  if (projectId) params.set("projectId", String(projectId))
  const qs = params.toString()
  return get<TaxSummary>(`${base(farmId)}/summary${qs ? `?${qs}` : ""}`)
}
export const getTaxByProject = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<any[]>(`${base(farmId)}/by-project${p.toString() ? `?${p}` : ""}`)
}
export const getTaxReserve = (farmId: string) => get<{ reserve: number }>(`${base(farmId)}/reserve`)

// --- 681: Enhanced Purchase Register with actual recoverability ---
export const getPurchaseRegisterV2 = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<any[]>(`${base(farmId)}/purchase-register-v2${p.toString() ? `?${p}` : ""}`)
}

// --- 681: Tax Credits & Refunds with utilization traceability ---
export interface TaxCreditRow {
  sourcetype: string
  sourceid: number
  transactiondate: string
  description: string
  taxauthorityid: number | null
  taxtype: string | null
  reportingperiod: string | null
  originalrecoverableamount: number
  amountutilized: number
  amountrefunded: number
  remainingcredit: number
  recoverystatus: string
}
export const getCreditsAndRefunds = (farmId: string, from?: string, to?: string) => {
  const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to)
  return get<TaxCreditRow[]>(`${base(farmId)}/credits-and-refunds${p.toString() ? `?${p}` : ""}`)
}

export interface TaxCreditUtilizationInput {
  sourceType: string
  sourceId: number
  targetType?: string | null
  targetId?: number | null
  amount: number
  effectiveDate?: string | null
  taxReturnId?: number | null
  settlementReference?: string | null
}
export const utilizeCredit = (farmId: string, m: TaxCreditUtilizationInput) => post<{ id: number }>(`${base(farmId)}/utilize-credit`, m)
export const reverseUtilization = (farmId: string, id: number, reason?: string) => post<{ reversed: boolean }>(`${base(farmId)}/reverse-utilization/${id}`, { reason })

// --- 692: Payment Allocation & Credit Recovery ---
export const reversePayment = (farmId: string, paymentId: number, reason?: string) => post<{ reversed: boolean }>(`${base(farmId)}/payments/${paymentId}/reverse`, { reason })
export const getPaymentDetails = (farmId: string, paymentId: number) => get<any>(`${base(farmId)}/payments/${paymentId}`)
export const getObligationHistory = (farmId: string, ledgerId: number) => get<any>(`${base(farmId)}/obligations/${ledgerId}/history`)
export const getCreditHistory = (farmId: string, sourceType: string, sourceId: number) => get<any>(`${base(farmId)}/credits/${sourceType}/${sourceId}/history`)
export const getCompatibleObligations = (farmId: string, taxAuthorityId?: number) => {
  const p = new URLSearchParams(); if (taxAuthorityId) p.set("taxAuthorityId", String(taxAuthorityId))
  return get<any[]>(`${base(farmId)}/compatible-obligations${p.toString() ? `?${p}` : ""}`)
}
