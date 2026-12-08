// 612: how a profit agreement relates to the selected financial scope.
//
// The server decides which agreement governs each scope and day
// (fngenericpartner_projectusescompany / _sliceagreement); these helpers only
// put words on what it returned, so the page never picks an agreement itself.

/** The Profit Agreements / Profit Sharing filter: "all", "general" or a project id. */
export type PartnerScopeFilter = string

export type AgreementSource = "CompanyDefault" | "InheritedCompany" | "ProjectSpecific" | "Multiple" | "None"

export const AGREEMENT_SOURCE_LABEL: Record<AgreementSource, string> = {
  CompanyDefault: "Company Default Agreement",
  InheritedCompany: "Inherited Company Agreement",
  ProjectSpecific: "Project-Specific Agreement",
  Multiple: "Multiple Applicable Agreements",
  None: "No Applicable Agreement",
}

/** How an agreement relates to the filter (server: spgenericpartner_agreementsfor). */
export type AgreementRelation = "Own" | "Inherited" | "Company" | "Project"
/** Where an agreement stands for the filter, as of the company's business day. */
export type AgreementState = "Current" | "Upcoming" | "Pending" | "Historical" | "Cancelled"

export const AGREEMENT_STATE_LABEL: Record<AgreementState, string> = {
  Current: "Currently effective",
  Upcoming: "Upcoming",
  Pending: "Pending approval",
  Historical: "Historical",
  Cancelled: "Cancelled",
}

export const isProjectFilter = (filter: PartnerScopeFilter | null | undefined) => !!filter && /^\d+$/.test(filter)

/**
 * The source of what Profit Sharing used for one filter, from the agreements
 * the server says it applied (each with its scope).
 */
export function sharingAgreementSource(filter: PartnerScopeFilter, used: readonly { scope: string }[]): AgreementSource {
  if (used.length === 0) return "None"
  if (used.length > 1) return "Multiple"
  if (used[0].scope === "Project") return "ProjectSpecific"
  return isProjectFilter(filter) ? "InheritedCompany" : "CompanyDefault"
}

/** New Agreement from the tab: a selected project pre-fills a project agreement; General / All start at company level. */
export function newAgreementDefaults(filter: PartnerScopeFilter | null | undefined): { scope: "Company" | "Project"; projectId: number | null } {
  return isProjectFilter(filter) ? { scope: "Project", projectId: Number(filter) } : { scope: "Company", projectId: null }
}

/** The line under an agreement card: whose agreement it is for this filter. */
export function relationText(relation: AgreementRelation | undefined, projectLabel?: string | null): string {
  switch (relation) {
    case "Own": return "Project-specific agreement"
    case "Inherited": return "Inherited from Company Agreement"
    case "Project": return `Project-specific · ${projectLabel ?? "project"}`
    default: return "Company agreement"
  }
}

/** The explanation above the list for a filter, or null when none is needed. */
export function scopeExplanation(filter: PartnerScopeFilter, source: AgreementSource | null | undefined, projectMode?: string | null): string | null {
  if (!isProjectFilter(filter)) {
    return filter === "general"
      ? "General Company Activities use the company-level agreement. Project agreements are not shown here."
      : null
  }
  if (source === "ProjectSpecific") return "This project currently uses its own profit and loss sharing agreement."
  if (source === "InheritedCompany") {
    return projectMode === "None"
      ? "This project is set to share its profit in company runs only, so the company-level agreement applies."
      : "This project currently uses the company-level profit and loss sharing arrangement."
  }
  return null
}
