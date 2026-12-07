"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import {
  BarChart3, TrendingUp, Smartphone, Wrench, CreditCard,
  Calendar,
} from "lucide-react"
import { ElectronicsShell } from "@/components/generic/electronics/electronics-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  type ElectronicsDashboard, type ElectronicsReport,
  getElectronicsDashboard, getElectronicsReport,
} from "@/lib/api/generic-electronics"

import { companyDaysFromToday, companyToday } from "@/lib/regional/business-time"
export default function ElectronicsReportsPage() {
  return <Suspense fallback={null}><Reports /></Suspense>
}

function Reports() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [dash, setDash] = useState<ElectronicsDashboard | null>(null)
  const [report, setReport] = useState<ElectronicsReport | null>(null)
  const today = companyToday()
  const thirtyAgo = companyDaysFromToday(-30)
  const [from, setFrom] = useState(thirtyAgo)
  const [to, setTo] = useState(today)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [d, r] = await Promise.all([
        getElectronicsDashboard(),
        getElectronicsReport(from, to),
      ])
      setDash(d)
      setReport(r)
    } catch (e: any) {
      toast({ title: "Could not load", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast, from, to])

  useEffect(() => { load() }, [load])

  return (
    <ElectronicsShell title="Electronics Reports" wide
      subtitle="Overview of your phone shop performance">

      {/* Date range */}
      <div className="flex flex-wrap items-center gap-2">
        <Calendar className="h-4 w-4 text-slate-400" />
        <Input type="date" className="w-[160px]" value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-sm text-slate-400">to</span>
        <Input type="date" className="w-[160px]" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button variant="outline" size="sm" onClick={load}>Refresh</Button>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}
        </div>
      ) : (
        <>
          {/* Dashboard stats */}
          {dash && (
            <div>
              <h2 className="text-sm font-semibold text-slate-700 mb-2">Current Snapshot</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard icon={Smartphone} label="Devices In Stock" value={String(dash.devicesInStock)} />
                <StatCard icon={Smartphone} label="Stock Value" value={fmt(dash.stockValue)} sub={`Retail: ${fmt(dash.retailValue)}`} />
                <StatCard icon={Wrench} label="Active Repairs" value={String(dash.activeRepairs)} sub={`${dash.readyRepairs} ready`} color="orange" />
                <StatCard icon={BarChart3} label="Active Warranties" value={String(dash.activeWarranties)} sub={`${dash.expiringWarranties} expiring soon`} />
                <StatCard icon={CreditCard} label="Installment Plans" value={String(dash.activeInstallments)} sub={`${dash.overdueInstallments} overdue`} color={dash.overdueInstallments > 0 ? "red" : undefined} />
                <StatCard icon={CreditCard} label="Installment Balance" value={fmt(dash.installmentBalance)} />
                <StatCard icon={TrendingUp} label="Pending Trade-ins" value={String(dash.pendingTradeIns)} />
                <StatCard icon={Smartphone} label="Devices Sold (all time)" value={String(dash.devicesSold)} />
              </div>
            </div>
          )}

          {/* Period report */}
          {report && (
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-700">Period Summary ({from} to {to})</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard icon={Smartphone} label="Device Revenue" value={fmt(report.totalDeviceRevenue)} sub={`Cost: ${fmt(report.totalDeviceCost)}`} />
                <StatCard icon={TrendingUp} label="Device Profit" value={fmt(report.totalDeviceRevenue - report.totalDeviceCost)} color={(report.totalDeviceRevenue - report.totalDeviceCost) >= 0 ? "green" : "red"} />
                <StatCard icon={Wrench} label="Repair Revenue" value={fmt(report.totalRepairRevenue)} sub={`Costs: ${fmt(report.totalRepairCosts)}`} />
                <StatCard icon={CreditCard} label="Installment Collected" value={fmt(report.installmentCollected)} />
              </div>

              {/* Devices sold table */}
              {report.devicesSold.length > 0 && (
                <div>
                  <h3 className="text-sm font-medium text-slate-600 mb-1">Devices Sold ({report.devicesSold.length})</h3>
                  <div className="rounded-lg border bg-white overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-slate-50 text-left text-xs text-slate-500">
                          <th className="px-3 py-2">Device</th>
                          <th className="px-3 py-2">IMEI</th>
                          <th className="px-3 py-2">Customer</th>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2 text-right">Cost</th>
                          <th className="px-3 py-2 text-right">Sold For</th>
                          <th className="px-3 py-2 text-right">Profit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.devicesSold.map((d, i) => (
                          <tr key={i} className="border-b last:border-0">
                            <td className="px-3 py-2 font-medium">{d.devicename}</td>
                            <td className="px-3 py-2 text-xs text-slate-500">{d.imei ?? "—"}</td>
                            <td className="px-3 py-2">{d.customerName ?? "—"}</td>
                            <td className="px-3 py-2">{d.solddate}</td>
                            <td className="px-3 py-2 text-right">{fmt(d.costprice)}</td>
                            <td className="px-3 py-2 text-right">{fmt(d.sellingprice)}</td>
                            <td className="px-3 py-2 text-right font-medium">{fmt(d.sellingprice - d.costprice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Repairs completed table */}
              {report.repairsCompleted.length > 0 && (
                <div>
                  <h3 className="text-sm font-medium text-slate-600 mb-1">Repairs Completed ({report.repairsCompleted.length})</h3>
                  <div className="rounded-lg border bg-white overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-slate-50 text-left text-xs text-slate-500">
                          <th className="px-3 py-2">Device</th>
                          <th className="px-3 py-2">Customer</th>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2 text-right">Labour</th>
                          <th className="px-3 py-2 text-right">Parts</th>
                          <th className="px-3 py-2 text-right">Charged</th>
                          <th className="px-3 py-2 text-right">Paid</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.repairsCompleted.map((r, i) => (
                          <tr key={i} className="border-b last:border-0">
                            <td className="px-3 py-2 font-medium">{r.devicename}</td>
                            <td className="px-3 py-2">{r.customerName ?? "—"}</td>
                            <td className="px-3 py-2">{r.completeddate}</td>
                            <td className="px-3 py-2 text-right">{fmt(r.labourcost)}</td>
                            <td className="px-3 py-2 text-right">{fmt(r.totalpartscost)}</td>
                            <td className="px-3 py-2 text-right font-medium">{fmt(r.totalcharge)}</td>
                            <td className="px-3 py-2 text-right">{fmt(r.amountpaid)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </ElectronicsShell>
  )
}

function StatCard({ icon: Icon, label, value, sub, color }: {
  icon: any; label: string; value: string; sub?: string; color?: string
}) {
  const colorClass = color === "green" ? "text-green-700"
    : color === "red" ? "text-red-700"
    : color === "orange" ? "text-orange-700"
    : "text-slate-900"
  return (
    <div className="rounded-lg border bg-white p-3">
      <div className="flex items-center gap-1.5 mb-1">
        <Icon className="h-4 w-4 text-slate-400" />
        <p className="text-xs text-slate-500">{label}</p>
      </div>
      <p className={`text-lg font-semibold ${colorClass}`}>{value}</p>
      {sub && <p className="text-xs text-slate-500">{sub}</p>}
    </div>
  )
}
