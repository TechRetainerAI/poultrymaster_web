"use client"

// 715: how each product of the company is tracked (Quantity / Batch / Serial), for tills that
// sell from product lists that do not carry the tracking method themselves.
import { useEffect, useState } from "react"
import { getAllProductTracking, type TrackingMethod } from "@/lib/api/generic-inventory-tracking"
import type { SalePick } from "./sale-tracking-picker"
import { pickCount } from "./sale-tracking-picker"

export function useTrackingMethods() {
  const [methods, setMethods] = useState<Record<number, TrackingMethod>>({})
  useEffect(() => {
    let live = true
    getAllProductTracking()
      .then((r) => { if (live) setMethods(Object.fromEntries(r.map((x) => [x.productId, x.method]))) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  return methods
}

/**
 * A line's picks are ready to sell: a serialized line names every item; a batch line either
 * names no batch (picked by expiry / receipt order on approval) or batches adding up to the quantity.
 */
export function tillPickProblem(method: TrackingMethod | undefined, required: number, rows: SalePick[] | null | undefined): string | null {
  if (!method || method === "Quantity") return null
  const n = pickCount(method, rows)
  if (method === "Serial") return n === required ? null : `${n} of ${required} items chosen`
  if (n === 0) return null
  return Math.abs(n - required) < 0.0005 ? null : `the batches chosen add up to ${n}, the line sells ${required}`
}
