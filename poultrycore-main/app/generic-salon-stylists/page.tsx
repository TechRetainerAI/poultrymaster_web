"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Users2, Pencil, Trash2 } from "lucide-react"
import { SalonShell } from "@/components/generic/salon/salon-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { type SalonStylist, getStylists, createStylist, updateStylist, deleteStylist } from "@/lib/api/generic-salon"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

function Content() {
  const { toast } = useToast(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<SalonStylist[]>([])
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<SalonStylist | null>(null)
  const [form, setForm] = useState({ fullname: "", phone: "", specialties: "", hiredate: "", notes: "" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setData(await getStylists()) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ fullname: "", phone: "", specialties: "", hiredate: "", notes: "" }); setDialogOpen(true) }
  const openEdit = (s: SalonStylist) => { setEditing(s); setForm({ fullname: s.fullname, phone: s.phone??"", specialties: s.specialties??"", hiredate: s.hiredate?.slice(0,10)??"", notes: s.notes??"" }); setDialogOpen(true) }
  const save = async () => { if (!form.fullname.trim()) { toast({ title: "Name required", variant: "destructive" }); return }; setSaving(true); try { if (editing) { await updateStylist(editing.id, form); toast({ title: "Updated" }) } else { await createStylist(form); toast({ title: "Created" }) }; setDialogOpen(false); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (s: SalonStylist) => { if (!confirm(`Delete "${s.fullname}"?`)) return; try { await deleteStylist(s.id); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  return (
    <SalonShell title="Stylists" wide subtitle="Manage your team" actions={isAdmin ? <Button className="bg-pink-600 hover:bg-pink-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Stylist</Button> : undefined}>
      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div> : data.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Users2 className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No stylists.</p></div>
      : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{data.map((s) => (<div key={s.id} className="rounded-lg border bg-white p-4"><div className="flex items-center justify-between"><div className="flex items-center gap-2"><span className="font-medium">{s.fullname}</span>{!s.isactive && <Badge variant="outline">Inactive</Badge>}</div>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={() => openEdit(s)}><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => handleDelete(s)}><Trash2 className="h-4 w-4 text-red-500" /></Button></div>}</div>{s.phone && <p className="text-sm text-slate-500 mt-1">{s.phone}</p>}{s.specialties && <p className="text-xs text-slate-400 mt-1">Specialties: {s.specialties}</p>}{s.hiredate && <p className="text-xs text-slate-400">Hired: {s.hiredate.slice(0,10)}</p>}</div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{editing ? "Edit Stylist" : "Add Stylist"}</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Full Name *</Label><Input value={form.fullname} onChange={(e) => setForm((f) => ({ ...f, fullname: e.target.value }))} /></div><div><Label>Phone</Label><Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></div><div><Label>Specialties</Label><Input value={form.specialties} onChange={(e) => setForm((f) => ({ ...f, specialties: e.target.value }))} placeholder="Hair, Nails, Makeup..." /></div><div><Label>Hire Date</Label><Input type="date" value={form.hiredate} onChange={(e) => setForm((f) => ({ ...f, hiredate: e.target.value }))} /></div><div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div></div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-pink-600 hover:bg-pink-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Add"}</Button></DialogFooter></DialogContent></Dialog>
    </SalonShell>
  )
}
