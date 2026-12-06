"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, RotateCcw, Trash2, Pencil, ChevronDown, ChevronUp, Hash, CheckCircle } from "lucide-react"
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
import { type GoodsReturn, getReturns, createReturn, updateReturn, addReturnItem, deleteReturn } from "@/lib/api/generic-wholesaler"

export default function ReturnsPage() { return <Suspense fallback={null}><Returns /></Suspense> }

const REASONS = ["Damaged", "Expired", "WrongItem", "Overstocked", "Defective", "Other"]
const STATUSES = ["Pending", "Approved", "Restocked", "CreditIssued", "Rejected"]
const ITEM_CONDITIONS = ["Good", "Damaged", "Expired", "Defective"]
const ITEM_ACTIONS = ["Restock", "Credit", "Dispose", "Replace"]

const STATUS_COLORS: Record<string, string> = {
  Pending: "bg-yellow-100 text-yellow-800", Approved: "bg-blue-100 text-blue-800",
  Restocked: "bg-green-100 text-green-800", CreditIssued: "bg-purple-100 text-purple-800",
  Rejected: "bg-red-100 text-red-800",
}

interface ReturnForm { customername: string; reason: string; status: string; notes: string; creditnoteamount: string }
const emptyForm: ReturnForm = { customername: "", reason: "Damaged", status: "Pending", notes: "", creditnoteamount: "0" }
interface ItemForm { productname: string; quantity: string; unitprice: string; totalvalue: string; condition: string; action: string }
const emptyItemForm: ItemForm = { productname: "", quantity: "1", unitprice: "0", totalvalue: "0", condition: "Damaged", action: "Credit" }

