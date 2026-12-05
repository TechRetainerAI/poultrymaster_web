"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Package, Pencil, Trash2 } from "lucide-react"
import { HardwareShell } from "@/components/generic/hardware/hardware-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type HardwareSpecialOrder, getSpecialOrders, createSpecialOrder, updateSpecialOrder, deleteSpecialOrder } from "@/lib/api/generic-hardware"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { CustomerPicker } from "@/components/generic/customer-picker"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const STATUSES = ["Ordered","Shipped","Arrived","Delivered","Cancelled"]
const statusColor: Record<string,string> = { Ordered:"bg-blue-100 text-blue-800", Shipped:"bg-sky-100 text-sky-800", Arrived:"bg-amber-100 text-amber-800", Delivered:"bg-green-100 text-green-800", Cancelled:"bg-slate-100 text-slate-600" }

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<HardwareSpecialOrder[]>([]); const [customers, setCustomers] = useState<GenericCustomer[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<HardwareSpecialOrder|null>(null)
  const [form, setForm] = useState({ genericcustomerid:"", customername:"", customerphone:"", productdescription:"", quantity:"1", estimatedcost:"0", sellingprice:"0", deposit:"0", expectedarrival:"", status:"Ordered", notes:"" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [o,c] = await Promise.all([getSpecialOrders(),getCustomers()]); setData(o); setCustomers(c) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ genericcustomerid:"", customername:"", customerphone:"", productdescription:"", quantity:"1", estimatedcost:"0", sellingprice:"0", deposit:"0", expectedarrival:"", status:"Ordered", notes:"" }); setDialogOpen(true) }
  const openEdit = (o:HardwareSpecialOrder) => { setEditing(o); setForm({ genericcustomerid:o.genericcustomerid?String(o.genericcustomerid):"", customername:o.customername??o.customerNameLinked??"", customerphone:o.customerphone??"", productdescription:o.productdescription??"", quantity:String(o.quantity), estimatedcost:String(o.estimatedcost), sellingprice:String(o.sellingprice), deposit:String(o.deposit), expectedarrival:o.expectedarrival?.slice(0,10)??"", status:o.status, notes:o.notes??"" }); setDialogOpen(true) }
  const save = async () => { setSaving(true); try { const d = { ...form, genericcustomerid:form.genericcustomerid&&form.genericcustomerid!=="__none__"?parseInt(form.genericcustomerid):null, quantity:parseInt(form.quantity)||1, estimatedcost:parseFloat(form.estimatedcost)||0, sellingprice:parseFloat(form.sellingprice)||0, deposit:parseFloat(form.deposit)||0 }; if (editing) { await updateSpecialOrder(editing.id, d); toast({ title:"Updated" }) } else { await createSpecialOrder(d); toast({ title:"Order created" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (o:HardwareSpecialOrder) => { if (!confirm("Delete?")) return; try { await deleteSpecialOrder(o.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }
  const filtered = data.filter((o) => !search || (o.customername??"").toLowerCase().includes(search.toLowerCase()) || (o.productdescription??"").toLowerCase().includes(search.toLowerCase()))

  return (
    <HardwareShell title="Special Orders" wide subtitle="Track customer special orders and back-orders" actions={<Button className="bg-yellow-700 hover:bg-yellow-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Order</Button>}>
      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search..." className="pl-9" value={search} onChange={(e)=>setSearch(e.target.value)} /></div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><Package className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No special orders.</p></div>
      : <div className="space-y-2">{filtered.map((o)=>(<div key={o.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{o.productdescription||"Item"}</span><Badge className={statusColor[o.status]??""}>{o.status}</Badge></div><p className="text-xs text-slate-500 mt-0.5">{(o.customerNameLinked??o.customername)||"—"}{o.genericcustomerid && " ✓"} · ×{o.quantity} · ETA: {o.expectedarrival?.slice(0,10)??"—"}</p></div><div className="text-right text-sm"><p className="font-medium">{fmt(o.sellingprice)}</p><p className="text-xs text-slate-500">Cost: {fmt(o.estimatedcost)}</p></div>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(o)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(o)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing?"Edit":"New Special Order"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id,c)=>setForm((f)=>({...f,genericcustomerid:id,customername:c?.customerName??"",customerphone:c?.phoneNumber??""}))} /></div><div><Label>Customer {form.genericcustomerid?"(auto)":""}</Label><Input value={form.customername} onChange={(e)=>setForm((f)=>({...f,customername:e.target.value}))} disabled={!!form.genericcustomerid&&form.genericcustomerid!=="__none__"} /></div><div><Label>Phone</Label><Input value={form.customerphone} onChange={(e)=>setForm((f)=>({...f,customerphone:e.target.value}))} disabled={!!form.genericcustomerid&&form.genericcustomerid!=="__none__"} /></div><div className="col-span-2"><Label>Product</Label><Input value={form.productdescription} onChange={(e)=>setForm((f)=>({...f,productdescription:e.target.value}))} /></div><div><Label>Qty</Label><Input type="number" value={form.quantity} onChange={(e)=>setForm((f)=>({...f,quantity:e.target.value}))} /></div><div><Label>Est. Cost</Label><Input type="number" step="0.01" value={form.estimatedcost} onChange={(e)=>setForm((f)=>({...f,estimatedcost:e.target.value}))} /></div><div><Label>Selling Price</Label><Input type="number" step="0.01" value={form.sellingprice} onChange={(e)=>setForm((f)=>({...f,sellingprice:e.target.value}))} /></div><div><Label>Deposit</Label><Input type="number" step="0.01" value={form.deposit} onChange={(e)=>setForm((f)=>({...f,deposit:e.target.value}))} /></div><div><Label>ETA</Label><Input type="date" value={form.expectedarrival} onChange={(e)=>setForm((f)=>({...f,expectedarrival:e.target.value}))} /></div>{editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v)=>setForm((f)=>({...f,status:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}</div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-yellow-700 hover:bg-yellow-800" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Create"}</Button></DialogFooter></DialogContent></Dialog>
    </HardwareShell>
  )
}
