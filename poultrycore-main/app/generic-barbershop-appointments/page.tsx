"use client"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { Plus, Search, CalendarCheck, Pencil, Trash2, Clock, ChevronLeft, ChevronRight, Phone, MessageCircle } from "lucide-react"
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
import { cn } from "@/lib/utils"

import { companyToday } from "@/lib/regional/business-time"
export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

const STATUSES = ["Scheduled", "InProgress", "Completed", "Cancelled", "NoShow"]
const statusColor: Record<string, string> = { Scheduled: "bg-blue-100 text-blue-800", InProgress: "bg-amber-100 text-amber-800", Completed: "bg-green-100 text-green-800", Cancelled: "bg-slate-100 text-slate-600", NoShow: "bg-red-100 text-red-800" }

// Generate time slots from 08:00 to 20:00 in 30-min increments
const BUSINESS_START = 8
const BUSINESS_END = 20
const SLOT_MINUTES = 30
function generateSlots(): string[] {
  const slots: string[] = []
  for (let h = BUSINESS_START; h < BUSINESS_END; h++) {
    for (let m = 0; m < 60; m += SLOT_MINUTES) {
      slots.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`)
    }
  }
  return slots
}
const TIME_SLOTS = generateSlots()

function formatSlot(t: string) {
  const [h, m] = t.split(":").map(Number)
  const ampm = h >= 12 ? "PM" : "AM"
  const h12 = h % 12 || 12
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`
}

function Content() {
  const { toast } = useToast(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<BarbershopAppointment[]>([])
  const [services, setServices] = useState<BarbershopService[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [search, setSearch] = useState(""); const [filterStatus, setFilterStatus] = useState("all")
  const [selectedDate, setSelectedDate] = useState(() => companyToday())
  const [viewMode, setViewMode] = useState<"list" | "slots">("slots")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<BarbershopAppointment | null>(null)
  const [form, setForm] = useState({ genericcustomerid: "", customername: "", customerphone: "", serviceid: "", appointmentdate: "", appointmenttime: "", chairnumber: "", status: "Scheduled", notes: "" })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [a, s, c] = await Promise.all([getAppointments(), getServices(), getCustomers()]); setData(a); setServices(s); setCustomers(c) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  // Appointments for selected date
  const dayAppts = useMemo(() => data.filter((a) => a.appointmentdate?.slice(0, 10) === selectedDate), [data, selectedDate])

  // Build a map of time → appointments for the slot view
  const slotMap = useMemo(() => {
    const map = new Map<string, BarbershopAppointment[]>()
    for (const a of dayAppts) {
      if (!a.appointmenttime) continue
      const slotKey = a.appointmenttime.slice(0, 5) // "HH:MM"
      const existing = map.get(slotKey) ?? []
      existing.push(a)
      map.set(slotKey, existing)
    }
    return map
  }, [dayAppts])

  // Find booked slots (Scheduled or InProgress)
  const bookedSlots = useMemo(() => {
    const set = new Set<string>()
    for (const a of dayAppts) {
      if (a.appointmenttime && (a.status === "Scheduled" || a.status === "InProgress")) {
        set.add(a.appointmenttime.slice(0, 5))
      }
    }
    return set
  }, [dayAppts])

  const openNew = () => { setEditing(null); setForm({ genericcustomerid: "", customername: "", customerphone: "", serviceid: "", appointmentdate: selectedDate, appointmenttime: "", chairnumber: "", status: "Scheduled", notes: "" }); setDialogOpen(true) }
  const openNewAtSlot = (time: string) => { setEditing(null); setForm({ genericcustomerid: "", customername: "", customerphone: "", serviceid: "", appointmentdate: selectedDate, appointmenttime: time, chairnumber: "", status: "Scheduled", notes: "" }); setDialogOpen(true) }
  const openEdit = (a: BarbershopAppointment) => { setEditing(a); setForm({ genericcustomerid: a.genericcustomerid ? String(a.genericcustomerid) : "", customername: a.customername ?? a.customerNameLinked ?? "", customerphone: a.customerphone ?? a.customerPhoneLinked ?? "", serviceid: a.serviceid ? String(a.serviceid) : "", appointmentdate: a.appointmentdate?.slice(0, 10) ?? "", appointmenttime: a.appointmenttime?.slice(0, 5) ?? "", chairnumber: a.chairnumber ? String(a.chairnumber) : "", status: a.status, notes: a.notes ?? "" }); setDialogOpen(true) }

  const save = async () => {
    if (!editing && form.appointmenttime && bookedSlots.has(form.appointmenttime) && form.appointmentdate === selectedDate) {
      toast({ title: "Time slot already booked", description: "Please choose a different time.", variant: "destructive" })
      return
    }
    setSaving(true)
    try {
      const d = { ...form, genericcustomerid: form.genericcustomerid && form.genericcustomerid !== "__none__" ? parseInt(form.genericcustomerid) : null, serviceid: form.serviceid ? parseInt(form.serviceid) : null, chairnumber: form.chairnumber ? parseInt(form.chairnumber) : null }
      if (editing) { await updateAppointment(editing.id, d); toast({ title: "Updated" }) } else { await createAppointment(d); toast({ title: "Appointment created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }
  const handleDelete = async (a: BarbershopAppointment) => { if (!confirm("Delete this appointment?")) return; try { await deleteAppointment(a.id); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  // Date navigation
  const shiftDate = (days: number) => {
    const d = new Date(selectedDate)
    d.setDate(d.getDate() + days)
    setSelectedDate(d.toISOString().slice(0, 10))
  }

  // List view filter
  const filtered = data.filter((a) => { const q = search.toLowerCase(); return (!q || (a.customername ?? "").toLowerCase().includes(q) || (a.customerNameLinked ?? "").toLowerCase().includes(q) || (a.servicename ?? "").toLowerCase().includes(q)) && (filterStatus === "all" || a.status === filterStatus) })

  // Available time slots for the form
  const availableSlots = TIME_SLOTS.filter((t) => {
    if (editing && editing.appointmenttime?.slice(0, 5) === t) return true // current slot always available when editing
    return !bookedSlots.has(t)
  })

  // Stats
  const scheduledCount = dayAppts.filter((a) => a.status === "Scheduled").length
  const inProgressCount = dayAppts.filter((a) => a.status === "InProgress").length
  const completedCount = dayAppts.filter((a) => a.status === "Completed").length
  const freeSlots = TIME_SLOTS.length - bookedSlots.size

  return (
    <BarbershopShell title="Appointments" subtitle="Schedule and manage customer appointments" actions={<Button className="bg-amber-700 hover:bg-amber-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Appointment</Button>}>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Scheduled</p><p className="text-lg font-semibold text-blue-600">{scheduledCount}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">In Progress</p><p className="text-lg font-semibold text-amber-600">{inProgressCount}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Completed Today</p><p className="text-lg font-semibold text-green-600">{completedCount}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Free Slots</p><p className="text-lg font-semibold text-purple-600">{freeSlots}</p></div>
      </div>

      {/* Date nav + view toggle */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => shiftDate(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <Input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} className="w-auto" />
          <Button variant="outline" size="icon" onClick={() => shiftDate(1)}><ChevronRight className="h-4 w-4" /></Button>
          <Button variant="ghost" size="sm" onClick={() => setSelectedDate(companyToday())} className="text-xs">Today</Button>
        </div>
        <div className="flex gap-1 rounded-lg border bg-white p-1">
          <button onClick={() => setViewMode("slots")} className={cn("rounded-md px-3 py-1 text-sm transition", viewMode === "slots" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <Clock className="h-4 w-4 inline mr-1" />Time Slots
          </button>
          <button onClick={() => setViewMode("list")} className={cn("rounded-md px-3 py-1 text-sm transition", viewMode === "list" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <CalendarCheck className="h-4 w-4 inline mr-1" />List
          </button>
        </div>
      </div>

      {/* TIME SLOTS VIEW */}
      {viewMode === "slots" && (
        loading ? <div className="h-64 animate-pulse rounded-lg bg-slate-200" />
        : <div className="rounded-lg border bg-white overflow-hidden">
          <div className="px-4 py-2 border-b bg-slate-50 flex items-center justify-between">
            <span className="text-sm font-medium">Day Schedule — {new Date(selectedDate + "T00:00").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span>
            <span className="text-xs text-slate-500">{bookedSlots.size} booked · {freeSlots} free</span>
          </div>
          <div className="divide-y max-h-[60vh] overflow-y-auto">
            {TIME_SLOTS.map((slot) => {
              const appts = slotMap.get(slot) ?? []
              const isBooked = bookedSlots.has(slot)
              return (
                <div key={slot} className={cn("flex items-stretch min-h-[3rem]", isBooked ? "bg-amber-50/50" : "hover:bg-slate-50")}>
                  <div className="w-20 shrink-0 flex items-center justify-center border-r text-xs font-medium text-slate-600 bg-slate-50">
                    {formatSlot(slot)}
                  </div>
                  <div className="flex-1 flex items-center px-3 py-1 gap-2">
                    {appts.length > 0 ? appts.map((a) => (
                      <div key={a.id} className="flex items-center gap-2 rounded-md border px-2 py-1 bg-white flex-1 cursor-pointer hover:border-amber-300 transition" onClick={() => openEdit(a)}>
                        <Badge className={cn("text-[10px]", statusColor[a.status])}>{a.status}</Badge>
                        <span className="text-sm font-medium truncate">{a.customerNameLinked ?? a.customername ?? "Customer"}</span>
                        <span className="text-xs text-slate-500 truncate">{a.servicename ?? ""}</span>
                        {a.chairnumber && <span className="text-xs text-slate-400">Chair {a.chairnumber}</span>}
                        {isAdmin && <Button variant="ghost" size="icon" className="h-6 w-6 ml-auto shrink-0" onClick={(e) => { e.stopPropagation(); handleDelete(a) }}><Trash2 className="h-3 w-3 text-red-400" /></Button>}
                      </div>
                    )) : (
                      <button onClick={() => openNewAtSlot(slot)} className="text-xs text-slate-400 hover:text-amber-700 transition flex items-center gap-1">
                        <Plus className="h-3 w-3" /> Book this slot
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* LIST VIEW */}
      {viewMode === "list" && (<>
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
              <p className="text-xs text-slate-500 mt-0.5">
                {a.appointmentdate?.slice(0,10)} {a.appointmenttime ?? ""} · {a.servicename ?? "No service"}{a.chairnumber ? ` · Chair ${a.chairnumber}` : ""}
                {(a.customerPhoneLinked || a.customerphone) && (
                  <span className="ml-2 inline-flex items-center gap-1.5">
                    <a href={`tel:${a.customerPhoneLinked || a.customerphone}`} className="text-blue-600 hover:text-blue-800" title="Call" onClick={(e) => e.stopPropagation()}><Phone className="h-3 w-3 inline" /></a>
                    <a href={`https://wa.me/${(a.customerPhoneLinked || a.customerphone || "").replace(/[^0-9]/g, "")}`} target="_blank" rel="noopener noreferrer" className="text-green-600 hover:text-green-800" title="WhatsApp" onClick={(e) => e.stopPropagation()}><MessageCircle className="h-3 w-3 inline" /></a>
                    <span className="text-slate-400">{a.customerPhoneLinked || a.customerphone}</span>
                  </span>
                )}
              </p>
            </div>
            <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={() => openEdit(a)}><Pencil className="h-4 w-4" /></Button>{isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(a)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}</div>
          </div>
        ))}</div>}
      </>)}

      {/* Create / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Appointment" : "New Appointment"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id, c) => setForm((f) => ({ ...f, genericcustomerid: id, customername: c?.customerName ?? "", customerphone: c?.phoneNumber ?? "" }))} /></div>
          <div><Label>Customer Name {form.genericcustomerid ? "(auto)" : ""}</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} className={form.genericcustomerid && form.genericcustomerid !== "__none__" ? "bg-slate-50" : ""} /></div>
          <div><Label>Phone</Label><Input value={form.customerphone} onChange={(e) => setForm((f) => ({ ...f, customerphone: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} className={form.genericcustomerid && form.genericcustomerid !== "__none__" ? "bg-slate-50" : ""} /></div>
          <div><Label>Service</Label><Select value={form.serviceid} onValueChange={(v) => setForm((f) => ({ ...f, serviceid: v }))}><SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger><SelectContent>{services.filter((s) => s.isactive).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.servicename}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Chair # (optional)</Label><Input type="number" value={form.chairnumber} onChange={(e) => setForm((f) => ({ ...f, chairnumber: e.target.value }))} /></div>
          <div><Label>Date</Label><Input type="date" value={form.appointmentdate} onChange={(e) => setForm((f) => ({ ...f, appointmentdate: e.target.value }))} /></div>
          <div>
            <Label>Time Slot</Label>
            <Select value={form.appointmenttime} onValueChange={(v) => setForm((f) => ({ ...f, appointmenttime: v }))}>
              <SelectTrigger><SelectValue placeholder="Pick a time..." /></SelectTrigger>
              <SelectContent>
                {availableSlots.length === 0 && <div className="px-3 py-2 text-sm text-slate-500">No free slots on this day</div>}
                {availableSlots.map((t) => (
                  <SelectItem key={t} value={t}>{formatSlot(t)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {editing && <div><Label>Status</Label><Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>}
          <div className={editing ? "" : "col-span-2"}><Label>Notes</Label><Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} /></div>
        </div>
        {/* Double-booking warning */}
        {!editing && form.appointmenttime && bookedSlots.has(form.appointmenttime) && form.appointmentdate === selectedDate && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            This time slot is already booked. Please choose a different time.
          </div>
        )}
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </BarbershopShell>
  )
}
