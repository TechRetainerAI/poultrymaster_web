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
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { ArrowLeft, DollarSign, Loader2, Plus, Search } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getProductionCycles, getProductionCosts, saveProductionCost,
  COST_CATEGORIES, type ProductionCycle, type ProductionCost,
} from "@/lib/api/generic-crop-production"
import { fmtMoney as fmt } from "@/lib/currency"
import { companyToday } from "@/lib/regional/business-time"

export default function ProductionCostsPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [cycles, setCycles] = useState<ProductionCycle[]>([])
  const [allCosts, setAllCosts] = useState<{ cycle: ProductionCycle; costs: ProductionCost[] }[]>([])
  const [search, setSearch] = useState("")
  const [cycleFilter, setCycleFilter] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)

  const [form, setForm] = useState({
    genericProductionCycleId: "", description: "", costCategory: "Other",
    costAmount: "", allocationMethod: "Direct", allocationPercent: "",
    costDate: companyToday(),
  })

  const load = async () => {
    if (!farmId) return
    setLoading(true)
    try {
      const cycs = await getProductionCycles(farmId)
      setCycles(cycs)
      const activeCycles = cycs.filter((c) => !["Cancelled"].includes(c.status))
      const costsPerCycle = await Promise.all(activeCycles.map(async (c) => ({
        cycle: c,
        costs: await getProductionCosts(farmId, c.genericProductionCycleId).catch(() => []),
      })))
      setAllCosts(costsPerCycle)
    } catch (e: any) {
      toast({ title: "Could not load", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId, activeFarmType])

  const flatCosts = useMemo(() => {
    let list = allCosts.flatMap((cc) => cc.costs.map((cost) => ({ ...cost, cycleName: cc.cycle.cycleName, productName: cc.cycle.productName })))
    if (cycleFilter !== "all") list = list.filter((c) => String(c.genericProductionCycleId) === cycleFilter)
    const q = search.trim().toLowerCase()
    if (q) list = list.filter((c) => [c.description, c.cycleName, c.costCategory].some((v) => (v ?? "").toLowerCase().includes(q)))
    return list.sort((a, b) => (b.costDate ?? "").localeCompare(a.costDate ?? ""))
  }, [allCosts, cycleFilter, search])

  const totalAllocated = flatCosts.reduce((s, c) => s + c.allocatedAmount, 0)

  const handleSave = async () => {
    if (!form.genericProductionCycleId) { toast({ title: "Select a production cycle", variant: "destructive" }); return }
    if (!Number(form.costAmount)) { toast({ title: "Enter a cost amount", variant: "destructive" }); return }
    setSaving(true)
    try {
      const amt = Number(form.costAmount)
      await saveProductionCost(farmId, {
        genericProductionCycleId: Number(form.genericProductionCycleId),
        description: form.description || null,
        costCategory: form.costCategory,
        sourceType: "Manual",
        costAmount: amt,
        allocatedAmount: form.allocationMethod === "Percentage" && form.allocationPercent
          ? Math.round(amt * Number(form.allocationPercent) / 100 * 100) / 100
          : amt,
        allocationMethod: form.allocationMethod,
        allocationPercent: form.allocationPercent ? Number(form.allocationPercent) : null,
        costDate: form.costDate || null,
      } as any)
      toast({ title: "Production cost recorded" })
      setDialogOpen(false)
      setForm({ genericProductionCycleId: "", description: "", costCategory: "Other", costAmount: "", allocationMethod: "Direct", allocationPercent: "", costDate: companyToday() })
      await load()
    } catch (e: any) {
      toast({ title: "Error", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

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
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <DollarSign className="h-6 w-6 text-amber-600" /> Production Costs
              </h1>
              <p className="text-sm text-slate-500 mt-1">Track and allocate costs to production cycles.</p>
            </div>
            <Button onClick={() => setDialogOpen(true)} className="bg-amber-600 hover:bg-amber-700">
              <Plus className="h-4 w-4 mr-1" /> Add Cost
            </Button>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
          ) : (
            <>
              {/* Summary */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Total Allocated</p>
                    <p className="text-xl font-bold">{fmt(totalAllocated)}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Cost Records</p>
                    <p className="text-xl font-bold">{flatCosts.length}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Active Cycles</p>
                    <p className="text-xl font-bold">{cycles.filter((c) => ["Active", "Harvesting"].includes(c.status)).length}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-slate-500 uppercase">Categories Used</p>
                    <p className="text-xl font-bold">{new Set(flatCosts.map((c) => c.costCategory)).size}</p>
                  </CardContent>
                </Card>
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-3 mb-4">
                <div className="relative flex-1 max-w-xs">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input className="pl-10" placeholder="Search costs..." value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <Select value={cycleFilter} onValueChange={setCycleFilter}>
                  <SelectTrigger className="w-56"><SelectValue placeholder="All cycles" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All cycles</SelectItem>
                    {cycles.filter((c) => c.status !== "Cancelled").map((c) => (
                      <SelectItem key={c.genericProductionCycleId} value={String(c.genericProductionCycleId)}>{c.cycleName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Table */}
              {flatCosts.length === 0 ? (
                <Card>
                  <CardContent className="py-12 text-center">
                    <DollarSign className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                    <p className="text-slate-500">No production costs recorded yet.</p>
                    <p className="text-xs text-slate-400 mt-1">Add costs manually or link expenses to production cycles.</p>
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Cycle</TableHead>
                          <TableHead>Description</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead>Source</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                          <TableHead className="text-right">Allocated</TableHead>
                          <TableHead>Date</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {flatCosts.map((c) => (
                          <TableRow key={c.genericProductionCostId}>
                            <TableCell>
                              <Link href={`/generic-crop-production/cycles/${c.genericProductionCycleId}`} className="text-blue-600 hover:underline font-medium">
                                {(c as any).cycleName}
                              </Link>
                            </TableCell>
                            <TableCell>{c.description ?? "—"}</TableCell>
                            <TableCell><Badge variant="outline" className="text-xs">{c.costCategory ?? "—"}</Badge></TableCell>
                            <TableCell className="text-xs text-slate-500">{c.sourceType}</TableCell>
                            <TableCell className="text-right">{fmt(c.costAmount)}</TableCell>
                            <TableCell className="text-right font-medium">{fmt(c.allocatedAmount)}</TableCell>
                            <TableCell className="text-xs">{c.costDate?.slice(0, 10) ?? "—"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}
            </>
          )}

          {/* Add Cost Dialog */}
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2"><DollarSign className="h-5 w-5 text-amber-600" /> Add Production Cost</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div>
                  <Label>Production Cycle *</Label>
                  <Select value={form.genericProductionCycleId} onValueChange={(v) => setForm((f) => ({ ...f, genericProductionCycleId: v }))}>
                    <SelectTrigger><SelectValue placeholder="Select cycle" /></SelectTrigger>
                    <SelectContent>
                      {cycles.filter((c) => !["Cancelled", "Finalized"].includes(c.status)).map((c) => (
                        <SelectItem key={c.genericProductionCycleId} value={String(c.genericProductionCycleId)}>
                          {c.cycleName} {c.productName ? `(${c.productName})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Category</Label>
                    <Select value={form.costCategory} onValueChange={(v) => setForm((f) => ({ ...f, costCategory: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {COST_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Date</Label>
                    <Input type="date" value={form.costDate} onChange={(e) => setForm((f) => ({ ...f, costDate: e.target.value }))} />
                  </div>
                </div>
                <div>
                  <Label>Description</Label>
                  <Input value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="e.g. Fertilizer for Season 1" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Cost Amount *</Label>
                    <NumberInput step="0.01" min="0" value={form.costAmount} onChange={(e) => setForm((f) => ({ ...f, costAmount: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Allocation Method</Label>
                    <Select value={form.allocationMethod} onValueChange={(v) => setForm((f) => ({ ...f, allocationMethod: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Direct">Direct (100%)</SelectItem>
                        <SelectItem value="Percentage">Percentage</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {form.allocationMethod === "Percentage" && (
                  <div>
                    <Label>Allocation Percentage</Label>
                    <NumberInput step="0.01" min="0" max="100" value={form.allocationPercent} onChange={(e) => setForm((f) => ({ ...f, allocationPercent: e.target.value }))} placeholder="e.g. 60" />
                    {Number(form.costAmount) > 0 && Number(form.allocationPercent) > 0 && (
                      <p className="text-xs text-slate-500 mt-1">Allocated: {fmt(Number(form.costAmount) * Number(form.allocationPercent) / 100)}</p>
                    )}
                  </div>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button onClick={handleSave} disabled={saving} className="bg-amber-600 hover:bg-amber-700">
                  {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Save Cost
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
