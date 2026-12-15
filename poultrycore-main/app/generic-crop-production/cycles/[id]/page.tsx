"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { ArrowLeft, Loader2, Sprout, DollarSign, Boxes, TrendingUp, Play, PauseCircle, CheckCircle2, AlertTriangle, Plus, Package } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getProductionCycle, getProductionCosts, getProductionMaterials, updateCycleStatus,
  saveProductionCost, saveProductionMaterial, COST_CATEGORIES,
  type ProductionCycle, type ProductionCost, type ProductionMaterial,
} from "@/lib/api/generic-crop-production"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import { companyToday } from "@/lib/regional/business-time"
import { fmtMoney as fmt } from "@/lib/currency"

function statusBadge(s: string) {
  switch (s) {
    case "Active": case "Harvesting": return "bg-emerald-100 text-emerald-800"
    case "Draft": case "Planned": return "bg-slate-100 text-slate-700"
    case "ReadyForHarvest": return "bg-sky-100 text-sky-800"
    case "HarvestCompleted": case "Finalized": return "bg-blue-100 text-blue-800"
    case "ReconciliationRequired": return "bg-amber-100 text-amber-800"
    default: return "bg-slate-100 text-slate-700"
  }
}

function InfoRow({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="flex justify-between py-1.5 border-b border-slate-100 last:border-0">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-sm font-medium text-slate-900">{value ?? "—"}</span>
    </div>
  )
}

