// Lead or customer (user, 28 Dec): a LEAD is somebody you offer software you have already built. A CUSTOMER said
// yes: a lead who bought, or somebody who came to you, agreed the terms, and whose software you are working on.
// Where a customer stands is worked out from the records each time; nothing is stored.

export type JourneyStep = "agree" | "work" | "use"
interface Records {
  agreements: { agreementId: number; number: string; stage: string }[]
  onboardings: { onboardingId: number; stage: string }[]
  quotes: { quoteId: number; number: string; stage: string }[]
  leads: { stage: string }[]
  products: { name?: string; status: string; boughtOn?: string | null }[]
  projects: { projectId: number; name: string; status: string }[]
}
export interface Journey {
  agreed: boolean; working: boolean; using: boolean
  /** What to do next. Null when they use the software. */
  next: JourneyStep | null
  /** Why "agreed" is ticked, or what they still have to answer. */
  note: string
  link: string | null
}

/** Finished or stopped projects are not work that is going on. */
const RUNNING = ["Planned", "Active", "OnHold"]
export const isRunningProject = (p: { status: string }) => RUNNING.includes(p.status)

export function customerJourney(r: Records): Journey {
  const signed = r.agreements.find((a) => a.stage === "Signed" || a.stage === "Active"), accepted = r.quotes.find((q) => q.stage === "Accepted")
  const won = r.leads.some((l) => l.stage === "Won"), bought = r.products.find((p) => p.boughtOn && p.status !== "Stopped")
  const using = r.products.some((p) => p.status === "Active") || r.onboardings.some((o) => o.stage === "Live" || o.stage === "Finished")
  const boarding = r.onboardings.find((o) => o.stage === "InProgress"), project = r.projects.find(isRunningProject)
  const agreed = !!signed || !!accepted || won || !!bought
  const working = !!boarding || !!project
  const next = using ? null : !agreed ? "agree" : !working ? "work" : "use"
  const open = r.agreements.find((a) => a.stage === "Draft" || a.stage === "Sent"), asked = r.quotes.find((q) => q.stage === "Draft" || q.stage === "Sent")
  if (next === "agree") {
    if (open) return { agreed, working, using, next, note: `${open.number} is ${open.stage === "Sent" ? "sent, not signed yet" : "a draft"}.`, link: `/generic-software/agreements/${open.agreementId}` }
    if (asked) return { agreed, working, using, next, note: `Quote ${asked.number} is ${asked.stage === "Sent" ? "sent, not accepted yet" : "a draft"}.`, link: `/generic-software/quotes/${asked.quoteId}` }
    return { agreed, working, using, next, note: "Nothing is agreed on paper yet.", link: null }
  }
  if (next === "use") return boarding ? { agreed, working, using, next, note: "The onboarding is running.", link: `/generic-software/onboarding/${boarding.onboardingId}` }
    : { agreed, working, using, next, note: `You are building ${project!.name}.`, link: `/generic-projects/${project!.projectId}` }
  return { agreed, working, using, next, note: signed ? `${signed.number} is signed.` : accepted ? `They accepted quote ${accepted.number}.` : bought?.name ? `They bought ${bought.name}.` : won ? "They bought it: the lead was won." : "", link: null }
}
