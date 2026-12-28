// Leads, demos, resellers, win-back list and quotes of a SaaS / software company (migration 738).
// Same address and same plain error messages as generic-software.ts.

import { send } from "./generic-software"
import type { HistoryLine } from "./generic-software-lifecycle"
import type { DemoResult, LeadStage, QuoteLine, QuoteStage, QuoteTotals } from "@/lib/generic/software-sales"

type Id = { id: number }
export interface SalesLookups {
  /** Open leads only. */
  leads: { leadId: number; number: string; company: string; productId: number | null }[]
  resellers: { resellerId: number; name: string; percent: number | null }[]
  lastQuote: { terms: string | null; taxPercent: number } | null
}
export interface Demo { demoId: number; date: string; time: string | null; mode: "Online" | "InPerson"; place: string | null; staffId: number | null; staffName: string | null; attendees: string | null; result: DemoResult; resultNote: string | null
  /** The software shown, and to whom: a lead, a customer, or a lead who became one (752). */
  productId: number | null; productName: string | null; leadId: number | null; customerId: number | null; company: string }
export interface Lead {
  leadId: number; number: string; company: string; contactName: string | null; phone: string | null; email: string | null
  productId: number | null; productName: string | null; expectedValue: number | null; expectedDate: string | null
  source: string | null; resellerId: number | null; resellerName: string | null; staffId: number | null; staffName: string | null
  stage: LeadStage; nextStep: string | null; followUpDate: string | null; lostReason: string | null; closedOn: string | null
  customerId: number | null; customerName: string | null; createdAt: string; nextDemo: Demo | null
}
export interface Commission {
  commissionId: number; resellerId: number; resellerName: string; leadId: number | null; customerId: number | null; customerName: string | null
  description: string; amount: number; paid: number; earnedOn: string; payments: { expenseId: number; amount: number; date: string; method: string | null; stands: boolean }[]
}
export interface LeadDetail extends Lead {
  location: string | null; wants: string | null; commissionPercent: number | null; lostNote: string | null; createdBy: string | null
  suggested: { base: number; fromQuote: boolean; amount: number }; commission: Commission | null
  notes: { noteId: number; kind: string; body: string; by: string | null; at: string }[]
  demos: Demo[]; quotes: Quote[]; sameName: { customerId: number; name: string } | null; history: HistoryLine[]
}
export interface Reseller { resellerId: number; name: string; kind: "Reseller" | "Referrer"; phone: string | null; email: string | null; percent: number | null; notes: string | null; isActive: boolean; leads: number; won: number; earned: number; paid: number }
export interface Leaver { leaverId: number; customerId: number; name: string; phone: string | null; leftOn: string; reason: string; note: string | null; callOn: string | null; outcome: "Left" | "CameBack" | "Closed"; openLeadId: number | null }
export interface Quote {
  quoteId: number; number: string; version: number; title: string; stage: QuoteStage; leadId: number | null; leadNumber: string | null; customerId: number | null; for: string
  productId: number | null; productName: string | null; totals: QuoteTotals; taxPercent: number; validUntil: string | null; sentOn: string | null; createdAt: string; projectId: number | null; billed: boolean
}
export interface QuoteDetail extends Quote {
  lines: QuoteLine[]; notes: string | null; terms: string | null; acceptedBy: string | null; acceptedOn: string | null; declinedReason: string | null; createdBy: string | null
  nextStages: QuoteStage[]; contactName: string | null; phone: string | null; email: string | null; leadStage: LeadStage | null
  project: { projectId: number; number: string; name: string } | null
  sale: { saleId: number; number: string | null; date: string; total: number; balance: number; stands: boolean } | null
  versions: { quoteId: number; version: number; createdAt: string; stage: QuoteStage }[]; history: HistoryLine[]
}
export interface ClientSales { leads: Lead[]; quotes: Quote[]; demos: Demo[]; left: Leaver | null }

const save = (path: string, id: number | null, body: object) => send<Id>(id ? "PUT" : "POST", id ? `${path}/${id}` : path, body)

export const getSalesLookups = () => send<SalesLookups>("GET", "/sales-lookups")
export const getLeads = (days: number) => send<Lead[]>("GET", `/leads?days=${days}`)
export const getLead = (id: number) => send<LeadDetail>("GET", `/leads/${id}`)
export const saveLead = (id: number | null, l: object) => save("/leads", id, l)
export const addLeadNote = (id: number, n: object) => send<Id>("POST", `/leads/${id}/notes`, n)
export const saveDemo = (who: { leadId: number } | { customerId: number }, d: object) => send<Id>("PUT", "leadId" in who ? `/leads/${who.leadId}/demos` : `/clients/${who.customerId}/demos`, d)
export const actOnLead = (id: number, act: "move" | "win" | "lose" | "reopen", data: object = {}) => send<void>("PUT", `/leads/${id}/do/${act}`, data)
export const deleteLead = (id: number) => send<void>("DELETE", `/leads/${id}`)

export const getResellers = () => send<{ resellers: Reseller[]; commissions: Commission[] }>("GET", "/resellers")
export const saveReseller = (id: number | null, r: object) => save("/resellers", id, r)
export const deleteReseller = (id: number) => send<void>("DELETE", `/resellers/${id}`)
export const saveCommission = (id: number | null, c: object) => save("/commissions", id, c)
export const deleteCommission = (id: number) => send<void>("DELETE", `/commissions/${id}`)
export const payCommission = (id: number, p: { amount: number; method: string; cashAccountId: number; date: string; reference: string | null }) => send<Id>("POST", `/commissions/${id}/pay`, p)

export const getLeavers = () => send<Leaver[]>("GET", "/win-back")
export const saveLeaver = (id: number | null, l: object) => save("/win-back", id, l)

export const getQuotes = () => send<Quote[]>("GET", "/quotes")
export const getQuote = (id: number) => send<QuoteDetail>("GET", `/quotes/${id}`)
export const saveQuote = (id: number | null, q: object) => save("/quotes", id, q)
export const actOnQuote = (id: number, act: "send" | "draft" | "accept" | "decline" | "unaccept", data: object = {}) => send<void>("PUT", `/quotes/${id}/do/${act}`, data)
export const newQuoteVersion = (id: number) => send<Id>("POST", `/quotes/${id}/version`)
export const deleteQuote = (id: number) => send<void>("DELETE", `/quotes/${id}`)
export const makeQuoteProject = (id: number, p: object) => send<Id>("POST", `/quotes/${id}/project`, p)
export const billQuote = (id: number) => send<{ saleId: number; total: number }>("POST", `/quotes/${id}/bill`)
export const getClientSales = (id: number) => send<ClientSales>("GET", `/clients/${id}/sales`)
