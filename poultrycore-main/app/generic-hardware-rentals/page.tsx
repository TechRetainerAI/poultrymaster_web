"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, HardHat, Pencil, Trash2 } from "lucide-react"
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
import { type HardwareRental, getRentals, createRental, updateRental, deleteRental } from "@/lib/api/generic-hardware"
import { getCustomers, getServices as getGenericServices, createService as createGenericService, type GenericCustomer, type GenericService } from "@/lib/api/generic"
import { CustomerPicker } from "@/components/generic/customer-picker"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const STATUSES = ["Active","Returned","Overdue","Lost"]
const statusColor: Record<string,string> = { Active:"bg-blue-100 text-blue-800", Returned:"bg-green-100 text-green-800", Overdue:"bg-red-100 text-red-800", Lost:"bg-slate-100 text-slate-700" }

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<HardwareRental[]>([]); const [customers, setCustomers] = useState<GenericCustomer[]>([]); const [genericServices, setGenericServices] = useState<GenericService[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<HardwareRental|null>(null)
  const [form, setForm] = useState({ genericcustomerid:"", toolname:"", customername:"", customerphone:"", returndate:"", dailyrate:"0", deposit:"0", status:"Active", notes:"" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [r,c,gs] = await Promise.all([getRentals(),getCustomers(),getGenericServices().catch(() => [] as GenericService[])]); setData(r); setCustomers(c); setGenericServices(gs) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ genericcustomerid:"", toolname:"", customername:"", customerphone:"", returndate:"", dailyrate:"0", deposit:"0", status:"Active", notes:"" }); setDialogOpen(true) }
  const openEdit = (r:HardwareRental) => { setEditing(r); setForm({ genericcustomerid:r.genericcustomerid?String(r.genericcustomerid):"", toolname:r.toolname??"", customername:r.customername??r.customerNameLinked??"", customerphone:r.customerphone??"", returndate:r.returndate?.slice(0,10)??"", dailyrate:String(r.dailyrate), deposit:String(r.deposit), status:r.status, notes:r.notes??"" }); setDialogOpen(true) }
  const ensureRentalService = async (rate: number) => { const name = "Tool Rental Service"; if (!genericServices.some((gs) => gs.serviceName.toLowerCase() === name.toLowerCase())) { await createGenericService({ serviceName: name, defaultPrice: rate, pricingUnit: "Per Day", description: "Hardware tool rental service", isActive: true }).catch(() => {}) } }
  const save = async () => { if (!form.toolname.trim()) { toast({ title:"Tool name required", variant:"destructive" }); return }; setSaving(true); try { const d = { ...form, genericcustomerid:form.genericcustomerid&&form.genericcustomerid!=="__none__"?parseInt(form.genericcustomerid):null, dailyrate:parseFloat(form.dailyrate)||0, deposit:parseFloat(form.deposit)||0 }; if (editing) { await updateRental(editing.id, d); toast({ title:"Updated" }) } else { await createRental(d); await ensureRentalService(d.dailyrate); toast({ title:"Rental created" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (r:HardwareRental) => { if (!confirm("Delete?")) return; try { await deleteRental(r.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }
  const filtered = data.filter((r) => !search || (r.toolname??"").toLowerCase().includes(search.toLowerCase()) || (r.customername??"").toLowerCase().includes(search.toLowerCase()))

  return (
    <HardwareShell title="Tool Rental" wide subtitle="Track tool rentals and returns" actions={<Button className="bg-yellow-700 hover:bg-yellow-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Rental</Button>}>
      <div className="grid grid-cols-3 gap-3"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active</p><p className="text-lg font-semibold">{data.filter((r)=>r.status==="Active").length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Overdue</p><p className="text-lg font-semibold text-red-600">{data.filter((r)=>r.status==="Active"&&r.returndate&&new Date(r.returndate)<new Date()).length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Deposits Held</p><p className="text-lg font-semibold">{fmt(data.filter((r)=>r.status==="Active").reduce((s,r)=>s+r.deposit,0))}</p></div></div>
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">Rental services are synced to the main Services page for P&L tracking.</div>
      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search..." className="pl-9" value={search} onChange={(e)=>setSearch(e.target.value)} /></div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><HardHat className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No rentals.</p></div>
      : <div className="space-y-2">{filtered.map((r)=>(<div key={r.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{r.toolname}</span><Badge className={statusColor[r.status]??""}>{r.status}</Badge></div><p className="text-xs text-slate-500 mt-0.5">{(r.customerNameLinked??r.customername)||"—"}{r.genericcustomerid && " ✓"} · Rented: {r.rentaldate?.slice(0,10)} · Return: {r.returndate?.slice(0,10)??"—"}</p></div><div className="text-right text-sm"><p>{fmt(r.dailyrate)}/day</p><p className="text-xs text-slate-500">Deposit: {fmt(r.deposit)}</p></div>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(r)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(r)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing?"Edit":"New Rental"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Label>Tool *</Label><Input value={form.toolname} onChange={(e)=>setForm((f)=>({...f,toolname:e.target.value}))} /></div><div className="col-span-2"><CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id,c)=>setForm((f)=>({...f,genericcustomerid:id,customername:c?.customerName??"",customerphone:c?.phoneNumber??""}))} /></div><div><Label>Customer {form.genericcustomerid?"(auto)":""}</Label><Input value={form.customername} onChange={(e)=>setForm((f)=>({...f,customername:e.target.value}))} disabled={!!form.genericcustomerid&&form.genericcustomerid!=="__none__"} /></div><div><Label>Phone</Label><Input value={form.customerphone} onChange={(e)=>setForm((f)=>({...f,customerphone:e.target.value}))} disabled={!!form.genericcustomerid&&form.genericcustomerid!=="__none__"} /></div><div><Label>Return Date</Label><Input type="date" value={form.returndate} onChange={(e)=>setForm((f)=>({...f,returndate:e.target.value}))} /></div><div><Label>Daily Rate</Label><Input type="number" step="0.01" value={form.dailyrate} onChange={(e)=>setForm((f)=>({...f,dailyrate:e.target.value}))} /></div><div><Label>Deposit</Label><Input type="number" step="0.01" value={form.deposit} onChange={(e)=>setForm((f)=>({...f,deposit:e.target.value}))} /></div>{editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v)=>setForm((f)=>({...f,status:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}</div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-yellow-700 hover:bg-yellow-800" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Create"}</Button></DialogFooter></DialogContent></Dialog>
    </HardwareShell>
  )
}
