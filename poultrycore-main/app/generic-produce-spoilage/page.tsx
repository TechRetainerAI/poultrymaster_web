"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, AlertTriangle, Pencil, Trash2 } from "lucide-react"
import { ProduceShell } from "@/components/generic/produce/produce-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type ProduceSpoilage, getSpoilage, createSpoilage, updateSpoilage, deleteSpoilage } from "@/lib/api/generic-produce"

import { companyToday } from "@/lib/regional/business-time"
export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const REASONS = ["Overripe","Pest Damage","Transport Damage","Mold","Weather","Storage","Other"]

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<ProduceSpoilage[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<ProduceSpoilage|null>(null)
  const [form, setForm] = useState({ producename:"", quantity:"0", unit:"kg", reason:"Overripe", estimatedloss:"0", spoilagedate:"", notes:"" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setData(await getSpoilage()) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ producename:"", quantity:"0", unit:"kg", reason:"Overripe", estimatedloss:"0", spoilagedate:companyToday(), notes:"" }); setDialogOpen(true) }
  const openEdit = (s:ProduceSpoilage) => { setEditing(s); setForm({ producename:s.producename??"", quantity:String(s.quantity), unit:s.unit, reason:s.reason, estimatedloss:String(s.estimatedloss), spoilagedate:s.spoilagedate?.slice(0,10)??"", notes:s.notes??"" }); setDialogOpen(true) }
  const save = async () => { if (!form.producename.trim()) { toast({ title:"Produce name required", variant:"destructive" }); return }; setSaving(true); try { const d = { ...form, quantity:parseFloat(form.quantity)||0, estimatedloss:parseFloat(form.estimatedloss)||0 }; if (editing) { await updateSpoilage(editing.id, d); toast({ title:"Updated" }) } else { await createSpoilage(d); toast({ title:"Logged" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (s:ProduceSpoilage) => { if (!confirm("Delete?")) return; try { await deleteSpoilage(s.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }
  const filtered = data.filter((s) => !search || (s.producename??"").toLowerCase().includes(search.toLowerCase()))

  return (
    <ProduceShell title="Spoilage Tracker" wide subtitle="Log produce losses and waste" actions={<Button className="bg-green-700 hover:bg-green-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Log Spoilage</Button>}>
      <div className="grid grid-cols-3 gap-3"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Entries</p><p className="text-lg font-semibold">{data.length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Qty Lost</p><p className="text-lg font-semibold text-red-600">{data.reduce((s,e)=>s+e.quantity,0).toFixed(1)} kg</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Est. Loss</p><p className="text-lg font-semibold text-red-600">{fmt(data.reduce((s,e)=>s+e.estimatedloss,0))}</p></div></div>
      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search produce..." className="pl-9" value={search} onChange={(e)=>setSearch(e.target.value)} /></div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><AlertTriangle className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No spoilage logged.</p></div>
      : <div className="space-y-2">{filtered.map((s)=>(<div key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{s.producename}</span><Badge variant="outline" className="bg-red-50 text-red-800">{s.reason}</Badge></div><p className="text-xs text-slate-500 mt-0.5">{s.spoilagedate?.slice(0,10)} · {s.quantity} {s.unit}</p></div><span className="font-semibold text-red-600">{fmt(s.estimatedloss)}</span>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(s)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(s)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{editing?"Edit":"Log Spoilage"}</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Produce *</Label><Input value={form.producename} onChange={(e)=>setForm((f)=>({...f,producename:e.target.value}))} /></div><div className="flex gap-2"><div className="flex-1"><Label>Qty</Label><Input type="number" step="0.1" value={form.quantity} onChange={(e)=>setForm((f)=>({...f,quantity:e.target.value}))} /></div><div className="w-20"><Label>Unit</Label><Input value={form.unit} onChange={(e)=>setForm((f)=>({...f,unit:e.target.value}))} /></div></div><div><Label>Reason</Label><Select value={form.reason} onValueChange={(v)=>setForm((f)=>({...f,reason:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{REASONS.map((r)=><SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select></div><div><Label>Est. Loss</Label><Input type="number" step="0.01" value={form.estimatedloss} onChange={(e)=>setForm((f)=>({...f,estimatedloss:e.target.value}))} /></div><div><Label>Date</Label><Input type="date" value={form.spoilagedate} onChange={(e)=>setForm((f)=>({...f,spoilagedate:e.target.value}))} /></div></div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-green-700 hover:bg-green-800" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Log"}</Button></DialogFooter></DialogContent></Dialog>
    </ProduceShell>
  )
}
