// Employee termination, suspension, reactivation, rehire, sign-out everywhere
// and admin-assisted access recovery (migrations 636-638).
//
// Employment lives in the Farm API (/Iam/employees/*); recovery codes in the
// Login API (/Admin/employees/{id}/recovery-code), because that is where the
// password and the step-up check live. Every rule is enforced on the server:
// these wrappers only carry the request and the plain-words answer back.

import { farmApiUrl, loginApiUrl, getAuthHeaders } from "@/lib/api/config"

export type EmploymentStatus = "active" | "suspended" | "terminated"

export interface EmployeeStatusRow {
  userId: string
  farmId: string
  farmName: string
  status: EmploymentStatus
  /** A termination or suspension booked for later. */
  accessEndsAt: string | null
  accessEndStatus: "suspended" | "terminated" | null
  suspendedUntil: string | null
  statusReason: string | null
  statusChangedAt: string | null
  lastLoginAt: string | null
}

export interface EmploymentPeriod {
  id: number
  farmId: string
  farmName: string
  startedOn: string
  endedOn: string | null
  endsAt: string | null
  endReason: string | null
  endNotes: string | null
  accessRevokedAt: string | null
  endRecordedAt: string | null
}

export interface OutstandingItem {
  kind: string
  itemCount: number
  balance: number
}

export interface SecurityEvent {
  occurredAt: string
  entity: string
  operation: string
  detail: string | null
  outcome: string | null
  farmId: string | null
  farmName: string | null
  actorName: string | null
}

export interface EmployeeAccount {
  periods: EmploymentPeriod[]
  outstanding: OutstandingItem[]
  history: SecurityEvent[]
  historyVisible: boolean
}

export interface EmploymentChange {
  status: string
  accessEndsAt: string | null
  suspendedUntil: string | null
  sessionsEnded: boolean
  grantsCleared: number
}

export type Result<T> = { ok: true; data: T } | { ok: false; message: string; code?: string; status?: number }

function lower<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => lower(v)) as T
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k.charAt(0).toLowerCase() + k.slice(1)] = lower(v)
    }
    return out as T
  }
  return value as T
}

async function call<T>(url: string, method: "GET" | "POST", body?: unknown): Promise<Result<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: getAuthHeaders(),
      cache: "no-store",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await res.text()
    let payload: unknown = null
    if (text.trim()) {
      try { payload = lower(JSON.parse(text)) } catch { /* not JSON */ }
    }
    if (res.ok) return { ok: true, data: payload as T }
    const p = (payload ?? {}) as { message?: string; code?: string }
    const message =
      p.message ||
      (res.status === 403 ? "You do not have permission to do this."
        : res.status === 429 ? "Too many attempts. Please wait a few minutes and try again."
        : res.status === 503 ? "This feature needs a database update. Please contact support."
        : `Request failed (${res.status}).`)
    return { ok: false, message, code: p.code, status: res.status }
  } catch {
    return { ok: false, message: "We couldn't reach VisibilityCore. Check your connection and try again." }
  }
}

const emp = (userId: string, action: string) => farmApiUrl(`Iam/employees/${encodeURIComponent(userId)}/${action}`)

export function getEmployeeStatuses() {
  return call<EmployeeStatusRow[]>(farmApiUrl("Iam/employees/statuses"), "GET")
}

export function getEmployeeAccount(userId: string, farmId: string | null) {
  const q = farmId ? `?farmId=${encodeURIComponent(farmId)}` : ""
  return call<EmployeeAccount>(emp(userId, "account") + q, "GET")
}

export function suspendEmployee(userId: string, input: { farmId: string; startsAt?: string | null; until?: string | null; reason?: string | null }) {
  return call<EmploymentChange>(emp(userId, "suspend"), "POST", input)
}

export function reactivateEmployee(userId: string, input: { farmId: string; reason?: string | null }) {
  return call<EmploymentChange>(emp(userId, "reactivate"), "POST", input)
}

export type TerminationReason = "resignation" | "end_of_contract" | "dismissal" | "retirement" | "other"

export const TERMINATION_REASONS: { value: TerminationReason; label: string }[] = [
  { value: "resignation", label: "Resignation" },
  { value: "end_of_contract", label: "End of contract" },
  { value: "dismissal", label: "Dismissal" },
  { value: "retirement", label: "Retirement" },
  { value: "other", label: "Other" },
]

