// Browser side of sign-in sessions (migrations 636-638).
//
// One module for everything that used to be done four different ways:
// renewing the access token, telling the server the person is active,
// signing out, keeping tabs in step, and noticing that a session has ended.
//
// What crosses tabs (BroadcastChannel, or the storage event where that is
// missing) is only ever an event name and a reason: never a token.

import {
  classifyAuthResponse,
  DEFAULT_POLICY,
  isApiRequest,
  isAuthEndpoint,
  mayRetryAfterRefresh,
  safeReturnTo,
  type IdlePolicy,
} from "./session-core"

export const LAST_ACTIVITY_KEY = "vc_last_activity"
export const LAST_REPORT_KEY = "vc_last_activity_report"
export const POLICY_KEY = "vc_session_policy"
export const RETURN_TO_KEY = "vc_return_to"
const EVENT_KEY = "vc_session_event"

/** Window events the SessionProvider listens for. */
export const SESSION_ENDED_EVENT = "vc:session-ended"
export const ACCESS_CHANGED_EVENT = "vc:access-changed"
export const SIGNED_IN_EVENT = "vc:signed-in"

/** Header the Login API reads to give browser sessions the idle limit. */
export const CLIENT_HEADER = { "X-VC-Client": "web" } as const

/** Every key a signed-in browser holds. Signing out clears all of them. */
const AUTH_KEYS = [
  "auth_token", "refresh_token", "username", "userName", "userId",
  "farmId", "farmName", "farmType", "isStaff", "isSubscriber", "isAdmin",
  "roles", "auth-storage", "featurePermissions", "myOrgCode", "businessOfficeName",
  LAST_ACTIVITY_KEY, LAST_REPORT_KEY, POLICY_KEY,
]

const isBrowser = () => typeof window !== "undefined"

// ---------------------------------------------------------------------------
// Cross-tab messages
// ---------------------------------------------------------------------------

type TabMessage =
  | { type: "ended"; reason: string }
  | { type: "active"; at: number }
  | { type: "signed-in" }

let channel: BroadcastChannel | null = null
function getChannel(): BroadcastChannel | null {
  if (!isBrowser() || typeof BroadcastChannel === "undefined") return null
  if (!channel) channel = new BroadcastChannel("vc-session")
  return channel
}

function broadcast(msg: TabMessage) {
  if (!isBrowser()) return
  const ch = getChannel()
  if (ch) {
    ch.postMessage(msg)
    return
  }
  // Fallback: a storage write reaches every other tab of this site.
  try {
    localStorage.setItem(EVENT_KEY, JSON.stringify({ ...msg, n: Math.random() }))
    localStorage.removeItem(EVENT_KEY)
  } catch { /* storage full or blocked: other tabs still find out on their next request */ }
}

/** Listen for messages from other tabs. Returns an unsubscribe function. */
export function onTabMessage(handler: (msg: TabMessage) => void): () => void {
  if (!isBrowser()) return () => {}
  const ch = getChannel()
  const onChannel = (e: MessageEvent) => handler(e.data as TabMessage)
  const onStorage = (e: StorageEvent) => {
    if (e.key === EVENT_KEY && e.newValue) {
      try { handler(JSON.parse(e.newValue)) } catch { /* ignore */ }
    }
  }
  ch?.addEventListener("message", onChannel)
  window.addEventListener("storage", onStorage)
  return () => {
    ch?.removeEventListener("message", onChannel)
    window.removeEventListener("storage", onStorage)
  }
}

// ---------------------------------------------------------------------------
// Session state helpers
// ---------------------------------------------------------------------------

export function hasToken(): boolean {
  return isBrowser() && !!localStorage.getItem("auth_token")
}

export function readPolicy(): IdlePolicy {
  if (!isBrowser()) return DEFAULT_POLICY
  try {
    const p = JSON.parse(localStorage.getItem(POLICY_KEY) || "null")
    if (p && typeof p.idleMinutes === "number" && typeof p.warningSeconds === "number") return p
  } catch { /* fall through */ }
  return DEFAULT_POLICY
}

