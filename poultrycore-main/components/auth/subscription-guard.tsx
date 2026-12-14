"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { getAccessState } from "@/lib/api/platform-billing"

const PUBLIC_PATH_PREFIXES = ["/login", "/signup", "/forgot-password", "/reset-password", "/recover-access", "/confirm-login-alerts"]

// When the trial has ended and the account must subscribe (full lock, no grace —
// James 2026-12-08), these are the ONLY places they may still go: the pay screen
// itself, legal/help pages, and anything needed to sign out. Every other route
// is sent to the pay screen until they subscribe.
const WHEN_LOCKED_ALLOWED = [
  "/business-office/billing",
  "/terms",
  "/privacy",
  "/help",
  "/support",
  "/profile",
  "/logout",
]

const LOCK_REDIRECT = "/business-office/billing?subscription=required"
const FLAG_KEY = "billingMustSubscribe"
const FLAG_AT_KEY = "billingMustSubscribeAt"
const TTL_MS = 60_000

// Flip to true only as a break-glass to disable the gate everywhere without a
// redeploy of the enforcement logic. The real master switch is the backend
// platformbillingsettings.enforcementenabled — this is a frontend safety valve.
const FORCE_ALLOW_ALL = false

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

// Module-level guard so concurrent route changes don't fire parallel fetches.
let inFlight: Promise<void> | null = null

/** Let other code (e.g. the billing panel after a successful payment) refresh or
 *  clear the cached lock decision so access is restored without a full reload. */
export function setBillingLock(mustSubscribe: boolean): void {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(FLAG_KEY, mustSubscribe ? "true" : "false")
    localStorage.setItem(FLAG_AT_KEY, String(Date.now()))
  } catch {
    /* storage unavailable — ignore */
  }
}

export function SubscriptionGuard() {
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    if (FORCE_ALLOW_ALL) return
    if (typeof window === "undefined" || !pathname) return
    if (matchesPrefix(pathname, PUBLIC_PATH_PREFIXES)) return

    let token: string | null = null
    try {
      token = localStorage.getItem("auth_token")
    } catch {
      return
    }
    if (!token) return

    const enforce = () => {
      // Lock ONLY on a FRESH positive answer from the backend — never on a stale
      // cached flag. So a paid/cleared account is never held behind an old "trial
      // ended" screen, and the lock can't flicker from page to page. One global
      // source of truth: the live access-state, re-confirmed within the TTL.
      const fresh = Date.now() - Number(localStorage.getItem(FLAG_AT_KEY) || 0) < TTL_MS
      if (!fresh || localStorage.getItem(FLAG_KEY) !== "true") return
      if (matchesPrefix(pathname, WHEN_LOCKED_ALLOWED)) return
      router.replace(LOCK_REDIRECT)
    }

    // Act on a fresh cached decision immediately, then refresh if stale.
    enforce()

    const at = Number(localStorage.getItem(FLAG_AT_KEY) || 0)
    if (Date.now() - at < TTL_MS || inFlight) return
    inFlight = getAccessState()
      .then((s) => {
        setBillingLock(!!s.mustSubscribe)
        enforce()
      })
      .catch(() => {
        // Fail OPEN: a status-check failure clears the lock rather than keeping a
        // stale "true" that would trap a paid customer on the pay screen.
        setBillingLock(false)
      })
      .finally(() => {
        inFlight = null
      })
  }, [pathname, router])

  return null
}
