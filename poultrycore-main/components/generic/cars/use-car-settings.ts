"use client"

// The dealership's settings (migration 554), loaded once per company and shared by every car page.
// `reloadCarSettings()` after saving so the other pages pick the new values up.

import { useEffect, useState } from "react"
import { getCarSettings, type CarSettings } from "@/lib/api/generic-cars"
import { getUserContext } from "@/lib/api/config"

export const DEFAULT_CAR_SETTINGS: CarSettings = {
  saved: false, dealsIn: ["BrandNew", "ForeignUsed", "GhanaUsed"],
  acquisitions: ["Import", "Distributor", "LocalPurchase", "TradeIn", "Consignment"],
  importCurrency: "USD", registrationBy: "Dealer", instalmentCount: 6, minDepositPct: 0,
  commissionPct: null, slowDays: 90, warrantyText: null, agreementTerms: null,
}

let cache: { farmId: string | null; value: Promise<CarSettings> } | null = null
const listeners = new Set<(s: CarSettings) => void>()

/** Phase 4: the menu is built without waiting for the server, so it reads which dealership pages this
 *  company uses from this small cache (written every time the settings load). Nothing else reads it. */
export const CAR_USES_KEY = "vc_car_uses"
export function rememberCarUses(farmId: string | null, s: CarSettings) {
  if (typeof window === "undefined" || !farmId) return
  try {
    window.localStorage.setItem(`${CAR_USES_KEY}:${farmId}`, JSON.stringify({
      enabled: s.enabled !== false,
      import: s.importTracking !== false || s.acquisitions.includes("Import"),
      reservations: s.allowReservations !== false,
      consignment: s.acquisitions.includes("Consignment"),
    }))
  } catch { /* private mode: the menu shows every page */ }
}

function load(force = false): Promise<CarSettings> {
  const farmId = getUserContext().farmId ?? null
  if (force || !cache || cache.farmId !== farmId) {
    cache = { farmId, value: getCarSettings().then((s) => { rememberCarUses(farmId, s); return s }).catch(() => DEFAULT_CAR_SETTINGS) }
  }
  return cache.value
}

export function reloadCarSettings() {
  load(true).then((s) => listeners.forEach((l) => l(s)))
}

/** null while loading. */
export function useCarSettings(): CarSettings | null {
  const [s, setS] = useState<CarSettings | null>(null)
  useEffect(() => {
    let live = true
    load().then((v) => { if (live) setS(v) })
    const l = (v: CarSettings) => setS(v)
    listeners.add(l)
    return () => { live = false; listeners.delete(l) }
  }, [])
  return s
}
