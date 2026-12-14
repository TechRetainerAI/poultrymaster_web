"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Truck, Trash2, Pencil, ChevronDown, ChevronUp, Hash, Package } from "lucide-react"
import { WholesalerShell } from "@/components/generic/wholesaler/wholesaler-shell"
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
import { type Loadout, type LoadoutItem, getLoadouts, createLoadout, updateLoadout, addLoadoutItem, updateLoadoutItem, deleteLoadout } from "@/lib/api/generic-wholesaler"
import { getProducts, createGenericProduct, type GenericProduct } from "@/lib/api/generic"

export default function LoadoutsPage() { return <Suspense fallback={null}><Loadouts /></Suspense> }

const LOADOUT_STATUSES = ["Loading", "Dispatched", "InProgress", "Returned", "Reconciled"]
const STATUS_COLORS: Record<string, string> = { Loading: "bg-blue-100 text-blue-800", Dispatched: "bg-yellow-100 text-yellow-800", InProgress: "bg-orange-100 text-orange-800", Returned: "bg-purple-100 text-purple-800", Reconciled: "bg-green-100 text-green-800" }

function Loadouts() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [loadouts, setLoadouts] = useState<Loadout[]>([])
  const [genericProducts, setGenericProducts] = useState<GenericProduct[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Loadout | null>(null)
  const [form, setForm] = useState({ repname: "", drivername: "", vehicleinfo: "", status: "Loading", notes: "" })
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [itemDialogOpen, setItemDialogOpen] = useState(false)
  const [itemLoadoutId, setItemLoadoutId] = useState<number | null>(null)
  const [itemForm, setItemForm] = useState({ productname: "", qtyloaded: "0", unitprice: "0" })
  // Reconcile item
  const [reconItem, setReconItem] = useState<LoadoutItem | null>(null)
  const [reconForm, setReconForm] = useState({ qtysold: "0", qtyreturned: "0", qtydamaged: "0" })

  const load = useCallback(async () => {
    setLoading(true)
    try { const [l, gp] = await Promise.all([getLoadouts(), getProducts().catch(() => [] as GenericProduct[])]); setLoadouts(l); setGenericProducts(gp) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ repname: "", drivername: "", vehicleinfo: "", status: "Loading", notes: "" }); setDialogOpen(true) }
  const openEdit = (lo: Loadout) => { setEditing(lo); setForm({ repname: lo.repname ?? "", drivername: lo.drivername ?? "", vehicleinfo: lo.vehicleinfo ?? "", status: lo.status, notes: lo.notes ?? "" }); setDialogOpen(true) }

  const save = async () => {
    setSaving(true)
    try {
      if (editing) { await updateLoadout(editing.genericwholesalerloadoutid, form); toast({ title: "Updated" }) }
      else { await createLoadout(form); toast({ title: "Load-out created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const handleDelete = async (lo: Loadout) => { if (!confirm("Delete this load-out?")) return; try { await deleteLoadout(lo.genericwholesalerloadoutid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const openAddItem = (loadoutId: number) => { setItemLoadoutId(loadoutId); setItemForm({ productname: "", qtyloaded: "0", unitprice: "0" }); setItemDialogOpen(true) }
  const saveItem = async () => {
    if (!itemLoadoutId || !itemForm.productname.trim()) return
    try {
      await addLoadoutItem(itemLoadoutId, { productname: itemForm.productname, qtyloaded: parseInt(itemForm.qtyloaded) || 0, unitprice: parseFloat(itemForm.unitprice) || 0 } as any)
      // Ensure product exists in GenericProduct for P&L
      if (!genericProducts.some((p) => p.productName.toLowerCase() === itemForm.productname.toLowerCase())) {
        await createGenericProduct({ productName: itemForm.productname, costPrice: parseFloat(itemForm.unitprice) || 0, sellingPrice: parseFloat(itemForm.unitprice) || 0, openingStock: 0, minimumStockAlert: 0, trackInventory: true, isActive: true, canSell: true, itemType: "Product", notes: "Auto-synced from wholesaler loadout" } as any).catch(() => {})
      }
      toast({ title: "Item added" }); setItemDialogOpen(false); load()
    }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const openRecon = (item: LoadoutItem) => { setReconItem(item); setReconForm({ qtysold: String(item.qtysold), qtyreturned: String(item.qtyreturned), qtydamaged: String(item.qtydamaged) }) }
  const saveRecon = async () => {
    if (!reconItem) return
    try {
      await updateLoadoutItem(reconItem.genericwholesalerloadoutid, reconItem.genericwholesalerloadoutitemid, { qtysold: parseInt(reconForm.qtysold) || 0, qtyreturned: parseInt(reconForm.qtyreturned) || 0, qtydamaged: parseInt(reconForm.qtydamaged) || 0 } as any)
      toast({ title: "Reconciled" }); setReconItem(null); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = loadouts.filter((lo) => {
    const q = search.toLowerCase()
    const match = !q || (lo.loadoutnumber ?? "").toLowerCase().includes(q) || (lo.repname ?? "").toLowerCase().includes(q) || (lo.drivername ?? "").toLowerCase().includes(q)
    return match && (filterStatus === "all" || lo.status === filterStatus)
  })

  const active = loadouts.filter((lo) => ["Loading","Dispatched","InProgress"].includes(lo.status)).length

  return (
    <WholesalerShell title="Van Sales / Load-outs" wide subtitle="Load truck, dispatch, sell on route, reconcile returns"
      actions={<Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Load-out</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Load-outs</p><p className="text-lg font-semibold">{loadouts.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active</p><p className="text-lg font-semibold text-orange-700">{active}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Revenue</p><p className="text-lg font-semibold">{fmt(loadouts.reduce((s, lo) => s + lo.totalrevenue, 0))}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Items Loaded</p><p className="text-lg font-semibold">{loadouts.reduce((s, lo) => s + lo.totalloaded, 0)}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search by number, rep, driver..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{LOADOUT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Truck className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{loadouts.length === 0 ? "No load-outs yet." : "No load-outs match your filters."}</p></div>
      : <div className="space-y-2">{filtered.map((lo) => {
        const isOpen = expanded === lo.genericwholesalerloadoutid
        const pct = lo.totalloaded > 0 ? Math.round((lo.totalsold / lo.totalloaded) * 100) : 0
        return (
          <div key={lo.genericwholesalerloadoutid} className="rounded-lg border bg-white overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 p-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {lo.loadoutnumber && <span className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-mono font-bold text-indigo-700 border border-indigo-200"><Hash className="h-3 w-3" />{lo.loadoutnumber}</span>}
                  <Badge variant="outline" className={STATUS_COLORS[lo.status] ?? ""}>{lo.status}</Badge>
                </div>
                <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                  <span>{lo.loadoutdate}</span>{lo.repname && <span>Rep: {lo.repname}</span>}{lo.drivername && <span>Driver: {lo.drivername}</span>}{lo.vehicleinfo && <span>{lo.vehicleinfo}</span>}
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="h-1.5 flex-1 max-w-[150px] rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-indigo-600 rounded-full transition-all" style={{ width: `${Math.min(pct, 100)}%` }} /></div>
                  <span className="text-xs text-slate-500">{lo.totalsold}/{lo.totalloaded} sold ({pct}%)</span>
                </div>
              </div>
              <div className="text-right text-sm"><p className="font-medium">{fmt(lo.totalrevenue)}</p><p className="text-xs text-slate-500">{lo.totalreturned} returned</p></div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => setExpanded(isOpen ? null : lo.genericwholesalerloadoutid)}>{isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>
                <Button variant="ghost" size="icon" onClick={() => openEdit(lo)}><Pencil className="h-4 w-4" /></Button>
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(lo)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
            {isOpen && (
              <div className="border-t bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between"><span className="text-sm font-medium">Products ({lo.items.length})</span>
                  {lo.status === "Loading" && <Button size="sm" variant="outline" onClick={() => openAddItem(lo.genericwholesalerloadoutid)}><Plus className="h-3 w-3 mr-1" /> Add Product</Button>}
                </div>
                {lo.items.map((it) => (
                  <div key={it.genericwholesalerloadoutitemid} className="flex flex-wrap items-center gap-2 text-xs bg-white rounded px-2 py-1.5 border">
                    <span className="flex-1 font-medium">{it.productname}</span>
                    <span>Loaded: {it.qtyloaded}</span><span className="text-green-700">Sold: {it.qtysold}</span><span className="text-orange-700">Ret: {it.qtyreturned}</span>
                    {it.qtydamaged > 0 && <span className="text-red-700">Dmg: {it.qtydamaged}</span>}
                    <span className="font-medium">{fmt(it.totalrevenue)}</span>
                    {lo.status === "Returned" && <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => openRecon(it)}>Reconcile</Button>}
                  </div>
                ))}
                {lo.notes && <p className="text-xs text-slate-500">{lo.notes}</p>}
              </div>
            )}
          </div>
        )
      })}</div>}

      {/* Create / edit loadout */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Load-out" : "New Load-out"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Rep Name</Label><Input value={form.repname} onChange={(e) => setForm((f) => ({ ...f, repname: e.target.value }))} /></div>
          <div><Label>Driver Name</Label><Input value={form.drivername} onChange={(e) => setForm((f) => ({ ...f, drivername: e.target.value }))} /></div>
          <div><Label>Vehicle</Label><Input value={form.vehicleinfo} onChange={(e) => setForm((f) => ({ ...f, vehicleinfo: e.target.value }))} placeholder="e.g. Toyota Hiace GR-1234" /></div>
          {editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{LOADOUT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}
          <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter>
      </DialogContent></Dialog>

      {/* Add item */}
      <Dialog open={itemDialogOpen} onOpenChange={setItemDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Add Product to Load</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Product Name *</Label><Input value={itemForm.productname} onChange={(e) => setItemForm({ ...itemForm, productname: e.target.value })} /></div>
          <div><Label>Qty Loaded</Label><Input type="number" value={itemForm.qtyloaded} onChange={(e) => setItemForm({ ...itemForm, qtyloaded: e.target.value })} /></div>
          <div><Label>Unit Price</Label><Input type="number" step="0.01" value={itemForm.unitprice} onChange={(e) => setItemForm({ ...itemForm, unitprice: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setItemDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={saveItem}>Add</Button></DialogFooter>
      </DialogContent></Dialog>

      {/* Reconcile item */}
      <Dialog open={!!reconItem} onOpenChange={() => setReconItem(null)}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Reconcile: {reconItem?.productname}</DialogTitle></DialogHeader>
        {reconItem && <div className="space-y-3">
          <p className="text-sm text-slate-500">Loaded: {reconItem.qtyloaded}</p>
          <div><Label>Qty Sold</Label><Input type="number" value={reconForm.qtysold} onChange={(e) => setReconForm({ ...reconForm, qtysold: e.target.value })} /></div>
          <div><Label>Qty Returned</Label><Input type="number" value={reconForm.qtyreturned} onChange={(e) => setReconForm({ ...reconForm, qtyreturned: e.target.value })} /></div>
          <div><Label>Qty Damaged</Label><Input type="number" value={reconForm.qtydamaged} onChange={(e) => setReconForm({ ...reconForm, qtydamaged: e.target.value })} /></div>
        </div>}
        <DialogFooter><Button variant="outline" onClick={() => setReconItem(null)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={saveRecon}>Save</Button></DialogFooter>
      </DialogContent></Dialog>
    </WholesalerShell>
  )
}
