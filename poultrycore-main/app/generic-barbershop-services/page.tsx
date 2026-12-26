"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Scissors, Pencil, Trash2, ArrowDownToLine, Link2, Layers } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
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
import { type BarbershopService, getServices as getBarbershopServices, createService as createBarbershopService, updateService as updateBarbershopService, deleteService as deleteBarbershopService } from "@/lib/api/generic-barbershop"
import { getServices as getGenericServices, createService as createGenericService, type GenericService } from "@/lib/api/generic"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import { ProductPicker } from "@/components/generic/product-picker"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

const CATEGORIES = ["Haircut", "Shave", "Beard Trim", "Hair Coloring", "Treatment", "Kids", "Bundle", "Other"]

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<BarbershopService[]>([])
  const [genericServices, setGenericServices] = useState<GenericService[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [search, setSearch] = useState(""); const [filterCat, setFilterCat] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<BarbershopService | null>(null)
  const [form, setForm] = useState({ genericproductid: "", servicename: "", category: "Haircut", duration: "30", price: "0", description: "" })
  const [bundleServiceIds, setBundleServiceIds] = useState<number[]>([])
  const [saving, setSaving] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [s, p, gs] = await Promise.all([getBarbershopServices(), getProducts(), getGenericServices().catch(() => [] as GenericService[])])
      setData(s); setProducts(p); setGenericServices(gs)
    } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ genericproductid: "", servicename: "", category: "Haircut", duration: "30", price: "0", description: "" }); setBundleServiceIds([]); setDialogOpen(true) }
  const openEdit = (s: BarbershopService) => {
    setEditing(s)
    let ids: number[] = []
    if (s.category === "Bundle" && s.description) { try { ids = JSON.parse(s.description).services ?? [] } catch {} }
    setForm({ genericproductid: s.genericproductid ? String(s.genericproductid) : "", servicename: s.servicename, category: s.category, duration: String(s.duration), price: String(s.price), description: s.category === "Bundle" ? "" : (s.description ?? "") })
    setBundleServiceIds(ids)
    setDialogOpen(true)
  }

  const save = async () => {
    if (!form.servicename.trim()) { toast({ title: "Service name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const desc = form.category === "Bundle" && bundleServiceIds.length > 0 ? JSON.stringify({ services: bundleServiceIds }) : form.description
      const d = { ...form, description: desc, genericproductid: form.genericproductid && form.genericproductid !== "__none__" ? parseInt(form.genericproductid) : null, duration: parseInt(form.duration) || 30, price: parseFloat(form.price) || 0 }
      if (editing) {
        await updateBarbershopService(editing.id, d)
        // Also update the matching generic service if one exists
        const matchingGeneric = genericServices.find((gs) => gs.serviceName.toLowerCase() === editing.servicename.toLowerCase())
        if (matchingGeneric) {
          // Fire-and-forget update to keep in sync (don't block on failure)
          import("@/lib/api/generic").then(({ updateService }) =>
            updateService(matchingGeneric.genericServiceId, { serviceName: d.servicename, defaultPrice: d.price, durationMinutes: d.duration, description: d.description || undefined }).catch(() => {})
          )
        }
        toast({ title: "Updated" })
      } else {
        await createBarbershopService(d)
        // Also create a matching generic service so it appears on the main services page
        await createGenericService({ serviceName: d.servicename, defaultPrice: d.price, durationMinutes: d.duration, pricingUnit: "Per Job", description: d.description || undefined, isActive: true }).catch(() => {})
        toast({ title: "Service created (synced to main services)" })
      }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }

  const handleDelete = async (s: BarbershopService) => { if (!confirm(`Delete "${s.servicename}"?`)) return; try { await deleteBarbershopService(s.id); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  // Find generic services not yet in barbershop (by name match)
  const barbershopNames = new Set(data.map((s) => s.servicename.toLowerCase()))
  const unlinkedGenericServices = genericServices.filter((gs) => gs.isActive && !gs.isDeleted && !barbershopNames.has(gs.serviceName.toLowerCase()))

  const importGenericService = async (gs: GenericService) => {
    try {
      await createBarbershopService({ servicename: gs.serviceName, category: "Other", duration: gs.durationMinutes ?? 30, price: gs.defaultPrice, description: gs.description ?? "" })
      toast({ title: `Imported "${gs.serviceName}"` })
      load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = data.filter((s) => { const q = search.toLowerCase(); return (!q || s.servicename.toLowerCase().includes(q)) && (filterCat === "all" || s.category === filterCat) })

  return (
    <BarbershopShell title="Services & Pricing" subtitle="Define your barbershop services with pricing and duration" actions={
      <div className="flex gap-2">
        {unlinkedGenericServices.length > 0 && <Button variant="outline" onClick={() => setImportDialogOpen(true)}><ArrowDownToLine className="h-4 w-4 mr-1" /> Import ({unlinkedGenericServices.length})</Button>}
        {isAdmin && <Button className="bg-amber-700 hover:bg-amber-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Service</Button>}
      </div>
    }>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Services</p><p className="text-lg font-semibold">{data.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active</p><p className="text-lg font-semibold text-green-600">{data.filter((s) => s.isactive).length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Avg Price</p><p className="text-lg font-semibold">{fmt(data.length > 0 ? data.reduce((s, r) => s + r.price, 0) / data.length : 0)}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Avg Duration</p><p className="text-lg font-semibold">{data.length > 0 ? Math.round(data.reduce((s, r) => s + r.duration, 0) / data.length) : 0} min</p></div>
      </div>

      {/* Sync notice */}
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 flex items-center gap-2">
        <Link2 className="h-4 w-4 shrink-0" />
        Services created here are automatically synced to the main Services page.
        {unlinkedGenericServices.length > 0 && <span className="font-medium ml-1">{unlinkedGenericServices.length} main service(s) available to import.</span>}
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search services..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterCat} onValueChange={setFilterCat}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All types</SelectItem>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select>
      </div>
      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Scissors className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{data.length === 0 ? "No services yet." : "No match."}</p></div>
      : <div className="space-y-2">{filtered.map((s) => {
        const synced = genericServices.some((gs) => gs.serviceName.toLowerCase() === s.servicename.toLowerCase())
        return (
        <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium">{s.servicename}</span>
              {s.genericproductid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Product</Badge>}
              {synced && <Badge variant="outline" className="bg-green-50 text-green-700 text-[10px]">Synced</Badge>}
              <Badge variant="outline" className="bg-amber-50 text-amber-800">{s.category}</Badge>
              {!s.isactive && <Badge variant="outline">Inactive</Badge>}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{s.duration} min{s.category === "Bundle" ? (() => { try { const ids: number[] = JSON.parse(s.description ?? "{}").services ?? []; return ids.length > 0 ? ` · ${ids.map((id) => data.find((x) => x.id === id)?.servicename).filter(Boolean).join(", ")}` : "" } catch { return "" } })() : (s.description ? ` · ${s.description}` : "")}</p>
          </div>
          <span className="font-semibold">{fmt(s.price)}</span>
          {isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={() => openEdit(s)}><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => handleDelete(s)}><Trash2 className="h-4 w-4 text-red-500" /></Button></div>}
        </div>
      )})}</div>}

      {/* Create/Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Service" : "New Service"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><ProductPicker products={products} value={form.genericproductid} onChange={(id, p) => setForm((f) => ({ ...f, genericproductid: id, servicename: p?.productName ?? f.servicename, price: p?.sellingPrice != null ? String(p.sellingPrice) : f.price }))} label="Link to product (optional)" showStock={false} /></div>
          <div className="col-span-2"><Label>Service Name *</Label><Input value={form.servicename} onChange={(e) => setForm((f) => ({ ...f, servicename: e.target.value }))} /></div>
          <div><Label>Category</Label><Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Duration (min)</Label><Input type="number" value={form.duration} onChange={(e) => setForm((f) => ({ ...f, duration: e.target.value }))} /></div>
          <div className="col-span-2"><Label>Price</Label><Input type="number" step="0.01" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} /></div>
          {form.category === "Bundle" ? (
            <div className="col-span-2">
              <Label className="flex items-center gap-1"><Layers className="h-3.5 w-3.5" /> Bundle Components</Label>
              <p className="text-xs text-slate-500 mb-1.5">Select the services included in this bundle. The bundle price can be less than the sum (discount).</p>
              <div className="rounded-md border p-2 max-h-40 overflow-y-auto space-y-1">
                {data.filter((s) => s.isactive && s.category !== "Bundle" && s.id !== editing?.id).map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-slate-50 rounded px-1 py-0.5">
                    <input type="checkbox" checked={bundleServiceIds.includes(s.id)}
                      onChange={(e) => setBundleServiceIds((ids) => e.target.checked ? [...ids, s.id] : ids.filter((id) => id !== s.id))}
                      className="rounded border-slate-300" />
                    <span>{s.servicename}</span>
                    <span className="text-xs text-slate-400 ml-auto">{fmt(s.price)}</span>
                  </label>
                ))}
              </div>
              {bundleServiceIds.length > 0 && (
                <p className="text-xs text-slate-500 mt-1">
                  Components total: {fmt(bundleServiceIds.reduce((s, id) => s + (data.find((x) => x.id === id)?.price ?? 0), 0))}
                  {parseFloat(form.price) > 0 && <span className="text-emerald-600 ml-1">(bundle saves {fmt(bundleServiceIds.reduce((s, id) => s + (data.find((x) => x.id === id)?.price ?? 0), 0) - parseFloat(form.price))})</span>}
                </p>
              )}
            </div>
          ) : (
            <div className="col-span-2"><Label>Description</Label><Textarea value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} rows={2} /></div>
          )}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter>
      </DialogContent></Dialog>

      {/* Import from main services dialog */}
      <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}><DialogContent className="max-w-md max-h-[70vh]"><DialogHeader><DialogTitle>Import from Main Services</DialogTitle></DialogHeader>
        <p className="text-sm text-slate-500">These services exist on the main services page but not in the barbershop. Click to import.</p>
        <div className="space-y-2 overflow-y-auto max-h-[50vh]">
          {unlinkedGenericServices.length === 0 ? <p className="text-center text-sm text-slate-400 py-4">All main services are already imported.</p>
          : unlinkedGenericServices.map((gs) => (
            <div key={gs.genericServiceId} className="flex items-center gap-3 rounded-lg border bg-white p-3">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm">{gs.serviceName}</p>
                <p className="text-xs text-slate-500">{fmt(gs.defaultPrice)} · {gs.durationMinutes ?? 30} min{gs.description ? ` · ${gs.description}` : ""}</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => importGenericService(gs)}><ArrowDownToLine className="h-3.5 w-3.5 mr-1" /> Import</Button>
            </div>
          ))}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setImportDialogOpen(false)}>Close</Button></DialogFooter>
      </DialogContent></Dialog>
    </BarbershopShell>
  )
}
