// Words and small rules of onboarding, licences and agreements (migration 736). The server checks
// every rule again; stages that depend on the date come from the server.

export type OnboardingStage = "InProgress" | "Live" | "Finished" | "Cancelled"
export type LicenceStage = "NotStarted" | "Trial" | "Active" | "EndingSoon" | "Ended" | "Blocked"
export type AgreementStage = "Draft" | "Sent" | "Signed" | "Active" | "Ended" | "Cancelled"
export type AgreementAlert = "Notice" | "Renews" | "Ends"

type Look = { label: string; tone: string }
export const ONBOARDING_STAGE: Record<OnboardingStage, Look> = {
  InProgress: { label: "In progress", tone: "bg-indigo-100 text-indigo-800" },
  Live:       { label: "Live, not signed off", tone: "bg-sky-100 text-sky-800" },
  Finished:   { label: "Finished", tone: "bg-emerald-100 text-emerald-800" },
  Cancelled:  { label: "Cancelled", tone: "bg-slate-200 text-slate-700" },
}
export const LICENCE_STAGE: Record<LicenceStage, Look> = {
  NotStarted: { label: "Not started", tone: "bg-slate-100 text-slate-700" },
  Trial:      { label: "Trial", tone: "bg-sky-100 text-sky-800" },
  Active:     { label: "Active", tone: "bg-emerald-100 text-emerald-800" },
  EndingSoon: { label: "Ending soon", tone: "bg-amber-100 text-amber-800" },
  Ended:      { label: "Ended", tone: "bg-slate-200 text-slate-700" },
  Blocked:    { label: "Blocked", tone: "bg-rose-100 text-rose-800" },
}
export const AGREEMENT_STAGE: Record<AgreementStage, Look> = {
  Draft:     { label: "Draft", tone: "bg-slate-100 text-slate-700" },
  Sent:      { label: "Sent", tone: "bg-sky-100 text-sky-800" },
  Signed:    { label: "Signed, starts later", tone: "bg-indigo-100 text-indigo-800" },
  Active:    { label: "Active", tone: "bg-emerald-100 text-emerald-800" },
  Ended:     { label: "Ended", tone: "bg-slate-200 text-slate-700" },
  Cancelled: { label: "Cancelled", tone: "bg-slate-200 text-slate-700" },
}
export const BLOCKED_TONE = "bg-rose-100 text-rose-800"

/** Agreements with clients and other parties. Staff agreements ("Staff") are kept on their own side. */
export const AGREEMENT_TYPES = [
  ["Service", "Service agreement"], ["OrderForm", "Order form"], ["Nda", "Non-disclosure agreement (NDA)"], ["SupportTerms", "Support terms"],
  ["DataProtection", "Data protection agreement"], ["Maintenance", "Maintenance contract"], ["Reseller", "Reseller agreement"],
] as const
export const STAFF_AGREEMENT = "Staff or contractor agreement"
export const agreementTypeName = (t: string) => (t === "Staff" ? STAFF_AGREEMENT : AGREEMENT_TYPES.find(([k]) => k === t)?.[1] ?? t)

/** These carry the licence: how much the customer may use, and a key made when it is signed. The same rule as
 * fngenericsoftware_carrieslicence (migration 756). */
export const carriesLicence = (a: { type: string; customerId: number | string | null; productId: number | string | null }) =>
  (a.type === "Service" || a.type === "OrderForm") && !!Number(a.customerId) && !!Number(a.productId)
export const limitText = (n: number | null) => (n == null ? "No limit" : String(n))

export const TRAINING_MODES = [["InPerson", "In person"], ["Online", "Online"]] as const

/** 0 to 100. Skipped steps do not count. */
export const progress = (o: { stepsDone: number; stepsTotal: number }) => (o.stepsTotal > 0 ? Math.round((o.stepsDone / o.stepsTotal) * 100) : 0)

export function daysLeftText(days: number | null): string {
  if (days == null) return "No end date"
  if (days < 0) return days === -1 ? "ended yesterday" : `ended ${-days} days ago`
  return days === 0 ? "ends today" : days === 1 ? "ends tomorrow" : `${days} days left`
}

/** Adds months to a yyyy-mm-dd date. 31 Jan + 1 month = the last day of February. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10)
}
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** What {{...}} may be used in an agreement, with what it stands for. */
export const FILL_WORDS = [
  ["customer", "The customer or other party"], ["contact", "Their main contact"], ["phone", "Their phone"], ["email", "Their email"], ["address", "Their address"],
  ["company", "Your company"], ["product", "The product"], ["start", "The start date"], ["end", "The end date"], ["value", "The value"],
  ["notice", "The notice days"], ["renewal", "Whether it renews by itself"], ["number", "The agreement number"],
] as const
export type FillKey = (typeof FILL_WORDS)[number][0]

/** Fills {{customer}} and the others; {{client}}, the older word for it, still works. A known word with nothing to put there becomes a line to write on; an unknown one stays as typed. */
export function fillAgreement(body: string | null | undefined, values: Partial<Record<FillKey, string | null>>): string {
  return (body ?? "").replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, word: string) => {
    const typed = word.toLowerCase(), key = typed === "client" ? "customer" : typed
    if (!FILL_WORDS.some(([k]) => k === key)) return whole
    return values[key as FillKey]?.trim() || "____________"
  })
}

const PURPOSE: Record<string, string> = {
  Service: "{{company}} will provide {{product}} to {{customer}} and keep it working during this agreement.",
  OrderForm: "{{customer}} orders {{product}} from {{company}} for {{value}}.",
  Nda: "{{company}} and {{customer}} will share private information with each other. Each side keeps it secret and uses it only for the work they do together.",
  SupportTerms: "{{company}} will support {{customer}} in using {{product}}, within its working hours and answer times.",
  DataProtection: "{{company}} will handle personal data for {{customer}} while providing {{product}}. It is used only for that work and kept safe.",
  Maintenance: "{{company}} will maintain {{product}} for {{customer}}: fixing faults and installing updates.",
  Reseller: "{{customer}} may sell {{product}} on behalf of {{company}}.",
  Staff: "{{customer}} will work for {{company}} on the duties agreed with their manager.",
}
/** Plain words to start from. The page tells the user to have them checked by a lawyer. */
export const starterBody = (type: string) => `1. The parties
This agreement is between {{company}} and {{customer}}.

2. What it is for
${PURPOSE[type] ?? PURPOSE.Service}

3. How long it runs
It starts on {{start}} and ends on {{end}}. {{renewal}}

4. Payment
The value of this agreement is {{value}}.

5. Ending it early
Either side may end it by telling the other in writing {{notice}} days before.

6. Contact
{{contact}}, {{phone}}, {{email}}`
