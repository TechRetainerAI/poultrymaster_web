// Auto repair garage (migration 616): words, colours and small rules the garage pages share.
// The real rules live in the database; these only decide what the screens show.

import type { JobStatus, LineType, GarageJobCard } from "@/lib/api/generic-garage"

/** The stages in workshop order, as the job board shows them. */
export const STAGES: { value: JobStatus; label: string; short: string; tone: string; hint: string }[] = [
  { value: "CheckedIn",        label: "Checked in",          short: "Checked in", tone: "bg-slate-100 text-slate-700",    hint: "Vehicle received, complaint written" },
  { value: "Diagnosing",       label: "Diagnosing",          short: "Diagnosing", tone: "bg-sky-100 text-sky-800",        hint: "Mechanic finding the fault" },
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

/** The button words for moving a job on (Delivered has its own Deliver step). */
export const MOVE_WORDS: Partial<Record<JobStatus, string>> = {
  Diagnosing: "Start diagnosis",
  AwaitingApproval: "Send estimate for approval",
  InRepair: "Start repair",
  WaitingParts: "Waiting for parts",
  QualityCheck: "Send to quality check",
  Ready: "Mark ready for pickup",
  Cancelled: "Cancel job",
}

export const LINE_TYPES: { value: LineType; label: string; hint: string }[] = [
  { value: "Labour",    label: "Service / labour",      hint: "Workmanship: a fixed price or hours × rate" },
  { value: "Part",      label: "Part from stock",       hint: "Held for this job; leaves stock when the job is billed" },
  { value: "OwnerPart", label: "Customer's own part",   hint: "Brought by the customer: recorded, not charged, no stock" },
  { value: "Outside",   label: "Outside work",          hint: "Sprayer, vulcanizer, auto electrician…: their cost and your price" },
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
