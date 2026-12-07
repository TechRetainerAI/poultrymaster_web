"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, CalendarCheck, Pencil, Trash2 } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type BarbershopAppointment, type BarbershopService, getAppointments, createAppointment, updateAppointment, deleteAppointment, getServices } from "@/lib/api/generic-barbershop"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { CustomerPicker } from "@/components/generic/customer-picker"

import { companyToday } from "@/lib/regional/business-time"
export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

const STATUSES = ["Scheduled", "InProgress", "Completed", "Cancelled", "NoShow"]
const statusColor: Record<string, string> = { Scheduled: "bg-blue-100 text-blue-800", InProgress: "bg-amber-100 text-amber-800", Completed: "bg-green-100 text-green-800", Cancelled: "bg-slate-100 text-slate-600", NoShow: "bg-red-100 text-red-800" }

function Content() {
  const { toast } = useToast(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<BarbershopAppointment[]>([])
  const [services, setServices] = useState<BarbershopService[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [search, setSearch] = useState(""); const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<BarbershopAppointment | null>(null)
  const [form, setForm] = useState({ genericcustomerid: "", customername: "", customerphone: "", serviceid: "", appointmentdate: "", appointmenttime: "", chairnumber: "", status: "Scheduled", notes: "" })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [a, s, c] = await Promise.all([getAppointments(), getServices(), getCustomers()]); setData(a); setServices(s); setCustomers(c) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ genericcustomerid: "", customername: "", customerphone: "", serviceid: "", appointmentdate: companyToday(), appointmenttime: "", chairnumber: "", status: "Scheduled", notes: "" }); setDialogOpen(true) }
  const openEdit = (a: BarbershopAppointment) => { setEditing(a); setForm({ genericcustomerid: a.genericcustomerid ? String(a.genericcustomerid) : "", customername: a.customername ?? a.customerNameLinked ?? "", customerphone: a.customerphone ?? a.customerPhoneLinked ?? "", serviceid: a.serviceid ? String(a.serviceid) : "", appointmentdate: a.appointmentdate?.slice(0, 10) ?? "", appointmenttime: a.appointmenttime ?? "", chairnumber: a.chairnumber ? String(a.chairnumber) : "", status: a.status, notes: a.notes ?? "" }); setDialogOpen(true) }

  const save = async () => {
    setSaving(true)
    try {
      const d = { ...form, genericcustomerid: form.genericcustomerid && form.genericcustomerid !== "__none__" ? parseInt(form.genericcustomerid) : null, serviceid: form.serviceid ? parseInt(form.serviceid) : null, chairnumber: form.chairnumber ? parseInt(form.chairnumber) : null }
      if (editing) { await updateAppointment(editing.id, d); toast({ title: "Updated" }) } else { await createAppointment(d); toast({ title: "Appointment created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }
  const handleDelete = async (a: BarbershopAppointment) => { if (!confirm("Delete this appointment?")) return; try { await deleteAppointment(a.id); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const filtered = data.filter((a) => { const q = search.toLowerCase(); return (!q || (a.customername ?? "").toLowerCase().includes(q) || (a.servicename ?? "").toLowerCase().includes(q)) && (filterStatus === "all" || a.status === filterStatus) })

  return (
    <BarbershopShell title="Appointments" wide subtitle="Schedule and manage customer appointments" actions={<Button className="bg-amber-700 hover:bg-amber-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Appointment</Button>}>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select value={filterStatus} onValueChange={setFilterStatus}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
      </div>
      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><CalendarCheck className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No appointments.</p></div>
      : <div className="space-y-2">{filtered.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2"><span className="font-medium">{(a.customerNameLinked ?? a.customername) || "Walk-in"}</span>{a.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}<Badge className={statusColor[a.status] ?? ""}>{a.status}</Badge></div>
            <p className="text-xs text-slate-500 mt-0.5">{a.appointmentdate?.slice(0,10)} {a.appointmenttime ?? ""} · {a.servicename ?? "No service"}{a.chairnumber ? ` · Chair ${a.chairnumber}` : ""}</p>
          </div>
          <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={() => openEdit(a)}><Pencil className="h-4 w-4" /></Button>{isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(a)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}</div>
        </div>
      ))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Appointment" : "New Appointment"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id, c) => setForm((f) => ({ ...f, genericcustomerid: id, customername: c?.customerName ?? "", customerphone: c?.phoneNumber ?? "" }))} /></div>
          <div><Label>Customer Name {form.genericcustomerid ? "(auto)" : ""}</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} className={form.genericcustomerid && form.genericcustomerid !== "__none__" ? "bg-slate-50" : ""} /></div>
          <div><Label>Phone</Label><Input value={form.customerphone} onChange={(e) => setForm((f) => ({ ...f, customerphone: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} className={form.genericcustomerid && form.genericcustomerid !== "__none__" ? "bg-slate-50" : ""} /></div>
          <div><Label>Service</Label><Select value={form.serviceid} onValueChange={(v) => setForm((f) => ({ ...f, serviceid: v }))}><SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger><SelectContent>{services.filter((s) => s.isactive).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.servicename}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Chair #</Label><Input type="number" value={form.chairnumber} onChange={(e) => setForm((f) => ({ ...f, chairnumber: e.target.value }))} /></div>
          <div><Label>Date</Label><Input type="date" value={form.appointmentdate} onChange={(e) => setForm((f) => ({ ...f, appointmentdate: e.target.value }))} /></div>
          <div><Label>Time</Label><Input type="time" value={form.appointmenttime} onChange={(e) => setForm((f) => ({ ...f, appointmenttime: e.target.value }))} /></div>
          {editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}
          <div className={editing ? "" : "col-span-2"}><Label>Notes</Label><Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </BarbershopShell>
  )
}
