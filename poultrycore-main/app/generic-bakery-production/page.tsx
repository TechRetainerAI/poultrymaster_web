"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Factory, Trash2, Pencil, Hash } from "lucide-react"
import { BakeryShell } from "@/components/generic/bakery/bakery-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { type ProductionBatch, type BakeryRecipe, getProduction, createBatch, updateBatch, deleteBatch, getRecipes } from "@/lib/api/generic-bakery"

export default function ProductionPage() { return <Suspense fallback={null}><Production /></Suspense> }

const STATUSES = ["Planned", "InProgress", "Completed", "Cancelled"]
const SHIFTS = ["Morning", "Afternoon", "Night"]
const STATUS_COLORS: Record<string, string> = { Planned: "bg-blue-100 text-blue-800", InProgress: "bg-yellow-100 text-yellow-800", Completed: "bg-green-100 text-green-800", Cancelled: "bg-slate-100 text-slate-800" }

function Production() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [batches, setBatches] = useState<ProductionBatch[]>([])
  const [recipes, setRecipes] = useState<BakeryRecipe[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ProductionBatch | null>(null)
  const [form, setForm] = useState({ genericbakeryrecipeid: "", recipename: "", productiondate: new Date().toISOString().slice(0, 10), shiftname: "Morning", plannedqty: "0", actualqty: "0", wasteqty: "0", status: "Planned", bakernames: "", notes: "" })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [b, r] = await Promise.all([getProduction(), getRecipes()]); setBatches(b); setRecipes(r) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ genericbakeryrecipeid: "", recipename: "", productiondate: new Date().toISOString().slice(0, 10), shiftname: "Morning", plannedqty: "0", actualqty: "0", wasteqty: "0", status: "Planned", bakernames: "", notes: "" }); setDialogOpen(true) }
  const openEdit = (b: ProductionBatch) => { setEditing(b); setForm({ genericbakeryrecipeid: b.genericbakeryrecipeid ? String(b.genericbakeryrecipeid) : "", recipename: b.recipename, productiondate: b.productiondate, shiftname: b.shiftname ?? "Morning", plannedqty: String(b.plannedqty), actualqty: String(b.actualqty), wasteqty: String(b.wasteqty), status: b.status, bakernames: b.bakernames ?? "", notes: b.notes ?? "" }); setDialogOpen(true) }

  const save = async () => {
    if (!form.recipename.trim()) { toast({ title: "Recipe name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...form, genericbakeryrecipeid: form.genericbakeryrecipeid ? parseInt(form.genericbakeryrecipeid) : null, plannedqty: parseInt(form.plannedqty) || 0, actualqty: parseInt(form.actualqty) || 0, wasteqty: parseInt(form.wasteqty) || 0 }
      if (editing) { await updateBatch(editing.genericbakeryproductionid, data); toast({ title: "Updated" }) }
      else { await createBatch(data); toast({ title: "Batch created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }

  const handleDelete = async (b: ProductionBatch) => { if (!confirm("Delete this batch?")) return; try { await deleteBatch(b.genericbakeryproductionid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const selectRecipe = (recipeId: string) => {
    const r = recipes.find((rc) => String(rc.genericbakeryrecipeid) === recipeId)
    setForm((f) => ({ ...f, genericbakeryrecipeid: recipeId, recipename: r?.recipename ?? "" }))
  }

  const filtered = batches.filter((b) => { const q = search.toLowerCase(); return (!q || b.recipename.toLowerCase().includes(q) || (b.batchnumber ?? "").toLowerCase().includes(q)) && (filterStatus === "all" || b.status === filterStatus) })
  const todayBatches = batches.filter((b) => b.productiondate === new Date().toISOString().slice(0, 10))
  const todayProduced = todayBatches.reduce((s, b) => s + b.actualqty, 0)

  return (
    <BakeryShell title="Daily Production" wide subtitle="Plan and track baking batches, link to recipes for auto-costing"
      actions={<Button className="bg-amber-600 hover:bg-amber-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Batch</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Batches</p><p className="text-lg font-semibold">{batches.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Today&apos;s Batches</p><p className="text-lg font-semibold">{todayBatches.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Today Produced</p><p className="text-lg font-semibold text-green-700">{todayProduced}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Today Waste</p><p className="text-lg font-semibold text-red-700">{todayBatches.reduce((s, b) => s + b.wasteqty, 0)}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search by recipe or batch #..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Factory className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{batches.length === 0 ? "No production batches yet." : "No batches match."}</p></div>
      : <div className="space-y-2">{filtered.map((b) => {
        const yieldPct = b.plannedqty > 0 ? Math.round((b.actualqty / b.plannedqty) * 100) : 0
        return (
          <div key={b.genericbakeryproductionid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                {b.batchnumber && <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-mono font-bold text-amber-700 border border-amber-200"><Hash className="h-3 w-3" />{b.batchnumber}</span>}
                <span className="font-medium text-slate-900">{b.recipename}</span>
                <Badge variant="outline" className={STATUS_COLORS[b.status] ?? ""}>{b.status}</Badge>
                {b.shiftname && <Badge variant="outline">{b.shiftname}</Badge>}
              </div>
              <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                <span>{b.productiondate}</span>
                <span>Planned: {b.plannedqty} | Actual: <strong className="text-green-700">{b.actualqty}</strong> | Waste: <strong className="text-red-600">{b.wasteqty}</strong></span>
                {b.plannedqty > 0 && <span>Yield: {yieldPct}%</span>}
                {b.bakernames && <span>Baker(s): {b.bakernames}</span>}
              </div>
            </div>
            <div className="text-right text-sm"><p className="font-medium">{fmt(b.totalcost)}</p><p className="text-xs text-slate-500">{fmt(b.unitcost)}/unit</p></div>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" onClick={() => openEdit(b)}><Pencil className="h-4 w-4" /></Button>
              {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(b)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
            </div>
          </div>
        )
      })}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{editing ? "Edit Batch" : "New Production Batch"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Label>Recipe</Label><Select value={form.genericbakeryrecipeid || "__none__"} onValueChange={(v) => v === "__none__" ? setForm((f) => ({ ...f, genericbakeryrecipeid: "", recipename: "" })) : selectRecipe(v)}><SelectTrigger><SelectValue placeholder="Select a recipe" /></SelectTrigger><SelectContent><SelectItem value="__none__">Manual entry</SelectItem>{recipes.map((r) => <SelectItem key={r.genericbakeryrecipeid} value={String(r.genericbakeryrecipeid)}>{r.recipename} ({r.category})</SelectItem>)}</SelectContent></Select></div>
          {!form.genericbakeryrecipeid && <div className="col-span-2"><Label>Recipe Name *</Label><Input value={form.recipename} onChange={(e) => setForm((f) => ({ ...f, recipename: e.target.value }))} /></div>}
          <div><Label>Date</Label><Input type="date" value={form.productiondate} onChange={(e) => setForm((f) => ({ ...f, productiondate: e.target.value }))} /></div>
          <div><Label>Shift</Label><Select value={form.shiftname} onValueChange={(v) => setForm((f) => ({ ...f, shiftname: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SHIFTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Planned Qty</Label><Input type="number" value={form.plannedqty} onChange={(e) => setForm((f) => ({ ...f, plannedqty: e.target.value }))} /></div>
          <div><Label>Actual Qty</Label><Input type="number" value={form.actualqty} onChange={(e) => setForm((f) => ({ ...f, actualqty: e.target.value }))} /></div>
          <div><Label>Waste Qty</Label><Input type="number" value={form.wasteqty} onChange={(e) => setForm((f) => ({ ...f, wasteqty: e.target.value }))} /></div>
          <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
          <div className="col-span-2"><Label>Baker(s)</Label><Input value={form.bakernames} onChange={(e) => setForm((f) => ({ ...f, bakernames: e.target.value }))} placeholder="e.g. Kwame, Ama" /></div>
          <div className="col-span-2"><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-600 hover:bg-amber-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create Batch"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </BakeryShell>
  )
}
