import { NextRequest, NextResponse } from "next/server"

// Same-origin FX rates for the billing page's "≈ local currency" display.
//
// The billing charges are computed and settled in their own currency (USD on
// the Stripe market); this route exists only so the page can ALSO show an
// estimate in the owner's local currency. It is display-only — it never changes
// what is charged.
//
// Rates come from open.er-api.com: free, no API key, and it covers GHS, NGN,
// KES and the rest (ECB-only providers such as Frankfurter do not). Only
// currency CODES are ever sent to the provider — never any user or account data,
// per our privacy rule. The response is cached for a day (revalidate), so a
// burst of billing-page loads costs at most one upstream call per day per
// region. Any failure returns { ok: false } with HTTP 200 so the client simply
// falls back to showing the base amount, never an error.

export const revalidate = 86400 // 1 day, in seconds

const PROVIDER = "https://open.er-api.com/v6/latest/USD"

export async function GET(request: NextRequest) {
  const from = (request.nextUrl.searchParams.get("from") || "USD").toUpperCase()
  const to = (request.nextUrl.searchParams.get("to") || "").toUpperCase()

  try {
    const res = await fetch(PROVIDER, { next: { revalidate: 86400 } })
    if (!res.ok) {
      return NextResponse.json({ ok: false, message: `Rates unavailable (${res.status})` })
    }
    const data = await res.json()
    const rates = data?.rates as Record<string, number> | undefined
    if (!rates || data?.result !== "success") {
      return NextResponse.json({ ok: false, message: "Rates unavailable" })
    }
    const asOf: string | null = data?.time_last_update_utc || null

    // The provider quotes everything against USD. Convert any from→to pair
    // through USD: rate(from→to) = rate(USD→to) / rate(USD→from).
    const fromRate = from === "USD" ? 1 : rates[from]
    if (!to) {
      return NextResponse.json({ ok: true, base: from, asOf, rates })
    }
    const toRate = to === "USD" ? 1 : rates[to]
    if (!fromRate || !toRate) {
      return NextResponse.json({ ok: false, message: `No rate for ${from}/${to}` })
    }
    const rate = toRate / fromRate
    return NextResponse.json({ ok: true, from, to, rate, asOf })
  } catch (e) {
    return NextResponse.json({ ok: false, message: e instanceof Error ? e.message : "Rates unavailable" })
  }
}
