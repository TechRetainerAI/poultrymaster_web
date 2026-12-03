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

function load(force = false): Promise<CarSettings> {
  const farmId = getUserContext().farmId ?? null
  if (force || !cache || cache.farmId !== farmId) {
    cache = { farmId, value: getCarSettings().catch(() => DEFAULT_CAR_SETTINGS) }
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