export function terminateEmployee(userId: string, input: {
  farmId: string
  effectiveAt: string
  revokeAccessNow: boolean
  reason: TerminationReason
  notes?: string | null
}) {
  return call<EmploymentChange>(emp(userId, "terminate"), "POST", input)
}

export function rehireEmployee(userId: string, input: { farmId: string; startedOn?: string | null; notes?: string | null }) {
  return call<EmploymentChange>(emp(userId, "rehire"), "POST", input)
}

export function revokeEmployeeSessions(userId: string, farmId: string) {
  return call<{ message: string }>(emp(userId, "revoke-sessions"), "POST", { farmId })
}

// --- Read-only access (734_Enock) ------------------------------------------
// Per company. While on, the Farm API refuses every change and export by this
// employee at that company; their Staff Page Access ticks still decide what
// they can see and are kept, so switching it off restores them.

export interface ReadOnlyState {
  userId: string
  farmId: string
  farmName: string
  readOnly: boolean
  changedAt: string | null
  changedBy: string | null
  reason: string | null
}

export interface ReadOnlyChange {
  farmId: string
  farmName: string | null
  readOnly: boolean | null
  changed: boolean
  /** Set for all companies only: why this company was not changed. */
  error: string | null
}

export function getReadOnlyStates() {
  return call<ReadOnlyState[]>(farmApiUrl("Iam/employees/read-only"), "GET")
}

export function setEmployeeReadOnly(userId: string, input: { farmId: string; readOnly: boolean; reason?: string | null }) {
  return call<ReadOnlyChange>(emp(userId, "read-only"), "POST", { ...input, allCompanies: false })
}

export function setEmployeeReadOnlyAllCompanies(userId: string, input: { readOnly: boolean; reason?: string | null }) {
  return call<ReadOnlyChange[]>(emp(userId, "read-only"), "POST", { ...input, allCompanies: true })
}

// --- Access recovery (Login API) -------------------------------------------

export interface RecoveryCode {
  /** Shown once, never stored by the browser. */
  code: string
  expiresAt: string
  username: string
}

export function getRecoveryEligibility(userId: string) {
  return call<{ allowed: boolean; reason: string | null }>(
    loginApiUrl(`/Admin/employees/${encodeURIComponent(userId)}/recovery-eligibility`),
    "GET",
  )
}

/** The admin's own password is checked first (step-up). */
export function issueRecoveryCode(userId: string, currentPassword: string, farmId: string | null) {
  return call<RecoveryCode>(
    loginApiUrl(`/Admin/employees/${encodeURIComponent(userId)}/recovery-code`),
    "POST",
    { currentPassword, farmId },
  )
}

/** Public: the employee redeems the code and chooses a new password. */
export async function recoverAccess(input: { username: string; code: string; newPassword: string; confirmPassword: string }): Promise<Result<{ message: string }>> {
  try {
    const res = await fetch(loginApiUrl("/Authentication/recover-access"), {
      method: "POST",
      headers: { "Content-Type": "application/json", accept: "application/json" },
      cache: "no-store",
      body: JSON.stringify(input),
    })
    const payload = lower<{ message?: string; code?: string; errors?: string[] }>(await res.json().catch(() => ({})))
    if (res.ok) return { ok: true, data: { message: payload.message || "Your password has been changed." } }
    const message =
      (payload.errors && payload.errors.length ? payload.errors.join(" ") : payload.message) ||
      (res.status === 429 ? "Too many attempts. Please wait a few minutes and try again." : "That didn't work. Check the details and try again.")
    return { ok: false, message, code: payload.code, status: res.status }
  } catch {
    return { ok: false, message: "We couldn't reach VisibilityCore. Check your connection and try again." }
  }
}

// --- Display helpers ---------------------------------------------------------

export const STATUS_LABEL: Record<EmploymentStatus, string> = {
  active: "Active",
  suspended: "Suspended",
  terminated: "Terminated",
}

export const STATUS_BADGE: Record<EmploymentStatus, string> = {
  active: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  suspended: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
  terminated: "bg-slate-100 text-slate-600 ring-1 ring-slate-300",
}

export function reasonLabel(r: string | null | undefined): string {
  return TERMINATION_REASONS.find((x) => x.value === r)?.label ?? (r ? r.replace(/_/g, " ") : "")
}