export default function ProductionCycleDetailPage() {
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const id = Number(params.id)
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()

  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [cycle, setCycle] = useState<ProductionCycle | null>(null)
  const [costs, setCosts] = useState<ProductionCost[]>([])
  const [materials, setMaterials] = useState<ProductionMaterial[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [tab, setTab] = useState("overview")
  // Record Material dialog
  const [matDialogOpen, setMatDialogOpen] = useState(false)
  const [matSaving, setMatSaving] = useState(false)
  const [matForm, setMatForm] = useState({ genericProductId: "", quantity: "", unit: "kg", usageDate: companyToday(), purpose: "", notes: "" })
  // Add Cost dialog
  const [costDialogOpen, setCostDialogOpen] = useState(false)
  const [costSaving, setCostSaving] = useState(false)
  const [costForm, setCostForm] = useState({ description: "", costCategory: "Other", costAmount: "", costDate: companyToday() })

  const load = async () => {
    if (!farmId) return
    setLoading(true)
    try {
      const [c, co, m, p] = await Promise.all([
        getProductionCycle(farmId, id),
        getProductionCosts(farmId, id),
        getProductionMaterials(farmId, id),
        getProducts(),
      ])
      setCycle(c); setCosts(co); setMaterials(m); setProducts(p)
    } catch (e: any) {
      toast({ title: "Could not load cycle", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId, activeFarmType, id])

  const handleSaveMaterial = async () => {
    if (!matForm.genericProductId || !Number(matForm.quantity)) { toast({ title: "Select product and quantity", variant: "destructive" }); return }
    setMatSaving(true)
    try {
      await saveProductionMaterial(farmId, {
        genericProductionCycleId: id,
        genericProductId: Number(matForm.genericProductId),
        quantity: Number(matForm.quantity),
        unit: matForm.unit,
        usageDate: matForm.usageDate || null,
        purpose: matForm.purpose || null,
        notes: matForm.notes || null,
      } as any)
      toast({ title: "Material usage recorded" })
      setMatDialogOpen(false)
      setMatForm({ genericProductId: "", quantity: "", unit: "kg", usageDate: companyToday(), purpose: "", notes: "" })
      await load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setMatSaving(false) }
  }

  const handleSaveCost = async () => {
    if (!Number(costForm.costAmount)) { toast({ title: "Enter a cost amount", variant: "destructive" }); return }
    setCostSaving(true)
    try {
      await saveProductionCost(farmId, {
        genericProductionCycleId: id,
        description: costForm.description || null,
        costCategory: costForm.costCategory,
        sourceType: "Manual",
        costAmount: Number(costForm.costAmount),
        allocatedAmount: Number(costForm.costAmount),
        allocationMethod: "Direct",
        costDate: costForm.costDate || null,
      } as any)
      toast({ title: "Cost recorded" })
      setCostDialogOpen(false)
      setCostForm({ description: "", costCategory: "Other", costAmount: "", costDate: companyToday() })
      await load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setCostSaving(false) }
  }

  const changeStatus = async (status: string) => {
    setActing(true)
    try {
      await updateCycleStatus(farmId, id, status)
      toast({ title: `Status changed to ${status}` })
      await load()
    } catch (e: any) {
      toast({ title: "Error", description: e?.message, variant: "destructive" })
    } finally { setActing(false) }
  }

  const budgetVariance = cycle ? (cycle.actualTotalCost - cycle.estimatedProductionBudget) : 0
  const yieldVariance = cycle && cycle.expectedTotalYield ? (cycle.actualTotalYield - cycle.expectedTotalYield) : 0
  const costPerUnit = cycle && cycle.actualTotalYield > 0 ? cycle.actualTotalCost / cycle.actualTotalYield : 0

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Link href="/generic-crop-production/cycles" className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Production Cycles
          </Link>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
          ) : !cycle ? (
            <Card><CardContent className="py-8 text-center text-slate-500">Production cycle not found.</CardContent></Card>
          ) : (
            <>
              {/* Header */}
              <div className="mb-4 flex items-start justify-between flex-wrap gap-2">
                <div>
                  <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                    <Sprout className="h-6 w-6 text-emerald-600" />
                    {cycle.cycleName}
                    <Badge className={statusBadge(cycle.status)}>{cycle.status}</Badge>
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    {cycle.productName ?? "No product"} {cycle.cropVariety ? `· ${cycle.cropVariety}` : ""} {cycle.farmName ? `· ${cycle.farmName}` : ""} {cycle.fieldName ? `/ ${cycle.fieldName}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  {cycle.status === "Draft" && (
                    <Button onClick={() => changeStatus("Active")} disabled={acting} className="bg-emerald-600 hover:bg-emerald-700">
                      <Play className="h-4 w-4 mr-1" /> Start Production
                    </Button>
                  )}
                  {cycle.status === "Active" && (
                    <>
                      <Button variant="outline" onClick={() => changeStatus("ReadyForHarvest")} disabled={acting}>
                        <CheckCircle2 className="h-4 w-4 mr-1" /> Ready for Harvest
                      </Button>
                      <Button variant="outline" onClick={() => changeStatus("Suspended")} disabled={acting}>
                        <PauseCircle className="h-4 w-4 mr-1" /> Suspend
                      </Button>
                    </>
                  )}
                  {(cycle.status === "ReadyForHarvest" || cycle.status === "Harvesting") && (
                    <Button variant="outline" onClick={() => changeStatus("HarvestCompleted")} disabled={acting}>
                      <CheckCircle2 className="h-4 w-4 mr-1" /> Complete Harvest
                    </Button>
                  )}
                  {cycle.status === "HarvestCompleted" && (
                    <Button onClick={() => changeStatus("Finalized")} disabled={acting} className="bg-blue-600 hover:bg-blue-700">
                      <CheckCircle2 className="h-4 w-4 mr-1" /> Finalize
                    </Button>
                  )}
                </div>
              </div>

              {/* Tabs */}
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList>
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="costs">Costs ({costs.length})</TabsTrigger>
                  <TabsTrigger value="materials">Materials ({materials.length})</TabsTrigger>
                  <TabsTrigger value="harvests">Harvests ({cycle.harvestCount})</TabsTrigger>
                  <TabsTrigger value="reconciliation">Reconciliation</TabsTrigger>
                  <TabsTrigger value="profitability">Profitability</TabsTrigger>
                </TabsList>

                {/* Overview Tab */}
                <TabsContent value="overview">
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Summary Cards */}
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Production Cost</CardTitle></CardHeader>
                      <CardContent>
                        <p className="text-2xl font-bold">{fmt(cycle.actualTotalCost)}</p>
                        {cycle.estimatedProductionBudget > 0 && (
                          <p className={`text-xs mt-1 ${budgetVariance > 0 ? "text-rose-600" : "text-emerald-600"}`}>
                            {budgetVariance > 0 ? "+" : ""}{fmt(budgetVariance)} vs budget of {fmt(cycle.estimatedProductionBudget)}
                          </p>
                        )}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Harvested</CardTitle></CardHeader>
                      <CardContent>
                        <p className="text-2xl font-bold">{cycle.actualTotalYield.toLocaleString()} {cycle.yieldUnit}</p>
                        {cycle.expectedTotalYield && cycle.expectedTotalYield > 0 && (
                          <p className={`text-xs mt-1 ${yieldVariance < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                            {yieldVariance > 0 ? "+" : ""}{yieldVariance.toLocaleString()} vs expected {cycle.expectedTotalYield.toLocaleString()}
                          </p>
                        )}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Cost Per Unit</CardTitle></CardHeader>
                      <CardContent>
                        <p className="text-2xl font-bold">{costPerUnit > 0 ? fmt(costPerUnit) : "—"}</p>
                        <p className="text-xs text-slate-500 mt-1">per {cycle.yieldUnit}</p>
                      </CardContent>
                    </Card>

                    {/* Details */}
                    <Card className="lg:col-span-2">
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Cycle Details</CardTitle></CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-2 gap-x-6">
                          <InfoRow label="Product" value={cycle.productName} />
                          <InfoRow label="Variety" value={cycle.cropVariety} />
                          <InfoRow label="Farm" value={cycle.farmName} />
                          <InfoRow label="Field" value={cycle.fieldName} />
                          <InfoRow label="Harvest Method" value={cycle.harvestMethod} />
                          <InfoRow label="Costing Method" value={cycle.costingMethod} />
                          <InfoRow label="Cost Recognition" value={cycle.costRecognitionPolicy === "ExpenseAsIncurred" ? "Expense as Incurred" : "Deferred"} />
                          <InfoRow label="Production Area" value={cycle.productionArea ? `${cycle.productionArea} ${cycle.areaUnit}` : null} />
                          <InfoRow label="Start Date" value={cycle.productionStartDate?.slice(0, 10)} />
                          <InfoRow label="Planting Date" value={cycle.plantingDate?.slice(0, 10)} />
                          <InfoRow label="Expected Harvest" value={cycle.expectedHarvestStartDate?.slice(0, 10)} />
                          <InfoRow label="Expected Completion" value={cycle.expectedCompletionDate?.slice(0, 10)} />
                        </div>
                        {cycle.notes && <p className="text-sm text-slate-600 mt-3 border-t pt-3">{cycle.notes}</p>}
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Cost Breakdown</CardTitle></CardHeader>
                      <CardContent className="space-y-2 text-sm">
                        {costs.length === 0 ? (
                          <p className="text-slate-400 text-center py-4">No costs recorded</p>
                        ) : (
                          <>
                            {Object.entries(costs.reduce((acc, c) => {
                              const cat = c.costCategory ?? "Other"
                              acc[cat] = (acc[cat] ?? 0) + c.allocatedAmount
                              return acc
                            }, {} as Record<string, number>)).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => (
                              <div key={cat} className="flex justify-between">
                                <span className="text-slate-600">{cat}</span>
                                <span className="font-medium">{fmt(amt)}</span>
                              </div>
                            ))}
                            <div className="flex justify-between border-t pt-2 font-semibold">
                              <span>Total</span>
                              <span>{fmt(cycle.totalCosts)}</span>
                            </div>
                          </>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>

                {/* Costs Tab */}
                <TabsContent value="costs">
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                      <CardTitle className="text-base">Production Costs</CardTitle>
                      {cycle.status !== "Finalized" && cycle.status !== "Cancelled" && (
                        <Button size="sm" onClick={() => setCostDialogOpen(true)} className="bg-amber-600 hover:bg-amber-700">
                          <Plus className="h-4 w-4 mr-1" /> Add Cost
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="p-0">
                      {costs.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">No production costs recorded yet.</p>
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Description</TableHead>
                              <TableHead>Category</TableHead>
                              <TableHead>Source</TableHead>
                              <TableHead>Method</TableHead>
                              <TableHead className="text-right">Cost</TableHead>
                              <TableHead className="text-right">Allocated</TableHead>
                              <TableHead>Date</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {costs.map((c) => (
                              <TableRow key={c.genericProductionCostId}>
                                <TableCell className="font-medium">{c.description ?? "—"}</TableCell>
                                <TableCell><Badge variant="outline" className="text-xs">{c.costCategory ?? "—"}</Badge></TableCell>
                                <TableCell className="text-xs text-slate-500">{c.sourceType}</TableCell>
                                <TableCell className="text-xs">{c.allocationMethod}{c.allocationPercent ? ` (${c.allocationPercent}%)` : ""}</TableCell>
                                <TableCell className="text-right">{fmt(c.costAmount)}</TableCell>
                                <TableCell className="text-right font-medium">{fmt(c.allocatedAmount)}</TableCell>
                                <TableCell className="text-xs">{c.costDate?.slice(0, 10) ?? "—"}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>

                {/* Materials Tab */}
                <TabsContent value="materials">
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                      <CardTitle className="text-base">Materials Used</CardTitle>
                      {cycle.status !== "Finalized" && cycle.status !== "Cancelled" && (
                        <Button size="sm" onClick={() => setMatDialogOpen(true)} className="bg-emerald-600 hover:bg-emerald-700">
                          <Plus className="h-4 w-4 mr-1" /> Record Materials
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="p-0">
                      {materials.length === 0 ? (
                        <p className="text-sm text-slate-500 text-center py-8">No materials consumed yet.</p>
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Product</TableHead>
                              <TableHead className="text-right">Quantity</TableHead>
                              <TableHead>Unit</TableHead>
                              <TableHead className="text-right">Cost</TableHead>
                              <TableHead>Purpose</TableHead>
                              <TableHead>Date</TableHead>
                              <TableHead>Status</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {materials.map((m) => (
                              <TableRow key={m.genericProductionMaterialId}>
                                <TableCell className="font-medium">{m.productName ?? "—"}</TableCell>
                                <TableCell className="text-right">{m.quantity.toLocaleString()}</TableCell>
                                <TableCell>{m.unit}</TableCell>
                                <TableCell className="text-right">{fmt(m.acquisitionCost)}</TableCell>
                                <TableCell className="text-xs">{m.purpose ?? "—"}</TableCell>
                                <TableCell className="text-xs">{m.usageDate?.slice(0, 10) ?? "—"}</TableCell>
                                <TableCell><Badge variant="outline" className="text-xs">{m.status}</Badge></TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>

                {/* Harvests Tab */}
                <TabsContent value="harvests">
                  <Card>
                    <CardContent className="py-8 text-center">
                      <Boxes className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                      <p className="text-sm text-slate-500">
                        {cycle.harvestCount > 0
                          ? `${cycle.harvestCount} harvest${cycle.harvestCount > 1 ? "s" : ""} recorded (${cycle.totalHarvested.toLocaleString()} ${cycle.yieldUnit} total). View in the Harvest Log.`
                          : "No harvests recorded for this cycle yet."}
                      </p>
                      <Link href="/generic-produce-harvest">
                        <Button size="sm" variant="outline" className="mt-3">Go to Harvest Log</Button>
                      </Link>
                    </CardContent>
                  </Card>
                </TabsContent>

                {/* Reconciliation Tab */}
                <TabsContent value="reconciliation">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Cost Pool Summary</CardTitle></CardHeader>
                      <CardContent className="space-y-2 text-sm">
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-slate-500">Total recorded costs</span>
                          <span className="font-medium">{fmt(cycle.totalCosts)}</span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-slate-500">Estimated budget</span>
                          <span className="font-medium">{fmt(cycle.estimatedProductionBudget)}</span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-slate-500">Budget variance</span>
                          <span className={`font-medium ${budgetVariance > 0 ? "text-rose-600" : "text-emerald-600"}`}>
                            {budgetVariance > 0 ? "+" : ""}{fmt(budgetVariance)}
                          </span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-slate-500">Total harvested</span>
                          <span className="font-medium">{cycle.actualTotalYield.toLocaleString()} {cycle.yieldUnit}</span>
                        </div>
                        <div className="flex justify-between py-1 font-semibold">
                          <span>Cost per unit</span>
                          <span>{costPerUnit > 0 ? `${fmt(costPerUnit)} / ${cycle.yieldUnit}` : "—"}</span>
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Reconciliation Status</CardTitle></CardHeader>
                      <CardContent className="space-y-3">
                        <div className="flex items-center gap-2">
                          <Badge className={cycle.status === "Finalized" ? "bg-blue-100 text-blue-800" : cycle.status === "ReconciliationRequired" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}>
                            {cycle.status === "Finalized" ? "Finalized" : cycle.status === "ReconciliationRequired" ? "Reconciliation Required" : "In Progress"}
                          </Badge>
                        </div>
                        <div className="text-sm text-slate-600 space-y-1">
                          <p>{costs.length} cost records · {materials.length} material records · {cycle.harvestCount} harvests</p>
                          {cycle.costRecognitionPolicy === "ExpenseAsIncurred" ? (
                            <p className="text-xs text-slate-400">Costs are recognized as incurred (no deferred pool).</p>
                          ) : (
                            <p className="text-xs text-slate-400">Deferred production cost — costs accumulate until harvest.</p>
                          )}
                        </div>
                        {cycle.status === "HarvestCompleted" && (
                          <div className="pt-2">
                            <Button onClick={() => changeStatus("Finalized")} disabled={acting} className="bg-blue-600 hover:bg-blue-700">
                              <CheckCircle2 className="h-4 w-4 mr-1" /> Finalize Production Costs
                            </Button>
                            <p className="text-xs text-slate-500 mt-1">Marks all costs as final. Late costs can still be added with reconciliation.</p>
                          </div>
                        )}
                        {cycle.status !== "HarvestCompleted" && cycle.status !== "Finalized" && cycle.status !== "Cancelled" && (
                          <div className="pt-2">
                            <Button variant="outline" onClick={() => changeStatus("ReconciliationRequired")} disabled={acting}>
                              <AlertTriangle className="h-4 w-4 mr-1" /> Flag for Reconciliation
                            </Button>
                          </div>
                        )}
                        {cycle.finalizedAt && (
                          <p className="text-xs text-slate-400 pt-2">Finalized on {cycle.finalizedAt.slice(0, 10)} {cycle.finalizedBy ? `by ${cycle.finalizedBy}` : ""}</p>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>

                {/* Profitability Tab */}
                <TabsContent value="profitability">
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Production Cost</CardTitle></CardHeader>
                      <CardContent>
                        <p className="text-2xl font-bold">{fmt(cycle.totalCosts)}</p>
                        <p className="text-xs text-slate-500 mt-1">Total cost across {costs.length} records</p>
                        {costPerUnit > 0 && <p className="text-sm font-medium text-slate-700 mt-2">{fmt(costPerUnit)} per {cycle.yieldUnit}</p>}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Harvest Output</CardTitle></CardHeader>
                      <CardContent>
                        <p className="text-2xl font-bold">{cycle.actualTotalYield.toLocaleString()} {cycle.yieldUnit}</p>
                        <p className="text-xs text-slate-500 mt-1">{cycle.harvestCount} harvest{cycle.harvestCount !== 1 ? "s" : ""}</p>
                        {cycle.expectedTotalYield && cycle.expectedTotalYield > 0 && (
                          <p className={`text-sm mt-2 ${yieldVariance < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                            {((cycle.actualTotalYield / cycle.expectedTotalYield) * 100).toFixed(0)}% of expected yield
                          </p>
                        )}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Budget Performance</CardTitle></CardHeader>
                      <CardContent>
                        {cycle.estimatedProductionBudget > 0 ? (
                          <>
                            <p className="text-2xl font-bold">{((cycle.totalCosts / cycle.estimatedProductionBudget) * 100).toFixed(0)}%</p>
                            <p className="text-xs text-slate-500 mt-1">of {fmt(cycle.estimatedProductionBudget)} budget used</p>
                            <p className={`text-sm mt-2 ${budgetVariance > 0 ? "text-rose-600" : "text-emerald-600"}`}>
                              {budgetVariance > 0 ? "Over" : "Under"} budget by {fmt(Math.abs(budgetVariance))}
                            </p>
                          </>
                        ) : (
                          <p className="text-slate-400 text-sm">No budget set</p>
                        )}
                      </CardContent>
                    </Card>
                  </div>

                  {/* Cost breakdown by category */}
                  {costs.length > 0 && (
                    <Card className="mt-4">
                      <CardHeader className="pb-2"><CardTitle className="text-sm">Cost Breakdown</CardTitle></CardHeader>
                      <CardContent>
                        <div className="space-y-2">
                          {Object.entries(costs.reduce((acc, c) => {
                            const cat = c.costCategory ?? "Other"
                            acc[cat] = (acc[cat] ?? 0) + c.allocatedAmount
                            return acc
                          }, {} as Record<string, number>)).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => (
                            <div key={cat} className="flex items-center gap-3">
                              <span className="text-sm text-slate-600 w-32">{cat}</span>
                              <div className="flex-1 h-6 bg-slate-100 rounded-full overflow-hidden">
                                <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(100, (amt / cycle.totalCosts) * 100)}%` }} />
                              </div>
                              <span className="text-sm font-medium w-28 text-right">{fmt(amt)} ({((amt / cycle.totalCosts) * 100).toFixed(0)}%)</span>
                            </div>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  )}

                  <Card className="mt-4">
                    <CardContent className="py-6 text-center text-sm text-slate-500">
                      <TrendingUp className="h-8 w-8 mx-auto text-slate-300 mb-2" />
                      <p>Full profitability analysis (revenue from sold produce, COGS, gross margin) will be available when harvested produce is sold through the sales system.</p>
                    </CardContent>
                  </Card>
                </TabsContent>
              </Tabs>
            </>
          )}

          {/* Record Materials Used Dialog */}
          <Dialog open={matDialogOpen} onOpenChange={setMatDialogOpen}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2"><Package className="h-5 w-5 text-emerald-600" /> Record Materials Used</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div>
                  <Label>Product / Material *</Label>
                  <Select value={matForm.genericProductId} onValueChange={(v) => setMatForm((f) => ({ ...f, genericProductId: v }))}>
                    <SelectTrigger><SelectValue placeholder="Select material" /></SelectTrigger>
                    <SelectContent>
                      {products.filter((p) => p.trackInventory !== false).map((p) => (
                        <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label>Quantity *</Label>
                    <NumberInput step="0.01" min="0" value={matForm.quantity} onChange={(e) => setMatForm((f) => ({ ...f, quantity: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Unit</Label>
                    <Input value={matForm.unit} onChange={(e) => setMatForm((f) => ({ ...f, unit: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Usage Date</Label>
                    <Input type="date" value={matForm.usageDate} onChange={(e) => setMatForm((f) => ({ ...f, usageDate: e.target.value }))} />
                  </div>
                </div>
                <div>
                  <Label>Purpose</Label>
                  <Input value={matForm.purpose} onChange={(e) => setMatForm((f) => ({ ...f, purpose: e.target.value }))} placeholder="e.g. Fertilizer application" />
                </div>
                <div>
                  <Label>Notes</Label>
                  <Input value={matForm.notes} onChange={(e) => setMatForm((f) => ({ ...f, notes: e.target.value }))} />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setMatDialogOpen(false)}>Cancel</Button>
                <Button onClick={handleSaveMaterial} disabled={matSaving} className="bg-emerald-600 hover:bg-emerald-700">
                  {matSaving && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Save
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Add Cost Dialog */}
          <Dialog open={costDialogOpen} onOpenChange={setCostDialogOpen}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2"><DollarSign className="h-5 w-5 text-amber-600" /> Add Production Cost</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div>
                  <Label>Description</Label>
                  <Input value={costForm.description} onChange={(e) => setCostForm((f) => ({ ...f, description: e.target.value }))} placeholder="e.g. Weeding labour" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Category</Label>
                    <Select value={costForm.costCategory} onValueChange={(v) => setCostForm((f) => ({ ...f, costCategory: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {COST_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Date</Label>
                    <Input type="date" value={costForm.costDate} onChange={(e) => setCostForm((f) => ({ ...f, costDate: e.target.value }))} />
                  </div>
                </div>
                <div>
                  <Label>Amount *</Label>
                  <NumberInput step="0.01" min="0" value={costForm.costAmount} onChange={(e) => setCostForm((f) => ({ ...f, costAmount: e.target.value }))} />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCostDialogOpen(false)}>Cancel</Button>
                <Button onClick={handleSaveCost} disabled={costSaving} className="bg-amber-600 hover:bg-amber-700">
                  {costSaving && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Save
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
