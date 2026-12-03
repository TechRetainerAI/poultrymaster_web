"use client"

// Flock Health & Medicine Report (Reports → Feed, Birds & Health). Moved out of
// Medications & Vaccinations so that page stays a daily workspace and the
// reports sit with the farm's other reports. Read-only: every figure comes from
// recorded purchases, administrations, flock records, write-offs and the
// vaccination schedule.
//
// URL: ?section=cost|vaccination|withdrawal|unallocated|timeline  &flockId=N

import { Suspense, useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { HeartPulse, Loader2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { useLogout } from "@/hooks/use-logout"
import { useBusinessDate } from "@/hooks/use-business-date"
import {
  listVaccinationHistory, listVaccinationPlan, listWithdrawalStatus,
  type VaccinationHistoryRow, type VaccinationPlanRow, type WithdrawalRow,
} from "@/lib/api/medications"
import { ReportsTab, type ReportSection } from "@/components/medications/reports-tab"

const SECTIONS: ReportSection[] = ["cost", "vaccination", "withdrawal", "unallocated", "timeline"]
const daysBefore = (d: string, n: number) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10) }

function HealthReportPage() {
  const logout = useLogout()
  const params = useSearchParams()
  const { businessDate } = useBusinessDate()
  const flockId = Number(params.get("flockId")) || null
  const sectionParam = params.get("section") as ReportSection | null
  const section: ReportSection | undefined = flockId ? "timeline" : sectionParam && SECTIONS.includes(sectionParam) ? sectionParam : undefined

  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [plan, setPlan] = useState<VaccinationPlanRow[]>([])
  const [history, setHistory] = useState<VaccinationHistoryRow[]>([])
  const [withdrawal, setWithdrawal] = useState<WithdrawalRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!businessDate || from) return
    setFrom(daysBefore(businessDate, 90)); setTo(businessDate)
  }, [businessDate, from])

  const load = useCallback(async () => {
    setError(null)
    try {
      const [p, h, w] = await Promise.all([listVaccinationPlan(), listVaccinationHistory(), listWithdrawalStatus()])
      setPlan(p); setHistory(h); setWithdrawal(w)
    } catch (e: any) {
      setError(e?.message ?? "Could not load the report.")
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { load() }, [load])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardHeader />
        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4 pb-6 sm:p-6">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-100"><HeartPulse className="h-5 w-5 text-violet-700" /></div>
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Flock Health & Medicine Report</h1>
                  <p className="text-sm text-slate-600">Medicine cost by batch and flock, vaccination record, withdrawal restrictions, write-offs and each flock&apos;s health timeline.</p>
                </div>
              </div>
              <Button asChild variant="outline"><Link href="/poultry-medications">Medications & Vaccinations</Link></Button>
            </div>

            {error && (
              <div className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {error}<Button size="sm" variant="outline" onClick={() => { setLoading(true); load() }}>Try again</Button>
              </div>
            )}

            {loading || !from ? (
              <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
            ) : (
              <ReportsTab from={from} to={to} onRange={(a, b) => { setFrom(a); setTo(b) }} today={businessDate}
                plan={plan} history={history} withdrawal={withdrawal}
                initialSection={section} initialFlockId={flockId} />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <HealthReportPage />
    </Suspense>
  )
}
