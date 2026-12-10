"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Sprout, Pencil, Trash2 } from "lucide-react"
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
import { type ProduceHarvest, getHarvests, createHarvest, updateHarvest, deleteHarvest } from "@/lib/api/generic-produce"

import { companyToday } from "@/lib/regional/business-time"
export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const GRADES = ["A","B","C"]

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<ProduceHarvest[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<ProduceHarvest|null>(null)
  const [form, setForm] = useState({ producename:"", variety:"", harvestdate:"", quantity:"0", unit:"kg", qualitygrade:"A", farmername:"", farmlocation:"", costperunit:"0", totalcost:"0" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setData(await getHarvests()) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  // Newest first, so "the last unit used" is the most recent harvest's unit.
  const newest = [...data].sort((a,b)=>(b.harvestdate??"").localeCompare(a.harvestdate??"") || b.id-a.id)
  const lastUnitFor = (produce?:string) => { const p=(produce??"").trim().toLowerCase(); const hit = p ? newest.find((h)=>(h.producename??"").trim().toLowerCase()===p && h.unit) : undefined; return hit?.unit ?? newest.find((h)=>h.unit)?.unit ?? "kg" }
  const knownUnits = Array.from(new Map(newest.filter((h)=>h.unit?.trim()).map((h)=>[h.unit.trim().toLowerCase(), h.unit.trim()])).values())
  // Once the user picks a unit by hand, typing the produce name no longer changes it.
  const [unitTouched, setUnitTouched] = useState(false)
  const openNew = () => { setEditing(null); setUnitTouched(false); setForm({ producename:"", variety:"", harvestdate:companyToday(), quantity:"0", unit:lastUnitFor(), qualitygrade:"A", farmername:"", farmlocation:"", costperunit:"0", totalcost:"0" }); setDialogOpen(true) }
  const openEdit = (h:ProduceHarvest) => { setEditing(h); setUnitTouched(true);setForm({ producename:h.producename??"", variety:h.variety??"", harvestdate:h.harvestdate?.slice(0,10)??"", quantity:String(h.quantity), unit:h.unit, qualitygrade:h.qualitygrade, farmername:h.farmername??"", farmlocation:h.farmlocation??"", costperunit:String(h.costperunit), totalcost:String(h.totalcost) }); setDialogOpen(true) }
  const save = async () => { if (!form.producename.trim()) { toast({ title:"Produce name required", variant:"destructive" }); return }; setSaving(true); try { const d = { ...form, quantity:parseFloat(form.quantity)||0, costperunit:parseFloat(form.costperunit)||0, totalcost:parseFloat(form.totalcost)||0 }; if (editing) { await updateHarvest(editing.id, d); toast({ title:"Updated" }) } else { await createHarvest(d); toast({ title:"Logged" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (h:ProduceHarvest) => { if (!confirm("Delete?")) return; try { await deleteHarvest(h.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }
  // Quantities in different units can't be added together, so total each unit separately.
  const qtyByUnit = Array.from(data.reduce((m,h)=>{ const label=(h.unit??"").trim()||"units"; const k=label.toLowerCase(); const cur=m.get(k); m.set(k,{ label:cur?.label??label, qty:(cur?.qty??0)+(Number(h.quantity)||0) }); return m }, new Map<string,{label:string;qty:number}>()).values())
  const filtered = data.filter((h) => !search || (h.producename??"").toLowerCase().includes(search.toLowerCase()) || (h.farmername??"").toLowerCase().includes(search.toLowerCase()))

  return (
    <ProduceShell title="Harvest Log" wide subtitle="Record produce intake from farms" actions={<Button className="bg-green-700 hover:bg-green-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Log Harvest</Button>}>
      <div className="grid grid-cols-3 gap-3"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Entries</p><p className="text-lg font-semibold">{data.length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Qty</p>{qtyByUnit.length===0 ? <p className="text-lg font-semibold">0</p> : qtyByUnit.map((u)=><p key={u.label} className="text-lg font-semibold">{u.qty.toLocaleString(undefined,{maximumFractionDigits:2})} {u.label}</p>)}</div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Cost</p><p className="text-lg font-semibold">{fmt(data.reduce((s,h)=>s+h.totalcost,0))}</p></div></div>
      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search produce or farmer..." className="pl-9" value={search} onChange={(e)=>setSearch(e.target.value)} /></div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><Sprout className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No harvest logged.</p></div>
      : <div className="space-y-2">{filtered.map((h)=>(<div key={h.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{h.producename}</span>{h.variety && <span className="text-xs text-slate-400">({h.variety})</span>}<Badge variant="outline" className="bg-green-50 text-green-800">Grade {h.qualitygrade}</Badge></div><p className="text-xs text-slate-500 mt-0.5">{h.harvestdate?.slice(0,10)} · {h.farmername||"—"}{h.farmlocation?` · ${h.farmlocation}`:""}</p></div><div className="text-right text-sm"><p className="font-medium">{h.quantity} {h.unit}</p><p className="text-xs text-slate-500">{fmt(h.totalcost)}</p></div>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(h)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(h)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>{editing?"Edit":"Log Harvest"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div><Label>Produce *</Label><Input value={form.producename} onChange={(e)=>{const v=e.target.value; setForm((f)=>({...f,producename:v,unit:unitTouched?f.unit:lastUnitFor(v)}))}} /></div><div><Label>Variety</Label><Input value={form.variety} onChange={(e)=>setForm((f)=>({...f,variety:e.target.value}))} /></div><div><Label>Date</Label><Input type="date" value={form.harvestdate} onChange={(e)=>setForm((f)=>({...f,harvestdate:e.target.value}))} /></div><div><Label>Grade</Label><Select value={form.qualitygrade} onValueChange={(v)=>setForm((f)=>({...f,qualitygrade:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{GRADES.map((g)=><SelectItem key={g} value={g}>Grade {g}</SelectItem>)}</SelectContent></Select></div><div><Label>Quantity</Label><Input type="number" step="0.1" value={form.quantity} onChange={(e)=>{const q=parseFloat(e.target.value)||0; setForm((f)=>({...f,quantity:e.target.value,totalcost:String(q*(parseFloat(form.costperunit)||0))}))}} /></div><div><Label>Unit</Label><Input list="harvest-units" placeholder="e.g. tubers, kg, bags" value={form.unit} onChange={(e)=>{setUnitTouched(true); setForm((f)=>({...f,unit:e.target.value}))}} /><datalist id="harvest-units">{knownUnits.map((u)=><option key={u} value={u} />)}</datalist></div><div><Label>Cost/unit</Label><Input type="number" step="0.01" value={form.costperunit} onChange={(e)=>{const c=parseFloat(e.target.value)||0; setForm((f)=>({...f,costperunit:e.target.value,totalcost:String(c*(parseFloat(form.quantity)||0))}))}} /></div><div><Label>Total Cost</Label><Input type="number" step="0.01" value={form.totalcost} onChange={(e)=>setForm((f)=>({...f,totalcost:e.target.value}))} /></div><div><Label>Farmer</Label><Input value={form.farmername} onChange={(e)=>setForm((f)=>({...f,farmername:e.target.value}))} /></div><div><Label>Location</Label><Input value={form.farmlocation} onChange={(e)=>setForm((f)=>({...f,farmlocation:e.target.value}))} /></div></div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-green-700 hover:bg-green-800" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Log"}</Button></DialogFooter></DialogContent></Dialog>
    </ProduceShell>
  )
}
