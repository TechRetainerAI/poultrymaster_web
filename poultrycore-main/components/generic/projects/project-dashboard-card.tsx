"use client"

/**
 * 611: one project's (or General's) money on the Generic dashboard: revenue,
 * direct and operating cost, profit, what it is owed and owes, and the stock
 * it holds. The same sources as the project pages (fngenericproject_pnl /
 * balances / cost layers). Renders nothing when projects are off.
 */

import { useEffect, useState } from "react"
import { Briefcase, Loader2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useFmt } from "@/lib/currency"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { ProjectPicker } from "./project-picker"
import { getProjectDashboard, type ProjectDashboard } from "@/lib/api/generic-project-sales"
import { companyToday } from "@/lib/regional/business-time"

// The company's own calendar day (regional settings), not the browser's UTC day.
const today = () => companyToday()

export function ProjectDashboardCard() {
  const { enabled } = useProjectsEnabled()
  const gh = useFmt()
  const [projectId, setProjectId] = useState<number | null>(null)
  const [from, setFrom] = useState(() => today().slice(0, 8) + "01")
  const [to, setTo] = useState(() => today())
  const [data, setData] = useState<ProjectDashboard | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled || !from || !to) return
    let live = true
    setLoading(true); setError(null)
    getProjectDashboard(projectId, from, to)
      .then((d) => { if (live) setData(d) })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [enabled, projectId, from, to])

  if (!enabled) return null
  const tiles: [string, number, string?][] = data ? [
    ["Revenue", data.revenue],
    ["Direct costs", data.directCosts],
    ["Operating expenses", data.operatingExpenses],
    ["Net profit", data.netProfit, data.netProfit < 0 ? "text-rose-700" : "text-emerald-700"],
    ["Owed by customers", data.receivables],
    ["Owed to suppliers", data.payables],
    ["Stock held (cost)", data.stockValue],
    ["Stock not yet expensed", data.stockNotYetExpensed],
  ] : []
  return (
    <Card className="mb-4">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-wide text-slate-500">
          <Briefcase className="h-3.5 w-3.5" /> Project / contract
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        </CardTitle>
        <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
          <ProjectPicker value={projectId} onChange={setProjectId} />
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-sm text-rose-700">{error}</p>}
        {data && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tiles.map(([label, value, tone]) => (
              <div key={label} className="rounded-md border border-slate-200 bg-white p-2.5">
                <div className="text-[11px] text-slate-500">{label}</div>
                <div className={`text-base font-semibold tabular-nums ${tone ?? ""}`}>{gh(value)}</div>
              </div>
            ))}
          </div>
        )}
        {data && <p className="mt-2 text-xs text-slate-500">{data.scope}: profit is for the dates chosen; balances and stock are as of now.</p>}
      </CardContent>
    </Card>
  )
}
