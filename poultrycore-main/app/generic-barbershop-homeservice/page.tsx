"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Plus, Home, Search, ShoppingCart, Pencil, Trash2 } from "lucide-react"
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
import {
  type BarbershopWalkin, type BarbershopService, type BarbershopAppointment,
  getWalkins, createWalkin, updateWalkin, deleteWalkin, getServices, getAppointments,
} from "@/lib/api/generic-barbershop"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { CustomerPicker } from "@/components/generic/customer-picker"
import { companyToday } from "@/lib/regional/business-time"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

function Content() {
  const router = useRouter()
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [walkins, setWalkins] = useState<BarbershopWalkin[]>([])
  const [appointments, setAppointments] = useState<BarbershopAppointment[]>([])
  const [services, setServices] = useState<BarbershopService[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({
    genericcustomerid: "", customername: "", serviceid: "", amountcharged: "0",
    notes: "", appointmentid: "",
  })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [w, a, s, c] = await Promise.all([getWalkins(), getAppointments(), getServices(), getCustomers()])
      setWalkins(w); setAppointments(a); setServices(s); setCustomers(c)
    } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  // Home service entries: walkins with "Home Service" in notes
  const homeEntries = walkins.filter((w) => (w.notes ?? "").toLowerCase().includes("home service"))
  const filtered = homeEntries.filter((w) => {
    const q = search.toLowerCase()
    return !q || (w.customerNameLinked ?? w.customername ?? "").toLowerCase().includes(q) || (w.servicename ?? "").toLowerCase().includes(q)
  })

  // Today's home-service appointments
  const today = companyToday()
  const homeAppts = appointments.filter((a) =>
    a.appointmentdate?.slice(0, 10) === today &&
    (a.notes ?? "").toLowerCase().includes("home") &&
    (a.status === "Scheduled" || a.status === "InProgress")
  )

  const openNew = () => {
    setForm({ genericcustomerid: "", customername: "", serviceid: "", amountcharged: "0", notes: "", appointmentid: "" })
    setDialogOpen(true)
  }

  // Pre-fill from appointment
  const onSelectAppointment = (apptIdStr: string) => {
    const appt = appointments.find((a) => String(a.id) === apptIdStr)
    if (appt) {
      setForm((f) => ({
        ...f,
        appointmentid: apptIdStr,
        genericcustomerid: appt.genericcustomerid ? String(appt.genericcustomerid) : "",
        customername: appt.customerNameLinked ?? appt.customername ?? "",
        serviceid: appt.serviceid ? String(appt.serviceid) : "",
        amountcharged: appt.serviceprice ? String(appt.serviceprice) : "0",
      }))
    }
  }

  const save = async () => {
    if (!form.customername.trim() && !form.genericcustomerid) {
      toast({ title: "Customer required", variant: "destructive" }); return
    }
    setSaving(true)
    try {
      const svc = services.find((s) => String(s.id) === form.serviceid)
      await createWalkin({
        genericcustomerid: form.genericcustomerid && form.genericcustomerid !== "__none__" ? parseInt(form.genericcustomerid) : null,
        customername: form.customername,
        serviceid: form.serviceid ? parseInt(form.serviceid) : undefined,
        amountcharged: parseFloat(form.amountcharged) || 0,
        tip: 0,
        status: "Completed",
        notes: `Home Service${form.notes ? ` — ${form.notes}` : ""}`,
      } as any)
      toast({ title: "Home service registered" })
      setDialogOpen(false)
      load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const recordSale = (w: BarbershopWalkin) => {
    sessionStorage.setItem("barbershop_sale_prefill", JSON.stringify({
      customerId: w.genericcustomerid ?? null,
      customerName: w.customerNameLinked ?? w.customername ?? "",
      serviceName: w.servicename ?? "",
      servicePrice: w.amountcharged ?? w.serviceprice ?? 0,
      notes: `Home service${w.notes ? ` — ${w.notes}` : ""}`,
    }))
    router.push("/generic-sales/new?from=barbershop")
  }

  const handleDelete = async (w: BarbershopWalkin) => {
    if (!confirm("Delete this home service entry?")) return
    try { await deleteWalkin(w.id); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  // Stats
  const todayCount = homeEntries.filter((w) => w.createdat?.slice(0, 10) === today).length
  const totalRevenue = homeEntries.reduce((s, w) => s + (w.amountcharged ?? 0), 0)

  return (
    <BarbershopShell title="Home Service" wide subtitle="Register and manage home visits by barbers">
      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Today's Visits</p><p className="text-lg font-semibold text-blue-600">{todayCount}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Entries</p><p className="text-lg font-semibold">{homeEntries.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Revenue</p><p className="text-lg font-semibold text-green-600">{fmt(totalRevenue)}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Pending Home Appts</p><p className="text-lg font-semibold text-amber-600">{homeAppts.length}</p></div>
      </div>

      {/* Action bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input placeholder="Search home visits..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button className="bg-amber-700 hover:bg-amber-800" onClick={openNew}>
          <Plus className="h-4 w-4 mr-1" /> Register Home Service
        </Button>
      </div>

      {/* Info banner */}
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
        Register home visits here after the barber reports back. You can also record the sale directly from each entry.
      </div>

      {/* Entries list */}
      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0
      ? <div className="rounded-lg border bg-white p-8 text-center"><Home className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{homeEntries.length === 0 ? "No home service visits yet." : "No match."}</p></div>
      : <div className="space-y-2">{filtered.map((w) => (
        <div key={w.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium">{(w.customerNameLinked ?? w.customername) || "Customer"}</span>
              {w.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}
              <Badge className="bg-purple-100 text-purple-800">Home</Badge>
              <Badge className={w.status === "Completed" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}>{w.status}</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {w.servicename ?? "Service"} · {new Date(w.createdat).toLocaleDateString()}
              {w.notes && ` · ${w.notes.replace(/^Home Service\s*—?\s*/i, "")}`}
            </p>
          </div>
          <div className="text-right text-sm">
            <p className="font-medium">{fmt(w.amountcharged)}</p>
          </div>
          <div className="flex gap-1">
            {!w.genericsaleid && (
              <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => recordSale(w)}>
                <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Record Sale
              </Button>
            )}
            {w.genericsaleid && <Badge variant="outline" className="bg-green-50 text-green-700">Sale Recorded</Badge>}
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(w)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
          </div>
        </div>
      ))}</div>}

      {/* Register Home Service dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Register Home Service</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {/* Pre-fill from appointment */}
            {homeAppts.length > 0 && (
              <div>
                <Label>From Appointment (optional)</Label>
                <Select value={form.appointmentid} onValueChange={onSelectAppointment}>
                  <SelectTrigger><SelectValue placeholder="Pick from today's home appointments..." /></SelectTrigger>
                  <SelectContent>
                    {homeAppts.map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>
                        {(a.customerNameLinked ?? a.customername) || "Customer"} — {a.appointmenttime ?? "No time"} · {a.servicename ?? ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id, c) => setForm((f) => ({ ...f, genericcustomerid: id, customername: c?.customerName ?? "" }))} />
            <div>
              <Label>Customer Name {form.genericcustomerid ? "(auto)" : ""}</Label>
              <Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} />
            </div>
            <div>
              <Label>Service</Label>
              <Select value={form.serviceid} onValueChange={(v) => { const svc = services.find((s) => String(s.id) === v); setForm((f) => ({ ...f, serviceid: v, amountcharged: svc ? String(svc.price) : f.amountcharged })) }}>
                <SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger>
                <SelectContent>{services.filter((s) => s.isactive).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.servicename} — {fmt(s.price)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label>Amount Charged</Label>
              <Input type="number" step="0.01" value={form.amountcharged} onChange={(e) => setForm((f) => ({ ...f, amountcharged: e.target.value }))} />
            </div>
            <div>
              <Label>Notes (address, details, etc.)</Label>
              <Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} placeholder="e.g. Customer's home address, recurring visit every 2 weeks..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>
              {saving ? "Saving..." : "Register"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BarbershopShell>
  )
}
