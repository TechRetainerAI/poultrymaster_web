"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, FileSearch, Pencil, Trash2 } from "lucide-react"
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
import { Textarea } from "@/components/ui/textarea"
import { type HardwareQuote, getQuotes, createQuote, updateQuote, deleteQuote } from "@/lib/api/generic-hardware"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { CustomerPicker } from "@/components/generic/customer-picker"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const STATUSES = ["Draft","Sent","Accepted","Declined","Expired"]
const statusColor: Record<string,string> = { Draft:"bg-slate-100 text-slate-700", Sent:"bg-blue-100 text-blue-800", Accepted:"bg-green-100 text-green-800", Declined:"bg-red-100 text-red-800", Expired:"bg-amber-100 text-amber-800" }

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<HardwareQuote[]>([]); const [customers, setCustomers] = useState<GenericCustomer[]>([]); const [search, setSearch] = useState(""); const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<HardwareQuote|null>(null)
  const [form, setForm] = useState({ genericcustomerid:"", customername:"", customerphone:"", projectdescription:"", total:"0", validuntil:"", status:"Draft", notes:"" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [q,c] = await Promise.all([getQuotes(),getCustomers()]); setData(q); setCustomers(c) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ genericcustomerid:"", customername:"", customerphone:"", projectdescription:"", total:"0", validuntil:"", status:"Draft", notes:"" }); setDialogOpen(true) }
  const openEdit = (q:HardwareQuote) => { setEditing(q); setForm({ genericcustomerid:q.genericcustomerid?String(q.genericcustomerid):"", customername:q.customername??q.customerNameLinked??"", customerphone:q.customerphone??"", projectdescription:q.projectdescription??"", total:String(q.total), validuntil:q.validuntil?.slice(0,10)??"", status:q.status, notes:q.notes??"" }); setDialogOpen(true) }
  const save = async () => { setSaving(true); try { const d = { ...form, genericcustomerid:form.genericcustomerid&&form.genericcustomerid!=="__none__"?parseInt(form.genericcustomerid):null, total:parseFloat(form.total)||0, subtotal:parseFloat(form.total)||0 }; if (editing) { await updateQuote(editing.id, d); toast({ title:"Updated" }) } else { await createQuote(d); toast({ title:"Quote created" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (q:HardwareQuote) => { if (!confirm("Delete?")) return; try { await deleteQuote(q.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }
  const filtered = data.filter((q) => { const s = search.toLowerCase(); return (!s || (q.customername??"").toLowerCase().includes(s) || (q.projectdescription??"").toLowerCase().includes(s)) && (filterStatus === "all" || q.status === filterStatus) })

  return (
    <HardwareShell title="Project Quotes" wide subtitle="Create estimates and quotes for customers" actions={<Button className="bg-yellow-700 hover:bg-yellow-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Quote</Button>}>
      <div className="grid grid-cols-3 gap-3"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active Quotes</p><p className="text-lg font-semibold">{data.filter((q)=>["Draft","Sent"].includes(q.status)).length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Accepted</p><p className="text-lg font-semibold text-green-600">{data.filter((q)=>q.status==="Accepted").length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Value</p><p className="text-lg font-semibold">{fmt(data.filter((q)=>["Draft","Sent","Accepted"].includes(q.status)).reduce((s,q)=>s+q.total,0))}</p></div></div>
      <div className="flex flex-wrap gap-2"><div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div><Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem>{STATUSES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
      {loading ? <div className="space-y-3">{[1,2,3].map((i)=><div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><FileSearch className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No quotes.</p></div>
      : <div className="space-y-2">{filtered.map((q)=>(<div key={q.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{(q.customerNameLinked??q.customername)||"Customer"}</span>{q.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}<Badge className={statusColor[q.status]??""}>{q.status}</Badge></div><p className="text-xs text-slate-500 mt-0.5 truncate">{q.projectdescription||"—"} · Valid: {q.validuntil?.slice(0,10)??"—"}</p></div><span className="font-semibold">{fmt(q.total)}</span>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(q)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(q)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing?"Edit Quote":"New Quote"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id,c)=>setForm((f)=>({...f,genericcustomerid:id,customername:c?.customerName??"",customerphone:c?.phoneNumber??""}))} /></div><div><Label>Customer {form.genericcustomerid?"(auto)":""}</Label><Input value={form.customername} onChange={(e)=>setForm((f)=>({...f,customername:e.target.value}))} disabled={!!form.genericcustomerid&&form.genericcustomerid!=="__none__"} /></div><div><Label>Phone</Label><Input value={form.customerphone} onChange={(e)=>setForm((f)=>({...f,customerphone:e.target.value}))} disabled={!!form.genericcustomerid&&form.genericcustomerid!=="__none__"} /></div><div className="col-span-2"><Label>Description</Label><Textarea value={form.projectdescription} onChange={(e)=>setForm((f)=>({...f,projectdescription:e.target.value}))} rows={2} /></div><div><Label>Total</Label><Input type="number" step="0.01" value={form.total} onChange={(e)=>setForm((f)=>({...f,total:e.target.value}))} /></div><div><Label>Valid Until</Label><Input type="date" value={form.validuntil} onChange={(e)=>setForm((f)=>({...f,validuntil:e.target.value}))} /></div>{editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v)=>setForm((f)=>({...f,status:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}</div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-yellow-700 hover:bg-yellow-800" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Create"}</Button></DialogFooter></DialogContent></Dialog>
    </HardwareShell>
  )
}
