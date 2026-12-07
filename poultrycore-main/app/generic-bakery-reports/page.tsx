"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { BarChart3, Factory, Cake, Trash2 as TrashIcon, Calendar, TrendingUp, BookOpen } from "lucide-react"
import { BakeryShell } from "@/components/generic/bakery/bakery-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { type BakeryDashboard, type BakeryReport, getBakeryDashboard, getBakeryReport } from "@/lib/api/generic-bakery"

import { companyDaysFromToday, companyToday } from "@/lib/regional/business-time"
export default function BakeryReportsPage() { return <Suspense fallback={null}><Reports /></Suspense> }

function Reports() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [dash, setDash] = useState<BakeryDashboard | null>(null)
  const [report, setReport] = useState<BakeryReport | null>(null)
  const today = companyToday()
  const thirtyAgo = companyDaysFromToday(-30)
  const [from, setFrom] = useState(thirtyAgo)
  const [to, setTo] = useState(today)

  const load = useCallback(async () => { setLoading(true); try { const [d, r] = await Promise.all([getBakeryDashboard(), getBakeryReport(from, to)]); setDash(d); setReport(r) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast, from, to])
  useEffect(() => { load() }, [load])

  return (
    <BakeryShell title="Bakery Reports" wide subtitle="Production, waste, orders, and profitability overview">
      <div className="flex flex-wrap items-center gap-2"><Calendar className="h-4 w-4 text-slate-400" /><Input type="date" className="w-[160px]" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="text-sm text-slate-400">to</span><Input type="date" className="w-[160px]" value={to} onChange={(e) => setTo(e.target.value)} /><Button variant="outline" size="sm" onClick={load}>Refresh</Button></div>

      {loading ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div> : <>
        {dash && <div>
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Today&apos;s Snapshot</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
            <Stat icon={BookOpen} label="Recipes" value={String(dash.totalRecipes)} />
            <Stat icon={Factory} label="Batches Today" value={String(dash.todayBatches)} sub={`${dash.todayProduced} units produced`} />
            <Stat icon={TrashIcon} label="Waste Today" value={`${dash.todayWaste} items`} sub={fmt(dash.todayWasteCost)} color="red" />
            <Stat icon={Cake} label="Pending Orders" value={String(dash.pendingOrders)} sub={`${dash.todayDeliveries} due today`} color={dash.todayDeliveries > 0 ? "orange" : undefined} />
            <Stat icon={TrendingUp} label="Avg Margin" value={`${dash.avgProfitMargin}%`} color={dash.avgProfitMargin >= 30 ? "green" : dash.avgProfitMargin >= 15 ? "orange" : "red"} />
          </div>
        </div>}

        {report && <div className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-700">Period Summary ({from} to {to})</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat icon={Factory} label="Total Produced" value={String(report.totalProduced)} sub={`Cost: ${fmt(report.totalProductionCost)}`} />
            <Stat icon={TrashIcon} label="Total Waste" value={String(report.totalWaste)} sub={fmt(report.totalWasteCost)} color="red" />
            <Stat icon={Cake} label="Custom Orders" value={String(report.totalOrders)} />
            <Stat icon={TrendingUp} label="Order Revenue" value={fmt(report.totalOrderRevenue)} />
          </div>

          {report.productionByRecipe.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Production by Recipe</h3>
            <div className="rounded-lg border bg-white overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="px-3 py-2">Recipe</th><th className="px-3 py-2 text-right">Produced</th><th className="px-3 py-2 text-right">Wasted</th><th className="px-3 py-2 text-right">Waste %</th><th className="px-3 py-2 text-right">Cost</th></tr></thead><tbody>
              {report.productionByRecipe.map((r, i) => { const wp = r.produced > 0 ? Math.round((r.wasted / r.produced) * 100) : 0; return (
                <tr key={i} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{r.recipename}</td><td className="px-3 py-2 text-right">{r.produced}</td><td className="px-3 py-2 text-right text-red-600">{r.wasted}</td><td className={`px-3 py-2 text-right ${wp > 10 ? "text-red-600 font-medium" : ""}`}>{wp}%</td><td className="px-3 py-2 text-right">{fmt(r.cost)}</td></tr>
              ) })}
            </tbody></table></div>
          </div>}

          {report.wasteByReason.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Waste by Reason</h3>
            <div className="rounded-lg border bg-white overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="px-3 py-2">Reason</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Cost</th></tr></thead><tbody>
              {report.wasteByReason.map((w, i) => <tr key={i} className="border-b last:border-0"><td className="px-3 py-2">{w.reason}</td><td className="px-3 py-2 text-right">{w.qty}</td><td className="px-3 py-2 text-right font-medium text-red-600">{fmt(w.cost)}</td></tr>)}
            </tbody></table></div>
          </div>}

          {report.ordersByStatus.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Orders by Status</h3>
            <div className="rounded-lg border bg-white overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Count</th><th className="px-3 py-2 text-right">Revenue</th></tr></thead><tbody>
              {report.ordersByStatus.map((o, i) => <tr key={i} className="border-b last:border-0"><td className="px-3 py-2">{o.status}</td><td className="px-3 py-2 text-right">{o.count}</td><td className="px-3 py-2 text-right font-medium">{fmt(o.revenue)}</td></tr>)}
            </tbody></table></div>
          </div>}
        </div>}
      </>}
    </BakeryShell>
  )
}

function Stat({ icon: Icon, label, value, sub, color }: { icon: any; label: string; value: string; sub?: string; color?: string }) {
  const c = color === "red" ? "text-red-700" : color === "orange" ? "text-orange-700" : color === "green" ? "text-green-700" : "text-slate-900"
  return (<div className="rounded-lg border bg-white p-3"><div className="flex items-center gap-1.5 mb-1"><Icon className="h-4 w-4 text-slate-400" /><p className="text-xs text-slate-500">{label}</p></div><p className={`text-lg font-semibold ${c}`}>{value}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}</div>)
}
