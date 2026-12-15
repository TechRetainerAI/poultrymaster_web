"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ArrowLeft, TrendingUp, Loader2, Sprout, DollarSign, BarChart3 } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getProductionCycles, getProductionCosts, type ProductionCycle, type ProductionCost } from "@/lib/api/generic-crop-production"
import { fmtMoney as fmt } from "@/lib/currency"

export default function ProductionReportsPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()

  const [loading, setLoading] = useState(true)
  const [cycles, setCycles] = useState<ProductionCycle[]>([])
  const [allCosts, setAllCosts] = useState<Map<number, ProductionCost[]>>(new Map())
  const [reportType, setReportType] = useState("comparison")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!farmId) return
    setLoading(true)
    getProductionCycles(farmId)
      .then(async (cycs) => {
        setCycles(cycs)
        const costsMap = new Map<number, ProductionCost[]>()
        await Promise.all(cycs.filter((c) => c.status !== "Cancelled").map(async (c) => {
          const costs = await getProductionCosts(farmId, c.genericProductionCycleId).catch(() => [])
          costsMap.set(c.genericProductionCycleId, costs)
        }))
        setAllCosts(costsMap)
      })
      .catch((e) => toast({ title: "Could not load", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
  }, [farmId, activeFarmType, router, toast])

  // Aggregate by product
  const byProduct = useMemo(() => {
    const map = new Map<string, { product: string; cycles: number; totalCost: number; totalYield: number; unit: string; avgCostPerUnit: number }>()
    for (const c of cycles) {
      if (c.status === "Cancelled") continue
      const key = c.productName ?? "Unknown"
      const existing = map.get(key)
      map.set(key, {
        product: key,
        cycles: (existing?.cycles ?? 0) + 1,
        totalCost: (existing?.totalCost ?? 0) + c.totalCosts,
        totalYield: (existing?.totalYield ?? 0) + c.actualTotalYield,
        unit: c.yieldUnit,
        avgCostPerUnit: 0,
      })
    }
    for (const [, v] of map) v.avgCostPerUnit = v.totalYield > 0 ? v.totalCost / v.totalYield : 0
    return Array.from(map.values()).sort((a, b) => b.totalCost - a.totalCost)
  }, [cycles])

  // Aggregate by category across all cycles
  const byCategory = useMemo(() => {
    const map = new Map<string, number>()
    for (const [, costs] of allCosts) {
      for (const c of costs) {
        const cat = c.costCategory ?? "Other"
        map.set(cat, (map.get(cat) ?? 0) + c.allocatedAmount)
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [allCosts])

  const totalCost = cycles.filter((c) => c.status !== "Cancelled").reduce((s, c) => s + c.totalCosts, 0)
  const completedCycles = cycles.filter((c) => ["HarvestCompleted", "Finalized"].includes(c.status))

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Link href="/generic-crop-production" className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Crop Production
          </Link>

          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <TrendingUp className="h-6 w-6 text-indigo-600" /> Production Reports
            </h1>
            <Select value={reportType} onValueChange={setReportType}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="comparison">Cycle Comparison</SelectItem>
                <SelectItem value="byProduct">By Product</SelectItem>
                <SelectItem value="byCost">Cost Analysis</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
          ) : (
            <div className="space-y-4">
              {/* Summary */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Total Cycles</p>
                    <p className="text-xl font-bold">{cycles.filter((c) => c.status !== "Cancelled").length}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Total Production Cost</p>
                    <p className="text-xl font-bold">{fmt(totalCost)}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Products Grown</p>
                    <p className="text-xl font-bold">{byProduct.length}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Completed Cycles</p>
                    <p className="text-xl font-bold">{completedCycles.length}</p>
                  </CardContent>
                </Card>
              </div>

              {/* Cycle Comparison */}
              {reportType === "comparison" && (
                <Card>
                  <CardHeader><CardTitle className="text-base">Production Cycle Comparison</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    {cycles.filter((c) => c.status !== "Cancelled").length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No production cycles to compare.</p>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Cycle</TableHead>
                            <TableHead>Product</TableHead>
                            <TableHead>Method</TableHead>
                            <TableHead className="text-right">Budget</TableHead>
                            <TableHead className="text-right">Actual Cost</TableHead>
                            <TableHead className="text-right">Variance</TableHead>
                            <TableHead className="text-right">Harvested</TableHead>
                            <TableHead className="text-right">Cost/Unit</TableHead>
                            <TableHead>Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {cycles.filter((c) => c.status !== "Cancelled").map((c) => {
                            const variance = c.totalCosts - c.estimatedProductionBudget
                            const cpu = c.actualTotalYield > 0 ? c.totalCosts / c.actualTotalYield : 0
                            return (
                              <TableRow key={c.genericProductionCycleId} className="cursor-pointer hover:bg-slate-50"
                                onClick={() => router.push(`/generic-crop-production/cycles/${c.genericProductionCycleId}`)}>
                                <TableCell className="font-medium">{c.cycleName}</TableCell>
                                <TableCell>{c.productName ?? "—"}</TableCell>
                                <TableCell className="text-xs">{c.harvestMethod}</TableCell>
                                <TableCell className="text-right">{c.estimatedProductionBudget > 0 ? fmt(c.estimatedProductionBudget) : "—"}</TableCell>
                                <TableCell className="text-right font-medium">{fmt(c.totalCosts)}</TableCell>
                                <TableCell className={`text-right ${variance > 0 ? "text-rose-600" : variance < 0 ? "text-emerald-600" : ""}`}>
                                  {c.estimatedProductionBudget > 0 ? `${variance > 0 ? "+" : ""}${fmt(variance)}` : "—"}
                                </TableCell>
                                <TableCell className="text-right">{c.actualTotalYield > 0 ? `${c.actualTotalYield.toLocaleString()} ${c.yieldUnit}` : "—"}</TableCell>
                                <TableCell className="text-right">{cpu > 0 ? fmt(cpu) : "—"}</TableCell>
                                <TableCell><Badge variant="outline" className="text-xs">{c.status}</Badge></TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* By Product */}
              {reportType === "byProduct" && (
                <Card>
                  <CardHeader><CardTitle className="text-base">Production by Product</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    {byProduct.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No production data.</p>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Product</TableHead>
                            <TableHead className="text-right">Cycles</TableHead>
                            <TableHead className="text-right">Total Cost</TableHead>
                            <TableHead className="text-right">Total Yield</TableHead>
                            <TableHead className="text-right">Avg Cost/Unit</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {byProduct.map((p) => (
                            <TableRow key={p.product}>
                              <TableCell className="font-medium">{p.product}</TableCell>
                              <TableCell className="text-right">{p.cycles}</TableCell>
                              <TableCell className="text-right">{fmt(p.totalCost)}</TableCell>
                              <TableCell className="text-right">{p.totalYield > 0 ? `${p.totalYield.toLocaleString()} ${p.unit}` : "—"}</TableCell>
                              <TableCell className="text-right font-medium">{p.avgCostPerUnit > 0 ? fmt(p.avgCostPerUnit) : "—"}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Cost Analysis */}
              {reportType === "byCost" && (
                <Card>
                  <CardHeader><CardTitle className="text-base">Cost Analysis by Category</CardTitle></CardHeader>
                  <CardContent>
                    {byCategory.length === 0 ? (
                      <p className="text-sm text-slate-500 text-center py-8">No cost data.</p>
                    ) : (
                      <div className="space-y-3">
                        {byCategory.map(([cat, amt]) => (
                          <div key={cat} className="flex items-center gap-3">
                            <span className="text-sm text-slate-600 w-36">{cat}</span>
                            <div className="flex-1 h-8 bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-amber-500 rounded-full flex items-center pl-2" style={{ width: `${Math.max(5, (amt / totalCost) * 100)}%` }}>
                                <span className="text-xs text-white font-medium">{((amt / totalCost) * 100).toFixed(0)}%</span>
                              </div>
                            </div>
                            <span className="text-sm font-medium w-28 text-right">{fmt(amt)}</span>
                          </div>
                        ))}
                        <div className="flex items-center gap-3 border-t pt-3 font-semibold">
                          <span className="text-sm w-36">Total</span>
                          <div className="flex-1" />
                          <span className="text-sm w-28 text-right">{fmt(totalCost)}</span>
                        </div>
                      </div>
                    )}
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
