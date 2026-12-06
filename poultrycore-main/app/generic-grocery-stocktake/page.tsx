"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, ClipboardCheck, Trash2, Pencil, ChevronDown, ChevronUp, Hash, AlertTriangle } from "lucide-react"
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
import { type StockTake, getStockTakes, createStockTake, updateStockTake, addStockTakeItem, deleteStockTake } from "@/lib/api/generic-grocery"

export default function StockTakePage() { return <Suspense fallback={null}><StockTakes /></Suspense> }

const STATUSES = ["InProgress", "Completed", "Cancelled"]
const STATUS_COLORS: Record<string, string> = { InProgress: "bg-yellow-100 text-yellow-800", Completed: "bg-green-100 text-green-800", Cancelled: "bg-slate-100 text-slate-800" }

function StockTakes() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [takes, setTakes] = useState<StockTake[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<StockTake | null>(null); const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ countedby: "", notes: "", status: "InProgress" })
  const [expanded, setExpanded] = useState<number | null>(null)
  const [itemDialogOpen, setItemDialogOpen] = useState(false); const [itemTakeId, setItemTakeId] = useState<number | null>(null)
  const [itemForm, setItemForm] = useState({ productname: "", systemqty: "0", countedqty: "0", unitcost: "0" })

  const load = useCallback(async () => { setLoading(true); try { setTakes(await getStockTakes()) } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ countedby: "", notes: "", status: "InProgress" }); setDialogOpen(true) }
  const openEdit = (t: StockTake) => { setEditing(t); setForm({ countedby: t.countedby ?? "", notes: t.notes ?? "", status: t.status }); setDialogOpen(true) }
  const save = async () => {
    setSaving(true); try {
      if (editing) { await updateStockTake(editing.genericgrocerystocktakeid, form); toast({ title: "Updated" }) }
      else { await createStockTake(form); toast({ title: "Stock take started" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }
  const handleDelete = async (t: StockTake) => { if (!confirm("Delete this stock take?")) return; try { await deleteStockTake(t.genericgrocerystocktakeid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const openAddItem = (takeId: number) => { setItemTakeId(takeId); setItemForm({ productname: "", systemqty: "0", countedqty: "0", unitcost: "0" }); setItemDialogOpen(true) }
  const saveItem = async () => {
    if (!itemTakeId || !itemForm.productname.trim()) return
    try { await addStockTakeItem(itemTakeId, { productname: itemForm.productname, systemqty: parseInt(itemForm.systemqty) || 0, countedqty: parseInt(itemForm.countedqty) || 0, unitcost: parseFloat(itemForm.unitcost) || 0 } as any); toast({ title: "Item counted" }); setItemDialogOpen(false); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = takes.filter((t) => { const q = search.toLowerCase(); return !q || (t.takenumber ?? "").toLowerCase().includes(q) || (t.countedby ?? "").toLowerCase().includes(q) })

  return (
    <GroceryShell title="Stock Take / Physical Count" wide subtitle="Run inventory counts, compare to system stock, detect variance"
      actions={<Button className="bg-green-600 hover:bg-green-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Stock Take</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Counts</p><p className="text-lg font-semibold">{takes.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">In Progress</p><p className="text-lg font-semibold text-yellow-700">{takes.filter((t) => t.status === "InProgress").length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Variance Value</p><p className="text-lg font-semibold text-red-700">{fmt(takes.reduce((s, t) => s + Math.abs(t.variancevalue), 0))}</p></div>
      </div>

      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search by count # or person..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{takes.length === 0 ? "No stock takes yet." : "No matches."}</p></div>
      : <div className="space-y-2">{filtered.map((t) => {
        const isOpen = expanded === t.genericgrocerystocktakeid
        return (
          <div key={t.genericgrocerystocktakeid} className="rounded-lg border bg-white overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 p-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {t.takenumber && <span className="inline-flex items-center gap-0.5 rounded bg-green-50 px-1.5 py-0.5 text-xs font-mono font-bold text-green-700 border border-green-200"><Hash className="h-3 w-3" />{t.takenumber}</span>}
                  <Badge variant="outline" className={STATUS_COLORS[t.status] ?? ""}>{t.status}</Badge>
                </div>
                <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                  <span>{t.takedate}</span><span>{t.totalitems} items counted</span>
                  {t.totalvariance > 0 && <span className="text-red-600"><AlertTriangle className="inline h-3 w-3 mr-0.5" />{t.totalvariance} variance ({fmt(t.variancevalue)})</span>}
                  {t.countedby && <span>By: {t.countedby}</span>}
                </div>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => setExpanded(isOpen ? null : t.genericgrocerystocktakeid)}>{isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>
                <Button variant="ghost" size="icon" onClick={() => openEdit(t)}><Pencil className="h-4 w-4" /></Button>
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(t)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
            {isOpen && (
              <div className="border-t bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between"><span className="text-sm font-medium">Count Items ({t.items.length})</span>
                  {t.status === "InProgress" && <Button size="sm" variant="outline" onClick={() => openAddItem(t.genericgrocerystocktakeid)}><Plus className="h-3 w-3 mr-1" /> Add Item</Button>}
                </div>
                {t.items.length > 0 && <div className="rounded border bg-white overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="px-2 py-1 text-left">Product</th><th className="px-2 py-1 text-right">System</th><th className="px-2 py-1 text-right">Counted</th><th className="px-2 py-1 text-right">Variance</th><th className="px-2 py-1 text-right">Value</th></tr></thead><tbody>
                  {t.items.map((it) => (
                    <tr key={it.genericgrocerystocktakeitemid} className={`border-b last:border-0 ${it.variance !== 0 ? "bg-red-50/50" : ""}`}>
                      <td className="px-2 py-1 font-medium">{it.productname}</td><td className="px-2 py-1 text-right">{it.systemqty}</td><td className="px-2 py-1 text-right">{it.countedqty}</td>
                      <td className={`px-2 py-1 text-right font-medium ${it.variance !== 0 ? "text-red-600" : "text-green-600"}`}>{it.variance > 0 ? `+${it.variance}` : it.variance}</td>
                      <td className="px-2 py-1 text-right">{fmt(it.variancevalue)}</td>
                    </tr>
                  ))}
                </tbody></table></div>}
                {t.notes && <p className="text-xs text-slate-500">{t.notes}</p>}
              </div>
            )}
          </div>
        )
      })}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{editing ? "Edit Stock Take" : "New Stock Take"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Counted By</Label><Input value={form.countedby} onChange={(e) => setForm((f) => ({ ...f, countedby: e.target.value }))} placeholder="e.g. Kwame, Ama" /></div>
          {editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}
          <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Start Count"}</Button></DialogFooter>
      </DialogContent></Dialog>

      <Dialog open={itemDialogOpen} onOpenChange={setItemDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Count Product</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Product Name *</Label><Input value={itemForm.productname} onChange={(e) => setItemForm({ ...itemForm, productname: e.target.value })} /></div>
          <div><Label>System Qty (expected)</Label><Input type="number" value={itemForm.systemqty} onChange={(e) => setItemForm({ ...itemForm, systemqty: e.target.value })} /></div>
          <div><Label>Counted Qty (actual)</Label><Input type="number" value={itemForm.countedqty} onChange={(e) => setItemForm({ ...itemForm, countedqty: e.target.value })} /></div>
          <div><Label>Unit Cost</Label><Input type="number" step="0.01" value={itemForm.unitcost} onChange={(e) => setItemForm({ ...itemForm, unitcost: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setItemDialogOpen(false)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={saveItem}>Add</Button></DialogFooter>
      </DialogContent></Dialog>
    </GroceryShell>
  )
}
