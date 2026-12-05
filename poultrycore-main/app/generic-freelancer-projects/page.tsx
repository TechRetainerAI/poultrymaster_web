"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Laptop, Pencil, Trash2 } from "lucide-react"
import { FreelancerShell } from "@/components/generic/freelancer/freelancer-shell"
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
import { type FreelancerProject, getProjects, createProject, updateProject, deleteProject } from "@/lib/api/generic-freelancer"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const STATUSES = ["Proposal","Active","OnHold","Review","Completed","Cancelled"]
const TYPES = ["Fixed","Hourly","Retainer","Milestone"]
const statusColor: Record<string,string> = { Proposal:"bg-slate-100 text-slate-700", Active:"bg-green-100 text-green-800", OnHold:"bg-amber-100 text-amber-800", Review:"bg-blue-100 text-blue-800", Completed:"bg-emerald-100 text-emerald-800", Cancelled:"bg-red-100 text-red-800" }

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<FreelancerProject[]>([]); const [search, setSearch] = useState(""); const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<FreelancerProject|null>(null)
  const [form, setForm] = useState({ projectname:"", clientname:"", clientemail:"", clientphone:"", description:"", projecttype:"Fixed", startdate:"", deadline:"", budget:"0", status:"Proposal", notes:"" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setData(await getProjects()) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ projectname:"", clientname:"", clientemail:"", clientphone:"", description:"", projecttype:"Fixed", startdate:"", deadline:"", budget:"0", status:"Proposal", notes:"" }); setDialogOpen(true) }
  const openEdit = (p:FreelancerProject) => { setEditing(p); setForm({ projectname:p.projectname??"", clientname:p.clientname??"", clientemail:p.clientemail??"", clientphone:p.clientphone??"", description:p.description??"", projecttype:p.projecttype, startdate:p.startdate?.slice(0,10)??"", deadline:p.deadline?.slice(0,10)??"", budget:String(p.budget), status:p.status, notes:p.notes??"" }); setDialogOpen(true) }
  const save = async () => { if (!form.projectname.trim()) { toast({ title:"Project name required", variant:"destructive" }); return }; setSaving(true); try { const d = { ...form, budget:parseFloat(form.budget)||0 }; if (editing) { await updateProject(editing.id, d); toast({ title:"Updated" }) } else { await createProject(d); toast({ title:"Created" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (p:FreelancerProject) => { if (!confirm(`Delete "${p.projectname}"?`)) return; try { await deleteProject(p.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }
  const filtered = data.filter((p) => { const q = search.toLowerCase(); return (!q || (p.projectname??"").toLowerCase().includes(q) || (p.clientname??"").toLowerCase().includes(q)) && (filterStatus === "all" || p.status === filterStatus) })

  return (
    <FreelancerShell title="Projects" wide subtitle="Track projects, clients and budgets" actions={<Button className="bg-violet-600 hover:bg-violet-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Project</Button>}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active</p><p className="text-lg font-semibold">{data.filter((p)=>["Active","OnHold","Review"].includes(p.status)).length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Hours</p><p className="text-lg font-semibold">{data.reduce((s,p)=>s+(p.totalhours??0),0).toFixed(1)}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Budget</p><p className="text-lg font-semibold">{fmt(data.reduce((s,p)=>s+p.budget,0))}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Pending</p><p className="text-lg font-semibold text-red-600">{fmt(data.reduce((s,p)=>s+p.balance,0))}</p></div></div>
      <div className="flex flex-wrap gap-2"><div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div><Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem>{STATUSES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
      {loading ? <div className="space-y-3">{[1,2,3].map((i)=><div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><Laptop className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No projects.</p></div>
      : <div className="space-y-2">{filtered.map((p)=>(<div key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2 flex-wrap"><span className="font-medium">{p.projectname}</span><Badge className={statusColor[p.status]??""}>{p.status}</Badge><Badge variant="outline">{p.projecttype}</Badge></div><p className="text-xs text-slate-500 mt-0.5">{p.clientname||"—"} · {p.totalhours??0}h logged · Due: {p.deadline?.slice(0,10)??"—"}</p></div><div className="text-right text-sm"><p className="font-medium">{fmt(p.budget)}</p>{p.balance>0 && <p className="text-xs text-red-600">Bal: {fmt(p.balance)}</p>}{p.amountpaid>0 && <p className="text-xs text-green-600">Paid: {fmt(p.amountpaid)}</p>}</div>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(p)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(p)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{editing?"Edit Project":"New Project"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Label>Project Name *</Label><Input value={form.projectname} onChange={(e)=>setForm({...form,projectname:e.target.value})} /></div><div><Label>Client</Label><Input value={form.clientname} onChange={(e)=>setForm({...form,clientname:e.target.value})} /></div><div><Label>Email</Label><Input value={form.clientemail} onChange={(e)=>setForm({...form,clientemail:e.target.value})} /></div><div><Label>Type</Label><Select value={form.projecttype} onValueChange={(v)=>setForm({...form,projecttype:v})}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{TYPES.map((t)=><SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select></div><div><Label>Budget</Label><Input type="number" step="0.01" value={form.budget} onChange={(e)=>setForm({...form,budget:e.target.value})} /></div><div><Label>Start</Label><Input type="date" value={form.startdate} onChange={(e)=>setForm({...form,startdate:e.target.value})} /></div><div><Label>Deadline</Label><Input type="date" value={form.deadline} onChange={(e)=>setForm({...form,deadline:e.target.value})} /></div>{editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v)=>setForm({...form,status:v})}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}<div className={editing?"":"col-span-2"}><Label>Description</Label><Textarea value={form.description} onChange={(e)=>setForm({...form,description:e.target.value})} rows={2} /></div></div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Create"}</Button></DialogFooter></DialogContent></Dialog>
    </FreelancerShell>
  )
}
