"use client"

import { useEffect, useRef } from "react"
import { periodToRange } from "@/lib/date-ranges"
import { companyChosenPeriod } from "@/lib/reports/report-period-defaults"

/**
 * Apply the company's default period (migration 687, Company Setup → Default
 * period) to a date filter that STARTS EMPTY, i.e. a page whose built-in start
 * is "show everything". Runs once, when the filter first appears, and only when
 * both dates are still empty and the company chose a period for this kind of
 * page. Clearing the filters afterwards is respected (not re-applied).
 *
 * Used inside ListFilters and DateRangeFilter, so every list page with a Period
 * filter follows the company's choice without per-page code.
 */
export function useCompanyPeriodDefault(
  from: string | undefined,
  to: string | undefined,
  apply: ((from: string, to: string) => void) | undefined,
) {
  const done = useRef(false)
  useEffect(() => {
    if (done.current) return
    done.current = true
    if (!apply || from || to) return
    const p = companyChosenPeriod()
    if (!p) return
    const r = periodToRange(p)
    if (r) apply(r.from, r.to)
    // Mount only: a later clear must stay cleared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
