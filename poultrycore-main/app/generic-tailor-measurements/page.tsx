"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, ClipboardList, Pencil, Trash2 } from "lucide-react"
import { TailorShell } from "@/components/generic/tailor/tailor-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { type TailorMeasurement, getMeasurements, createMeasurement, updateMeasurement, deleteMeasurement } from "@/lib/api/generic-tailor"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const FIELDS: Array<{ key: keyof TailorMeasurement; label: string }> = [
  { key: "chest", label: "Chest" }, { key: "waist", label: "Waist" }, { key: "hips", label: "Hips" }, { key: "shoulder", label: "Shoulder" }, { key: "armlength", label: "Arm Length" }, { key: "inseam", label: "Inseam" }, { key: "outseam", label: "Outseam" }, { key: "neck", label: "Neck" }, { key: "thigh", label: "Thigh" },
]

function Content() {
  const { toast } = useToast(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<TailorMeasurement[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<TailorMeasurement|null>(null)
  const [form, setForm] = useState<Record<string, string>>({ customername: "", customerphone: "", chest: "", waist: "", hips: "", shoulder: "", armlength: "", inseam: "", outseam: "", neck: "", thigh: "", notes: "" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setData(await getMeasurements()) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ customername: "", customerphone: "", chest: "", waist: "", hips: "", shoulder: "", armlength: "", inseam: "", outseam: "", neck: "", thigh: "", notes: "" }); setDialogOpen(true) }
  const openEdit = (m: TailorMeasurement) => { setEditing(m); const f: Record<string,string> = { customername: m.customername??"", customerphone: m.customerphone??"", notes: m.notes??"" }; FIELDS.forEach(({ key }) => f[key] = m[key] != null ? String(m[key]) : ""); setForm(f); setDialogOpen(true) }
  const save = async () => { if (!form.customername.trim()) { toast({ title: "Customer required", variant: "destructive" }); return }; setSaving(true); try { const d: any = { customername: form.customername, customerphone: form.customerphone || null, notes: form.notes || null }; FIELDS.forEach(({ key }) => d[key] = form[key] ? parseFloat(form[key]) : null); if (editing) { await updateMeasurement(editing.id, d); toast({ title: "Updated" }) } else { await createMeasurement(d); toast({ title: "Created" }) }; setDialogOpen(false); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (m: TailorMeasurement) => { if (!confirm("Delete?")) return; try { await deleteMeasurement(m.id); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }
  const filtered = data.filter((m) => !search || (m.customername??"").toLowerCase().includes(search.toLowerCase()))

  return (
    <TailorShell title="Measurements" wide subtitle="Customer body measurements for tailoring" actions={<Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Measurement</Button>}>
      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search customer..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {loading ? <div className="space-y-3">{[1,2,3].map((i)=><div key={i} className="h-24 animate-pulse rounded-lg bg-slate-200" />)}</div> : filtered.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><ClipboardList className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No measurements.</p></div>
      : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{filtered.map((m)=>(<div key={m.id} className="rounded-lg border bg-white p-4"><div className="flex items-center justify-between mb-2"><span className="font-medium">{m.customername}</span>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(m)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(m)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</div><div className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs">{FIELDS.map(({ key, label })=>(<div key={key}><span className="text-slate-400">{label}:</span> <span className="font-medium">{m[key] != null ? `${m[key]} cm` : "—"}</span></div>))}</div>{m.notes && <p className="text-xs text-slate-400 mt-2">{m.notes}</p>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>{editing?"Edit":"New Measurement"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Label>Customer *</Label><Input value={form.customername} onChange={(e)=>setForm((f)=>({...f,customername:e.target.value}))} /></div><div className="col-span-2"><Label>Phone</Label><Input value={form.customerphone} onChange={(e)=>setForm((f)=>({...f,customerphone:e.target.value}))} /></div>{FIELDS.map(({ key, label })=>(<div key={key}><Label>{label} (cm)</Label><Input type="number" step="0.1" value={form[key]} onChange={(e)=>setForm((f)=>({...f,[key]:e.target.value}))} /></div>))}<div className="col-span-2"><Label>Notes</Label><Textarea value={form.notes} onChange={(e)=>setForm((f)=>({...f,notes:e.target.value}))} rows={2} /></div></div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Save"}</Button></DialogFooter></DialogContent></Dialog>
    </TailorShell>
  )
}
