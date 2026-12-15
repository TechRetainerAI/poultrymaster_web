"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ArrowLeft, Loader2, Plus, Sprout, Search } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getProductionCycles, saveProductionCycle, getCropFarms, getCropFields,
  HARVEST_METHODS, COSTING_METHODS, COST_RECOGNITION_POLICIES, CYCLE_STATUSES, AREA_UNITS,
  type ProductionCycle, type CropFarm, type CropField,
} from "@/lib/api/generic-crop-production"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import { fmtMoney as fmt } from "@/lib/currency"
import { companyToday } from "@/lib/regional/business-time"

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

export default function ProductionCyclesPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [cycles, setCycles] = useState<ProductionCycle[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [farms, setFarms] = useState<CropFarm[]>([])
  const [fields, setFields] = useState<CropField[]>([])
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)

  const [form, setForm] = useState({
    cycleName: "", genericProductId: "", genericFarmId: "", genericFieldId: "",
    cropVariety: "", harvestMethod: "Single", productionStartDate: companyToday(),
    plantingDate: "", expectedHarvestStartDate: "", expectedCompletionDate: "",
    productionArea: "", areaUnit: "acres", expectedTotalYield: "", yieldUnit: "kg",
    estimatedProductionBudget: "0", costingMethod: "Automatic",
    costRecognitionPolicy: "ExpenseAsIncurred", notes: "",
  })

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!farmId) return
    setLoading(true)
    Promise.all([getProductionCycles(farmId), getProducts(), getCropFarms(farmId), getCropFields(farmId)])
      .then(([c, p, f, fl]) => {
        setCycles(c); setProducts(p.filter((x) => x.canSell !== false)); setFarms(f); setFields(fl)
      })
      .catch((e) => toast({ title: "Could not load", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
    // Open new dialog from query param
    if (new URLSearchParams(window.location.search).get("new") === "1") setDialogOpen(true)
  }, [farmId, activeFarmType, router, toast])

  const filtered = useMemo(() => {
    let list = cycles
    if (statusFilter !== "all") list = list.filter((c) => c.status === statusFilter)
    const q = search.trim().toLowerCase()
    if (q) list = list.filter((c) => [c.cycleName, c.productName, c.farmName, c.cropVariety].some((v) => (v ?? "").toLowerCase().includes(q)))
    return list
  }, [cycles, statusFilter, search])

  const handleSave = async (startAfter: boolean) => {
    if (!form.cycleName.trim()) { toast({ title: "Cycle name is required", variant: "destructive" }); return }
    if (!form.genericProductId) { toast({ title: "Select the product being produced", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = {
        cycleName: form.cycleName.trim(),
        genericProductId: Number(form.genericProductId),
        genericFarmId: form.genericFarmId ? Number(form.genericFarmId) : null,
        genericFieldId: form.genericFieldId ? Number(form.genericFieldId) : null,
        cropVariety: form.cropVariety || null,
        harvestMethod: form.harvestMethod,
        productionStartDate: form.productionStartDate || null,
        plantingDate: form.plantingDate || null,
        expectedHarvestStartDate: form.expectedHarvestStartDate || null,
        expectedCompletionDate: form.expectedCompletionDate || null,
        productionArea: form.productionArea ? Number(form.productionArea) : null,
        areaUnit: form.areaUnit,
        expectedTotalYield: form.expectedTotalYield ? Number(form.expectedTotalYield) : null,
        yieldUnit: form.yieldUnit,
        estimatedProductionBudget: Number(form.estimatedProductionBudget) || 0,
        costingMethod: form.costingMethod,
        costRecognitionPolicy: form.costRecognitionPolicy,
        notes: form.notes || null,
        status: startAfter ? "Active" : "Draft",
      }
      const result = await saveProductionCycle(farmId, data)
      toast({ title: startAfter ? "Production cycle started" : "Draft saved" })
      setDialogOpen(false)
      router.push(`/generic-crop-production/cycles/${result.id}`)
    } catch (e: any) {
      toast({ title: "Error", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: cycles.length }
    for (const c of cycles) counts[c.status] = (counts[c.status] ?? 0) + 1
    return counts
  }, [cycles])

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
              <Sprout className="h-6 w-6 text-emerald-600" /> Production Cycles
            </h1>
            <Button onClick={() => setDialogOpen(true)} className="bg-emerald-600 hover:bg-emerald-700">
              <Plus className="h-4 w-4 mr-1" /> New Cycle
            </Button>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
          ) : (
            <>
              {/* Filters */}
              <div className="flex flex-wrap items-center gap-3 mb-4">
                <div className="relative flex-1 max-w-xs">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input className="pl-10" placeholder="Search cycles..." value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <Tabs value={statusFilter} onValueChange={setStatusFilter}>
                  <TabsList>
                    <TabsTrigger value="all">All ({statusCounts.all})</TabsTrigger>
                    {["Draft", "Active", "Harvesting", "HarvestCompleted", "Finalized"].map((s) =>
                      (statusCounts[s] ?? 0) > 0 && <TabsTrigger key={s} value={s}>{s === "HarvestCompleted" ? "Completed" : s} ({statusCounts[s]})</TabsTrigger>
                    )}
                  </TabsList>
                </Tabs>
              </div>

              {/* Table */}
              {filtered.length === 0 ? (
                <Card>
                  <CardContent className="py-12 text-center">
                    <Sprout className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                    <p className="text-slate-500">No production cycles found.</p>
                    <Button size="sm" variant="outline" className="mt-3" onClick={() => setDialogOpen(true)}>
                      <Plus className="h-4 w-4 mr-1" /> Create one
                    </Button>
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Cycle</TableHead>
                          <TableHead>Product</TableHead>
                          <TableHead>Farm / Field</TableHead>
                          <TableHead>Method</TableHead>
                          <TableHead className="text-right">Costs</TableHead>
                          <TableHead className="text-right">Harvested</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filtered.map((c) => (
                          <TableRow key={c.genericProductionCycleId} className="cursor-pointer hover:bg-slate-50"
                            onClick={() => router.push(`/generic-crop-production/cycles/${c.genericProductionCycleId}`)}>
                            <TableCell>
                              <p className="font-medium">{c.cycleName}</p>
                              {c.cropVariety && <p className="text-xs text-slate-500">{c.cropVariety}</p>}
                            </TableCell>
                            <TableCell>{c.productName ?? "—"}</TableCell>
                            <TableCell>
                              {c.farmName ?? "—"}
                              {c.fieldName && <span className="text-xs text-slate-400"> / {c.fieldName}</span>}
                            </TableCell>
                            <TableCell className="text-xs">{c.harvestMethod}</TableCell>
                            <TableCell className="text-right font-medium">{fmt(c.totalCosts)}</TableCell>
                            <TableCell className="text-right">
                              {c.totalHarvested > 0 ? `${c.totalHarvested.toLocaleString()} ${c.yieldUnit}` : "—"}
                            </TableCell>
                            <TableCell>
                              <Badge className={statusBadge(c.status)}>{c.status === "HarvestCompleted" ? "Completed" : c.status}</Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}
            </>
          )}

          {/* New Production Cycle Dialog */}
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2"><Sprout className="h-5 w-5 text-emerald-600" /> New Production Cycle</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <Label>Cycle Name *</Label>
                    <Input value={form.cycleName} onChange={(e) => setForm((f) => ({ ...f, cycleName: e.target.value }))} placeholder="e.g. Maize — Season 1" />
                  </div>
                  <div>
                    <Label>Product Being Produced *</Label>
                    <Select value={form.genericProductId} onValueChange={(v) => setForm((f) => ({ ...f, genericProductId: v }))}>
                      <SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger>
                      <SelectContent>
                        {products.map((p) => <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Crop Variety</Label>
                    <Input value={form.cropVariety} onChange={(e) => setForm((f) => ({ ...f, cropVariety: e.target.value }))} placeholder="e.g. Yellow Dent" />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label>Harvest Method</Label>
                    <Select value={form.harvestMethod} onValueChange={(v) => setForm((f) => ({ ...f, harvestMethod: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{HARVEST_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Production Start Date</Label>
                    <Input type="date" value={form.productionStartDate} onChange={(e) => setForm((f) => ({ ...f, productionStartDate: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Planting Date</Label>
                    <Input type="date" value={form.plantingDate} onChange={(e) => setForm((f) => ({ ...f, plantingDate: e.target.value }))} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Farm</Label>
                    <Select value={form.genericFarmId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, genericFarmId: v === "__none__" ? "" : v }))}>
                      <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">— none —</SelectItem>
                        {farms.filter((f) => f.isActive).map((f) => <SelectItem key={f.genericFarmId} value={String(f.genericFarmId)}>{f.farmName}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Field / Plot</Label>
                    <Select value={form.genericFieldId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, genericFieldId: v === "__none__" ? "" : v }))}>
                      <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">— none —</SelectItem>
                        {fields.filter((f) => f.isActive && (!form.genericFarmId || f.genericFarmId === Number(form.genericFarmId)))
                          .map((f) => <SelectItem key={f.genericFieldId} value={String(f.genericFieldId)}>{f.fieldName}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label>Production Area</Label>
                    <NumberInput step="0.01" min="0" value={form.productionArea} onChange={(e) => setForm((f) => ({ ...f, productionArea: e.target.value }))} placeholder="0" />
                  </div>
                  <div>
                    <Label>Area Unit</Label>
                    <Select value={form.areaUnit} onValueChange={(v) => setForm((f) => ({ ...f, areaUnit: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{AREA_UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Estimated Budget</Label>
                    <NumberInput step="0.01" min="0" value={form.estimatedProductionBudget} onChange={(e) => setForm((f) => ({ ...f, estimatedProductionBudget: e.target.value }))} />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label>Expected Total Yield</Label>
                    <NumberInput step="0.01" min="0" value={form.expectedTotalYield} onChange={(e) => setForm((f) => ({ ...f, expectedTotalYield: e.target.value }))} placeholder="0" />
                  </div>
                  <div>
                    <Label>Yield Unit</Label>
                    <Input value={form.yieldUnit} onChange={(e) => setForm((f) => ({ ...f, yieldUnit: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Expected Harvest Start</Label>
                    <Input type="date" value={form.expectedHarvestStartDate} onChange={(e) => setForm((f) => ({ ...f, expectedHarvestStartDate: e.target.value }))} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Costing Method</Label>
                    <Select value={form.costingMethod} onValueChange={(v) => setForm((f) => ({ ...f, costingMethod: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{COSTING_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Cost Recognition</Label>
                    <Select value={form.costRecognitionPolicy} onValueChange={(v) => setForm((f) => ({ ...f, costRecognitionPolicy: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{COST_RECOGNITION_POLICIES.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>

                <div>
                  <Label>Notes</Label>
                  <Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} />
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button variant="outline" onClick={() => handleSave(false)} disabled={saving}>
                  {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Save as Draft
                </Button>
                <Button onClick={() => handleSave(true)} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700">
                  {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Start Production
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
