// The small "+ Add new" forms of the software company pages: what each one asks, which of it is needed,
// and where the full record is completed. The screen is components/generic/software/quick-add.tsx.

import { BILLING_FREQUENCIES, FREQUENCY_LABELS } from "./billing-schedule"
import { CONTACT_ROLES, PRODUCT_TYPES } from "./software"
import { HOSTING_KINDS, HOSTING_PER } from "./software-running"

export type AddKind = "customer" | "product" | "module" | "contact" | "staff" | "hosting" | "sprint" | "release" | "reseller" | "plan" | "project" | "account" | "lead" | "item"
  | "ticketType" | "industry" | "leadSource"

/** What the form around the dropdown already knows. */
export interface AddContext { productId?: string | number | null; customerId?: string | number | null }

export interface QuickField {
  key: string
  label: string
  type?: "text" | "tel" | "email" | "number" | "money" | "date" | "select" | "product"
  needed?: boolean
  options?: readonly (readonly [string, ...string[]])[]
  start?: string
  placeholder?: string
  max?: number
}
export interface QuickForm {
  /** "customer" in "+ Add new customer". */
  noun: string
  text: string
  fields: QuickField[]
  /** The page where the rest is filled in. None: there is nothing more to fill in. */
  complete?: (id: string, ctx: AddContext) => string
}

const name = (label = "Name", placeholder?: string): QuickField => ({ key: "name", label, needed: true, placeholder })

export const QUICK_FORMS: Record<AddKind, QuickForm> = {
  customer: { noun: "customer", text: "The same customer you see on the Customers page.", fields: [name("Company or customer name"), { key: "phone", label: "Phone", type: "tel" }, { key: "email", label: "Email", type: "email" }],
    complete: (id) => `/generic-customers?edit=${id}` },
  product: { noun: "product", text: "A software product you make or sell.", fields: [name("Name", "e.g. School Manager"), { key: "type", label: "Type", type: "select", options: PRODUCT_TYPES, start: "WebApp" }, { key: "currentVersion", label: "Version now", placeholder: "e.g. 2.4.1" }],
    complete: (id) => `/generic-software/products/${id}?edit=1` },
  module: { noun: "module", text: "A big part of the chosen product.", fields: [name("Name", "e.g. Fees")] },
  contact: { noun: "person", text: "Someone who works at this customer.", fields: [name(), { key: "role", label: "Role", type: "select", options: CONTACT_ROLES, start: "MainUser" }, { key: "phone", label: "Phone", type: "tel" }, { key: "email", label: "Email", type: "email" }],
    complete: (id, c) => `/generic-software/clients/${c.customerId}?contact=${id}` },
  staff: { noun: "staff member", text: "Someone who works for you. Pay is set later on the Staff page.", fields: [{ key: "firstName", label: "First name", needed: true }, { key: "lastName", label: "Last name", needed: true }, { key: "phone", label: "Phone", type: "tel" }, { key: "email", label: "Email", type: "email" }],
    complete: (id) => `/generic-staff/${id}` },
  hosting: { noun: "server or service", text: "A server, domain or tool you pay for.", fields: [name("Name", "e.g. Main server"), { key: "kind", label: "What it is", type: "select", needed: true, options: HOSTING_KINDS, start: "Server" }, { key: "per", label: "Paid", type: "select", needed: true, options: HOSTING_PER, start: "Monthly" },
    { key: "provider", label: "Provider", placeholder: "e.g. Hetzner" }, { key: "price", label: "Price", type: "money" }, { key: "renewalDate", label: "Next renewal", type: "date" }], complete: (id) => `/generic-software/hosting/${id}?edit=1` },
  sprint: { noun: "sprint", text: "One or two weeks of planned work.", fields: [name("Name", "e.g. Sprint 4"), { key: "startDate", label: "Starts", type: "date", needed: true }, { key: "endDate", label: "Ends", type: "date", needed: true }, { key: "goal", label: "Goal" }],
    complete: () => "/generic-software/board?view=sprints" },
  release: { noun: "version", text: "A version of the chosen product that you plan to give out.", fields: [{ key: "version", label: "Version", needed: true, placeholder: "e.g. 2.5.0" }, { key: "plannedDate", label: "Planned for", type: "date" }],
    complete: (id) => `/generic-software/releases/${id}?edit=1` },
  reseller: { noun: "reseller", text: "Someone who brings you customers.", fields: [name(), { key: "kind", label: "What they do", type: "select", needed: true, options: [["Reseller", "Sells for you"], ["Referrer", "Recommends you"]], start: "Reseller" }, { key: "percent", label: "Usual commission %", type: "number", max: 100 }, { key: "phone", label: "Phone", type: "tel" }],
    complete: (id) => `/generic-software/resellers?edit=${id}` },
  plan: { noun: "plan", text: "What customers pay, and how often.", fields: [name("Name", "e.g. Standard"), { key: "price", label: "Price", type: "money", needed: true }, { key: "frequency", label: "Paid", type: "select", needed: true, options: BILLING_FREQUENCIES.filter((x) => x !== "OneTime").map((x) => [x, FREQUENCY_LABELS[x]] as const), start: "Monthly" }],
    complete: (id) => `/generic-service-plans?edit=${id}` },
  project: { noun: "project", text: "Work with its own costs and income.", fields: [name("Name", "e.g. School portal for Bright Academy"), { key: "startDate", label: "Starts", type: "date" }, { key: "expectedEndDate", label: "Should end", type: "date" }],
    complete: (id) => `/generic-projects/${id}` },
  account: { noun: "account", text: "Where money is kept, such as a cash box, a bank or mobile money.", fields: [name("Name", "e.g. MTN MoMo"), { key: "accountType", label: "Type", type: "select", needed: true, options: [["CashBox", "Cash box"], ["Bank", "Bank"], ["MobileMoney", "Mobile money"], ["PettyCash", "Petty cash"], ["Other", "Other"]], start: "CashBox" }, { key: "openingBalance", label: "Money in it now", type: "money" }],
    complete: (id) => `/generic-cash?edit=${id}` },
  lead: { noun: "lead", text: "Someone you offer software you have already built.", fields: [{ key: "productId", label: "Software you are offering", type: "product", needed: true }, name("Company or person"), { key: "contactName", label: "Who you talk to" }, { key: "phone", label: "Phone", type: "tel" }, { key: "email", label: "Email", type: "email" }],
    complete: (id) => `/generic-software/leads/${id}?edit=1` },
  item: { noun: "board item", text: "A piece of work on the development board.", fields: [name("Title", "e.g. Send fees reminders by SMS"), { key: "kind", label: "Type", type: "select", needed: true, options: [["Task", "Task"], ["Bug", "Bug"], ["Feature", "Feature"]], start: "Task" }],
    complete: (id) => `/generic-software/board/${id}?edit=1` },
  ticketType: { noun: "type", text: "It is added to the list in the settings.", fields: [{ ...name(), max: 60 }] },
  industry: { noun: "industry", text: "It is added to the list in the settings.", fields: [{ ...name(), max: 60 }] },
  leadSource: { noun: "answer", text: "It is added to the list in the settings.", fields: [{ ...name("How they found you"), max: 60 }] },
}

