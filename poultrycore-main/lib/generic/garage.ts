// Auto repair garage (migration 616): words, colours and small rules the garage pages share.
// The real rules live in the database; these only decide what the screens show.

import type { JobStatus, LineType, GarageJobCard, GarageLine } from "@/lib/api/generic-garage"

/** The stages in workshop order, as the job board shows them. */
export const STAGES: { value: JobStatus; label: string; short: string; tone: string; hint: string }[] = [
  { value: "CheckedIn",        label: "Checked in",          short: "Checked in", tone: "bg-slate-100 text-slate-700",    hint: "Vehicle received, complaint written" },
  { value: "Diagnosing",       label: "Inspection & estimate", short: "Inspection", tone: "bg-sky-100 text-sky-800",      hint: "Finding the fault, pricing the work" },
  { value: "AwaitingApproval", label: "Waiting for approval", short: "Approval",  tone: "bg-amber-100 text-amber-800",    hint: "Estimate sent, customer to say yes" },
  { value: "InRepair",         label: "In repair",           short: "In repair",  tone: "bg-indigo-100 text-indigo-800",  hint: "Work going on" },
  { value: "WaitingParts",     label: "Waiting for parts",   short: "Parts",      tone: "bg-orange-100 text-orange-800",  hint: "Paused until a part arrives" },
  { value: "QualityCheck",     label: "Quality check",       short: "Checking",   tone: "bg-violet-100 text-violet-800",  hint: "Test drive / final check" },
  { value: "Ready",            label: "Ready for pickup",    short: "Ready",      tone: "bg-emerald-100 text-emerald-800", hint: "Bill, take payment, release" },
  { value: "Delivered",        label: "Delivered",           short: "Delivered",  tone: "bg-green-600 text-white",        hint: "Vehicle released" },
  { value: "Cancelled",        label: "Cancelled",           short: "Cancelled",  tone: "bg-rose-100 text-rose-700",      hint: "Job stopped" },
]

export const OPEN_STAGES = STAGES.filter((s) => s.value !== "Delivered" && s.value !== "Cancelled")

export const stageOf = (s: JobStatus) => STAGES.find((x) => x.value === s) ?? STAGES[0]

export const LINE_TYPES: { value: LineType; label: string; hint: string }[] = [
  { value: "Labour",    label: "Service / labour",      hint: "Your workmanship: a service package from your list, a fixed price, or hours × rate, with the mechanic who does it." },
  { value: "Part",      label: "Part from stock",       hint: "A part you sell from your own stock. It is held for this job now and leaves stock when the job is billed." },
  { value: "OwnerPart", label: "Customer's own part",   hint: "The customer bought the part themselves (e.g. a battery) and you only fit it. It is written on the job card so everyone knows it is theirs, but it is not charged and your stock does not change. Charge the fitting as a labour line." },
  { value: "Outside",   label: "Outside work",          hint: "Work you send to another shop (sprayer, vulcanizer, auto electrician…). Enter what they charge you (owed to them as an expense when you bill) and what you charge the customer; the difference is your profit." },
]

export const FUEL_LEVELS = ["Empty", "1/4", "1/2", "3/4", "Full"]
export const FUEL_TYPES = ["Petrol", "Diesel", "Gas (LPG)", "Hybrid", "Electric"]
export const PAY_METHODS = ["Cash", "Mobile Money", "Bank transfer", "Card", "Cheque"]

/** "Toyota Corolla 2012" or the plate when nothing else is known. */
export function vehicleTitle(v: { make?: string | null; model?: string | null; year?: number | null; plateNumber?: string }) {
  const t = [v.make, v.model, v.year].filter(Boolean).join(" ")
  return t || v.plateNumber || "Vehicle"
}

/** Whole days between two YYYY-MM-DD dates (or a timestamp) and today. */
export function daysSince(date: string | null | undefined, today: string): number {
  if (!date) return 0
  const a = Date.parse(date.slice(0, 10) + "T00:00:00Z")
  const b = Date.parse(today + "T00:00:00Z")
  return Math.max(0, Math.round((b - a) / 86_400_000))
}

/** A card is late when its promised date has passed and the vehicle is still in the workshop. */
export const isLate = (j: Pick<GarageJobCard, "promisedDate" | "status">, today: string) =>
  !!j.promisedDate && j.promisedDate.slice(0, 10) < today && j.status !== "Delivered" && j.status !== "Cancelled"

