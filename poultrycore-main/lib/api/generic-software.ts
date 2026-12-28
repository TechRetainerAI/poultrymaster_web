// SaaS / software company API client (migration 735): /api/generic-company/{farmId}/software/...
// Software products, client accounts and the support desk. Every rule is checked by the server;
// a broken rule comes back as a plain message.

import type { Demo } from "@/lib/api/generic-software-sales"
import { buildApiUrl, getAuthHeaders, getUserContext } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import type { Clock, HealthMark, Priority, Targets, TicketStage } from "@/lib/generic/software"

export interface SoftwareSettings {
  /** False until the owner saves the settings once. */
  saved: boolean
  ticketPrefix: string
  workDays: number[]
  workStart: string
  workEnd: string
  targets: Targets
  ticketTypes: string[]
  industries: string[]
  leadSources: string[]
  warnDays: number
  overdueWatchDays: number
  overdueRiskDays: number
  noContactDays: number
}

export interface SoftwareLookups {
  staff: { staffId: number; name: string; isMe: boolean }[]
  clients: { customerId: number; name: string; phone: string | null; contacts: { contactId: number; name: string }[]; products: { productId: number; version: string | null }[] }[]
  products: { productId: number; name: string; price?: number | null; currentVersion: string | null; modules: { moduleId: number; name: string }[] }[]
  plans: { serviceId: number; name: string; price: number; frequency: string | null }[]
  answers: { answerId: number; title: string; body: string }[]
}

export interface SoftwareProduct {
  productId: number
  name: string
  code: string | null
  description: string | null
  category: string | null
  logoUrl: string | null
  type: string
  stage: string
  currentVersion: string | null
  /** What it is sold for (753). */
  price: number | null
  /** Everybody who takes care of it; the lead is also the owner (753). */
  team: { staffId: number; name: string; isLead: boolean }[]
  ownerStaffId: number | null
  ownerName: string | null
  websiteUrl: string | null
  docsUrl: string | null
  codeUrl: string | null
  isArchived: boolean
  clients: number
  users: number
  openTickets: number
  plans: number
}

export interface SoftwarePlan {
  serviceId: number
  name: string
  price: number
  frequency: string | null
  featureIds: number[]
  moduleIds: number[]
  limits: Record<string, number>
  targets: Targets | null
  subscribers: number
}

export interface SoftwareProductDetail extends SoftwareProduct {
  modules: { moduleId: number; name: string; description: string | null }[]
  features: { featureId: number; name: string; moduleId: number | null }[]
  planDetails: SoftwarePlan[]
  clientList: { customerId: number; name: string; status: string; version: string | null; behind: boolean; users: number | null; appUrl: string | null; startedOn: string | null; boughtOn: string | null }[]
  demos: Demo[]
  tickets: SoftwareTicketCard[]
}

export interface ClientHealth {
  mark: HealthMark
  suggested: HealthMark
  reasons: string[]
  byHand: boolean
  note: string | null
  setBy: string | null
  setAt: string | null
}

export interface SoftwareClient {
  customerId: number
  name: string
  phone: string | null
  email: string | null
  location: string | null
  isActive: boolean
  industry: string | null
  companySize: string | null
  website: string | null
  clientSince: string | null
  managerStaffId: number | null
  managerName: string | null
  leadSource: string | null
  tags: string[]
  health: ClientHealth
  productNames: string[]
  openTickets: number
}

export interface ClientContact { contactId: number; name: string; role: string; jobTitle: string | null; phone: string | null; email: string | null; isPrimary: boolean }
export interface ClientProduct {
  productId: number; name: string; status: string; version: string | null; currentVersion: string | null
  appUrl: string | null; users: number | null; startedOn: string | null; boughtOn: string | null; notes: string | null
  /** What they agreed to pay for it once, and its bill while that stands (753). */
  price: number | null; bill: { saleId: number; number: string | null; date: string; total: number; balance: number } | null
}
export interface ClientNote { noteId: number; kind: string; happenedOn: string; body: string; contactName: string | null; by: string | null }

export interface SoftwareClientDetail extends SoftwareClient {
  contacts: ClientContact[]
  products: ClientProduct[]
  notes: ClientNote[]
  tickets: SoftwareTicketCard[]
  projects: { projectId: number; number: string | null; name: string; status: string }[]
}

export interface ClientMoney {
  balance: number
  subscriptions: { number: string | null; plan: string | null; status: string; frequency: string | null; amount: number; nextBillingDate: string | null; endDate: string | null }[]
  invoices: { saleId: number; number: string | null; date: string; dueDate: string | null; total: number; balance: number; status: string; overdue: boolean }[]
  payments: { paymentId: number; date: string; amount: number; method: string | null; status: string }[]
}