export type QuickValues = Record<string, string>
export const quickStart = (kind: AddKind, today: string, inTwoWeeks: string): QuickValues =>
  Object.fromEntries(QUICK_FORMS[kind].fields.map((f) => [f.key, f.start ?? (kind === "sprint" && f.key === "startDate" ? today : kind === "sprint" && f.key === "endDate" ? inTwoWeeks : "")]))

/** The first thing that is wrong, in words, or null when it can be saved. */
export function quickProblem(kind: AddKind, v: QuickValues): string | null {
  for (const f of QUICK_FORMS[kind].fields) {
    const x = (v[f.key] ?? "").trim()
    if (f.needed && !x) return f.type === "product" ? "Choose the software you are offering." : `Fill in “${f.label}”.`
    if (x && (f.type === "number" || f.type === "money") && !(Number(x) >= 0 && Number(x) <= (f.max ?? Infinity))) return f.max ? `“${f.label}” is a number from 0 to ${f.max}.` : `“${f.label}” is a number, 0 or more.`
    if (x && f.type === "email" && !/^\S+@\S+\.\S+$/.test(x)) return "That email address is not complete."
  }
  if (kind === "sprint" && v.endDate < v.startDate) return "A sprint cannot end before it starts."
  if (kind === "project" && v.startDate && v.expectedEndDate && v.expectedEndDate < v.startDate) return "The project cannot end before it starts."
  return null
}

// ---- "Details not complete" ------------------------------------------------------------------
// Worked out from the record each time, so nothing is stored and it goes away by itself.
const gaps = (list: [string, unknown][]) => list.filter(([, v]) => v == null || v === "").map(([w]) => w)
export const customerGaps = (c: { phone: string | null; email: string | null; industry: string | null; managerStaffId: number | null }) =>
  gaps([["phone or email", c.phone || c.email], ["industry", c.industry], ["account manager", c.managerStaffId]])
export const productGaps = (p: { description: string | null; currentVersion: string | null; ownerStaffId: number | null }) =>
  gaps([["description", p.description], ["version", p.currentVersion], ["team lead", p.ownerStaffId]])
export const hostingGaps = (h: { provider: string | null; price: number | null; per: string; renewalDate: string | null; staffId: number | null; endedOn: string | null }) =>
  h.endedOn ? [] : gaps([["provider", h.provider], ["price", h.per === "Usage" ? 0 : h.price], ["next renewal", h.per === "OneTime" || h.per === "Usage" ? "-" : h.renewalDate], ["who looks after it", h.staffId]])
export const resellerGaps = (r: { phone: string | null; email: string | null; percent: number | null; isActive: boolean }) =>
  r.isActive ? gaps([["phone or email", r.phone || r.email], ["usual commission", r.percent]]) : []

/** What still stops an outage from being saved, in the order of the form. */
export function outageProblem(f: { title: string; hostingId: string; productIds: number[]; startDate: string; startTime: string; over: boolean; endDate: string; endTime: string; allClients: boolean; customerIds: number[] }): string | null {
  if (!f.title.trim()) return "Write what is wrong."
  if (!f.hostingId && f.productIds.length === 0) return "Choose the server or service, or tick at least one product."
  if (!f.startDate || !f.startTime) return "Say when it started."
  if (f.over && (!f.endDate || !f.endTime)) return "Say when it ended."
  if (!f.allClients && f.customerIds.length === 0) return "Tick at least one customer, or choose “Everybody who uses it”."
  return null
}
