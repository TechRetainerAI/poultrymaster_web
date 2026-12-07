"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { BarChart3, Clock, AlertTriangle, ClipboardCheck, Tag, Calendar, TrendingUp, Repeat } from "lucide-react"
import { GroceryShell } from "@/components/generic/grocery/grocery-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { type GroceryDashboard, type GroceryReport, getGroceryDashboard, getGroceryReport } from "@/lib/api/generic-grocery"

import { companyDaysFromToday, companyToday } from "@/lib/regional/business-time"
export default function GroceryReportsPage() { return <Suspense fallback={null}><Reports /></Suspense> }

function Reports() {
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true); const [dash, setDash] = useState<GroceryDashboard | null>(null); const [report, setReport] = useState<GroceryReport | null>(null)
  const today = companyToday(); const thirtyAgo = companyDaysFromToday(-30)
  const [from, setFrom] = useState(thirtyAgo); const [to, setTo] = useState(today)

  const load = useCallback(async () => { setLoading(true); try { const [d, r] = await Promise.all([getGroceryDashboard(), getGroceryReport(from, to)]); setDash(d); setReport(r) } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast, from, to])
  useEffect(() => { load() }, [load])

  return (
    <GroceryShell title="Grocery Reports" wide subtitle="Expiry alerts, shrinkage analysis, stock take history">
      <div className="flex flex-wrap items-center gap-2"><Calendar className="h-4 w-4 text-slate-400" /><Input type="date" className="w-[160px]" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="text-sm text-slate-400">to</span><Input type="date" className="w-[160px]" value={to} onChange={(e) => setTo(e.target.value)} /><Button variant="outline" size="sm" onClick={load}>Refresh</Button></div>

      {loading ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div> : <>
        {dash && <div>
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Current Snapshot</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Stat icon={TrendingUp} label="Products" value={String(dash.totalProducts)} />
            <Stat icon={Clock} label="Expiring (7d)" value={String(dash.expiringIn7Days)} color={dash.expiringIn7Days > 0 ? "orange" : undefined} />
            <Stat icon={Clock} label="Expired" value={String(dash.expiredBatches)} color={dash.expiredBatches > 0 ? "red" : undefined} />
            <Stat icon={Tag} label="Active Promos" value={String(dash.activePromos)} />
            <Stat icon={AlertTriangle} label="Monthly Shrinkage" value={fmt(dash.monthlyShrinkage)} sub={`${dash.monthlyShrinkageCount} entries`} color={dash.monthlyShrinkage > 0 ? "red" : undefined} />
          </div>
        </div>}

        {report && <div className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-700">Period Summary ({from} to {to})</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat icon={AlertTriangle} label="Shrinkage (Qty)" value={String(report.totalShrinkageQty)} />
            <Stat icon={AlertTriangle} label="Shrinkage Cost" value={fmt(report.totalShrinkageCost)} color="red" />
          </div>

          {report.shrinkageByReason.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Shrinkage by Reason</h3>
            <div className="rounded-lg border bg-white overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="px-3 py-2">Reason</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Cost</th></tr></thead><tbody>
              {report.shrinkageByReason.map((r, i) => <tr key={i} className="border-b last:border-0"><td className="px-3 py-2">{r.reason}</td><td className="px-3 py-2 text-right">{r.qty}</td><td className="px-3 py-2 text-right font-medium text-red-600">{fmt(r.cost)}</td></tr>)}
            </tbody></table></div>
          </div>}

          {report.expiryByMonth.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Expiry Forecast (next 3 months)</h3>
            <div className="rounded-lg border bg-white overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="px-3 py-2">Month</th><th className="px-3 py-2 text-right">Batches</th><th className="px-3 py-2 text-right">Qty</th></tr></thead><tbody>
              {report.expiryByMonth.map((r, i) => <tr key={i} className="border-b last:border-0"><td className="px-3 py-2">{r.month}</td><td className="px-3 py-2 text-right">{r.batches}</td><td className="px-3 py-2 text-right">{r.qty}</td></tr>)}
            </tbody></table></div>
          </div>}

          {report.stockTakeSummary.length > 0 && <div>
            <h3 className="text-sm font-medium text-slate-600 mb-1">Stock Take History</h3>
            <div className="rounded-lg border bg-white overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="px-3 py-2">#</th><th className="px-3 py-2">Date</th><th className="px-3 py-2 text-right">Items</th><th className="px-3 py-2 text-right">Variance</th><th className="px-3 py-2 text-right">Value</th><th className="px-3 py-2">Status</th></tr></thead><tbody>
              {report.stockTakeSummary.map((r, i) => <tr key={i} className="border-b last:border-0"><td className="px-3 py-2 font-mono text-xs">{r.takenumber}</td><td className="px-3 py-2">{r.takedate}</td><td className="px-3 py-2 text-right">{r.totalitems}</td><td className="px-3 py-2 text-right">{r.totalvariance}</td><td className="px-3 py-2 text-right font-medium">{fmt(r.variancevalue)}</td><td className="px-3 py-2">{r.status}</td></tr>)}
            </tbody></table></div>
          </div>}
        </div>}
      </>}
    </GroceryShell>
  )
}

function Stat({ icon: Icon, label, value, sub, color }: { icon: any; label: string; value: string; sub?: string; color?: string }) {
  const c = color === "red" ? "text-red-700" : color === "orange" ? "text-orange-700" : color === "green" ? "text-green-700" : "text-slate-900"
  return (<div className="rounded-lg border bg-white p-3"><div className="flex items-center gap-1.5 mb-1"><Icon className="h-4 w-4 text-slate-400" /><p className="text-xs text-slate-500">{label}</p></div><p className={`text-lg font-semibold ${c}`}>{value}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}</div>)
}