export interface SoftwareTicketCard {
  ticketId: number
  ticketNumber: string
  subject: string
  customerId: number
  customerName: string | null
  productId: number | null
  productName: string | null
  type: string
  priority: Priority
  stage: TicketStage
  channel: string
  staffId: number | null
  staffName: string | null
  openedAt: string
  updatedAt: string
  solvedAt: string | null
  closedAt: string | null
  replyDueAt: string | null
  fixDueAt: string | null
  firstReplyAt: string | null
  replyClock: Clock
  fixClock: Clock
  rating: number | null
  reopenCount: number
  duplicateOfId: number | null
}

export type MessageKind = "Reply" | "FromClient" | "Private"

export interface SoftwareTicket extends SoftwareTicketCard {
  description: string | null
  files: string[]
  version: string | null
  contactId: number | null
  contact: { name: string; phone: string | null; email: string | null } | null
  customerPhone: string | null
  moduleId: number | null
  moduleName: string | null
  replyHours: number
  fixHours: number
  waitingSince: string | null
  createdBy: string | null
  ratingNote: string | null
  nextStages: TicketStage[]
  duplicateOfNumber: string | null
  messages: { messageId: number; kind: MessageKind; body: string; files: string[]; by: string | null; at: string }[]
  history: { from: TicketStage | null; to: TicketStage | null; note: string | null; by: string | null; at: string }[]
  linked: SoftwareTicketCard[]
  duplicates: { ticketId: number; ticketNumber: string; subject: string }[]
}

export interface TicketInput {
  customerId: number | null
  contactId: number | null
  productId: number | null
  moduleId: number | null
  version: string | null
  subject: string
  description: string | null
  type: string
  priority: Priority
  channel: string
  staffId: number | null
  /** New tickets only. */
  files?: string[]
}

export interface HelpArticle {
  articleId: number; title: string; body: string; isPublished: boolean
  productId: number | null; productName: string | null; updatedBy: string | null; updatedAt: string
}

type Id = { id: number }

export async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { farmId } = getUserContext()
  if (!farmId) throw new Error("No company is selected")
  const endpoint = `/generic-company/${encodeURIComponent(farmId)}/software${path}`
  const ask = () => fetch(buildApiUrl(endpoint), { method, headers: getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify(body) })
  let r = await ask()
  // Only reading is tried again by itself: a save may have gone through although its answer was lost.
  if (method === "GET" && r.status >= 500) r = await ask()
  if (!r.ok) throw new Error(explainHttpError(method, endpoint, r.status, await r.text().catch(() => "")))
  const txt = r.status === 204 ? "" : await r.text()
  return (txt ? JSON.parse(txt) : null) as T
}

export const getSoftwareSettings = () => send<SoftwareSettings>("GET", "/settings")
export const saveSoftwareSettings = (s: Omit<SoftwareSettings, "saved">) => send<void>("PUT", "/settings", s)
/** One more word in a list of the settings (751). */
export const addSoftwareOption = (list: "ticketTypes" | "industries" | "leadSources", name: string) => send<void>("POST", "/lookups/options", { list, name })
export const getSoftwareLookups = () => send<SoftwareLookups>("GET", "/lookups")

