"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, PackageCheck, Trash2, Pencil, AlertTriangle, CheckCircle } from "lucide-react"
import { WholesalerShell } from "@/components/generic/wholesaler/wholesaler-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { type ReorderRule, getReorderRules, createReorderRule, updateReorderRule, deleteReorderRule } from "@/lib/api/generic-wholesaler"

export default function ReorderPage() { return <Suspense fallback={null}><Reorder /></Suspense> }

function Reorder() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [rules, setRules] = useState<ReorderRule[]>([])
  const [search, setSearch] = useState("")
  const [filterNeedsReorder, setFilterNeedsReorder] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ReorderRule | null>(null)
  const [form, setForm] = useState({ genericproductid: "", productname: "", reorderpoint: "10", reorderquantity: "50", leadtimedays: "3" })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try { setRules(await getReorderRules()) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ genericproductid: "", productname: "", reorderpoint: "10", reorderquantity: "50", leadtimedays: "3" }); setDialogOpen(true) }
  const openEdit = (r: ReorderRule) => { setEditing(r); setForm({ genericproductid: String(r.genericproductid), productname: r.productname, reorderpoint: String(r.reorderpoint), reorderquantity: String(r.reorderquantity), leadtimedays: String(r.leadtimedays) }); setDialogOpen(true) }

  const save = async () => {
    if (!form.productname.trim()) { toast({ title: "Product name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...form, genericproductid: parseInt(form.genericproductid) || 0, reorderpoint: parseInt(form.reorderpoint) || 10, reorderquantity: parseInt(form.reorderquantity) || 50, leadtimedays: parseInt(form.leadtimedays) || 3 }
      if (editing) { await updateReorderRule(editing.genericwholesalerreorderruleid, data); toast({ title: "Updated" }) }
      else { await createReorderRule(data); toast({ title: "Rule added" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const handleDelete = async (r: ReorderRule) => { if (!confirm("Delete this rule?")) return; try { await deleteReorderRule(r.genericwholesalerreorderruleid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const filtered = rules.filter((r) => {
    const q = search.toLowerCase()
    const match = !q || r.productname.toLowerCase().includes(q)
    return match && (!filterNeedsReorder || r.needsreorder)
  })

  const needsReorder = rules.filter((r) => r.needsreorder).length

  return (
    <WholesalerShell title="Reorder Suggestions" wide subtitle="Set reorder points per product and see what needs restocking"
      actions={isAdmin ? <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Rule</Button> : undefined}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Tracked Products</p><p className="text-lg font-semibold">{rules.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Needs Reorder</p><p className="text-lg font-semibold text-red-700">{needsReorder}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">OK</p><p className="text-lg font-semibold text-green-700">{rules.length - needsReorder}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search products..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Button variant={filterNeedsReorder ? "default" : "outline"} size="sm" onClick={() => setFilterNeedsReorder(!filterNeedsReorder)}>
          <AlertTriangle className="h-4 w-4 mr-1" /> {filterNeedsReorder ? "Showing needs reorder" : "Show only needs reorder"}
        </Button>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><PackageCheck className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{rules.length === 0 ? "No reorder rules yet. Add rules to track stock levels." : "No products match your filters."}</p></div>
      : <div className="space-y-2">{filtered.map((r) => (
        <div key={r.genericwholesalerreorderruleid} className={`flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 ${r.needsreorder ? "border-red-200 bg-red-50/50" : ""}`}>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              {r.needsreorder ? <AlertTriangle className="h-4 w-4 text-red-500 shrink-0" /> : <CheckCircle className="h-4 w-4 text-green-500 shrink-0" />}
              <span className="font-medium text-slate-900">{r.productname}</span>
              {r.needsreorder && <Badge variant="outline" className="bg-red-100 text-red-800">Needs Reorder</Badge>}
            </div>
            <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
              <span>Stock: <strong className={r.needsreorder ? "text-red-700" : "text-green-700"}>{r.currentstock}</strong></span>
              <span>Reorder at: {r.reorderpoint}</span>
              <span>Order qty: {r.reorderquantity}</span>
              <span>Lead time: {r.leadtimedays}d</span>
              {r.supplierName && <span>Supplier: {r.supplierName}</span>}
            </div>
          </div>
          <div className="text-right text-sm">
            <p className="text-xs text-slate-500">Cost: {fmt(r.costprice)}</p>
            <p className="text-xs text-slate-500">Sell: {fmt(r.sellingprice)}</p>
          </div>
          <div className="flex gap-1">
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => openEdit(r)}><Pencil className="h-4 w-4" /></Button>}
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(r)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
          </div>
        </div>
      ))}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Reorder Rule" : "Add Reorder Rule"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Product ID *</Label><Input type="number" value={form.genericproductid} onChange={(e) => setForm((f) => ({ ...f, genericproductid: e.target.value }))} placeholder="Product ID from catalog" /></div>
          <div><Label>Product Name *</Label><Input value={form.productname} onChange={(e) => setForm((f) => ({ ...f, productname: e.target.value }))} /></div>
          <div><Label>Reorder Point (min stock)</Label><Input type="number" value={form.reorderpoint} onChange={(e) => setForm((f) => ({ ...f, reorderpoint: e.target.value }))} /></div>
          <div><Label>Reorder Quantity</Label><Input type="number" value={form.reorderquantity} onChange={(e) => setForm((f) => ({ ...f, reorderquantity: e.target.value }))} /></div>
          <div><Label>Lead Time (days)</Label><Input type="number" value={form.leadtimedays} onChange={(e) => setForm((f) => ({ ...f, leadtimedays: e.target.value }))} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Add Rule"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </WholesalerShell>
  )
}
