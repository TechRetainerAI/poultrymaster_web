// Session rules shared by the browser code and its tests (migrations 636-638).
//
// Pure functions only: no window, no localStorage, no timers. Everything that
// decides "is this person still signed in, should we warn them, may we retry
// this request" lives here so it can be tested without a browser.

/** What a 401/403 from either API means for the session. */
export type AuthFailure =
  | { kind: "token_expired" }
  | { kind: "session_ended"; reason: string; message?: string }
  | { kind: "authentication_required" }
  | { kind: "company_access_ended"; status?: string; farmId?: string; message?: string }
  | { kind: "forbidden" }
  | { kind: "unknown_401" }

/**
 * Classify an authentication or permission failure.
 *
 * 401 is about the sign-in (expired token, ended session); 403 is about what a
 * signed-in person may do. A 403 never ends the session: only
 * company_access_ended gets special handling (the "access has changed"
 * notice); any other 403 is an ordinary "not allowed".
 */
export function classifyAuthResponse(status: number, body: unknown): AuthFailure | null {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const code = typeof b.code === "string" ? b.code : undefined
  const message = typeof b.message === "string" ? b.message : undefined
  if (status === 401) {
    if (code === "token_expired") return { kind: "token_expired" }
    if (code === "session_ended") {
      return { kind: "session_ended", reason: typeof b.reason === "string" ? b.reason : "revoked", message }
    }
    if (code === "authentication_required") return { kind: "authentication_required" }
    return { kind: "unknown_401" }
  }
  if (status === 403) {
    if (code === "company_access_ended") {
      return {
        kind: "company_access_ended",
        status: typeof b.status === "string" ? b.status : undefined,
        farmId: typeof b.farmId === "string" ? b.farmId : undefined,
        message,
      }
    }
    return { kind: "forbidden" }
  }
  return null
}

/**
 * May a request that failed with this 401 be sent again after a token renewal?
 *
 * token_expired is decided before the endpoint runs, so nothing happened and a
 * resend cannot duplicate a sale. Any other 401 on a write might have come
 * from inside the endpoint, so only reads are resent. A financial write is
 * never replayed on a guess.
 */
export function mayRetryAfterRefresh(failure: AuthFailure | null, method: string): boolean {
  if (!failure) return false
  if (failure.kind === "session_ended" || failure.kind === "company_access_ended" || failure.kind === "forbidden") return false
  if (failure.kind === "token_expired") return true
  const m = method.toUpperCase()
  return m === "GET" || m === "HEAD"
}

export interface IdlePolicy {
  /** 0 = no idle limit. */
  idleMinutes: number
  warningSeconds: number
}

export const DEFAULT_POLICY: IdlePolicy = { idleMinutes: 30, warningSeconds: 120 }

export type IdlePhase = "disabled" | "active" | "warning" | "expired"

/**
 * Where the person stands, from the last deliberate activity (any tab) and the
 * real clock. Computed from timestamps, never from a running countdown, so a
 * laptop that slept for two hours is "expired" the moment it wakes.
 */
export function idlePhase(now: number, lastActivity: number, policy: IdlePolicy): { phase: IdlePhase; msLeft: number } {
  if (!policy.idleMinutes || policy.idleMinutes <= 0) return { phase: "disabled", msLeft: Infinity }
  const deadline = lastActivity + policy.idleMinutes * 60_000
  const msLeft = deadline - now
  if (msLeft <= 0) return { phase: "expired", msLeft: 0 }
  const warnMs = Math.min(policy.warningSeconds * 1000, policy.idleMinutes * 60_000)
  if (msLeft <= warnMs) return { phase: "warning", msLeft }
  return { phase: "active", msLeft }
}

/**
 * Should the browser tell the server about activity now? Only when something
 * happened since the last report, and at most once per interval. The server's
 * clock therefore never runs ahead of the person, and background refreshes
 * (which are not activity) never move it.
 */