function Returns() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [returns, setReturns] = useState<GoodsReturn[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<GoodsReturn | null>(null)
  const [form, setForm] = useState<ReturnForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [itemDialogOpen, setItemDialogOpen] = useState(false)
  const [itemReturnId, setItemReturnId] = useState<number | null>(null)
  const [itemForm, setItemForm] = useState<ItemForm>(emptyItemForm)

  const load = useCallback(async () => {
    setLoading(true)
    try { setReturns(await getReturns()) }
    catch (e: any) { toast({ title: "Could not load returns", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm(emptyForm); setDialogOpen(true) }
  const openEdit = (r: GoodsReturn) => {
    setEditing(r)
    setForm({ customername: r.customername ?? r.customerNameLinked ?? "", reason: r.reason, status: r.status, notes: r.notes ?? "", creditnoteamount: String(r.creditnoteamount) })
    setDialogOpen(true)
  }
  const save = async () => {
    if (!form.customername.trim()) { toast({ title: "Customer name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...form, creditnoteamount: parseFloat(form.creditnoteamount) || 0 }
      if (editing) { await updateReturn(editing.genericwholesalerreturnid, data); toast({ title: "Updated" }) }
      else { await createReturn(data); toast({ title: "Return created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }
  const handleDelete = async (r: GoodsReturn) => {
    if (!confirm("Delete this return?")) return
    try { await deleteReturn(r.genericwholesalerreturnid); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }
  const openAddItem = (returnId: number) => { setItemReturnId(returnId); setItemForm(emptyItemForm); setItemDialogOpen(true) }
  const saveItem = async () => {
    if (!itemReturnId || !itemForm.productname.trim()) return
    try {
      await addReturnItem(itemReturnId, { productname: itemForm.productname, quantity: parseInt(itemForm.quantity) || 1, unitprice: parseFloat(itemForm.unitprice) || 0, totalvalue: parseFloat(itemForm.totalvalue) || 0, condition: itemForm.condition, action: itemForm.action } as any)
      toast({ title: "Item added" }); setItemDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = returns.filter((r) => {
    const q = search.toLowerCase()
    const match = !q || (r.customername ?? "").toLowerCase().includes(q) || (r.returnnumber ?? "").toLowerCase().includes(q)
    return match && (filterStatus === "all" || r.status === filterStatus)
  })

  const pending = returns.filter((r) => r.status === "Pending").length
  const totalValue = returns.filter((r) => r.status === "Pending").reduce((s, r) => s + r.totalvalue, 0)

  return (
    <WholesalerShell title="Goods Returns" wide subtitle="Manage customer returns, credit notes, and restocking"
      actions={<Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Return</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Returns</p><p className="text-lg font-semibold">{returns.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Pending</p><p className="text-lg font-semibold text-yellow-700">{pending}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Pending Value</p><p className="text-lg font-semibold">{fmt(totalValue)}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Credits Issued</p><p className="text-lg font-semibold text-purple-700">{returns.filter((r) => r.status === "CreditIssued").length}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search by customer or return #..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><RotateCcw className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{returns.length === 0 ? "No returns yet." : "No returns match your filters."}</p></div>
      : <div className="space-y-2">{filtered.map((r) => {
        const isOpen = expanded === r.genericwholesalerreturnid
        return (
          <div key={r.genericwholesalerreturnid} className="rounded-lg border bg-white overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 p-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {r.returnnumber && <span className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-mono font-bold text-indigo-700 border border-indigo-200"><Hash className="h-3 w-3" />{r.returnnumber}</span>}
                  <span className="font-medium text-slate-900">{r.customername || r.customerNameLinked || "Unknown"}</span>
                  <Badge variant="outline" className={STATUS_COLORS[r.status] ?? ""}>{r.status}</Badge>
                  <Badge variant="outline">{r.reason}</Badge>
                </div>
                <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                  <span>Date: {r.returndate}</span><span>{r.items.length} item(s)</span>
                  {r.restockcount > 0 && <span>{r.restockcount} to restock</span>}
                </div>
              </div>
              <div className="text-right text-sm"><p className="font-medium">{fmt(r.totalvalue)}</p>{r.creditnoteamount > 0 && <p className="text-xs text-purple-600">Credit: {fmt(r.creditnoteamount)}</p>}</div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => setExpanded(isOpen ? null : r.genericwholesalerreturnid)}>{isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>
                <Button variant="ghost" size="icon" onClick={() => openEdit(r)}><Pencil className="h-4 w-4" /></Button>
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(r)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
            {isOpen && (
              <div className="border-t bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between"><span className="text-sm font-medium">Items ({r.items.length})</span>
                  <Button size="sm" variant="outline" onClick={() => openAddItem(r.genericwholesalerreturnid)}><Plus className="h-3 w-3 mr-1" /> Add Item</Button>
                </div>
                {r.items.map((it) => (
                  <div key={it.genericwholesalerreturnitemid} className="flex items-center gap-2 text-xs bg-white rounded px-2 py-1.5 border">
                    <span className="flex-1 font-medium">{it.productname}</span>
                    <span>Qty: {it.quantity}</span><Badge variant="outline" className="text-[10px]">{it.condition}</Badge>
                    <Badge variant="outline" className="text-[10px]">{it.action}</Badge><span className="font-medium">{fmt(it.totalvalue)}</span>
                  </div>
                ))}
                {r.notes && <p className="text-xs text-slate-500">{r.notes}</p>}
              </div>
            )}
          </div>
        )
      })}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Return" : "New Return"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Customer Name *</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} /></div>
          <div><Label>Reason</Label><Select value={form.reason} onValueChange={(v) => setForm((f) => ({ ...f, reason: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select></div>
          {editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}
          {editing && <div><Label>Credit Note Amount</Label><Input type="number" step="0.01" value={form.creditnoteamount} onChange={(e) => setForm((f) => ({ ...f, creditnoteamount: e.target.value }))} /></div>}
          <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create Return"}</Button></DialogFooter>
      </DialogContent></Dialog>

      <Dialog open={itemDialogOpen} onOpenChange={setItemDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Add Return Item</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Product Name *</Label><Input value={itemForm.productname} onChange={(e) => setItemForm({ ...itemForm, productname: e.target.value })} /></div>
          <div><Label>Quantity</Label><Input type="number" value={itemForm.quantity} onChange={(e) => { const q = parseInt(e.target.value) || 1; setItemForm({ ...itemForm, quantity: e.target.value, totalvalue: String(q * (parseFloat(itemForm.unitprice) || 0)) }) }} /></div>
          <div><Label>Unit Price</Label><Input type="number" step="0.01" value={itemForm.unitprice} onChange={(e) => { const p = parseFloat(e.target.value) || 0; setItemForm({ ...itemForm, unitprice: e.target.value, totalvalue: String(p * (parseInt(itemForm.quantity) || 1)) }) }} /></div>
          <div><Label>Total Value</Label><Input type="number" step="0.01" value={itemForm.totalvalue} onChange={(e) => setItemForm({ ...itemForm, totalvalue: e.target.value })} /></div>
          <div><Label>Condition</Label><Select value={itemForm.condition} onValueChange={(v) => setItemForm({ ...itemForm, condition: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{ITEM_CONDITIONS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Action</Label><Select value={itemForm.action} onValueChange={(v) => setItemForm({ ...itemForm, action: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{ITEM_ACTIONS.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent></Select></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setItemDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={saveItem}>Add</Button></DialogFooter>
      </DialogContent></Dialog>
    </WholesalerShell>
  )
}
