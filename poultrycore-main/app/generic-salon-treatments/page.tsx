"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Sparkles, Pencil, Trash2 } from "lucide-react"
import { SalonShell } from "@/components/generic/salon/salon-shell"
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
import { type SalonTreatment, getTreatments, createTreatment, updateTreatment, deleteTreatment } from "@/lib/api/generic-salon"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import { ProductPicker } from "@/components/generic/product-picker"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const CATEGORIES = ["Hair", "Nails", "Skin", "Massage", "Makeup", "Bridal", "Other"]

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<SalonTreatment[]>([]); const [products, setProducts] = useState<GenericProduct[]>([]); const [search, setSearch] = useState(""); const [filterCat, setFilterCat] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<SalonTreatment | null>(null)
  const [form, setForm] = useState({ genericproductid: "", treatmentname: "", category: "Hair", duration: "60", price: "0", description: "" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [t, p] = await Promise.all([getTreatments(), getProducts()]); setData(t); setProducts(p) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ genericproductid: "", treatmentname: "", category: "Hair", duration: "60", price: "0", description: "" }); setDialogOpen(true) }
  const openEdit = (t: SalonTreatment) => { setEditing(t); setForm({ genericproductid: t.genericproductid ? String(t.genericproductid) : "", treatmentname: t.treatmentname, category: t.category, duration: String(t.duration), price: String(t.price), description: t.description ?? "" }); setDialogOpen(true) }
  const save = async () => { if (!form.treatmentname.trim()) { toast({ title: "Name required", variant: "destructive" }); return }; setSaving(true); try { const d = { ...form, genericproductid: form.genericproductid && form.genericproductid !== "__none__" ? parseInt(form.genericproductid) : null, duration: parseInt(form.duration)||60, price: parseFloat(form.price)||0 }; if (editing) { await updateTreatment(editing.id, d); toast({ title: "Updated" }) } else { await createTreatment(d); toast({ title: "Created" }) }; setDialogOpen(false); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (t: SalonTreatment) => { if (!confirm(`Delete "${t.treatmentname}"?`)) return; try { await deleteTreatment(t.id); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }
  const filtered = data.filter((t) => { const q = search.toLowerCase(); return (!q || t.treatmentname.toLowerCase().includes(q)) && (filterCat === "all" || t.category === filterCat) })

  return (
    <SalonShell title="Treatments & Pricing" wide subtitle="Define salon treatments with categories and pricing" actions={isAdmin ? <Button className="bg-pink-600 hover:bg-pink-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Treatment</Button> : undefined}>
      <div className="grid grid-cols-3 gap-3"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total</p><p className="text-lg font-semibold">{data.length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active</p><p className="text-lg font-semibold text-green-600">{data.filter((t) => t.isactive).length}</p></div><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Avg Price</p><p className="text-lg font-semibold">{fmt(data.length > 0 ? data.reduce((s, t) => s + t.price, 0) / data.length : 0)}</p></div></div>
      <div className="flex flex-wrap gap-2"><div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div><Select value={filterCat} onValueChange={setFilterCat}><SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div> : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Sparkles className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No treatments.</p></div>
      : <div className="space-y-2">{filtered.map((t) => (<div key={t.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{t.treatmentname}</span>{t.genericproductid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}<Badge variant="outline" className="bg-pink-50 text-pink-800">{t.category}</Badge>{!t.isactive && <Badge variant="outline">Inactive</Badge>}</div><p className="text-xs text-slate-500 mt-0.5">{t.duration} min{t.description ? ` · ${t.description}` : ""}</p></div><span className="font-semibold">{fmt(t.price)}</span>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={() => openEdit(t)}><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => handleDelete(t)}><Trash2 className="h-4 w-4 text-red-500" /></Button></div>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Treatment" : "New Treatment"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><ProductPicker products={products} value={form.genericproductid} onChange={(id, p) => setForm((f) => ({ ...f, genericproductid: id, treatmentname: p?.productName ?? f.treatmentname, price: p?.sellingPrice != null ? String(p.sellingPrice) : f.price }))} label="Link to product (optional)" showStock={false} /></div><div className="col-span-2"><Label>Name *</Label><Input value={form.treatmentname} onChange={(e) => setForm((f) => ({ ...f, treatmentname: e.target.value }))} /></div><div><Label>Category</Label><Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div><div><Label>Duration (min)</Label><Input type="number" value={form.duration} onChange={(e) => setForm((f) => ({ ...f, duration: e.target.value }))} /></div><div className="col-span-2"><Label>Price</Label><Input type="number" step="0.01" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} /></div><div className="col-span-2"><Label>Description</Label><Textarea value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} rows={2} /></div></div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-pink-600 hover:bg-pink-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter></DialogContent></Dialog>
    </SalonShell>
  )
}
