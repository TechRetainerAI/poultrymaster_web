import { DEFAULT_FARM_API_HOST } from "@/lib/api/default-api-hosts"

function farmBaseUrl(): string {
  const raw = (process.env.FARM_API_URL || process.env.NEXT_PUBLIC_API_BASE_URL || DEFAULT_FARM_API_HOST)
    .trim()
    .replace(/\/+$/, "")
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw
  if (raw.includes("localhost")) return `http://${raw}`
  return `https://${raw}`
}

export type FarmMemberCheck =
  | { ok: true }
  | { ok: false; status: 401 | 403 | 503; message: string }

/**
 * Checks that `authorization` is a valid sign-in token AND that its user is an
 * owner or active member of `farmId` who is not read-only there (it guards
 * writes: the receipt upload).
 *
 * The web app does not hold the JWT key, so it asks the Farm API
 * (GET /api/Iam/my-membership), which verifies the token and applies the same
 * membership rule as its IAM filter. Fails closed: if the Farm API cannot be
 * reached or answers oddly, the caller is refused.
 */
export async function verifyFarmMember(authorization: string, farmId: string): Promise<FarmMemberCheck> {
  const url = `${farmBaseUrl()}/api/Iam/my-membership?farmId=${encodeURIComponent(farmId)}`

  let res: Response
  try {
    res = await fetch(url, {
      method: "GET",
      headers: { Authorization: authorization, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    return { ok: false, status: 503, message: "Could not check your sign-in. Please try again." }
  }

  if (res.status === 401) {
    return { ok: false, status: 401, message: "Your sign-in has expired. Please sign in again." }
  }
  if (!res.ok) {
    return { ok: false, status: 503, message: "Could not check your sign-in. Please try again." }
  }

  const data = (await res.json().catch(() => null)) as { status?: string | null; readOnly?: boolean | null } | null
  // 734_Enock: a read-only employee may look but not file anything.
  if (data?.status === "active" && data.readOnly === true) {
    return { ok: false, status: 403, message: "You have read-only access in this company. Ask your administrator if you need to make changes." }
  }
  if (data?.status === "owner" || data?.status === "active") return { ok: true }

  return { ok: false, status: 403, message: "You do not have access to this company." }
}