export function shouldReportActivity(now: number, lastActivity: number, lastReport: number, minIntervalMs = 60_000): boolean {
  if (lastActivity <= lastReport) return false
  return now - lastReport >= minIntervalMs
}

/** The JWT's expiry in epoch milliseconds, or null. Reads only, never verifies. */
export function jwtExpiryMs(token: string | null | undefined): number | null {
  if (!token) return null
  const part = token.split(".")[1]
  if (!part) return null
  try {
    const json = decodeBase64Url(part)
    const exp = JSON.parse(json)?.exp
    return typeof exp === "number" ? exp * 1000 : null
  } catch {
    return null
  }
}

/** Does this token carry a server session (migration 637)? */
export function jwtHasSession(token: string | null | undefined): boolean {
  if (!token) return false
  const part = token.split(".")[1]
  if (!part) return false
  try {
    return typeof JSON.parse(decodeBase64Url(part))?.vcsid === "string"
  } catch {
    return false
  }
}

function decodeBase64Url(part: string): string {
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")
  if (typeof atob === "function") {
    const bin = atob(b64)
    try {
      return decodeURIComponent(Array.from(bin, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""))
    } catch {
      return bin
    }
  }
  return Buffer.from(b64, "base64").toString("utf8")
}

/** Renew a little before expiry, never sooner than 5 s from now. */
export function refreshDelayMs(expiryMs: number | null, now: number, leadMs = 60_000): number | null {
  if (expiryMs == null) return null
  return Math.max(5_000, expiryMs - leadMs - now)
}

/** Requests to our own API through the same-origin proxy. */
export function isApiRequest(url: string): boolean {
  return url.includes("/api/proxy/")
}

/** Sign-in plumbing must never trigger its own interception (no loops). */
export function isAuthEndpoint(url: string): boolean {
  return /\/Authentication\/(login|login-2FA|Refresh-Token|logout|recover-access|login-alerts\/confirm|ForgotPassword|ResetPassword|ConfirmEmail|org|org-code-available)(\b|\?|$)/i.test(url)
}

/** A same-site path to go back to after signing in again, or null. */
export function safeReturnTo(path: string | null | undefined): string | null {
  if (!path || typeof path !== "string") return null
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return null
  if (/^\/(login|login-2fa|recover-access|confirm-login-alerts|forgot-password|reset-password|register)\b/i.test(path)) return null
  return path.length > 500 ? null : path
}

/** Plain words for why someone was signed out. */
export function sessionEndedText(reason: string | null | undefined): { title: string; body: string } {
  switch (reason) {
    case "idle":
      return {
        title: "Your Session Has Expired",
        body: "You were signed out because VisibilityCore was not used for a while. Please sign in again to continue.",
      }
    case "no_access":
      return {
        title: "Your Access Has Ended",
        body: "Your access to VisibilityCore has been suspended or ended. Please contact your company administrator if you believe this is an error.",
      }
    case "password":
      return {
        title: "Your Password Was Changed",
        body: "Your password was changed, so every device was signed out. Please sign in with your new password.",
      }
    case "logout":
      return { title: "You Signed Out", body: "You signed out in another tab. Please sign in again to continue." }
    default:
      return {
        title: "Your Session Has Expired",
        body: "Your login session has ended. Please sign in again to continue using VisibilityCore.",
      }
  }
}

/** mm:ss for the countdown. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, "0")}`
}

/**
 * What a screen reader should hear, or null to stay quiet. Announces the
 * start, each whole minute, 30 s and 10 s, not every second.
 */
export function countdownAnnouncement(prevMs: number, nowMs: number): string | null {
  const prev = Math.ceil(prevMs / 1000)
  const cur = Math.ceil(nowMs / 1000)
  if (cur >= prev) return null
  for (const mark of [120, 60, 30, 10]) {
    if (prev > mark && cur <= mark) {
      return mark >= 60
        ? `You will be signed out in ${mark / 60} minute${mark === 60 ? "" : "s"} unless you choose to stay signed in.`
        : `You will be signed out in ${mark} seconds.`
    }
  }
  return null
}
