// Login alert settings (Business Office → Access Management → Security) and
// the public confirmation link. Migration 631. The server decides who may read
// or change these; the page only hides controls it knows will be refused.
import { farmApiUrl, getAuthHeaders, loginApiUrl } from "@/lib/api/config"

export interface LoginAlertRecipient {
  id: number
  email: string
  addedAt: string
  addedBy: string | null
  verifiedAt: string | null
  pending: boolean
}

export interface LoginAlertSettings {
  enabled: boolean
  notifyOwner: boolean
  includeIp: boolean
  ownerEmail: string | null
  ownerEmailConfirmed: boolean
  updatedAt: string | null
  updatedBy: string | null
  recordingSince: string | null
  /** Decided by the server: owner, or Manage Login Alerts. */
  canManage: boolean
  recipients: LoginAlertRecipient[]
}

export interface LoginAlertResult {
  success: boolean
  message?: string
}

function lower<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => lower(v)) as T
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k.charAt(0).toLowerCase() + k.slice(1)] = lower(v)
    return out as T
  }
  return value as T
}

/** No company open (Business Office): the owner's own organisation. */
const q = (farmId: string | null) => (farmId ? `farmId=${encodeURIComponent(farmId)}` : "")

async function readMessage(res: Response): Promise<string> {
  try {
    const body = lower<Record<string, unknown>>(await res.json())
    if (typeof body.message === "string" && body.message) return body.message
  } catch { /* not JSON */ }
  if (res.status === 403) return "Only the owner or someone with Manage Login Alerts can do this."
  return `Request failed (${res.status}).`
}

/** Throws with a readable message when the settings cannot be read (never pretends they are empty). */
export async function getLoginAlertSettings(farmId: string | null): Promise<LoginAlertSettings> {
  const res = await fetch(farmApiUrl(`LoginAlerts?${q(farmId)}`), { headers: getAuthHeaders() })
  if (!res.ok) throw new Error(await readMessage(res))
  return lower<LoginAlertSettings>(await res.json())
}

async function send(path: string, method: "PUT" | "POST" | "DELETE", body?: unknown): Promise<LoginAlertResult> {
  try {
    const res = await fetch(farmApiUrl(path), {
      method,
      headers: getAuthHeaders(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return res.ok ? { success: true } : { success: false, message: await readMessage(res) }
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : "Network error." }
  }
}

export const saveLoginAlertSettings = (farmId: string | null, s: { enabled: boolean; notifyOwner: boolean; includeIp: boolean }) =>
  send(`LoginAlerts?${q(farmId)}`, "PUT", s)

export const addLoginAlertRecipient = (farmId: string | null, email: string) =>
  send(`LoginAlerts/recipients?${q(farmId)}`, "POST", { email })

export const removeLoginAlertRecipient = (farmId: string | null, id: number) =>
  send(`LoginAlerts/recipients/${id}?${q(farmId)}`, "DELETE")

export const resendLoginAlertConfirmation = (farmId: string | null, id: number) =>
  send(`LoginAlerts/recipients/${id}/resend?${q(farmId)}`, "POST")

/** The link in the confirmation email. No sign-in needed: the token is the proof. */
export async function confirmLoginAlertRecipient(token: string): Promise<{ ok: boolean; result: string; message: string; organization?: string }> {
  try {
    const res = await fetch(loginApiUrl("Authentication/login-alerts/confirm"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
    const body = lower<Record<string, unknown>>(await res.json().catch(() => ({})))
    return {
      ok: res.ok,
      result: typeof body.result === "string" ? body.result : res.ok ? "ok" : "invalid",
      message: typeof body.message === "string" ? body.message : res.ok ? "Confirmed." : "This link is not valid.",
      organization: typeof body.organization === "string" ? body.organization : undefined,
    }
  } catch {
    return { ok: false, result: "error", message: "Could not reach VisibilityCore. Check your connection and try again." }
  }
}
