"use client"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { Plus, Search, Sprout, Pencil, Trash2 } from "lucide-react"
import { ProduceShell } from "@/components/generic/produce/produce-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { type ProduceHarvest, getHarvests, createHarvest, updateHarvest, deleteHarvest } from "@/lib/api/generic-produce"
import { getProductionCycles, getCropFarms, getCropFields, COSTING_METHODS, type ProductionCycle, type CropFarm, type CropField } from "@/lib/api/generic-crop-production"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import { useAuthStore } from "@/lib/store/auth-store"

import { companyToday } from "@/lib/regional/business-time"
export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const GRADES = ["A", "B", "C"]

function Content() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<ProduceHarvest[]>([])
  const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ProduceHarvest | null>(null)
  const [saving, setSaving] = useState(false)

  // Enhanced data
  const [cycles, setCycles] = useState<ProductionCycle[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [farms, setFarms] = useState<CropFarm[]>([])
  const [fields, setFields] = useState<CropField[]>([])

  const [form, setForm] = useState({
    producename: "", variety: "", harvestdate: "", quantity: "0", unit: "kg",
    qualitygrade: "A", farmername: "", farmlocation: "", costperunit: "0", totalcost: "0",
    // Enhanced fields (668)
    genericProductionCycleId: "", genericProductId: "", costingMethod: "Manual",
    saleableQuantity: "", rejectedQuantity: "0", genericFarmId: "", genericFieldId: "",
    harvestReference: "", notes: "",
  })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [h, c, p, f, fl] = await Promise.all([
        getHarvests(),
        farmId ? getProductionCycles(farmId).catch(() => []) : Promise.resolve([]),
        getProducts().catch(() => []),
        farmId ? getCropFarms(farmId).catch(() => []) : Promise.resolve([]),
        farmId ? getCropFields(farmId).catch(() => []) : Promise.resolve([]),
      ])
      setData(h); setCycles(c); setProducts(p); setFarms(f); setFields(fl)
    } catch (e: any) {
      toast({ title: "Could not load", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast, farmId])

  useEffect(() => { load() }, [load])

  const newest = useMemo(() => [...data].sort((a, b) => (b.harvestdate ?? "").localeCompare(a.harvestdate ?? "") || b.id - a.id), [data])
  const lastUnitFor = (produce?: string) => {
    const p = (produce ?? "").trim().toLowerCase()
    const hit = p ? newest.find((h) => (h.producename ?? "").trim().toLowerCase() === p && h.unit) : undefined
    return hit?.unit ?? newest.find((h) => h.unit)?.unit ?? "kg"
  }
  const knownUnits = useMemo(() => Array.from(new Map(newest.filter((h) => h.unit?.trim()).map((h) => [h.unit.trim().toLowerCase(), h.unit.trim()])).values()), [newest])
  const [unitTouched, setUnitTouched] = useState(false)

  const openNew = () => {
    setEditing(null); setUnitTouched(false)
    setForm({
      producename: "", variety: "", harvestdate: companyToday(), quantity: "0", unit: lastUnitFor(),
      qualitygrade: "A", farmername: "", farmlocation: "", costperunit: "0", totalcost: "0",
      genericProductionCycleId: "", genericProductId: "", costingMethod: "Manual",
      saleableQuantity: "", rejectedQuantity: "0", genericFarmId: "", genericFieldId: "",
      harvestReference: "", notes: "",
    })
    setDialogOpen(true)
  }

  const openEdit = (h: ProduceHarvest) => {
    setEditing(h); setUnitTouched(true)
    setForm({
      producename: h.producename ?? "", variety: h.variety ?? "",
      harvestdate: h.harvestdate?.slice(0, 10) ?? "", quantity: String(h.quantity),
      unit: h.unit, qualitygrade: h.qualitygrade, farmername: h.farmername ?? "",
      farmlocation: h.farmlocation ?? "", costperunit: String(h.costperunit), totalcost: String(h.totalcost),
      genericProductionCycleId: String((h as any).genericproductioncycleid ?? ""),
      genericProductId: String((h as any).genericproductid ?? ""),
      costingMethod: (h as any).costingmethod ?? "Manual",
      saleableQuantity: String((h as any).saleablequantity ?? ""),
      rejectedQuantity: String((h as any).rejectedquantity ?? "0"),
      genericFarmId: String((h as any).genericfarmid ?? ""),
      genericFieldId: String((h as any).genericfieldid ?? ""),
      harvestReference: (h as any).harvestreference ?? "",
      notes: (h as any).notes ?? "",
    })
    setDialogOpen(true)
  }

  // When a production cycle is selected, auto-fill product, farm, field
  const onCycleChange = (cycleId: string) => {
    setForm((f) => ({ ...f, genericProductionCycleId: cycleId }))
    if (cycleId) {
      const cycle = cycles.find((c) => c.genericProductionCycleId === Number(cycleId))
      if (cycle) {
        const product = products.find((p) => p.genericProductId === cycle.genericProductId)
        setForm((f) => ({
          ...f,
          genericProductionCycleId: cycleId,
          genericProductId: cycle.genericProductId ? String(cycle.genericProductId) : f.genericProductId,
          producename: product?.productName ?? cycle.productName ?? f.producename,
          genericFarmId: cycle.genericFarmId ? String(cycle.genericFarmId) : f.genericFarmId,
          genericFieldId: cycle.genericFieldId ? String(cycle.genericFieldId) : f.genericFieldId,
          variety: cycle.cropVariety ?? f.variety,
          unit: cycle.yieldUnit ?? f.unit,
        }))
      }
    }
  }

  const save = async () => {
    if (!form.producename.trim()) { toast({ title: "Produce name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const d = {
        ...form,
        quantity: parseFloat(form.quantity) || 0,
        costperunit: parseFloat(form.costperunit) || 0,
        totalcost: parseFloat(form.totalcost) || 0,
        // Enhanced fields sent as extra data
        genericProductionCycleId: form.genericProductionCycleId ? Number(form.genericProductionCycleId) : null,
        genericProductId: form.genericProductId ? Number(form.genericProductId) : null,
        costingMethod: form.costingMethod,
        saleableQuantity: form.saleableQuantity ? parseFloat(form.saleableQuantity) : null,
        rejectedQuantity: parseFloat(form.rejectedQuantity) || 0,
        genericFarmId: form.genericFarmId ? Number(form.genericFarmId) : null,
        genericFieldId: form.genericFieldId ? Number(form.genericFieldId) : null,
        harvestReference: form.harvestReference || null,
        notes: form.notes || null,
      }
      if (editing) {
        await updateHarvest(editing.id, d)
        toast({ title: "Updated" })
      } else {
        await createHarvest(d)
        toast({ title: "Harvest logged" })
      }
      setDialogOpen(false)
      load()
    } catch (e: any) {
      toast({ title: "Error", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const handleDelete = async (h: ProduceHarvest) => {
    if (!confirm("Delete this harvest record?")) return
    try { await deleteHarvest(h.id); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const qtyByUnit = useMemo(() =>
    Array.from(data.reduce((m, h) => {
      const label = (h.unit ?? "").trim() || "units"
      const k = label.toLowerCase()
      const cur = m.get(k)
      m.set(k, { label: cur?.label ?? label, qty: (cur?.qty ?? 0) + (Number(h.quantity) || 0) })
      return m
    }, new Map<string, { label: string; qty: number }>()).values()),
    [data],
  )

  const filtered = data.filter((h) => !search || (h.producename ?? "").toLowerCase().includes(search.toLowerCase()) || (h.farmername ?? "").toLowerCase().includes(search.toLowerCase()))

  const activeCycles = cycles.filter((c) => !["Cancelled", "Finalized"].includes(c.status))

  return (
    <ProduceShell title="Harvest Log" wide subtitle="Record harvested produce, track costs and link to production cycles"
      actions={<Button className="bg-green-700 hover:bg-green-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Log Harvest</Button>}>
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Entries</p><p className="text-lg font-semibold">{data.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Qty</p>{qtyByUnit.length === 0 ? <p className="text-lg font-semibold">0</p> : qtyByUnit.map((u) => <p key={u.label} className="text-lg font-semibold">{u.qty.toLocaleString(undefined, { maximumFractionDigits: 2 })} {u.label}</p>)}</div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Cost</p><p className="text-lg font-semibold">{fmt(data.reduce((s, h) => s + h.totalcost, 0))}</p></div>
      </div>

      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search produce or farmer..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>

      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : filtered.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center"><Sprout className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No harvest logged.</p></div>
      ) : (
        <div className="space-y-2">{filtered.map((h) => (
          <div key={h.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium">{h.producename}</span>
                {h.variety && <span className="text-xs text-slate-400">({h.variety})</span>}
                <Badge variant="outline" className="bg-green-50 text-green-800">Grade {h.qualitygrade}</Badge>
                {(h as any).genericproductioncycleid && <Badge variant="outline" className="bg-emerald-50 text-emerald-700 text-xs">Cycle linked</Badge>}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {h.harvestdate?.slice(0, 10)} · {h.farmername || "—"}{h.farmlocation ? ` · ${h.farmlocation}` : ""}
              </p>
            </div>
            <div className="text-right text-sm">
              <p className="font-medium">{h.quantity} {h.unit}</p>
              <p className="text-xs text-slate-500">{fmt(h.totalcost)}</p>
            </div>
            {isAdmin && (
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => openEdit(h)}><Pencil className="h-4 w-4" /></Button>
                <Button variant="ghost" size="icon" onClick={() => handleDelete(h)}><Trash2 className="h-4 w-4 text-red-500" /></Button>
              </div>
            )}
          </div>
        ))}</div>
      )}

      {/* Enhanced Harvest Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Edit Harvest" : "Log Harvest"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {/* Production Cycle Link */}
            {activeCycles.length > 0 && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2">
                <Label className="text-sm font-medium text-emerald-800">Production Cycle</Label>
                <Select value={form.genericProductionCycleId || "__none__"} onValueChange={(v) => onCycleChange(v === "__none__" ? "" : v)}>
                  <SelectTrigger><SelectValue placeholder="Not linked to a cycle" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Not linked to a production cycle</SelectItem>
                    {activeCycles.map((c) => (
                      <SelectItem key={c.genericProductionCycleId} value={String(c.genericProductionCycleId)}>
                        {c.cycleName} {c.productName ? `(${c.productName})` : ""} — {c.status}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-emerald-600">Linking to a cycle auto-fills product, farm and variety.</p>
              </div>
            )}

            {/* Harvest Information */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Produce *</Label>
                <Input value={form.producename} onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, producename: v, unit: unitTouched ? f.unit : lastUnitFor(v) })) }} />
              </div>
              <div>
                <Label>Product (catalog)</Label>
                <Select value={form.genericProductId || "__none__"} onValueChange={(v) => {
                  setForm((f) => ({ ...f, genericProductId: v === "__none__" ? "" : v }))
                  if (v !== "__none__") {
                    const p = products.find((x) => x.genericProductId === Number(v))
                    if (p) setForm((f) => ({ ...f, genericProductId: v, producename: f.producename || p.productName }))
                  }
                }}>
                  <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— none —</SelectItem>
                    {products.map((p) => <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Variety</Label>
                <Input value={form.variety} onChange={(e) => setForm((f) => ({ ...f, variety: e.target.value }))} />
              </div>
              <div>
                <Label>Harvest Date</Label>
                <Input type="date" value={form.harvestdate} onChange={(e) => setForm((f) => ({ ...f, harvestdate: e.target.value }))} />
              </div>
              <div>
                <Label>Grade</Label>
                <Select value={form.qualitygrade} onValueChange={(v) => setForm((f) => ({ ...f, qualitygrade: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{GRADES.map((g) => <SelectItem key={g} value={g}>Grade {g}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label>Harvest Reference</Label>
                <Input value={form.harvestReference} onChange={(e) => setForm((f) => ({ ...f, harvestReference: e.target.value }))} placeholder="e.g. H-001" />
              </div>
            </div>

            {/* Quantity */}
            <div className="grid grid-cols-4 gap-3">
              <div>
                <Label>Total Quantity *</Label>
                <NumberInput step="0.1" min="0" value={form.quantity} onChange={(e) => {
                  const q = parseFloat(e.target.value) || 0
                  setForm((f) => ({ ...f, quantity: e.target.value, totalcost: String(q * (parseFloat(f.costperunit) || 0)), saleableQuantity: f.saleableQuantity || e.target.value }))
                }} />
              </div>
              <div>
                <Label>Unit</Label>
                <Input list="harvest-units" placeholder="e.g. kg, bags" value={form.unit} onChange={(e) => { setUnitTouched(true); setForm((f) => ({ ...f, unit: e.target.value })) }} />
                <datalist id="harvest-units">{knownUnits.map((u) => <option key={u} value={u} />)}</datalist>
              </div>
              <div>
                <Label>Saleable Qty</Label>
                <NumberInput step="0.1" min="0" value={form.saleableQuantity} onChange={(e) => setForm((f) => ({ ...f, saleableQuantity: e.target.value }))} />
              </div>
              <div>
                <Label>Rejected Qty</Label>
                <NumberInput step="0.1" min="0" value={form.rejectedQuantity} onChange={(e) => setForm((f) => ({ ...f, rejectedQuantity: e.target.value }))} />
              </div>
            </div>

            {/* Cost */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Costing Method</Label>
                <Select value={form.costingMethod} onValueChange={(v) => setForm((f) => ({ ...f, costingMethod: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{COSTING_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label>Cost / Unit</Label>
                <NumberInput step="0.01" min="0" value={form.costperunit} onChange={(e) => {
                  const c = parseFloat(e.target.value) || 0
                  setForm((f) => ({ ...f, costperunit: e.target.value, totalcost: String(c * (parseFloat(f.quantity) || 0)) }))
                }} />
              </div>
              <div>
                <Label>Total Cost</Label>
                <NumberInput step="0.01" min="0" value={form.totalcost} onChange={(e) => setForm((f) => ({ ...f, totalcost: e.target.value }))} />
              </div>
            </div>

            {/* Farm & Location */}
            <div className="grid grid-cols-2 gap-3">
              {farms.length > 0 ? (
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
              ) : (
                <div>
                  <Label>Farmer</Label>
                  <Input value={form.farmername} onChange={(e) => setForm((f) => ({ ...f, farmername: e.target.value }))} />
                </div>
              )}
              {fields.length > 0 ? (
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
              ) : (
                <div>
                  <Label>Location</Label>
                  <Input value={form.farmlocation} onChange={(e) => setForm((f) => ({ ...f, farmlocation: e.target.value }))} />
                </div>
              )}
            </div>

            <div>
              <Label>Notes</Label>
              <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-green-700 hover:bg-green-800" onClick={save} disabled={saving}>
              {saving ? "Saving..." : editing ? "Update" : "Log Harvest"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ProduceShell>
  )
}