export function savePolicy(idleMinutes: unknown, warningSeconds: unknown) {
  if (!isBrowser()) return
  const idle = typeof idleMinutes === "number" && idleMinutes >= 0 ? idleMinutes : DEFAULT_POLICY.idleMinutes
  const warn = typeof warningSeconds === "number" && warningSeconds > 0 ? warningSeconds : DEFAULT_POLICY.warningSeconds
  // A web session always has an idle limit; 0 only comes from an old token.
  localStorage.setItem(POLICY_KEY, JSON.stringify({ idleMinutes: idle > 0 ? idle : DEFAULT_POLICY.idleMinutes, warningSeconds: warn }))
}

export function readLastActivity(): number {
  if (!isBrowser()) return Date.now()
  const v = Number(localStorage.getItem(LAST_ACTIVITY_KEY))
  return Number.isFinite(v) && v > 0 ? v : 0
}

export function markActivity(at = Date.now()) {
  if (!isBrowser()) return
  localStorage.setItem(LAST_ACTIVITY_KEY, String(at))
}

/** After a successful sign-in: fresh idle clock, and other tabs may stop showing "expired". */
export function onSignedIn(loginResponse: { sessionIdleMinutes?: unknown; sessionWarningSeconds?: unknown } | null | undefined) {
  if (!isBrowser()) return
  savePolicy(loginResponse?.sessionIdleMinutes, loginResponse?.sessionWarningSeconds)
  markActivity()
  localStorage.setItem(LAST_REPORT_KEY, String(Date.now()))
  ended = false
  broadcast({ type: "signed-in" })
  window.dispatchEvent(new Event(SIGNED_IN_EVENT))
}

// ---------------------------------------------------------------------------
// Token renewal: one at a time across every tab
// ---------------------------------------------------------------------------

export type RefreshResult = { ok: true } | { ok: false; reason: string }

let refreshInFlight: Promise<RefreshResult> | null = null

/**
 * Swap the refresh token for new tokens. Never counts as activity.
 *
 * Tabs share one token pair, and the server rotates the refresh token on every
 * use, so two tabs renewing at once would knock each other out. A Web Lock
 * makes them take turns; a tab that waited finds the pair already renewed by
 * the other and uses it.
 */
export function refreshTokens(): Promise<RefreshResult> {
  if (!isBrowser()) return Promise.resolve({ ok: false, reason: "revoked" })
  if (refreshInFlight) return refreshInFlight
  const before = localStorage.getItem("auth_token")

  const run = async (): Promise<RefreshResult> => {
    const access = localStorage.getItem("auth_token") || ""
    const refresh = localStorage.getItem("refresh_token") || ""
    if (!refresh) return { ok: false, reason: "revoked" }
    if (access && before && access !== before) return { ok: true }   // another tab renewed while we waited

    let res: Response
    try {
      res = await rawFetch("/api/proxy/Authentication/Refresh-Token", {
        method: "POST",
        headers: { "Content-Type": "application/json", accept: "application/json", ...CLIENT_HEADER },
        body: JSON.stringify({ accessToken: { token: access }, refreshToken: { token: refresh } }),
      })
    } catch {
      // Offline: not proof the session ended. Let the caller keep its 401.
      return { ok: false, reason: "network" }
    }
    const json = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, reason: typeof json?.reason === "string" ? json.reason : "revoked" }
    }
    const r = json?.response ?? json
    const newAccess = r?.accessToken?.token ?? r?.AccessToken?.Token
    const newRefresh = r?.refreshToken?.token ?? r?.RefreshToken?.Token
    if (!newAccess) return { ok: false, reason: "revoked" }
    storeTokens(newAccess, newRefresh)
    if (typeof r?.sessionIdleMinutes === "number" && r.sessionIdleMinutes > 0) savePolicy(r.sessionIdleMinutes, r.sessionWarningSeconds)
    return { ok: true }
  }

  type Locks = { request: (name: string, cb: () => Promise<RefreshResult>) => Promise<RefreshResult> }
  const locks = (navigator as unknown as { locks?: Locks }).locks
  const p: Promise<RefreshResult> = (locks ? locks.request("vc-session-refresh", run) : run()).finally(() => {
    refreshInFlight = null
  })
  refreshInFlight = p
  return p
}

/** Store a new token pair (sign-in, renewal, company switch) and tell the axios client. */
export function storeTokens(access: string, refresh?: string | null) {
  localStorage.setItem("auth_token", access)
  if (refresh) localStorage.setItem("refresh_token", refresh)
  import("@/lib/api/client").then(({ apiClient }) => apiClient.setToken(access)).catch(() => {})
}

