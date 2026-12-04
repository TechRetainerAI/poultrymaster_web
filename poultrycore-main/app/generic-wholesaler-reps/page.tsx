"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Users, MapPin, Trash2, Pencil, Phone, Mail } from "lucide-react"
import { WholesalerShell } from "@/components/generic/wholesaler/wholesaler-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { type SalesRep, type Territory, getReps, createRep, updateRep, deleteRep, getTerritories, createTerritory, updateTerritory, deleteTerritory } from "@/lib/api/generic-wholesaler"

export default function RepsPage() { return <Suspense fallback={null}><RepsAndTerritories /></Suspense> }

function RepsAndTerritories() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [reps, setReps] = useState<SalesRep[]>([])
  const [territories, setTerritories] = useState<Territory[]>([])
  const [search, setSearch] = useState("")
  // Rep dialog
  const [repDialogOpen, setRepDialogOpen] = useState(false)
  const [editingRep, setEditingRep] = useState<SalesRep | null>(null)
  const [repForm, setRepForm] = useState({ repname: "", phone: "", email: "", territoryid: "", commissionpercent: "0", monthlytarget: "0" })
  const [saving, setSaving] = useState(false)
  // Territory dialog
  const [terrDialogOpen, setTerrDialogOpen] = useState(false)
  const [editingTerr, setEditingTerr] = useState<Territory | null>(null)
  const [terrForm, setTerrForm] = useState({ territoryname: "", region: "", description: "", assignedrepid: "" })

  const load = useCallback(async () => {
    setLoading(true)
    try { const [r, t] = await Promise.all([getReps(), getTerritories()]); setReps(r); setTerritories(t) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  // Rep CRUD
  const openNewRep = () => { setEditingRep(null); setRepForm({ repname: "", phone: "", email: "", territoryid: "", commissionpercent: "0", monthlytarget: "0" }); setRepDialogOpen(true) }
  const openEditRep = (r: SalesRep) => { setEditingRep(r); setRepForm({ repname: r.repname, phone: r.phone ?? "", email: r.email ?? "", territoryid: r.territoryid ? String(r.territoryid) : "", commissionpercent: String(r.commissionpercent), monthlytarget: String(r.monthlytarget) }); setRepDialogOpen(true) }
  const saveRep = async () => {
    if (!repForm.repname.trim()) { toast({ title: "Name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...repForm, territoryid: repForm.territoryid ? parseInt(repForm.territoryid) : null, commissionpercent: parseFloat(repForm.commissionpercent) || 0, monthlytarget: parseFloat(repForm.monthlytarget) || 0 }
      if (editingRep) { await updateRep(editingRep.genericwholesalerrepid, data); toast({ title: "Rep updated" }) }
      else { await createRep(data); toast({ title: "Rep added" }) }
      setRepDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }
  const handleDeleteRep = async (r: SalesRep) => { if (!confirm(`Delete "${r.repname}"?`)) return; try { await deleteRep(r.genericwholesalerrepid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  // Territory CRUD
  const openNewTerr = () => { setEditingTerr(null); setTerrForm({ territoryname: "", region: "", description: "", assignedrepid: "" }); setTerrDialogOpen(true) }
  const openEditTerr = (t: Territory) => { setEditingTerr(t); setTerrForm({ territoryname: t.territoryname, region: t.region ?? "", description: t.description ?? "", assignedrepid: t.assignedrepid ? String(t.assignedrepid) : "" }); setTerrDialogOpen(true) }
  const saveTerr = async () => {
    if (!terrForm.territoryname.trim()) { toast({ title: "Territory name required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...terrForm, assignedrepid: terrForm.assignedrepid ? parseInt(terrForm.assignedrepid) : null }
      if (editingTerr) { await updateTerritory(editingTerr.genericwholesalerterritoryid, data); toast({ title: "Territory updated" }) }
      else { await createTerritory(data); toast({ title: "Territory added" }) }
      setTerrDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }
  const handleDeleteTerr = async (t: Territory) => { if (!confirm(`Delete "${t.territoryname}"?`)) return; try { await deleteTerritory(t.genericwholesalerterritoryid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const filteredReps = reps.filter((r) => { const q = search.toLowerCase(); return !q || r.repname.toLowerCase().includes(q) || (r.territoryName ?? "").toLowerCase().includes(q) })
  const filteredTerr = territories.filter((t) => { const q = search.toLowerCase(); return !q || t.territoryname.toLowerCase().includes(q) || (t.region ?? "").toLowerCase().includes(q) })

  return (
    <WholesalerShell title="Sales Reps & Territories" wide subtitle="Manage your sales team, territories, and commissions">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Active Reps</p><p className="text-lg font-semibold">{reps.filter((r) => r.isactive).length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Territories</p><p className="text-lg font-semibold">{territories.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Avg Commission</p><p className="text-lg font-semibold">{reps.length > 0 ? (reps.reduce((s, r) => s + r.commissionpercent, 0) / reps.length).toFixed(1) : 0}%</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Target</p><p className="text-lg font-semibold">{fmt(reps.reduce((s, r) => s + r.monthlytarget, 0))}</p></div>
      </div>

      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search reps or territories..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>

      <Tabs defaultValue="reps">
        <TabsList><TabsTrigger value="reps"><Users className="h-4 w-4 mr-1" />Sales Reps ({reps.length})</TabsTrigger><TabsTrigger value="territories"><MapPin className="h-4 w-4 mr-1" />Territories ({territories.length})</TabsTrigger></TabsList>
        <TabsContent value="reps" className="space-y-2 mt-2">
          {isAdmin && <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNewRep}><Plus className="h-4 w-4 mr-1" /> Add Rep</Button>}
          {loading ? <div className="h-20 animate-pulse rounded-lg bg-slate-200" /> : filteredReps.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Users className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No sales reps yet.</p></div> : filteredReps.map((r) => (
            <div key={r.genericwholesalerrepid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2"><span className="font-medium">{r.repname}</span>{!r.isactive && <Badge variant="outline" className="bg-slate-100">Inactive</Badge>}</div>
                <div className="flex flex-wrap gap-x-3 mt-1 text-xs text-slate-500">
                  {r.phone && <span><Phone className="inline h-3 w-3 mr-0.5" />{r.phone}</span>}
                  {r.email && <span><Mail className="inline h-3 w-3 mr-0.5" />{r.email}</span>}
                  {r.territoryName && <span><MapPin className="inline h-3 w-3 mr-0.5" />{r.territoryName}</span>}
                  <span>Commission: {r.commissionpercent}%</span><span>Target: {fmt(r.monthlytarget)}</span>
                </div>
              </div>
              <div className="flex gap-1">
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => openEditRep(r)}><Pencil className="h-4 w-4" /></Button>}
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDeleteRep(r)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
          ))}
        </TabsContent>
        <TabsContent value="territories" className="space-y-2 mt-2">
          {isAdmin && <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNewTerr}><Plus className="h-4 w-4 mr-1" /> Add Territory</Button>}
          {loading ? <div className="h-20 animate-pulse rounded-lg bg-slate-200" /> : filteredTerr.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><MapPin className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No territories yet.</p></div> : filteredTerr.map((t) => (
            <div key={t.genericwholesalerterritoryid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2"><span className="font-medium">{t.territoryname}</span>{t.region && <Badge variant="outline">{t.region}</Badge>}</div>
                <div className="flex flex-wrap gap-x-3 mt-1 text-xs text-slate-500">
                  {t.assignedRepName && <span>Rep: {t.assignedRepName}</span>}
                  {t.description && <span>{t.description}</span>}
                </div>
              </div>
              <div className="flex gap-1">
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => openEditTerr(t)}><Pencil className="h-4 w-4" /></Button>}
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDeleteTerr(t)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
          ))}
        </TabsContent>
      </Tabs>

      {/* Rep dialog */}
      <Dialog open={repDialogOpen} onOpenChange={setRepDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editingRep ? "Edit Rep" : "Add Sales Rep"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Name *</Label><Input value={repForm.repname} onChange={(e) => setRepForm({ ...repForm, repname: e.target.value })} /></div>
          <div><Label>Phone</Label><Input value={repForm.phone} onChange={(e) => setRepForm({ ...repForm, phone: e.target.value })} /></div>
          <div><Label>Email</Label><Input value={repForm.email} onChange={(e) => setRepForm({ ...repForm, email: e.target.value })} /></div>
          <div><Label>Territory</Label><Select value={repForm.territoryid || "__none__"} onValueChange={(v) => setRepForm({ ...repForm, territoryid: v === "__none__" ? "" : v })}><SelectTrigger><SelectValue placeholder="None" /></SelectTrigger><SelectContent><SelectItem value="__none__">None</SelectItem>{territories.map((t) => <SelectItem key={t.genericwholesalerterritoryid} value={String(t.genericwholesalerterritoryid)}>{t.territoryname}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Commission %</Label><Input type="number" step="0.01" value={repForm.commissionpercent} onChange={(e) => setRepForm({ ...repForm, commissionpercent: e.target.value })} /></div>
          <div><Label>Monthly Target</Label><Input type="number" step="0.01" value={repForm.monthlytarget} onChange={(e) => setRepForm({ ...repForm, monthlytarget: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setRepDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={saveRep} disabled={saving}>{saving ? "Saving..." : editingRep ? "Update" : "Add Rep"}</Button></DialogFooter>
      </DialogContent></Dialog>

      {/* Territory dialog */}
      <Dialog open={terrDialogOpen} onOpenChange={setTerrDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editingTerr ? "Edit Territory" : "Add Territory"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Territory Name *</Label><Input value={terrForm.territoryname} onChange={(e) => setTerrForm({ ...terrForm, territoryname: e.target.value })} /></div>
          <div><Label>Region</Label><Input value={terrForm.region} onChange={(e) => setTerrForm({ ...terrForm, region: e.target.value })} placeholder="e.g. Greater Accra" /></div>
          <div><Label>Description</Label><Input value={terrForm.description} onChange={(e) => setTerrForm({ ...terrForm, description: e.target.value })} /></div>
          <div><Label>Assigned Rep</Label><Select value={terrForm.assignedrepid || "__none__"} onValueChange={(v) => setTerrForm({ ...terrForm, assignedrepid: v === "__none__" ? "" : v })}><SelectTrigger><SelectValue placeholder="None" /></SelectTrigger><SelectContent><SelectItem value="__none__">None</SelectItem>{reps.map((r) => <SelectItem key={r.genericwholesalerrepid} value={String(r.genericwholesalerrepid)}>{r.repname}</SelectItem>)}</SelectContent></Select></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setTerrDialogOpen(false)}>Cancel</Button><Button className="bg-indigo-600 hover:bg-indigo-700" onClick={saveTerr} disabled={saving}>{saving ? "Saving..." : editingTerr ? "Update" : "Add Territory"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </WholesalerShell>
  )
}
