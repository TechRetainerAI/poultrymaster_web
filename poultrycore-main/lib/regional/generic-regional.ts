"use client"

/**
 * Generic regional settings: the active Generic company's currency, symbol,
 * time zone and first day of week (migration 587), held once for every page.
 *
 * GENERIC ONLY. `isGenericCompanyActive()` gates every behaviour this file adds
 * to shared helpers (lib/currency fmtMoney, lib/date-ranges), so Poultry,
 * Water, Hotel and Restaurant keep formatting and dating exactly as before.
 *
 * On each company switch QueryProvider calls `loadGenericRegional()`. It:
 *   - fetches GET /generic-company/{farmId}/regional-settings,
 *   - drops the answer if the user switched company while it was in flight,
 *   - pushes currency into the shared farm-settings store (fmtMoney reads it),
 *   - caches the zone (companyToday / fmtDateTime read it).
 * Settings are keyed by farm id, so one company's never leak into another's.
 */

import { create } from "zustand"
import { farmApiUrl, getAuthHeaders, getUserContext } from "@/lib/api/config"
import { explainHttpError } from "@/lib/api/http-error"
import { useFarmSettingsStore } from "@/lib/currency"
import { cacheCompanyTimeZone } from "@/lib/utils/company-datetime"
import { activeRegionalKind, isGenericCompanyActive, type RegionalKind } from "./scope"

export interface GenericFinancialActivity {
  category: "records" | "setup" | string
  source: string
  records: number
}

export interface GenericRegionalSettings {
  farmId: string
  currencyCode: string
  currencySymbol: string
  showCurrencySymbol: boolean
  timeZoneId: string
  timeZoneConfirmed: boolean
  /** 0 = Sunday .. 6 = Saturday. */
  firstDayOfWeek: number
  /** Today for the company, yyyy-MM-dd, as the server saw it at load time. */
  businessDate: string
  companyLocalNow: string
  utcOffsetMinutes: number
  currencyLocked: boolean
  hasSetupAmounts: boolean
  activity: GenericFinancialActivity[]
}

export interface GenericRegionalSaveInput {
  currencyCode: string
  currencySymbol: string
  showCurrencySymbol: boolean
  timeZoneId: string
  firstDayOfWeek: number
  note?: string
}

export interface GenericRegionalHistoryItem {
  id: number
  changeKind: string
  oldValue: string | null
  newValue: string | null
  note: string | null
  changedBy: string | null
  changedAtUtc: string
}

export { isGenericCompanyActive }
export type { RegionalKind }

// Generic: api/generic-company/{farmId}/regional-settings (587).
// Hotel / Restaurant: api/{hotel|restaurant}/setup/regional-settings?farmId= (615).
// Same body and answer for all three.
const path = (farmId: string, kind: RegionalKind = "generic", sub = "", query = "") => {
  const id = encodeURIComponent(farmId)
  if (kind === "generic") return `/generic-company/${id}/regional-settings${sub}${query ? `?${query}` : ""}`
  return `/${kind}/setup/regional-settings${sub}?farmId=${id}${query ? `&${query}` : ""}`
}

async function readError(res: Response, method: string, p: string): Promise<string> {
  const t = await res.text().catch(() => "")
  try {
    const j = JSON.parse(t)
    if (j && typeof j.message === "string") return j.message
  } catch { /* plain text */ }
  return explainHttpError(method, p, res.status, t)
}

export async function fetchGenericRegional(farmId: string, kind: RegionalKind = "generic"): Promise<GenericRegionalSettings> {
  const p = path(farmId, kind)
  const res = await fetch(farmApiUrl(p), { headers: getAuthHeaders(), credentials: "include" })
  if (!res.ok) throw new Error(await readError(res, "GET", p))
  return (await res.json()) as GenericRegionalSettings
}

export async function saveGenericRegional(farmId: string, input: GenericRegionalSaveInput, kind: RegionalKind = "generic"): Promise<GenericRegionalSettings> {
  const p = path(farmId, kind)
  const res = await fetch(farmApiUrl(p), {
    method: "PUT",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(input),
  })
  if (!res.ok) throw new Error(await readError(res, "PUT", p))
  const s = (await res.json()) as GenericRegionalSettings
  useGenericRegionalStore.getState().apply(s)
  return s
}

export async function fetchGenericRegionalHistory(farmId: string, take = 20, kind: RegionalKind = "generic"): Promise<GenericRegionalHistoryItem[]> {
  const p = path(farmId, kind, "/history", `take=${take}`)
  const res = await fetch(farmApiUrl(p), { headers: getAuthHeaders(), credentials: "include" })
  if (!res.ok) throw new Error(await readError(res, "GET", p))
  return (await res.json()) as GenericRegionalHistoryItem[]
}

interface GenericRegionalState {
  /** Settings of the company they were loaded for (check farmId before use). */
  settings: GenericRegionalSettings | null
  apply: (s: GenericRegionalSettings) => void
}

export const useGenericRegionalStore = create<GenericRegionalState>()((set) => ({
  settings: null,
  apply(s) {
    // A late answer for a company the user has already left is ignored.
    const active = getUserContext().farmId
    if (active && s.farmId && active.toLowerCase() !== s.farmId.toLowerCase()) return
    set({ settings: s })
    useFarmSettingsStore.getState().apply({
      farmId: s.farmId,
      currencyCode: s.currencyCode,
      currencySymbol: s.currencySymbol,
      showCurrencySymbol: s.showCurrencySymbol,
    })
    if (s.farmId && s.timeZoneId) cacheCompanyTimeZone(s.farmId, s.timeZoneId)
  },
}))

/**
 * Load for the active company when it is Generic, Hotel or Restaurant; a no-op
 * for Poultry, Water and Livestock (they keep /Water/farm-settings).
 */
export async function loadGenericRegional(): Promise<void> {
  const { farmId } = getUserContext()
  const kind = activeRegionalKind()
  if (!farmId || !kind) return
  try {
    const s = await fetchGenericRegional(farmId, kind)
    useGenericRegionalStore.getState().apply(s)
  } catch {
    // Keep the farm-settings defaults; pages still render.
  }
}

/** The active company's first day of week (Generic, Hotel, Restaurant), Monday when unknown. */
export function genericFirstDayOfWeek(): number {
  const s = useGenericRegionalStore.getState().settings
  const { farmId } = getUserContext()
  if (s && farmId && s.farmId.toLowerCase() === farmId.toLowerCase()) return s.firstDayOfWeek
  return 1
}

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const
