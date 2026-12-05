"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Milestone, Pencil, Trash2 } from "lucide-react"
import { FreelancerShell } from "@/components/generic/freelancer/freelancer-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type FreelancerMilestone, type FreelancerProject, getMilestones, createMilestone, updateMilestone, deleteMilestone, getProjects } from "@/lib/api/generic-freelancer"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const MS_STATUSES = ["Pending","InProgress","Completed","Approved"]
const statusColor: Record<string,string> = { Pending:"bg-slate-100 text-slate-700", InProgress:"bg-blue-100 text-blue-800", Completed:"bg-green-100 text-green-800", Approved:"bg-emerald-100 text-emerald-800" }

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<FreelancerMilestone[]>([]); const [projects, setProjects] = useState<FreelancerProject[]>([])
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<FreelancerMilestone|null>(null)
  const [form, setForm] = useState({ projectid:"", title:"", description:"", duedate:"", amount:"0", status:"Pending" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [m, p] = await Promise.all([getMilestones(), getProjects()]); setData(m); setProjects(p) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ projectid:"", title:"", description:"", duedate:"", amount:"0", status:"Pending" }); setDialogOpen(true) }
  const openEdit = (m:FreelancerMilestone) => { setEditing(m); setForm({ projectid:String(m.projectid), title:m.title??"", description:m.description??"", duedate:m.duedate?.slice(0,10)??"", amount:String(m.amount), status:m.status }); setDialogOpen(true) }
  const save = async () => { if (!form.projectid||!form.title.trim()) { toast({ title:"Project and title required", variant:"destructive" }); return }; setSaving(true); try { const d = { projectid:parseInt(form.projectid), title:form.title, description:form.description||null, duedate:form.duedate||null, amount:parseFloat(form.amount)||0, status:form.status }; if (editing) { await updateMilestone(editing.id, d); toast({ title:"Updated" }) } else { await createMilestone(d); toast({ title:"Created" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (m:FreelancerMilestone) => { if (!confirm("Delete?")) return; try { await deleteMilestone(m.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }

  return (
    <FreelancerShell title="Milestones" wide subtitle="Project deliverables and payment milestones" actions={<Button className="bg-violet-600 hover:bg-violet-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Milestone</Button>}>
      {loading ? <div className="space-y-3">{[1,2,3].map((i)=><div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div> : data.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><Milestone className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No milestones.</p></div>
      : <div className="space-y-2">{data.map((m)=>(<div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{m.title}</span><Badge className={statusColor[m.status]??""}>{m.status}</Badge></div><p className="text-xs text-slate-500 mt-0.5">{m.projectname} · Due: {m.duedate?.slice(0,10)??"—"}</p></div><span className="font-semibold">{fmt(m.amount)}</span><div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(m)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(m)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div></div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{editing?"Edit":"Add Milestone"}</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Project *</Label><Select value={form.projectid} onValueChange={(v)=>setForm((f)=>({...f,projectid:v}))}><SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger><SelectContent>{projects.map((p)=><SelectItem key={p.id} value={String(p.id)}>{p.projectname}</SelectItem>)}</SelectContent></Select></div><div><Label>Title *</Label><Input value={form.title} onChange={(e)=>setForm((f)=>({...f,title:e.target.value}))} /></div><div><Label>Due Date</Label><Input type="date" value={form.duedate} onChange={(e)=>setForm((f)=>({...f,duedate:e.target.value}))} /></div><div><Label>Amount</Label><Input type="number" step="0.01" value={form.amount} onChange={(e)=>setForm((f)=>({...f,amount:e.target.value}))} /></div>{editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v)=>setForm((f)=>({...f,status:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{MS_STATUSES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}</div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Add"}</Button></DialogFooter></DialogContent></Dialog>
    </FreelancerShell>
  )
}
