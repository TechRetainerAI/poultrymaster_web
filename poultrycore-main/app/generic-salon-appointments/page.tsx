"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, CalendarCheck, Pencil, Trash2 } from "lucide-react"
import { SalonShell } from "@/components/generic/salon/salon-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type SalonAppointment, type SalonTreatment, type SalonStylist, getSalonAppointments, createSalonAppointment, updateSalonAppointment, deleteSalonAppointment, getTreatments, getStylists } from "@/lib/api/generic-salon"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const STATUSES = ["Booked", "Confirmed", "InProgress", "Completed", "Cancelled", "NoShow"]
const statusColor: Record<string, string> = { Booked: "bg-blue-100 text-blue-800", Confirmed: "bg-sky-100 text-sky-800", InProgress: "bg-amber-100 text-amber-800", Completed: "bg-green-100 text-green-800", Cancelled: "bg-slate-100 text-slate-600", NoShow: "bg-red-100 text-red-800" }

function Content() {
  const { toast } = useToast(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<SalonAppointment[]>([]); const [treatments, setTreatments] = useState<SalonTreatment[]>([]); const [stylists, setStylists] = useState<SalonStylist[]>([]); const [search, setSearch] = useState(""); const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<SalonAppointment | null>(null)
  const [form, setForm] = useState({ clientname: "", clientphone: "", treatmentid: "", stylistname: "", appointmentdate: "", appointmenttime: "", status: "Booked", specialrequests: "", notes: "" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [a, t, s] = await Promise.all([getSalonAppointments(), getTreatments(), getStylists()]); setData(a); setTreatments(t); setStylists(s) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ clientname: "", clientphone: "", treatmentid: "", stylistname: "", appointmentdate: new Date().toISOString().slice(0,10), appointmenttime: "", status: "Booked", specialrequests: "", notes: "" }); setDialogOpen(true) }
  const openEdit = (a: SalonAppointment) => { setEditing(a); setForm({ clientname: a.clientname??"", clientphone: a.clientphone??"", treatmentid: a.treatmentid?String(a.treatmentid):"", stylistname: a.stylistname??"", appointmentdate: a.appointmentdate?.slice(0,10)??"", appointmenttime: a.appointmenttime??"", status: a.status, specialrequests: a.specialrequests??"", notes: a.notes??"" }); setDialogOpen(true) }
  const save = async () => { setSaving(true); try { const d = { ...form, treatmentid: form.treatmentid?parseInt(form.treatmentid):null }; if (editing) { await updateSalonAppointment(editing.id, d); toast({ title: "Updated" }) } else { await createSalonAppointment(d); toast({ title: "Created" }) }; setDialogOpen(false); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (a: SalonAppointment) => { if (!confirm("Delete?")) return; try { await deleteSalonAppointment(a.id); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }
  const filtered = data.filter((a) => { const q = search.toLowerCase(); return (!q || (a.clientname??"").toLowerCase().includes(q) || (a.treatmentname??"").toLowerCase().includes(q)) && (filterStatus === "all" || a.status === filterStatus) })

  return (
    <SalonShell title="Appointments" wide subtitle="Manage salon bookings" actions={<Button className="bg-pink-600 hover:bg-pink-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Booking</Button>}>
      <div className="flex flex-wrap gap-2"><div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div><Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div> : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><CalendarCheck className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No appointments.</p></div>
      : <div className="space-y-2">{filtered.map((a) => (<div key={a.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3"><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><span className="font-medium">{a.clientname||"Client"}</span><Badge className={statusColor[a.status]??""}>{a.status}</Badge></div><p className="text-xs text-slate-500">{a.appointmentdate?.slice(0,10)} {a.appointmenttime??""} · {a.treatmentname??"No treatment"}{a.stylistname?` · ${a.stylistname}`:""}</p></div><div className="flex gap-1"><Button variant="ghost" size="icon" onClick={() => openEdit(a)}><Pencil className="h-4 w-4" /></Button>{isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(a)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}</div></div>))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit" : "New Booking"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3"><div><Label>Client</Label><Input value={form.clientname} onChange={(e) => setForm({ ...form, clientname: e.target.value })} /></div><div><Label>Phone</Label><Input value={form.clientphone} onChange={(e) => setForm({ ...form, clientphone: e.target.value })} /></div><div><Label>Treatment</Label><Select value={form.treatmentid} onValueChange={(v) => setForm({ ...form, treatmentid: v })}><SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger><SelectContent>{treatments.filter((t) => t.isactive).map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.treatmentname}</SelectItem>)}</SelectContent></Select></div><div><Label>Stylist</Label><Select value={form.stylistname} onValueChange={(v) => setForm({ ...form, stylistname: v })}><SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger><SelectContent>{stylists.filter((s) => s.isactive).map((s) => <SelectItem key={s.id} value={s.fullname}>{s.fullname}</SelectItem>)}</SelectContent></Select></div><div><Label>Date</Label><Input type="date" value={form.appointmentdate} onChange={(e) => setForm({ ...form, appointmentdate: e.target.value })} /></div><div><Label>Time</Label><Input type="time" value={form.appointmenttime} onChange={(e) => setForm({ ...form, appointmenttime: e.target.value })} /></div>{editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}<div className={editing?"":"col-span-2"}><Label>Notes</Label><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div></div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-pink-600 hover:bg-pink-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Book"}</Button></DialogFooter></DialogContent></Dialog>
    </SalonShell>
  )
}
