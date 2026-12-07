"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Clock, Trash2 } from "lucide-react"
import { FreelancerShell } from "@/components/generic/freelancer/freelancer-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type FreelancerTimeLog, type FreelancerProject, getTimelogs, createTimelog, deleteTimelog, getProjects } from "@/lib/api/generic-freelancer"

import { companyToday } from "@/lib/regional/business-time"
export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<FreelancerTimeLog[]>([]); const [projects, setProjects] = useState<FreelancerProject[]>([])
  const [filterProject, setFilterProject] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({ projectid:"", logdate:"", hours:"0", hourlyrate:"0", description:"", billable:true }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [t, p] = await Promise.all([getTimelogs(), getProjects()]); setData(t); setProjects(p) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setForm({ projectid:"", logdate:companyToday(), hours:"0", hourlyrate:"0", description:"", billable:true }); setDialogOpen(true) }
  const save = async () => { if (!form.projectid) { toast({ title:"Pick a project", variant:"destructive" }); return }; setSaving(true); try { await createTimelog({ projectid:parseInt(form.projectid), logdate:form.logdate, hours:parseFloat(form.hours)||0, hourlyrate:parseFloat(form.hourlyrate)||0, description:form.description||null, billable:form.billable } as any); toast({ title:"Logged" }); setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (t:FreelancerTimeLog) => { if (!confirm("Delete?")) return; try { await deleteTimelog(t.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }
  const filtered = filterProject === "all" ? data : data.filter((t) => String(t.projectid) === filterProject)
  const totalHours = filtered.reduce((s,t) => s+t.hours, 0)
  const totalRevenue = filtered.filter((t) => t.billable).reduce((s,t) => s+t.hours*t.hourlyrate, 0)

  return (
    <FreelancerShell title="Time Tracking" wide subtitle="Log hours by project" actions={<Button className="bg-violet-600 hover:bg-violet-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Log Time</Button>}>
      <div className="flex items-center gap-3 flex-wrap"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Hours</p><p className="text-lg font-semibold">{totalHours.toFixed(1)}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Billable Revenue</p><p className="text-lg font-semibold text-green-600">{fmt(totalRevenue)}</p></div><Select value={filterProject} onValueChange={setFilterProject}><SelectTrigger className="w-[200px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All projects</SelectItem>{projects.map((p)=><SelectItem key={p.id} value={String(p.id)}>{p.projectname}</SelectItem>)}</SelectContent></Select></div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><Clock className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No time logged.</p></div>
      : <div className="rounded-lg border bg-white overflow-hidden"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="px-4 py-2">Date</th><th className="px-4 py-2">Project</th><th className="px-4 py-2">Description</th><th className="px-4 py-2 text-right">Hours</th><th className="px-4 py-2 text-right">Rate</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2"></th></tr></thead><tbody>{filtered.map((t)=><tr key={t.id} className="border-b last:border-0"><td className="px-4 py-2">{t.logdate?.slice(0,10)}</td><td className="px-4 py-2 text-xs">{t.projectname}</td><td className="px-4 py-2 text-xs truncate max-w-[200px]">{t.description||"—"}</td><td className="px-4 py-2 text-right font-medium">{t.hours}</td><td className="px-4 py-2 text-right">{fmt(t.hourlyrate)}</td><td className="px-4 py-2 text-right">{t.billable ? fmt(t.hours*t.hourlyrate) : <Badge variant="outline" className="text-xs">Non-bill</Badge>}</td><td className="px-4 py-2"><Button variant="ghost" size="icon" onClick={()=>handleDelete(t)}><Trash2 className="h-4 w-4 text-red-500"/></Button></td></tr>)}</tbody></table></div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Log Time</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Project *</Label><Select value={form.projectid} onValueChange={(v)=>setForm((f)=>({...f,projectid:v}))}><SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger><SelectContent>{projects.filter((p)=>["Active","Review"].includes(p.status)).map((p)=><SelectItem key={p.id} value={String(p.id)}>{p.projectname}</SelectItem>)}</SelectContent></Select></div><div><Label>Date</Label><Input type="date" value={form.logdate} onChange={(e)=>setForm((f)=>({...f,logdate:e.target.value}))} /></div><div className="flex gap-2"><div className="flex-1"><Label>Hours</Label><Input type="number" step="0.25" value={form.hours} onChange={(e)=>setForm((f)=>({...f,hours:e.target.value}))} /></div><div className="flex-1"><Label>Rate/hr</Label><Input type="number" step="0.01" value={form.hourlyrate} onChange={(e)=>setForm((f)=>({...f,hourlyrate:e.target.value}))} /></div></div><div><Label>Description</Label><Input value={form.description} onChange={(e)=>setForm((f)=>({...f,description:e.target.value}))} /></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.billable} onChange={(e)=>setForm((f)=>({...f,billable:e.target.checked}))} /> Billable</label></div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving}>{saving?"Saving...":"Log"}</Button></DialogFooter></DialogContent></Dialog>
    </FreelancerShell>
  )
}
