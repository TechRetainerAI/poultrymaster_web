"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Sprout, Plus, Loader2, TrendingUp, DollarSign, AlertTriangle, Boxes, CheckCircle2, Clock } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getCropDashboard, getProductionCycles, type CropDashboard, type ProductionCycle } from "@/lib/api/generic-crop-production"
import { fmtMoney as fmt } from "@/lib/currency"

function StatCard({ title, value, icon: Icon, description, variant }: {
  title: string; value: string | number; icon: any; description?: string; variant?: "success" | "warning" | "default"
}) {
  const bg = variant === "success" ? "bg-emerald-50 border-emerald-200" : variant === "warning" ? "bg-amber-50 border-amber-200" : "bg-white"
  const iconBg = variant === "success" ? "bg-emerald-100 text-emerald-600" : variant === "warning" ? "bg-amber-100 text-amber-600" : "bg-slate-100 text-slate-600"
  return (
    <Card className={bg}>
      <CardContent className="pt-4 pb-3">
        <div className="flex items-start gap-3">
          <div className={`p-2 rounded-lg ${iconBg}`}><Icon className="h-5 w-5" /></div>
          <div className="min-w-0">
            <p className="text-xs text-slate-500 uppercase tracking-wide">{title}</p>
            <p className="text-xl font-bold text-slate-900 mt-0.5">{value}</p>
            {description && <p className="text-xs text-slate-500 mt-0.5">{description}</p>}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function statusBadge(s: string) {
  switch (s) {
    case "Active": case "Harvesting": return "bg-emerald-100 text-emerald-800"
    case "Draft": case "Planned": return "bg-slate-100 text-slate-700"
    case "ReadyForHarvest": return "bg-sky-100 text-sky-800"
    case "HarvestCompleted": case "Finalized": return "bg-blue-100 text-blue-800"
    case "ReconciliationRequired": return "bg-amber-100 text-amber-800"
    case "Suspended": case "Cancelled": return "bg-rose-100 text-rose-800"
    default: return "bg-slate-100 text-slate-700"
  }
}

function statusLabel(s: string) {
  switch (s) {
    case "ReadyForHarvest": return "Ready"
    case "HarvestCompleted": return "Completed"
    case "ReconciliationRequired": return "Reconcile"
    default: return s
  }
}

export default function CropProductionOverviewPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [dash, setDash] = useState<CropDashboard | null>(null)
  const [cycles, setCycles] = useState<ProductionCycle[]>([])

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!farmId) return
    setLoading(true)
    Promise.all([getCropDashboard(farmId), getProductionCycles(farmId)])
      .then(([d, c]) => { setDash(d); setCycles(c) })
      .catch((e) => toast({ title: "Could not load", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
  }, [farmId, activeFarmType, router, toast])

  const activeCycles = cycles.filter((c) => ["Active", "Harvesting", "ReadyForHarvest"].includes(c.status))

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <Sprout className="h-6 w-6 text-emerald-600" /> Crop Production
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Track production cycles, costs, harvests and crop profitability.
              </p>
            </div>
            <Button onClick={() => router.push("/generic-crop-production/cycles?new=1")} className="bg-emerald-600 hover:bg-emerald-700">
              <Plus className="h-4 w-4 mr-1" /> New Production Cycle
            </Button>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
          ) : (
            <div className="space-y-6">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard title="Active Cycles" value={dash?.activeCycles ?? 0} icon={Sprout} variant="success" description="Growing or harvesting" />
                <StatCard title="Total Production Cost" value={fmt(dash?.totalProductionCost ?? 0)} icon={DollarSign} description="All active cycles" />
                <StatCard title="Total Harvested" value={`${(dash?.totalHarvested ?? 0).toLocaleString()}`} icon={Boxes} description="From all production" />
                {(dash?.cyclesRequiringReconciliation ?? 0) > 0 ? (
                  <StatCard title="Need Reconciliation" value={dash?.cyclesRequiringReconciliation ?? 0} icon={AlertTriangle} variant="warning" description="Cost review needed" />
                ) : (
                  <StatCard title="Completed Cycles" value={dash?.completedCycles ?? 0} icon={CheckCircle2} />
                )}
              </div>

              {/* Quick Links */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Link href="/generic-crop-production/cycles">
                  <Card className="hover:border-emerald-300 cursor-pointer transition-colors">
                    <CardContent className="pt-4 pb-3 text-center">
                      <Sprout className="h-6 w-6 mx-auto text-emerald-600 mb-1" />
                      <p className="text-sm font-medium">Production Cycles</p>
                      <p className="text-xs text-slate-500">{cycles.length} total</p>
                    </CardContent>
                  </Card>
                </Link>
                <Link href="/generic-crop-production/costs">
                  <Card className="hover:border-emerald-300 cursor-pointer transition-colors">
                    <CardContent className="pt-4 pb-3 text-center">
                      <DollarSign className="h-6 w-6 mx-auto text-amber-600 mb-1" />
                      <p className="text-sm font-medium">Production Costs</p>
                      <p className="text-xs text-slate-500">Expense attribution</p>
                    </CardContent>
                  </Card>
                </Link>
                <Link href="/generic-produce-harvest">
                  <Card className="hover:border-emerald-300 cursor-pointer transition-colors">
                    <CardContent className="pt-4 pb-3 text-center">
                      <Boxes className="h-6 w-6 mx-auto text-sky-600 mb-1" />
                      <p className="text-sm font-medium">Harvest Log</p>
                      <p className="text-xs text-slate-500">Record harvests</p>
                    </CardContent>
                  </Card>
                </Link>
                <Link href="/generic-crop-production/reports">
                  <Card className="hover:border-emerald-300 cursor-pointer transition-colors">
                    <CardContent className="pt-4 pb-3 text-center">
                      <TrendingUp className="h-6 w-6 mx-auto text-indigo-600 mb-1" />
                      <p className="text-sm font-medium">Reports</p>
                      <p className="text-xs text-slate-500">Profitability & analysis</p>
                    </CardContent>
                  </Card>
                </Link>
              </div>

              {/* Active Production Cycles */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-base">Active Production Cycles</CardTitle>
                  <Link href="/generic-crop-production/cycles">
                    <Button variant="ghost" size="sm">View all</Button>
                  </Link>
                </CardHeader>
                <CardContent>
                  {activeCycles.length === 0 ? (
                    <div className="text-center py-8">
                      <Sprout className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                      <p className="text-sm text-slate-500">No active production cycles yet.</p>
                      <Button size="sm" variant="outline" className="mt-3" onClick={() => router.push("/generic-crop-production/cycles?new=1")}>
                        <Plus className="h-4 w-4 mr-1" /> Start your first cycle
                      </Button>
                    </div>
                  ) : (
                    <div className="divide-y">
                      {activeCycles.slice(0, 8).map((c) => (
                        <Link key={c.genericProductionCycleId} href={`/generic-crop-production/cycles/${c.genericProductionCycleId}`} className="block">
                          <div className="py-3 flex items-center justify-between hover:bg-slate-50 -mx-3 px-3 rounded-md transition-colors">
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 truncate">{c.cycleName}</p>
                              <p className="text-xs text-slate-500 mt-0.5">
                                {c.productName ?? "No product"} {c.farmName ? `· ${c.farmName}` : ""} {c.cropVariety ? `· ${c.cropVariety}` : ""}
                              </p>
                            </div>
                            <div className="flex items-center gap-3 shrink-0 ml-4">
                              <div className="text-right">
                                <p className="text-sm font-medium">{fmt(c.totalCosts)}</p>
                                <p className="text-xs text-slate-500">{c.totalHarvested > 0 ? `${c.totalHarvested.toLocaleString()} ${c.yieldUnit} harvested` : "No harvest yet"}</p>
                              </div>
                              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusBadge(c.status)}`}>
                                {statusLabel(c.status)}
                              </span>
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Unclassified Costs Warning */}
              {(dash?.unclassifiedCosts ?? 0) > 0 && (
                <Card className="border-amber-200 bg-amber-50">
                  <CardContent className="pt-4 pb-3 flex items-center gap-3">
                    <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-amber-900">
                        {fmt(dash!.unclassifiedCosts)} in expenses need production cycle classification
                      </p>
                      <p className="text-xs text-amber-700 mt-0.5">
                        Go to Production Costs to allocate these expenses to the right production cycles.
                      </p>
                    </div>
                    <Link href="/generic-crop-production/costs" className="ml-auto shrink-0">
                      <Button size="sm" variant="outline">Review</Button>
                    </Link>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
