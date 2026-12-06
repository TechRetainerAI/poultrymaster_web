"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Trash2, Pencil, AlertTriangle } from "lucide-react"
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
import { type WasteEntry, getWaste, createWaste, updateWaste, deleteWaste } from "@/lib/api/generic-bakery"

export default function WastePage() { return <Suspense fallback={null}><Waste /></Suspense> }

const REASONS = ["Stale", "Damaged", "Returned", "Overproduced", "Expired", "Other"]
const REASON_COLORS: Record<string, string> = { Stale: "bg-yellow-100 text-yellow-800", Damaged: "bg-red-100 text-red-800", Returned: "bg-blue-100 text-blue-800", Overproduced: "bg-orange-100 text-orange-800", Expired: "bg-purple-100 text-purple-800", Other: "bg-slate-100 text-slate-800" }

function Waste() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [waste, setWaste] = useState<WasteEntry[]>([])
  const [search, setSearch] = useState("")
  const [filterReason, setFilterReason] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<WasteEntry | null>(null)
  const [form, setForm] = useState({ wastedate: new Date().toISOString().slice(0, 10), productname: "", quantity: "1", unitcost: "0", totalcost: "0", reason: "Stale", notes: "" })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setWaste(await getWaste()) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ wastedate: new Date().toISOString().slice(0, 10), productname: "", quantity: "1", unitcost: "0", totalcost: "0", reason: "Stale", notes: "" }); setDialogOpen(true) }
  const openEdit = (w: WasteEntry) => { setEditing(w); setForm({ wastedate: w.wastedate, productname: w.productname, quantity: String(w.quantity), unitcost: String(w.unitcost), totalcost: String(w.totalcost), reason: w.reason, notes: w.notes ?? "" }); setDialogOpen(true) }

  const save = async () => {
    if (!form.productname.trim()) { toast({ title: "Product name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...form, quantity: parseInt(form.quantity) || 1, unitcost: parseFloat(form.unitcost) || 0, totalcost: parseFloat(form.totalcost) || 0 }
      if (editing) { await updateWaste(editing.genericbakerywasteid, data); toast({ title: "Updated" }) }
      else { await createWaste(data); toast({ title: "Waste recorded" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }

  const handleDelete = async (w: WasteEntry) => { if (!confirm("Delete this waste entry?")) return; try { await deleteWaste(w.genericbakerywasteid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const filtered = waste.filter((w) => { const q = search.toLowerCase(); return (!q || w.productname.toLowerCase().includes(q)) && (filterReason === "all" || w.reason === filterReason) })
  const todayWaste = waste.filter((w) => w.wastedate === new Date().toISOString().slice(0, 10))
  const todayCost = todayWaste.reduce((s, w) => s + w.totalcost, 0)
  const totalCost = waste.reduce((s, w) => s + w.totalcost, 0)

  return (
    <BakeryShell title="Waste Log" wide subtitle="Track unsold, stale, damaged, and expired products — reduce losses"
      actions={<Button className="bg-amber-600 hover:bg-amber-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Log Waste</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Entries</p><p className="text-lg font-semibold">{waste.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Today&apos;s Waste</p><p className="text-lg font-semibold text-red-700">{todayWaste.reduce((s, w) => s + w.quantity, 0)} items</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Today&apos;s Loss</p><p className="text-lg font-semibold text-red-700">{fmt(todayCost)}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Loss (All Time)</p><p className="text-lg font-semibold">{fmt(totalCost)}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search by product..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterReason} onValueChange={setFilterReason}><SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All reasons</SelectItem>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><AlertTriangle className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{waste.length === 0 ? "No waste logged yet." : "No entries match."}</p></div>
      : <div className="space-y-2">{filtered.map((w) => (
        <div key={w.genericbakerywasteid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2"><span className="font-medium text-slate-900">{w.productname}</span><Badge variant="outline" className={REASON_COLORS[w.reason] ?? ""}>{w.reason}</Badge></div>
            <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500"><span>{w.wastedate}</span><span>Qty: {w.quantity}</span><span>@ {fmt(w.unitcost)}</span>{w.notes && <span>{w.notes}</span>}</div>
          </div>
          <div className="text-sm font-medium text-red-700">{fmt(w.totalcost)}</div>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon" onClick={() => openEdit(w)}><Pencil className="h-4 w-4" /></Button>
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(w)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
          </div>
        </div>
      ))}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Waste" : "Log Waste"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Date</Label><Input type="date" value={form.wastedate} onChange={(e) => setForm((f) => ({ ...f, wastedate: e.target.value }))} /></div>
          <div><Label>Product Name *</Label><Input value={form.productname} onChange={(e) => setForm((f) => ({ ...f, productname: e.target.value }))} placeholder="e.g. White Bread, Meat Pie" /></div>
          <div><Label>Quantity</Label><Input type="number" value={form.quantity} onChange={(e) => { const q = parseInt(e.target.value) || 1; setForm((f) => ({ ...f, quantity: e.target.value, totalcost: String(q * (parseFloat(form.unitcost) || 0)) })) }} /></div>
          <div><Label>Unit Cost</Label><Input type="number" step="0.01" value={form.unitcost} onChange={(e) => { const c = parseFloat(e.target.value) || 0; setForm((f) => ({ ...f, unitcost: e.target.value, totalcost: String(c * (parseInt(form.quantity) || 1)) })) }} /></div>
          <div><Label>Total Cost</Label><Input type="number" step="0.01" value={form.totalcost} onChange={(e) => setForm((f) => ({ ...f, totalcost: e.target.value }))} /></div>
          <div><Label>Reason</Label><Select value={form.reason} onValueChange={(v) => setForm((f) => ({ ...f, reason: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-600 hover:bg-amber-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Log Waste"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </BakeryShell>
  )
}
