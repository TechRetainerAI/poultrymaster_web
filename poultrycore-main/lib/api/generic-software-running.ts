// Hosting and domains, the outage log, reports and the overview of a SaaS / software company
// (migration 739). Same address and same plain error messages as generic-software.ts.

import { send, type SoftwareTicketCard } from "./generic-software"
import type { Agreement, HistoryLine, Licence, Onboarding } from "./generic-software-lifecycle"
import type { Demo, Lead, Leaver } from "./generic-software-sales"
import type { BoardItem } from "./generic-software-work"
import type { BackupState, HostingKind, HostingPer, HostingState, OutageStage, ReportName, Seriousness } from "@/lib/generic/software-running"

type Id = { id: number }
export interface Hosting {
  hostingId: number; name: string; kind: HostingKind; provider: string | null; plan: string | null
  productId: number | null; productName: string | null; customerId: number | null; customerName: string | null
  /** currency null = the company's own. perMonth null = not a regular price. */
  /** Bought to sell to customers, and for how much (754). */
  forSale?: boolean; sellPrice?: number | null
  price: number | null; currency: string | null; per: HostingPer; perMonth: number | null
  renewalDate: string | null; daysLeft: number | null; renewsItself: boolean; endedOn: string | null; state: HostingState
  staffId: number | null; staffName: string | null; webUrl: string | null; loginPlace: string | null; notes: string | null
  backupEvery: string | null; backupCheckDays: number; lastCheck: string | null; lastCheckWorked: boolean | null; lastCheckBy: string | null; backupState: BackupState
  shares: { productId: number | null; customerId: number | null; name: string; percent: number }[]
}
export interface HostingDetail extends Hosting {
  nextRenewal: string | null
  payments: { expenseId: number; amount: number; date: string; method: string | null; stands: boolean; renewalAfter: string | null; by: string | null }[]
  checks: { checkId: number; date: string; worked: boolean; note: string | null; staffName: string | null }[]; history: HistoryLine[]
}
export interface Outage {
  outageId: number; number: string; title: string; seriousness: Seriousness; stage: OutageStage; startedAt: string; endedAt: string | null
  startDate: string; startTime: string; endDate: string | null; endTime: string | null; minutes: number
  hostingId: number | null; hostingName: string | null; products: { productId: number; name: string }[]; allClients: boolean; clients: number; tickets: number
  cause: string | null; fix: string | null; prevention: string | null
}
export interface OutageDetail extends Outage {
  createdBy: string | null; clientList: { customerId: number; name: string; phone: string | null }[]; updates: { stage: OutageStage; body: string | null; by: string | null; at: string }[]
  ticketList: SoftwareTicketCard[]; maybe: { ticketId: number; ticketNumber: string; subject: string; customerName: string | null }[]
}
export interface OutageService { hostingId: number; name: string; kind: HostingKind; productIds: number[] }
export interface UptimeMonth { month: string; percent: number | null; downMinutes: number; outages: number }
export interface Running { uptime: UptimeMonth[]; outages: Outage[]; services: { hostingId: number; name: string; kind: HostingKind; renewalDate: string | null }[] }
export interface Overview {
  today: string; activeClients: number; openTickets: number; onboardings: number; lateTickets: SoftwareTicketCard[]
  atRisk: { customerId: number; name: string; reasons: string[]; note: string | null }[]; blocked: Onboarding[]; outages: Outage[]; agreements: Agreement[]; licences: Licence[]
  followUps: Lead[]; demos: Demo[]; winBack: Leaver[]
  trainings: { onboardingId: number; customerName: string; topic: string; staffId: number | null; staffName: string | null }[]
  steps: { onboardingId: number; customerName: string; title: string; dueDate: string; staffId: number | null; staffName: string | null }[]
}

export const getHostingList = () => send<Hosting[]>("GET", "/hosting")
export const getHosting = (id: number) => send<HostingDetail>("GET", `/hosting/${id}`)
export const saveHosting = (id: number | null, h: object) => send<Id>(id ? "PUT" : "POST", id ? `/hosting/${id}` : "/hosting", h)
export const actOnHosting = (id: number, act: "end" | "resume", data: object = {}) => send<void>("PUT", `/hosting/${id}/do/${act}`, data)
export const deleteHosting = (id: number) => send<void>("DELETE", `/hosting/${id}`)
/** key is made once per form, so pressing twice pays once. forRenewal is the date the person saw. */
export const payHosting = (id: number, p: { key: string; amount: number; method: string; cashAccountId: number; date: string; reference: string | null; forRenewal: string | null; nextRenewal: string | null }) => send<Id>("POST", `/hosting/${id}/pay`, p)
export const linkHosting = (id: number, l: { productId: number; percent: number | null }) => send<void>("PUT", `/hosting/${id}/link`, l)
export const sellHosting = (id: number, s: { key: string; customerId: number; productId: number | null; price: number; taxPercent: number; handOver: boolean }) => send<Id>("POST", `/hosting/${id}/sell`, s)
export interface HostingSale { saleId: number; number: string | null; date: string; customerId: number | null; customerName: string | null; amount: number; paid: number; productName: string | null }
export const getHostingSales = (id: number) => send<HostingSale[]>("GET", `/hosting/${id}/sales`)
export const getAllHostingSales = () => send<{ hostingId: number; sold: number; times: number }[]>("GET", "/hosting/sales")
export const checkBackup = (id: number, c: object) => send<Id>("PUT", `/hosting/${id}/checks`, c)

export const getOutages = () => send<Outage[]>("GET", "/outages?days=365")
export const getOutageServices = () => send<OutageService[]>("GET", "/outages/lookups")
export const getOutage = (id: number) => send<OutageDetail>("GET", `/outages/${id}`)
export const saveOutage = (id: number | null, o: object) => send<Id>(id ? "PUT" : "POST", id ? `/outages/${id}` : "/outages", o)
export const updateOutage = (id: number, u: object) => send<void>("PUT", `/outages/${id}/updates`, u)
export const linkOutageTicket = (id: number, ticketId: number, on: boolean) => send<void>("PUT", `/outages/${id}/tickets/${ticketId}/${on}`)
export const deleteOutage = (id: number) => send<void>("DELETE", `/outages/${id}`)
export const getRunning = (kind: "product" | "client" | "ticket", id: number) => send<Running>("GET", `/outages/about/${kind}/${id}`)

export const getSoftwareReport = (name: ReportName, from: string, to: string) => send<Record<string, any>>("GET", `/reports/${name}?from=${from}&to=${to}`)
export const getOverview = () => send<Overview>("GET", "/overview")
export const getOverviewWork = () => send<{ openBugs: number; criticalBugs: number; due: BoardItem[] }>("GET", "/overview/work")
export const getOverviewHosting = () => send<Hosting[]>("GET", "/overview/hosting")
