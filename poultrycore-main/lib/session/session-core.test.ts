import { describe, expect, it } from "vitest"
import {
  classifyAuthResponse,
  countdownAnnouncement,
  formatCountdown,
  idlePhase,
  isAuthEndpoint,
  jwtExpiryMs,
  jwtHasSession,
  mayRetryAfterRefresh,
  refreshDelayMs,
  safeReturnTo,
  sessionEndedText,
  shouldReportActivity,
} from "./session-core"

const MIN = 60_000
const policy = { idleMinutes: 30, warningSeconds: 120 }

function jwt(payload: object) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url")
  return `${b64({ alg: "HS256" })}.${b64(payload)}.sig`
}

describe("idle timing (scenarios 1-4, 12)", () => {
  const t0 = 1_000_000_000_000

  it("is active until 28 minutes", () => {
    expect(idlePhase(t0 + 27 * MIN, t0, policy).phase).toBe("active")
  })

  it("warns from 28 minutes with a 2-minute countdown", () => {
    const r = idlePhase(t0 + 28 * MIN, t0, policy)
    expect(r.phase).toBe("warning")
    expect(r.msLeft).toBe(2 * MIN)
  })

  it("expires at 30 minutes", () => {
    expect(idlePhase(t0 + 30 * MIN, t0, policy).phase).toBe("expired")
  })

  it("is expired straight after a long sleep, without counting down", () => {
    expect(idlePhase(t0 + 3 * 60 * MIN, t0, policy).phase).toBe("expired")
  })

  it("restarts from fresh activity", () => {
    expect(idlePhase(t0 + 29 * MIN, t0 + 20 * MIN, policy).phase).toBe("active")
  })

  it("never warns longer than the whole idle limit", () => {
    const r = idlePhase(t0, t0, { idleMinutes: 1, warningSeconds: 120 })
    expect(r.phase).toBe("warning")
  })

  it("has no limit when the policy says 0", () => {
    expect(idlePhase(t0 + 999 * MIN, t0, { idleMinutes: 0, warningSeconds: 120 }).phase).toBe("disabled")
  })
})

describe("activity reports (scenario 6: background calls never extend)", () => {
  it("does not report without new activity", () => {
    expect(shouldReportActivity(10 * MIN, 1 * MIN, 2 * MIN)).toBe(false)
  })
  it("reports new activity at most once a minute", () => {
    expect(shouldReportActivity(2 * MIN + 30_000, 2 * MIN + 10_000, 2 * MIN)).toBe(false)
    expect(shouldReportActivity(3 * MIN, 2 * MIN + 10_000, 2 * MIN)).toBe(true)
  })
})

describe("401 / 403 classification (scenarios 7-9)", () => {
  it("separates an expired token from an ended session", () => {
    expect(classifyAuthResponse(401, { code: "token_expired" })).toEqual({ kind: "token_expired" })
    expect(classifyAuthResponse(401, { code: "session_ended", reason: "idle" })).toMatchObject({ kind: "session_ended", reason: "idle" })
  })
  it("never treats a 403 as a sign-out", () => {
    expect(classifyAuthResponse(403, { code: "forbidden" })).toEqual({ kind: "forbidden" })
    expect(classifyAuthResponse(403, null)).toEqual({ kind: "forbidden" })
  })
  it("recognises an ended company membership", () => {
    expect(classifyAuthResponse(403, { code: "company_access_ended", status: "terminated", farmId: "f1" }))
      .toMatchObject({ kind: "company_access_ended", status: "terminated", farmId: "f1" })
  })
  it("ignores success", () => {
    expect(classifyAuthResponse(200, {})).toBeNull()
  })
})

describe("no replay of writes (scenario 10)", () => {
  it("resends any request after token_expired (nothing ran)", () => {
    expect(mayRetryAfterRefresh({ kind: "token_expired" }, "POST")).toBe(true)
  })
  it("resends only reads after an unexplained 401", () => {
    expect(mayRetryAfterRefresh({ kind: "unknown_401" }, "GET")).toBe(true)
    expect(mayRetryAfterRefresh({ kind: "unknown_401" }, "POST")).toBe(false)
    expect(mayRetryAfterRefresh({ kind: "unknown_401" }, "DELETE")).toBe(false)
  })
  it("never resends after the session ended", () => {
    expect(mayRetryAfterRefresh({ kind: "session_ended", reason: "idle" }, "GET")).toBe(false)
    expect(mayRetryAfterRefresh({ kind: "company_access_ended" }, "GET")).toBe(false)
  })
})

describe("tokens", () => {
  it("reads expiry and the session claim", () => {
    const t = jwt({ exp: 2_000_000_000, vcsid: "abc" })
    expect(jwtExpiryMs(t)).toBe(2_000_000_000_000)
    expect(jwtHasSession(t)).toBe(true)
    expect(jwtHasSession(jwt({ exp: 1 }))).toBe(false)
    expect(jwtExpiryMs("garbage")).toBeNull()
  })
  it("renews a minute early, never in under 5 s", () => {
    expect(refreshDelayMs(10 * MIN, 0)).toBe(9 * MIN)
    expect(refreshDelayMs(30_000, 0)).toBe(5_000)
    expect(refreshDelayMs(null, 0)).toBeNull()
  })
})

describe("plumbing", () => {
  it("does not intercept sign-in endpoints", () => {
    expect(isAuthEndpoint("/api/proxy/Authentication/Refresh-Token")).toBe(true)
    expect(isAuthEndpoint("/api/proxy/Authentication/logout")).toBe(true)
    expect(isAuthEndpoint("/api/proxy/Authentication/session/activity")).toBe(false)
    expect(isAuthEndpoint("/api/proxy/Sales")).toBe(false)
  })
  it("only returns to same-site, non-login pages", () => {
    expect(safeReturnTo("/sales?tab=1")).toBe("/sales?tab=1")
    expect(safeReturnTo("//evil.example")).toBeNull()
    expect(safeReturnTo("https://evil.example")).toBeNull()
    expect(safeReturnTo("/login?expired=1")).toBeNull()
    expect(safeReturnTo("/recover-access")).toBeNull()
  })
})

describe("wording", () => {
  it("explains each ending in plain words", () => {
    expect(sessionEndedText("idle").title).toBe("Your Session Has Expired")
    expect(sessionEndedText("no_access").body).toMatch(/suspended or ended/)
    expect(sessionEndedText(undefined).body).toMatch(/sign in again/)
  })
  it("counts down as m:ss", () => {
    expect(formatCountdown(120_000)).toBe("2:00")
    expect(formatCountdown(9_100)).toBe("0:10")
    expect(formatCountdown(-5)).toBe("0:00")
  })
  it("announces only the milestones", () => {
    expect(countdownAnnouncement(Infinity, 119_500)).toMatch(/2 minutes/)
    expect(countdownAnnouncement(61_000, 60_000)).toMatch(/1 minute/)
    expect(countdownAnnouncement(45_000, 44_000)).toBeNull()
    expect(countdownAnnouncement(10_500, 9_800)).toMatch(/10 seconds/)
  })
})
