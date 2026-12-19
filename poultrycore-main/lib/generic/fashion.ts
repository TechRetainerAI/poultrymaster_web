// Generic Fashion studio (migration 693): words, colours and small sums the fashion pages
// share. The real rules live in the database; these only decide what the screens show.

import type { FashionCatalog, FashionKind, FashionLineInput, FashionLineType, FashionStage } from "@/lib/api/generic-fashion"

export const STAGES: { value: FashionStage; label: string; tone: string; hint: string }[] = [
  { value: "PendingCut",      label: "Pending cut",       tone: "bg-slate-100 text-slate-700",     hint: "Taken, waiting for the cutter" },
  { value: "Cutting",         label: "Cutting",           tone: "bg-amber-100 text-amber-800",     hint: "Cloth being cut" },
  { value: "Sewing",          label: "Sewing",            tone: "bg-sky-100 text-sky-800",         hint: "On the machine" },
  { value: "ReadyForFitting", label: "Ready for fitting", tone: "bg-violet-100 text-violet-800",   hint: "Call the client to try it on" },
  { value: "Alterations",     label: "Alterations",       tone: "bg-orange-100 text-orange-800",   hint: "Being adjusted after the fitting" },
  { value: "ReadyForPickup",  label: "Ready for pickup",  tone: "bg-emerald-100 text-emerald-800", hint: "Finished, waiting for the client" },
  { value: "Delivered",       label: "Delivered",         tone: "bg-teal-100 text-teal-800",       hint: "Handed over" },
  { value: "Cancelled",       label: "Cancelled",         tone: "bg-rose-100 text-rose-700",       hint: "Not done" },
]

/** The workshop columns of the board (Delivered / Cancelled are listed apart). */
export const BOARD_STAGES = STAGES.slice(0, 6).map((s) => s.value)

export const stageOf = (s: FashionStage) => STAGES.find((x) => x.value === s) ?? STAGES[0]

/** Where an order may move from where it is. Copy of fngenericfashion_nextstages (693): keep the two the same. */
export function nextStages(s: FashionStage): FashionStage[] {
  switch (s) {
    case "PendingCut": return ["Cutting"]
    case "Cutting": return ["PendingCut", "Sewing"]
    case "Sewing": return ["Cutting", "ReadyForFitting", "ReadyForPickup"]
    case "ReadyForFitting": return ["Sewing", "Alterations", "ReadyForPickup"]
    case "Alterations": return ["ReadyForFitting", "ReadyForPickup"]
    case "ReadyForPickup": return ["Alterations"]
    default: return []
  }
}

/** What to do now, shown on the order page. */
export const STAGE_GUIDE: Record<FashionStage, string> = {
  PendingCut: "Give the order to a tailor, then move it to Cutting when the cloth is cut.",
  Cutting: "When the pieces are cut, move it to Sewing.",
  Sewing: "When it is sewn, call the client for a fitting (or straight to Ready for pickup).",
  ReadyForFitting: "After the fitting: Alterations if something must change (write what), else Ready for pickup. Extra yards or trims? Add them here.",
  Alterations: "When the adjustment is done, back to a fitting or Ready for pickup.",
  ReadyForPickup: "Call the client. Take the balance, then Hand over.",
  Delivered: "Handed over. Payments still owed can be taken here.",
  Cancelled: "Cancelled. Any money taken stayed as the client's credit or was paid back.",
}

export const KINDS: { value: FashionKind; label: string; hint: string }[] = [
  { value: "Combo",  label: "Fabric + sewing", hint: "Client picks cloth from the shop and orders an outfit from it" },
  { value: "Sewing", label: "Sewing only",     hint: "Client brings their own cloth" },
  { value: "Fabric", label: "Fabric only",     hint: "Walk-in buys cloth and leaves" },
]

export const FABRIC_KINDS = ["Kente", "Ankara / wax print", "Lace", "Suiting", "Linen", "Batik / tie-dye", "Silk", "Cotton", "Other"]

/** Units a fabric is often sold in, offered when adding one (yards in one). */
export const UNIT_PRESETS: Record<string, { unit: string; yards: number }[]> = {
  "Kente": [{ unit: "Full piece", yards: 12 }, { unit: "Half piece", yards: 6 }, { unit: "Strip", yards: 0.5 }],
  "Ankara / wax print": [{ unit: "Piece", yards: 6 }, { unit: "Half piece", yards: 3 }],
  "Lace": [{ unit: "Piece", yards: 5 }],
}

export const PAY_METHODS = ["Cash", "Mobile Money", "Bank transfer", "Card", "Cheque"]

export const LINE_LABEL: Record<FashionLineType, string> = {
  Fabric: "Fabric", Trim: "Trim / accessory", Sewing: "Sewing", Extra: "Extra work",
}

const n2 = (x: number) => Math.round(x * 100) / 100

/** A quantity as plain text without trailing zeros: 3.500 -> "3.5", 12.000 -> "12". */
export const qty = (x: number) => String(Number(x.toFixed(3)))

/** The price a line will be charged per unit when none is typed. */
export function defaultPrice(l: FashionLineInput, c: FashionCatalog | null): number {
  if (!c) return 0
  if (l.lineType === "Fabric") {
    const f = c.fabrics.find((x) => x.productId === l.productId)
    if (!f) return 0
    const u = f.units.find((x) => x.unit.toLowerCase() === (l.unit ?? "").toLowerCase())
    return u ? u.price : f.pricePerYard
  }
  if (l.lineType === "Trim") return c.trims.find((x) => x.productId === l.productId)?.price ?? 0
  if (l.lineType === "Sewing") return c.styles.find((x) => x.serviceId === l.serviceId)?.price ?? 0
  return 0
}

/** Yards a fabric line takes off the roll. */
export function yardsOf(l: FashionLineInput, c: FashionCatalog | null): number {
  if (l.lineType !== "Fabric" || !c) return 0
  const f = c.fabrics.find((x) => x.productId === l.productId)
  const u = f?.units.find((x) => x.unit.toLowerCase() === (l.unit ?? "").toLowerCase())
  return (u ? u.yards : 1) * (l.quantity || 0)
}

/** The order as the screen previews it (the server's sale is the real figure; tax is added there when switched on). */
export function preview(lines: FashionLineInput[], c: FashionCatalog | null, discount: number) {
  const sub = n2(lines.reduce((s, l) => s + (l.quantity || 0) * (l.unitPrice ?? defaultPrice(l, c)), 0))
  const disc = Math.min(Math.max(discount || 0, 0), sub)
  return { subtotal: sub, discount: disc, total: n2(sub - disc) }
}

/** What an order of this kind still lacks before it can be saved (empty = ready). */
export function missingFor(kind: FashionKind, lines: FashionLineInput[], hasClient: boolean): string | null {
  const has = (t: FashionLineType) => lines.some((l) => l.lineType === t)
  if (kind !== "Fabric" && !hasClient) return "Choose the client."
  if (kind === "Fabric" && !has("Fabric")) return "Add the fabric being cut."
  if (kind === "Fabric" && (has("Sewing") || has("Extra"))) return "A fabric-only order has no sewing."
  if (kind === "Sewing" && has("Fabric")) return "On sewing only the client brings their own cloth."
  if (kind !== "Fabric" && !has("Sewing")) return "Choose the style to sew."
  if (kind === "Combo" && !has("Fabric")) return "Add the fabric from the shop."
  return null
}

/** YYYY-MM-DD plus n days (calendar dates, no time zone shift). */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
