"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Clock, Trash2, Pencil, AlertTriangle } from "lucide-react"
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
import { type ExpiryBatch, getExpiryBatches, createExpiryBatch, updateExpiryBatch, deleteExpiryBatch } from "@/lib/api/generic-grocery"
import { getProducts, type GenericProduct } from "@/lib/api/generic"

import { companyToday } from "@/lib/regional/business-time"
export default function ExpiryPage() { return <Suspense fallback={null}><Expiry /></Suspense> }

const STATUS_COLORS: Record<string, string> = { Active: "bg-green-100 text-green-800", NearExpiry: "bg-orange-100 text-orange-800", Expired: "bg-red-100 text-red-800", WrittenOff: "bg-slate-100 text-slate-800" }

function daysUntil(d: string) { return Math.ceil((new Date(d).getTime() - Date.now()) / 86400000) }

function Expiry() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [batches, setBatches] = useState<ExpiryBatch[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ExpiryBatch | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ genericproductid: "", productname: "", batchnumber: "", expirydate: "", quantity: "0", costprice: "0", receiveddate: "", notes: "" })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [b, p] = await Promise.all([getExpiryBatches(), getProducts()])
      setBatches(b); setProducts(p)
    } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => {
    setEditing(null)
    setForm({ genericproductid: "", productname: "", batchnumber: "", expirydate: "", quantity: "0", costprice: "0", receiveddate: companyToday(), notes: "" })
    setDialogOpen(true)
  }
  const openEdit = (b: ExpiryBatch) => {
    setEditing(b)
    setForm({
      genericproductid: b.genericproductid ? String(b.genericproductid) : "",
      productname: b.productname ?? b.productNameLinked ?? "",
      batchnumber: b.batchnumber ?? "",
      expirydate: b.expirydate,
      quantity: String(b.quantity),
      costprice: String(b.costprice),
      receiveddate: b.receiveddate?.slice(0, 10) ?? "",
      notes: b.notes ?? "",
    })
    setDialogOpen(true)
  }

  const save = async () => {
    if (!form.genericproductid && !form.productname.trim()) { toast({ title: "Pick a product or enter a name", variant: "destructive" }); return }
    if (!form.expirydate) { toast({ title: "Expiry date required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data: Partial<ExpiryBatch> = {
        genericproductid: form.genericproductid && form.genericproductid !== "__none__" ? parseInt(form.genericproductid) : undefined,
        productname: form.productname || null,
        batchnumber: form.batchnumber || null,
        expirydate: form.expirydate,
        quantity: parseInt(form.quantity) || 0,
        costprice: parseFloat(form.costprice) || 0,
        receiveddate: form.receiveddate || null,
        notes: form.notes || null,
      }
      if (editing) { await updateExpiryBatch(editing.genericgroceryexpirybatchid, data); toast({ title: "Updated" }) }
      else { await createExpiryBatch(data); toast({ title: "Batch added" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const handleDelete = async (b: ExpiryBatch) => {
    if (!confirm("Delete this batch?")) return
    try { await deleteExpiryBatch(b.genericgroceryexpirybatchid); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  // When picking a product, auto-fill name and cost
  const onPickProduct = (productId: string) => {
    if (productId === "__none__") {
      setForm((f) => ({ ...f, genericproductid: "", productname: "" }))
      return
    }
    const p = products.find((pr) => String(pr.genericProductId) === productId)
    setForm((f) => ({
      ...f,
      genericproductid: productId,
      productname: p?.productName ?? f.productname,
      costprice: p?.costPrice != null ? String(p.costPrice) : f.costprice,
    }))
  }

  const filtered = batches.filter((b) => {
    const q = search.toLowerCase()
    return (!q || (b.productname ?? "").toLowerCase().includes(q) || (b.productNameLinked ?? "").toLowerCase().includes(q) || (b.batchnumber ?? "").toLowerCase().includes(q))
      && (filterStatus === "all" || b.status === filterStatus)
  })

  const expiring7 = batches.filter((b) => b.status !== "WrittenOff" && b.status !== "Expired" && daysUntil(b.expirydate) <= 7 && daysUntil(b.expirydate) >= 0).length
  const expired = batches.filter((b) => b.status === "Expired").length

  return (
    <GroceryShell title="Expiry Tracker" wide subtitle="Track product batches by expiry date — auto-flags items nearing expiry"
      actions={<Button className="bg-green-600 hover:bg-green-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Batch</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Batches</p><p className="text-lg font-semibold">{batches.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Expiring in 7 days</p><p className="text-lg font-semibold text-orange-700">{expiring7}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Expired</p><p className="text-lg font-semibold text-red-700">{expired}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active</p><p className="text-lg font-semibold text-green-700">{batches.filter((b) => b.status === "Active").length}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search product or batch #..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{["Active","NearExpiry","Expired","WrittenOff"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Clock className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{batches.length === 0 ? "No expiry batches tracked yet." : "No batches match."}</p></div>
      : <div className="space-y-2">{filtered.map((b) => {
        const days = daysUntil(b.expirydate)
        const name = b.productNameLinked ?? b.productname ?? "Product"
        const isLinked = !!b.genericproductid && !!b.productNameLinked
        return (
          <div key={b.genericgroceryexpirybatchid} className={`flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 ${b.status === "Expired" ? "border-red-200 bg-red-50/50" : b.status === "NearExpiry" ? "border-orange-200 bg-orange-50/50" : ""}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-slate-900">{name}</span>
                {isLinked && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}
                {!isLinked && <Badge variant="outline" className="bg-slate-50 text-slate-500 text-[10px]">Manual</Badge>}
                <Badge variant="outline" className={STATUS_COLORS[b.status] ?? ""}>{b.status}</Badge>
                {b.batchnumber && <Badge variant="outline">Batch: {b.batchnumber}</Badge>}
                {b.status !== "Expired" && b.status !== "WrittenOff" && days <= 7 && days >= 0 && <Badge variant="outline" className="bg-orange-100 text-orange-800"><AlertTriangle className="h-3 w-3 mr-0.5" />{days}d left</Badge>}
                {days < 0 && b.status !== "WrittenOff" && <Badge variant="outline" className="bg-red-100 text-red-800">Expired {Math.abs(days)}d ago</Badge>}
              </div>
              <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                <span>Expiry: <strong>{b.expirydate}</strong></span>
                <span>Qty: {b.quantity}</span>
                <span>Cost: {fmt(b.costprice)}</span>
                {b.receiveddate && <span>Received: {b.receiveddate}</span>}
                {b.supplierName && <span>Supplier: {b.supplierName}</span>}
              </div>
            </div>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" onClick={() => openEdit(b)}><Pencil className="h-4 w-4" /></Button>
              {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(b)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
            </div>
          </div>
        )
      })}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Batch" : "Add Expiry Batch"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Product (from inventory)</Label>
            <Select value={form.genericproductid} onValueChange={onPickProduct}>
              <SelectTrigger><SelectValue placeholder="Pick a product..." /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">— None (manual entry) —</SelectItem>
                {products.filter((p) => p.isActive && p.trackInventory).map((p) => (
                  <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>
                    {p.productName}{p.sku ? ` (${p.sku})` : ""} — Stock: {p.currentStock}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Product Name {form.genericproductid ? "(auto-filled)" : "*"}</Label>
            <Input value={form.productname} onChange={(e) => setForm((f) => ({ ...f, productname: e.target.value }))}
              placeholder="e.g. Peak Milk, Milo 400g"
              disabled={!!form.genericproductid && form.genericproductid !== "__none__"}
              className={form.genericproductid && form.genericproductid !== "__none__" ? "bg-slate-50" : ""}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Batch Number</Label><Input value={form.batchnumber} onChange={(e) => setForm((f) => ({ ...f, batchnumber: e.target.value }))} /></div>
            <div><Label>Expiry Date *</Label><Input type="date" value={form.expirydate} onChange={(e) => setForm((f) => ({ ...f, expirydate: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Quantity</Label><Input type="number" value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))} /></div>
            <div><Label>Cost Price</Label><Input type="number" step="0.01" value={form.costprice} onChange={(e) => setForm((f) => ({ ...f, costprice: e.target.value }))} /></div>
          </div>
          <div><Label>Received Date</Label><Input type="date" value={form.receiveddate} onChange={(e) => setForm((f) => ({ ...f, receiveddate: e.target.value }))} /></div>
          <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Add Batch"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </GroceryShell>
  )
}
