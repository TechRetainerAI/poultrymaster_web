// The company logo (migration 743). Kept as a small PNG/JPEG data URL, so a
// printed paper carries the picture itself and never waits for a download.

import { farmApiUrl, getAuthHeaders } from "./config"
import { explainHttpError } from "@/lib/api/http-error"
import { forceReauth } from "./session-expiry"

async function call(method: "GET" | "PUT" | "DELETE", farmId: string, imageUrl?: string): Promise<string | null> {
  const path = `/CompanyLogo?farmId=${encodeURIComponent(farmId)}`
  const res = await fetch(farmApiUrl(path), {
    method,
    headers: { ...getAuthHeaders(), ...(imageUrl ? { "Content-Type": "application/json" } : {}) },
    ...(imageUrl ? { body: JSON.stringify({ imageUrl }) } : {}),
  })
  if (!res.ok) {
    if (res.status === 401) forceReauth()
    throw new Error(explainHttpError(method, path, res.status, await res.text().catch(() => "")))
  }
  return ((await res.json()) as { imageUrl?: string | null }).imageUrl ?? null
}

/** The company's logo, or null when it has none. */
export const fetchCompanyLogo = (farmId: string) => call("GET", farmId)
/** Add or replace the logo. Owners and admins only (the API refuses staff). */
export const saveCompanyLogo = (farmId: string, imageUrl: string) => call("PUT", farmId, imageUrl)
export const deleteCompanyLogo = (farmId: string) => call("DELETE", farmId)
