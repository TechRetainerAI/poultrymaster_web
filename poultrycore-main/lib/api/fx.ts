// Client for the same-origin FX rate route (app/api/fx/route.ts).
//
// Display-only: used by the billing page to show charges in the owner's local
// currency alongside the charged amount. Every path returns null on failure so
// callers just fall back to the base amount — a missing rate is never an error.

export interface FxRate {
  from: string
  to: string
  /** Multiply an amount in `from` by this to get `to`. */
  rate: number
  /** Human-readable "last updated" string from the provider, or null. */
  asOf: string | null
}

export async function getFxRate(from: string, to: string): Promise<FxRate | null> {
  const a = (from || "").toUpperCase()
  const b = (to || "").toUpperCase()
  if (!a || !b || a === b) return null
  try {
    const res = await fetch(`/api/fx?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`)
    if (!res.ok) return null
    const d = await res.json()
    if (!d?.ok || typeof d.rate !== "number" || !isFinite(d.rate) || d.rate <= 0) return null
    return { from: d.from, to: d.to, rate: d.rate, asOf: d.asOf ?? null }
  } catch {
    return null
  }
}
