"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Cake, Trash2, Pencil, Hash, Calendar, Phone } from "lucide-react"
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
import { type CustomOrder, getOrders, createOrder, updateOrder, deleteOrder } from "@/lib/api/generic-bakery"

import { companyToday } from "@/lib/regional/business-time"
export default function OrdersPage() { return <Suspense fallback={null}><Orders /></Suspense> }

const ORDER_STATUSES = ["Pending", "Confirmed", "InProduction", "Ready", "Delivered", "Cancelled"]
const ORDER_CATEGORIES = ["Cake", "Bread", "Pastry", "Pie", "Cookie", "Other"]
const STATUS_COLORS: Record<string, string> = { Pending: "bg-yellow-100 text-yellow-800", Confirmed: "bg-blue-100 text-blue-800", InProduction: "bg-purple-100 text-purple-800", Ready: "bg-green-100 text-green-800", Delivered: "bg-slate-100 text-slate-800", Cancelled: "bg-red-100 text-red-800" }

function Orders() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [orders, setOrders] = useState<CustomOrder[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<CustomOrder | null>(null)
  const [form, setForm] = useState({ customername: "", customerphone: "", deliverydate: "", deliverytime: "", productdescription: "", category: "Cake", quantity: "1", unitprice: "0", deposit: "0", status: "Pending", specialinstructions: "", deliveryaddress: "", notes: "" })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setOrders(await getOrders()) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ customername: "", customerphone: "", deliverydate: "", deliverytime: "", productdescription: "", category: "Cake", quantity: "1", unitprice: "0", deposit: "0", status: "Pending", specialinstructions: "", deliveryaddress: "", notes: "" }); setDialogOpen(true) }
  const openEdit = (o: CustomOrder) => { setEditing(o); setForm({ customername: o.customername, customerphone: o.customerphone ?? "", deliverydate: o.deliverydate ?? "", deliverytime: o.deliverytime ?? "", productdescription: o.productdescription, category: o.category, quantity: String(o.quantity), unitprice: String(o.unitprice), deposit: String(o.deposit), status: o.status, specialinstructions: o.specialinstructions ?? "", deliveryaddress: o.deliveryaddress ?? "", notes: o.notes ?? "" }); setDialogOpen(true) }

  const save = async () => {
    if (!form.customername.trim() || !form.productdescription.trim()) { toast({ title: "Customer name and product description required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...form, quantity: parseInt(form.quantity) || 1, unitprice: parseFloat(form.unitprice) || 0, deposit: parseFloat(form.deposit) || 0, deliverydate: form.deliverydate || null, deliverytime: form.deliverytime || null }
      if (editing) { await updateOrder(editing.genericbakerycustomorderid, data); toast({ title: "Updated" }) }
      else { await createOrder(data); toast({ title: "Order created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }

  const handleDelete = async (o: CustomOrder) => { if (!confirm("Delete this order?")) return; try { await deleteOrder(o.genericbakerycustomorderid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const filtered = orders.filter((o) => { const q = search.toLowerCase(); return (!q || o.customername.toLowerCase().includes(q) || o.productdescription.toLowerCase().includes(q) || (o.ordernumber ?? "").toLowerCase().includes(q)) && (filterStatus === "all" || o.status === filterStatus) })
  const pending = orders.filter((o) => ["Pending","Confirmed","InProduction"].includes(o.status)).length
  const todayDeliveries = orders.filter((o) => o.deliverydate === companyToday() && !["Delivered","Cancelled"].includes(o.status)).length

  return (
    <BakeryShell title="Custom Orders" wide subtitle="Track custom cake and pastry orders — deposits, delivery dates, production status"
      actions={<Button className="bg-amber-600 hover:bg-amber-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Order</Button>}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Orders</p><p className="text-lg font-semibold">{orders.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active</p><p className="text-lg font-semibold text-amber-700">{pending}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Today&apos;s Deliveries</p><p className="text-lg font-semibold text-purple-700">{todayDeliveries}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Outstanding Balance</p><p className="text-lg font-semibold">{fmt(orders.filter((o) => !["Delivered","Cancelled"].includes(o.status)).reduce((s, o) => s + o.balancedue, 0))}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search by customer, product, order #..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{ORDER_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
      </div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Cake className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{orders.length === 0 ? "No custom orders yet." : "No orders match."}</p></div>
      : <div className="space-y-2">{filtered.map((o) => (
        <div key={o.genericbakerycustomorderid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 hover:shadow-sm transition">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {o.ordernumber && <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-mono font-bold text-amber-700 border border-amber-200"><Hash className="h-3 w-3" />{o.ordernumber}</span>}
              <span className="font-medium text-slate-900">{o.productdescription}</span>
              <Badge variant="outline" className={STATUS_COLORS[o.status] ?? ""}>{o.status}</Badge>
              <Badge variant="outline">{o.category}</Badge>
            </div>
            <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
              <span>{o.customername}</span>
              {o.customerphone && <span><Phone className="inline h-3 w-3 mr-0.5" />{o.customerphone}</span>}
              {o.deliverydate && <span><Calendar className="inline h-3 w-3 mr-0.5" />{o.deliverydate} {o.deliverytime ?? ""}</span>}
              <span>Qty: {o.quantity}</span>
            </div>
          </div>
          <div className="text-right text-sm">
            <p className="font-medium">{fmt(o.totalprice)}</p>
            <p className="text-xs text-slate-500">Deposit: {fmt(o.deposit)}</p>
            {o.balancedue > 0 && <p className="text-xs text-red-600 font-medium">Due: {fmt(o.balancedue)}</p>}
          </div>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon" onClick={() => openEdit(o)}><Pencil className="h-4 w-4" /></Button>
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(o)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
          </div>
        </div>
      ))}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{editing ? "Edit Order" : "New Custom Order"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div><Label>Customer Name *</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} /></div>
          <div><Label>Phone</Label><Input value={form.customerphone} onChange={(e) => setForm((f) => ({ ...f, customerphone: e.target.value }))} /></div>
          <div className="col-span-2"><Label>Product Description *</Label><Input value={form.productdescription} onChange={(e) => setForm((f) => ({ ...f, productdescription: e.target.value }))} placeholder="e.g. 3-tier wedding cake, red velvet with cream cheese frosting" /></div>
          <div><Label>Category</Label><Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{ORDER_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Quantity</Label><Input type="number" value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))} /></div>
          <div><Label>Unit Price</Label><Input type="number" step="0.01" value={form.unitprice} onChange={(e) => setForm((f) => ({ ...f, unitprice: e.target.value }))} /></div>
          <div><Label>Deposit</Label><Input type="number" step="0.01" value={form.deposit} onChange={(e) => setForm((f) => ({ ...f, deposit: e.target.value }))} /></div>
          <div><Label>Delivery Date</Label><Input type="date" value={form.deliverydate} onChange={(e) => setForm((f) => ({ ...f, deliverydate: e.target.value }))} /></div>
          <div><Label>Delivery Time</Label><Input value={form.deliverytime} onChange={(e) => setForm((f) => ({ ...f, deliverytime: e.target.value }))} placeholder="e.g. 10:00 AM" /></div>
          {editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{ORDER_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}
          <div className="col-span-2"><Label>Special Instructions</Label><Textarea value={form.specialinstructions} onChange={(e) => setForm((f) => ({ ...f, specialinstructions: e.target.value }))} rows={2} placeholder="Flavours, decorations, allergies..." /></div>
          <div className="col-span-2"><Label>Delivery Address</Label><Input value={form.deliveryaddress} onChange={(e) => setForm((f) => ({ ...f, deliveryaddress: e.target.value }))} /></div>
          <div className="col-span-2"><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-600 hover:bg-amber-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create Order"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </BakeryShell>
  )
}