export const getSoftwareProducts = () => send<SoftwareProduct[]>("GET", "/products")
export const getSoftwareProduct = (id: number) => send<SoftwareProductDetail>("GET", `/products/${id}`)
export const saveProductTeam = (id: number, t: { staffIds: number[]; leadId: number | null }) => send<void>("PUT", `/products/${id}/team`, t)
export interface ProductSales { sold: number; received: number; count: number; list: { saleId: number; number: string | null; /** The domain or database that was sold, if it was one (754). */ what?: string | null; date: string; customerId: number | null; customerName: string | null; amount: number; paid: number }[] }
export interface ProductCosts {
  bought: number
  things: { hostingId: number; name: string; kind: string; provider: string | null; percent: number; price: number | null; currency: string | null; per: string; renewalDate: string | null; endedOn: string | null; paid: number }[]
  payments: { expenseId: number; hostingId: number; name: string; kind: string; date: string; amount: number }[]
}
export const getProductSales = (id: number) => send<ProductSales>("GET", `/products/${id}/sales`)
export const getProductCosts = (id: number) => send<ProductCosts>("GET", `/products/${id}/costs`)
export const getAllProductSales = () => send<{ productId: number; sold: number; received: number }[]>("GET", "/products/sales")
export const getAllProductCosts = () => send<{ productId: number; bought: number }[]>("GET", "/products/costs")
export const billClientProduct = (id: number, productId: number, b: { price: number; taxPercent: number }) => send<Id>("POST", `/clients/${id}/products/${productId}/bill`, b)
export const saveSoftwareProduct = (p: object) => send<Id>("POST", "/products", p)
export const archiveSoftwareProduct = (id: number, archived: boolean) => send<void>("PUT", `/products/${id}/archived`, { archived })
export const deleteSoftwareProduct = (id: number) => send<void>("DELETE", `/products/${id}`)
export type PartKind = "modules" | "features"
export const saveProductPart = (id: number, kind: PartKind, p: { id?: number | null; name: string; description?: string | null; moduleId?: number | null }) => send<Id>("POST", `/products/${id}/${kind}`, p)
export const deleteProductPart = (id: number, kind: PartKind, partId: number) => send<void>("DELETE", `/products/${id}/${kind}/${partId}`)
export const saveProductPlan = (id: number, serviceId: number, p: { featureIds: number[]; moduleIds: number[]; limits: Record<string, number>; targets: Targets | null }) =>
  send<void>("PUT", `/products/${id}/plans/${serviceId}`, p)
export const removeProductPlan = (id: number, serviceId: number) => send<void>("DELETE", `/products/${id}/plans/${serviceId}`)

export const getSoftwareClients = () => send<SoftwareClient[]>("GET", "/clients")
export const getSoftwareClient = (id: number) => send<SoftwareClientDetail>("GET", `/clients/${id}`)
export const getClientMoney = (id: number) => send<ClientMoney>("GET", `/clients/${id}/money`)
export const saveSoftwareClient = (c: object) => send<Id>("POST", "/clients", c)
export const setClientHealth = (id: number, mark: HealthMark | null, note: string | null) => send<void>("PUT", `/clients/${id}/health`, { mark, note })
export const saveClientContact = (id: number, c: object) => send<Id>("POST", `/clients/${id}/contacts`, c)
export const deleteClientContact = (id: number, contactId: number) => send<void>("DELETE", `/clients/${id}/contacts/${contactId}`)
export const saveClientProduct = (id: number, productId: number, p: object) => send<void>("PUT", `/clients/${id}/products/${productId}`, p)
export const deleteClientProduct = (id: number, productId: number) => send<void>("DELETE", `/clients/${id}/products/${productId}`)
export const addClientNote = (id: number, n: object) => send<Id>("POST", `/clients/${id}/notes`, n)
export const deleteClientNote = (id: number, noteId: number) => send<void>("DELETE", `/clients/${id}/notes/${noteId}`)

/** Every open ticket, plus those finished in the last `days` days. */
export const getSoftwareTickets = (days = 30) => send<SoftwareTicketCard[]>("GET", `/tickets?days=${days}`)
export const getSoftwareTicket = (id: number) => send<SoftwareTicket>("GET", `/tickets/${id}`)
export const saveSoftwareTicket = (id: number | null, t: TicketInput) => (id ? send<Id>("PUT", `/tickets/${id}`, t) : send<Id>("POST", "/tickets", t))
export const moveSoftwareTicket = (id: number, stage: TicketStage, note?: string | null) => send<void>("PUT", `/tickets/${id}/stage`, { stage, note: note ?? null })
export const addTicketMessage = (id: number, m: { kind: MessageKind; body: string; files: string[]; thenStage?: TicketStage | null }) => send<Id>("POST", `/tickets/${id}/messages`, m)
export const rateSoftwareTicket = (id: number, rating: number, note: string | null) => send<void>("PUT", `/tickets/${id}/rating`, { rating, note })
export const linkSoftwareTicket = (id: number, otherId: number, linked: boolean) => send<void>("PUT", `/tickets/${id}/links`, { otherId, linked })
export const mergeSoftwareTicket = (id: number, intoId: number) => send<void>("PUT", `/tickets/${id}/merge`, { intoId })
export const saveTicketAnswer = (a: { answerId?: number | null; title: string; body: string }) => send<Id>("POST", "/answers", a)
export const deleteTicketAnswer = (id: number) => send<void>("DELETE", `/answers/${id}`)
export const getHelpArticles = () => send<HelpArticle[]>("GET", "/articles")
export const saveHelpArticle = (a: object) => send<Id>("POST", "/articles", a)
export const deleteHelpArticle = (id: number) => send<void>("DELETE", `/articles/${id}`)
