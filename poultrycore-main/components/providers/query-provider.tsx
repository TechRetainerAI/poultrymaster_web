'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { usePathname } from 'next/navigation'
import { ReactNode, useEffect, useState } from 'react'
import { useAuthStore } from '@/lib/store/auth-store'
import { useFarmSettingsStore } from '@/lib/currency'
import { getCompanyReportDefaults, getCompanyTimeContext } from '@/lib/api/company-time'
import { cacheReportDefaults, setRenderedPath } from '@/lib/reports/report-period-defaults'
import { cacheCompanyTimeZone } from '@/lib/utils/company-datetime'
import { cacheCompanyLogo } from '@/lib/company/logo'
import { fetchCompanyLogo } from '@/lib/api/company-logo'
import { loadGenericRegional } from '@/lib/regional/generic-regional'

/**
 * Tells the report-period defaults which route is rendering. Must stay BEFORE
 * the page in the tree: pages read it while they render for the first time.
 */
function ReportRouteTracker() {
  setRenderedPath(usePathname())
  return null
}

interface QueryProviderProps {
  children: ReactNode
}

export function QueryProvider({ children }: QueryProviderProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // With SSR, we usually want to set some default staleTime
            // above 0 to avoid refetching immediately on the client
            staleTime: 60 * 1000, // 1 minute
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  )

  // Currency settings live on the Farms row. Load them once per active farm
  // so every page that calls fmtMoney() sees the right symbol/code without
  // needing its own fetch. The load is a no-op when no farm is active or the
  // settings for the current farm are already in the persisted store.
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const loadSettings = useFarmSettingsStore((s) => s.load)
  useEffect(() => {
    if (activeFarmId) void loadSettings(false)
  }, [activeFarmId, loadSettings])

  // The company's timezone, cached for the same reason and in the same shape as
  // the currency above: every table calls fmtDateTime() to render a date and
  // time, and that is a plain function -- it also runs inside CSV and PDF export
  // helpers, where a React hook cannot be used. Warming the cache here once per
  // active farm means no page needs its own fetch.
  //
  // Until this lands the formatters fall back to UTC, which is what the values
  // are stored in and is also the correct zone for 83 of the 84 companies on
  // this database -- so a slow or failed load degrades quietly rather than
  // showing the wrong time.
  useEffect(() => {
    if (!activeFarmId) return
    let cancelled = false
    getCompanyTimeContext()
      .then((c) => {
        if (!cancelled) cacheCompanyTimeZone(activeFarmId, c.timeZoneId)
      })
      .catch(() => {
        /* keep the UTC fallback */
      })
    return () => {
      cancelled = true
    }
  }, [activeFarmId])

  // The company logo (migration 743), for receipts and invoices. Cached like the zone:
  // the print helpers are plain functions. If it fails, papers print without a logo.
  useEffect(() => {
    if (!activeFarmId) return
    fetchCompanyLogo(activeFarmId)
      .then((logo) => cacheCompanyLogo(activeFarmId, logo))
      .catch(() => {})
  }, [activeFarmId])

  // The period this company's reports open on (migration 690). Cached for the
  // same reason as the zone: defaultReportRange() runs inside useState
  // initialisers and cannot wait. Until it lands the built-in defaults apply
  // (Year to Date for summary reports), and a failed load keeps the last answer.
  useEffect(() => {
    if (!activeFarmId) return
    let cancelled = false
    getCompanyReportDefaults()
      .then((d) => {
        if (!cancelled) cacheReportDefaults(activeFarmId, d as any)
      })
      .catch(() => {
        /* keep the cached or built-in defaults */
      })
    return () => {
      cancelled = true
    }
  }, [activeFarmId])

  // Generic companies (migration 587): currency, symbol, zone and first day of
  // week in one call, applied only if the user is still on that company when it
  // answers. It overwrites the persisted currency above with the fresh value, so
  // a corrected symbol (GHC -> GH₵) shows without a manual refresh. A no-op for
  // every other company type.
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  useEffect(() => {
    // Hotel and Restaurant too since migration 615 (same settings, own endpoint).
    if (activeFarmId && (activeFarmType === 'Generic' || activeFarmType === 'Hotel' || activeFarmType === 'Restaurant')) void loadGenericRegional()
  }, [activeFarmId, activeFarmType])

  return (
    <QueryClientProvider client={queryClient}>
      <ReportRouteTracker />
      {children}
    </QueryClientProvider>
  )
}
