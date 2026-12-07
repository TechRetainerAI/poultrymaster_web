"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, AlertTriangle, Trash2, Pencil } from "lucide-react"
import { GroceryShell } from "@/components/generic/grocery/grocery-shell"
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
import { type ShrinkageEntry, getShrinkage, createShrinkage, updateShrinkage, deleteShrinkage } from "@/lib/api/generic-grocery"

import { companyToday } from "@/lib/regional/business-time"
export default function ShrinkagePage() { return <Suspense fallback={null}><Shrinkage /></Suspense> }

const REASONS = ["Expired", "Damaged", "Theft", "Spoilage", "Breakage", "Other"]
const REASON_COLORS: Record<string, string> = { Expired: "bg-purple-100 text-purple-800", Damaged: "bg-red-100 text-red-800", Theft: "bg-orange-100 text-orange-800", Spoilage: "bg-yellow-100 text-yellow-800", Breakage: "bg-blue-100 text-blue-800", Other: "bg-slate-100 text-slate-800" }

function Shrinkage() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [entries, setEntries] = useState<ShrinkageEntry[]>([]); const [search, setSearch] = useState(""); const [filterReason, setFilterReason] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<ShrinkageEntry | null>(null); const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ shrinkagedate: companyToday(), productname: "", quantity: "1", unitcost: "0", totalcost: "0", reason: "Expired", notes: "" })

  const load = useCallback(async () => { setLoading(true); try { setEntries(await getShrinkage()) } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ shrinkagedate: companyToday(), productname: "", quantity: "1", unitcost: "0", totalcost: "0", reason: "Expired", notes: "" }); setDialogOpen(true) }
  const openEdit = (e: ShrinkageEntry) => { setEditing(e); setForm({ shrinkagedate: e.shrinkagedate, productname: e.productname, quantity: String(e.quantity), unitcost: String(e.unitcost), totalcost: String(e.totalcost), reason: e.reason, notes: e.notes ?? "" }); setDialogOpen(true) }
  const save = async () => {
    if (!form.productname.trim()) { toast({ title: "Product name required", variant: "destructive" }); return }
    setSaving(true); try {
      const data = { ...form, quantity: parseInt(form.quantity) || 1, unitcost: parseFloat(form.unitcost) || 0, totalcost: parseFloat(form.totalcost) || 0 }
      if (editing) { await updateShrinkage(editing.genericgroceryshrinkageid, data); toast({ title: "Updated" }) }
      else { await createShrinkage(data); toast({ title: "Shrinkage recorded" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }
  const handleDelete = async (e: ShrinkageEntry) => { if (!confirm("Delete?")) return; try { await deleteShrinkage(e.genericgroceryshrinkageid); toast({ title: "Deleted" }); load() } catch (e2: any) { toast({ title: "Error", description: e2?.message, variant: "destructive" }) } }

  const filtered = entries.filter((e) => { const q = search.toLowerCase(); return (!q || e.productname.toLowerCase().includes(q)) && (filterReason === "all" || e.reason === filterReason) })
  const monthCost = entries.filter((e) => { const d = new Date(e.shrinkagedate); const now = new Date(); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear() }).reduce((s, e) => s + e.totalcost, 0)

  return (
    <GroceryShell title="Shrinkage Log" wide subtitle="Track stock losses — expired, damaged, stolen, or spoiled items"
      actions={<Button className="bg-green-600 hover:bg-green-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Log Loss</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Entries</p><p className="text-lg font-semibold">{entries.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">This Month&apos;s Loss</p><p className="text-lg font-semibold text-red-700">{fmt(monthCost)}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Loss (All Time)</p><p className="text-lg font-semibold">{fmt(entries.reduce((s, e) => s + e.totalcost, 0))}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Top Reason</p><p className="text-lg font-semibold">{entries.length > 0 ? REASONS.reduce((best, r) => entries.filter((e) => e.reason === r).length > entries.filter((e) => e.reason === best).length ? r : best, REASONS[0]) : "—"}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search products..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterReason} onValueChange={setFilterReason}><SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All reasons</SelectItem>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><AlertTriangle className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{entries.length === 0 ? "No shrinkage logged yet." : "No entries match."}</p></div>
      : <div className="space-y-2">{filtered.map((e) => (
        <div key={e.genericgroceryshrinkageid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2"><span className="font-medium text-slate-900">{e.productname}</span><Badge variant="outline" className={REASON_COLORS[e.reason] ?? ""}>{e.reason}</Badge></div>
            <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500"><span>{e.shrinkagedate}</span><span>Qty: {e.quantity}</span><span>@ {fmt(e.unitcost)}</span>{e.notes && <span>{e.notes}</span>}</div>
          </div>
          <div className="text-sm font-medium text-red-700">{fmt(e.totalcost)}</div>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon" onClick={() => openEdit(e)}><Pencil className="h-4 w-4" /></Button>
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(e)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
          </div>
        </div>
      ))}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit" : "Log Shrinkage"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Date</Label><Input type="date" value={form.shrinkagedate} onChange={(e) => setForm((f) => ({ ...f, shrinkagedate: e.target.value }))} /></div>
          <div><Label>Product *</Label><Input value={form.productname} onChange={(e) => setForm((f) => ({ ...f, productname: e.target.value }))} placeholder="e.g. Milo 400g, Peak Milk" /></div>
          <div><Label>Qty</Label><Input type="number" value={form.quantity} onChange={(e) => { const q = parseInt(e.target.value) || 1; setForm((f) => ({ ...f, quantity: e.target.value, totalcost: String(q * (parseFloat(form.unitcost) || 0)) })) }} /></div>
          <div><Label>Unit Cost</Label><Input type="number" step="0.01" value={form.unitcost} onChange={(e) => { const c = parseFloat(e.target.value) || 0; setForm((f) => ({ ...f, unitcost: e.target.value, totalcost: String(c * (parseInt(form.quantity) || 1)) })) }} /></div>
          <div><Label>Total Cost</Label><Input type="number" step="0.01" value={form.totalcost} onChange={(e) => setForm((f) => ({ ...f, totalcost: e.target.value }))} /></div>
          <div><Label>Reason</Label><Select value={form.reason} onValueChange={(v) => setForm((f) => ({ ...f, reason: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Log"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </GroceryShell>
  )
}
