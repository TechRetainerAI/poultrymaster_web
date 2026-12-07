/**
 * Which companies the regional-settings behaviour (migration 587) applies to.
 *
 * Generic only, by the user's rule (7 Dec): the new money formatting and the
 * company-day date ranges must not change anything for Poultry, Water, Hotel,
 * Restaurant or Livestock. Widen this one function to roll it out further.
 */
export function isGenericCompanyActive(): boolean {
  if (typeof window === "undefined") return false
  try { return (localStorage.getItem("farmType") || "").toLowerCase() === "generic" } catch { return false }
}