export const num = (s: string) => (s.trim() === "" ? null : Number(s))

/**
 * Where a job may move next. The same rules as the database (fngenericgarage_nextstatuses, 616), so the board can
 * show where a card may be dropped; the server still checks every move. Delivered is not here: a vehicle leaves
 * through Deliver on the job card (bill + payment first).
 */
export function nextStages(status: JobStatus, requireApproval: boolean, billed: boolean): JobStatus[] {
  switch (status) {
    case "CheckedIn": return requireApproval ? ["Diagnosing", "AwaitingApproval", "Cancelled"] : ["Diagnosing", "AwaitingApproval", "InRepair", "Cancelled"]
    case "Diagnosing": return requireApproval ? ["AwaitingApproval", "Cancelled"] : ["AwaitingApproval", "InRepair", "Cancelled"]
    case "AwaitingApproval": return ["InRepair", "Diagnosing", "Cancelled"]
    case "InRepair": return ["WaitingParts", "QualityCheck", "Cancelled"]
    case "WaitingParts": return ["InRepair", "Cancelled"]
    case "QualityCheck": return ["Ready", "InRepair", "Cancelled"]
    case "Ready": return billed ? [] : ["InRepair", "Cancelled"]
    default: return []
  }
}

// ---------------------------------------------------------------------------------------------
// The job card, one stage at a time (user, 10 Dec). Eight steps the user sees; they sit on the
// server's stages (616) with no database change: "Inspection" and "Estimate" are both the server's
// Diagnosing (Estimate = the findings are written), "In repair" covers Waiting for parts.
// ---------------------------------------------------------------------------------------------
export type JobStep = "CheckedIn" | "Inspection" | "Estimate" | "Approval" | "Repair" | "QualityCheck" | "Ready" | "Completed"

export const JOB_STEPS: { value: JobStep; label: string; guide: string }[] = [
  { value: "CheckedIn",    label: "Checked in",       guide: "The vehicle is in and its details are written. Next, the mechanic inspects it." },
  { value: "Inspection",   label: "Inspection",       guide: "The mechanic inspects the vehicle. Write what is wrong and why, then save the findings." },
  { value: "Estimate",     label: "Estimate",         guide: "Add the work (services, labour) and the parts needed in the list below. The total is worked out for you. When the list is complete, give the estimate to the customer." },
  { value: "Approval",     label: "Approval",         guide: "The customer has the estimate (printed or by phone). Take a deposit if you ask for one (Money box), then record their answer." },
  { value: "Repair",       label: "In repair",        guide: "Do the work and tick each task as it is finished. Missing a part? Put the job on “Waiting for parts”." },
  { value: "QualityCheck", label: "Quality check",    guide: "Check the work before the customer comes: tick every check, then mark the vehicle ready." },
  { value: "Ready",        label: "Ready & pay",      guide: "In the Money box: bill the job, take the payment, then deliver the vehicle." },
  { value: "Completed",    label: "Completed",        guide: "The vehicle has left. Everything is in its service history." },
]

/** Which of the eight steps a job is at (null = cancelled). */
export function jobStepOf(status: JobStatus, diagnosis: string | null | undefined): JobStep | null {
  switch (status) {
    case "CheckedIn": return "CheckedIn"
    case "Diagnosing": return diagnosis?.trim() ? "Estimate" : "Inspection"
    case "AwaitingApproval": return "Approval"
    case "InRepair": case "WaitingParts": return "Repair"
    case "QualityCheck": return "QualityCheck"
    case "Ready": return "Ready"
    case "Delivered": return "Completed"
    default: return null
  }
}

/** The quality checks ticked before a vehicle is marked ready; the ticked list goes into the job's history. */
export const QC_CHECKS = [
  "Test drive / test run done",
  "The customer's complaint is fixed (checked again)",
  "No warning lights, leaks or strange noises",
  "Old parts, tools and rags removed; everything tightened",
  "Vehicle clean (seats, steering, handles)",
]

/** Work still to tick in repair: labour and outside-work lines not yet marked done. */
export function tasksLeft(lines: Pick<GarageLine, "lineType" | "done">[]): number {
  return lines.filter((l) => (l.lineType === "Labour" || l.lineType === "Outside") && !l.done).length
}