// ---------------------------------------------------------------------------
// Activity and session checks against the server
// ---------------------------------------------------------------------------

export type ServerSession =
  | { ok: true; legacy: boolean; idleMinutes: number; warningSeconds: number }
  | { ok: false; reason: string; network?: boolean }

async function sessionCall(method: "GET" | "POST", path: string): Promise<ServerSession> {
  const token = localStorage.getItem("auth_token")
  if (!token) return { ok: false, reason: "revoked" }
  try {
    // Through window.fetch on purpose: an expired token is renewed and retried there.
    const res = await window.fetch(`/api/proxy/Authentication/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, accept: "application/json" },
    })
    const json = await res.json().catch(() => null)
    if (res.ok) {
      if (typeof json?.idleMinutes === "number") savePolicy(json.idleMinutes, json.warningSeconds)
      return { ok: true, legacy: !!json?.legacy, idleMinutes: json?.idleMinutes ?? 0, warningSeconds: json?.warningSeconds ?? 120 }
    }
    if (res.status === 401) return { ok: false, reason: typeof json?.reason === "string" ? json.reason : "revoked" }
    return { ok: false, reason: "network", network: true }
  } catch {
    return { ok: false, reason: "network", network: true }
  }
}

/** The person did something: move the server's idle clock. */
export async function reportActivity(): Promise<ServerSession> {
  localStorage.setItem(LAST_REPORT_KEY, String(Date.now()))
  return sessionCall("POST", "session/activity")
}

/** Where the session stands, without counting as activity. */
export function checkSession(): Promise<ServerSession> {
  return sessionCall("GET", "session")
}

/** "Stay signed in": only succeeds if the server agrees the session is still alive. */
export async function staySignedIn(): Promise<ServerSession> {
  const result = await reportActivity()
  if (result.ok) {
    markActivity()
    broadcast({ type: "active", at: Date.now() })
  }
  return result
}

// ---------------------------------------------------------------------------
// Ending a session
// ---------------------------------------------------------------------------

let ended = false

/** Show the "session ended" notice in this tab (and, by default, the others). */
export function notifySessionEnded(reason: string, message?: string, opts: { broadcast?: boolean } = {}) {
  if (!isBrowser() || ended) return
  ended = true
  rememberReturnTo()
  if (opts.broadcast !== false) broadcast({ type: "ended", reason })
  window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason, message } }))
  // A page with no SessionProvider (none today) would otherwise sit there: go to sign-in.
  if (!(window as Window & { __vcSessionProvider?: boolean }).__vcSessionProvider) {
    window.location.href = loginUrl(reason)
  }
}

export function isSessionEnded() {
  return ended
}

/** This person can no longer use the company the page is about. */
export function notifyAccessChanged(detail: { status?: string; farmId?: string; message?: string }) {
  if (!isBrowser()) return
  window.dispatchEvent(new CustomEvent(ACCESS_CHANGED_EVENT, { detail }))
}

/** Remove every sign-in key from this browser. */
export function clearAuthStorage() {
  if (!isBrowser()) return
  for (const k of AUTH_KEYS) {
    try { localStorage.removeItem(k) } catch { /* ignore */ }
  }
}

export interface ReturnTo {
  path: string
  userId: string | null
  farmId: string | null
}

/**
 * Remember where the person was (page and company), so signing in again lands
 * them back there. Only the place: never a token, never form contents. Kept in
 * this tab's sessionStorage, which ends with the tab.
 */
export function rememberReturnTo() {
  if (!isBrowser()) return
  const path = safeReturnTo(window.location.pathname + window.location.search)
  if (!path) return
  const entry: ReturnTo = { path, userId: localStorage.getItem("userId"), farmId: localStorage.getItem("farmId") }
  sessionStorage.setItem(RETURN_TO_KEY, JSON.stringify(entry))
}

/** The remembered place, once, if it belongs to the person who just signed in. */
export function takeReturnTo(userId: string | null): ReturnTo | null {
  if (!isBrowser()) return null
  const raw = sessionStorage.getItem(RETURN_TO_KEY)
  sessionStorage.removeItem(RETURN_TO_KEY)
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as ReturnTo
    const path = safeReturnTo(v?.path)
    if (!path) return null
    // Someone else signing in on this browser does not inherit the last person's page.
    if (v.userId && userId && v.userId !== userId) return null
    return { path, userId: v.userId ?? null, farmId: v.farmId ?? null }
  } catch {
    return null
  }
}

export function loginUrl(reason?: string) {
  return reason && reason !== "logout" ? `/login?expired=1&reason=${encodeURIComponent(reason)}` : "/login"
}

/**
 * Sign out: end the session on the server, clear this browser, tell the other
 * tabs. The server call carries the refresh token in the body so it works even
 * after the access token has expired, and uses keepalive so it survives the
 * page navigating away.
 */
export async function signOut(opts: { reason?: "logout" | "idle"; redirect?: boolean } = {}) {
  if (!isBrowser()) return
  const reason = opts.reason ?? "logout"
  // Timed out: come back here after signing in. Chose to leave: start fresh.
  if (reason === "idle") rememberReturnTo()
  else sessionStorage.removeItem(RETURN_TO_KEY)
  const access = localStorage.getItem("auth_token")
  const refresh = localStorage.getItem("refresh_token")
  if (access || refresh) {
    try {
      await rawFetch("/api/proxy/Authentication/logout", {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          ...(access ? { Authorization: `Bearer ${access}` } : {}),
        },
        body: JSON.stringify({ reason, refreshToken: refresh ?? undefined }),
      })
    } catch { /* the local sign-out below still happens */ }
  }
  clearAuthStorage()
  ended = reason === "idle"
  broadcast({ type: "ended", reason })
  if (opts.redirect !== false) window.location.href = "/login"
}

// ---------------------------------------------------------------------------
// Central handling of 401 / 403 for every fetch to our API
// ---------------------------------------------------------------------------

let rawFetchImpl: typeof fetch | null = null
function rawFetch(input: RequestInfo | URL, init?: RequestInit) {
  return (rawFetchImpl ?? window.fetch)(input, init)
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input
  if (input instanceof URL) return input.href
  return input.url
}

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET") ?? "GET").toUpperCase()
}

/** Same request with the renewed token, if it had one. */
function withFreshToken(input: RequestInfo | URL, init?: RequestInit): [RequestInfo | URL, RequestInit | undefined] {
  const token = localStorage.getItem("auth_token")
  const source = init?.headers ?? (input instanceof Request ? input.headers : undefined)
  const headers = new Headers(source)
  if (token && headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`)
  if (input instanceof Request) return [new Request(input, { headers }), init ? { ...init, headers } : undefined]
  return [input, { ...(init ?? {}), headers }]
}

/**
 * Wrap window.fetch once per tab. For our own API:
 *  - 401 token_expired: renew the token and send the request again (nothing
 *    ran on the server, so a sale cannot be recorded twice).
 *  - other 401s: renew and resend reads only; writes are handed back to the
 *    page untouched, never replayed.
 *  - 401 session_ended, or a renewal that fails: the "session ended" notice.
 *  - 403 company_access_ended: the "your access has changed" notice.
 *  - any other 403 is left to the page ("not allowed"): it never signs out.
 */
export function installSessionFetch() {
  if (!isBrowser()) return
  const w = window as Window & { __vcSessionFetch?: boolean }
  if (w.__vcSessionFetch) return
  w.__vcSessionFetch = true
  const original = window.fetch.bind(window)
  rawFetchImpl = original

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input)
    if (!isApiRequest(url) || isAuthEndpoint(url)) return original(input, init)

    const spare = input instanceof Request ? input.clone() : input
    const res = await original(input, init)
    if (res.status !== 401 && res.status !== 403) return res

    const body = await res.clone().json().catch(() => null)
    const failure = classifyAuthResponse(res.status, body)

    if (failure?.kind === "company_access_ended") {
      notifyAccessChanged({ status: failure.status, farmId: failure.farmId, message: failure.message })
      return res
    }
    if (res.status !== 401 || !hasToken() || ended) return res

    if (failure?.kind === "session_ended") {
      notifySessionEnded(failure.reason, failure.message)
      return res
    }

    const renewed = await refreshTokens()
    if (!renewed.ok) {
      if (renewed.reason !== "network") notifySessionEnded(renewed.reason)
      return res
    }
    if (!mayRetryAfterRefresh(failure, methodOf(input, init))) return res
    const [again, againInit] = withFreshToken(spare, init)
    return original(again, againInit)
  }
}
