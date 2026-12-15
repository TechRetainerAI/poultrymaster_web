/**
 * Which companies the regional-settings behaviour applies to.
 *
 * Generic since migration 587 (7 Dec); Hotel and Restaurant since migration 615
 * (9 Dec, user: "the same thing that we did for the generic"). Poultry, Water
 * and Livestock format money and dates exactly as before: every shared helper
 * (lib/currency fmtMoney, lib/date-ranges, PDF / CSV exports) asks
 * `isRegionalCompanyActive()`, which is false for them.
 */

export type RegionalKind = "generic" | "hotel" | "restaurant"

function activeFarmType(): string {
  if (typeof window === "undefined") return ""
  try { return (localStorage.getItem("farmType") || "").toLowerCase() } catch { return "" }
}

/** Generic only: Generic-specific screens and labels (Business Office tiles, etc.). */
export function isGenericCompanyActive(): boolean {
  return activeFarmType() === "generic"
}

/** The active company's regional-settings kind, or null for Poultry / Water / Livestock. */
export function activeRegionalKind(): RegionalKind | null {
  const t = activeFarmType()
  return t === "generic" || t === "hotel" || t === "restaurant" ? t : null
}

/** True for every company type that has the Money & time settings (Generic, Hotel, Restaurant). */
export function isRegionalCompanyActive(): boolean {
  return activeRegionalKind() !== null
}
