"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { BarChart3, Truck, RotateCcw, Users, Tag, PackageCheck, Calendar, TrendingUp, Package } from "lucide-react"
import { WholesalerShell } from "@/components/generic/wholesaler/wholesaler-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { type WholesalerDashboard, type WholesalerReport, getWholesalerDashboard, getWholesalerReport } from "@/lib/api/generic-wholesaler"

import { companyDaysFromToday, companyToday } from "@/lib/regional/business-time"
export default function WholesalerReportsPage() { return <Suspense fallback={null}><Reports /></Suspense> }

function Reports() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [dash, setDash] = useState<WholesalerDashboard | null>(null)
  const [report, setReport] = useState<WholesalerReport | null>(null)
  const today = companyToday()
  const thirtyAgo = companyDaysFromToday(-30)
  const [from, setFrom] = useState(thirtyAgo)
  const [to, setTo] = useState(today)

  const load = useCallback(async () => {
    setLoading(true)
    try { const [d, r] = await Promise.all([getWholesalerDashboard(), getWholesalerReport(from, to)]); setDash(d); setReport(r) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast, from, to])
  useEffect(() => { load() }, [load])

  return (
    <WholesalerShell title="Wholesaler Reports" wide subtitle="Performance overview for your distribution business">
      <div className="flex flex-wrap items-center gap-2">
        <Calendar className="h-4 w-4 text-slate-400" />
        <Input type="date" className="w-[160px]" value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-sm text-slate-400">to</span>
        <Input type="date" className="w-[160px]" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button variant="outline" size="sm" onClick={load}>Refresh</Button>
      </div>

      {loading ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div> : <>
        {dash && <div>
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Current Snapshot</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Stat icon={Users} label="Customers" value={String(dash.totalCustomers)} />
            <Stat icon={Users} label="Sales Reps" value={String(dash.activeReps)} />
            <Stat icon={Tag} label="Price Tiers" value={String(dash.priceTiers)} />
            <Stat icon={RotateCcw} label="Pending Returns" value={String(dash.pendingReturns)} sub={dash.returnsValue > 0 ? fmt(dash.returnsValue) : undefined} color={dash.pendingReturns > 0 ? "orange" : undefined} />
            <Stat icon={PackageCheck} label="Needs Reorder" value={String(dash.needsReorder)} color={dash.needsReorder > 0 ? "red" : undefined} />
          </div>
        </div>}

        {report && <div className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-700">Period Summary ({from} to {to})</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat icon={Truck} label="Load-outs" value={String(report.totalLoadouts)} />
            <Stat icon={TrendingUp} label="Van Sales Revenue" value={fmt(report.totalLoadoutRevenue)} />
            <Stat icon={RotateCcw} label="Returns" value={String(report.totalReturns)} />
            <Stat icon={RotateCcw} label="Returns Value" value={fmt(report.totalReturnsValue)} color="orange" />
          </div>

          {report.topProducts.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Top Products by Van Sales ({report.topProducts.length})</h3>
            <div className="rounded-lg border bg-white overflow-x-auto">
              <table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500">
                <th className="px-3 py-2">Product</th><th className="px-3 py-2 text-right">Qty Sold</th><th className="px-3 py-2 text-right">Revenue</th>
              </tr></thead><tbody>{report.topProducts.map((p, i) => (
                <tr key={i} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{p.productname}</td><td className="px-3 py-2 text-right">{p.totalsold}</td><td className="px-3 py-2 text-right font-medium">{fmt(p.revenue)}</td></tr>
              ))}</tbody></table>
            </div>
          </div>}

          {report.returnsByReason.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Returns by Reason</h3>
            <div className="rounded-lg border bg-white overflow-x-auto">
              <table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500">
                <th className="px-3 py-2">Reason</th><th className="px-3 py-2 text-right">Count</th><th className="px-3 py-2 text-right">Value</th>
              </tr></thead><tbody>{report.returnsByReason.map((r, i) => (
                <tr key={i} className="border-b last:border-0"><td className="px-3 py-2">{r.reason}</td><td className="px-3 py-2 text-right">{r.count}</td><td className="px-3 py-2 text-right font-medium">{fmt(r.value)}</td></tr>
              ))}</tbody></table>
            </div>
          </div>}

          {report.loadoutSummary.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Load-out Summary</h3>
            <div className="rounded-lg border bg-white overflow-x-auto">
              <table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500">
                <th className="px-3 py-2">#</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Rep</th><th className="px-3 py-2 text-right">Loaded</th><th className="px-3 py-2 text-right">Sold</th><th className="px-3 py-2 text-right">Returned</th><th className="px-3 py-2 text-right">Revenue</th><th className="px-3 py-2">Status</th>
              </tr></thead><tbody>{report.loadoutSummary.map((lo, i) => (
                <tr key={i} className="border-b last:border-0"><td className="px-3 py-2 font-mono text-xs">{lo.loadoutnumber}</td><td className="px-3 py-2">{lo.loadoutdate}</td><td className="px-3 py-2">{lo.repname ?? "—"}</td><td className="px-3 py-2 text-right">{lo.totalloaded}</td><td className="px-3 py-2 text-right">{lo.totalsold}</td><td className="px-3 py-2 text-right">{lo.totalreturned}</td><td className="px-3 py-2 text-right font-medium">{fmt(lo.totalrevenue)}</td><td className="px-3 py-2">{lo.status}</td></tr>
              ))}</tbody></table>
            </div>
          </div>}
        </div>}
      </>}
    </WholesalerShell>
  )
}

function Stat({ icon: Icon, label, value, sub, color }: { icon: any; label: string; value: string; sub?: string; color?: string }) {
  const c = color === "red" ? "text-red-700" : color === "orange" ? "text-orange-700" : color === "green" ? "text-green-700" : "text-slate-900"
  return (<div className="rounded-lg border bg-white p-3"><div className="flex items-center gap-1.5 mb-1"><Icon className="h-4 w-4 text-slate-400" /><p className="text-xs text-slate-500">{label}</p></div><p className={`text-lg font-semibold ${c}`}>{value}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}</div>)
}
