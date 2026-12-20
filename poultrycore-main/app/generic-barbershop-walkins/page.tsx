"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Plus, Armchair, CalendarCheck, UserCheck, Clock, ArrowRight, ShoppingCart, CheckCircle2 } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import {
  type BarbershopWalkin, type BarbershopService, type BarbershopAppointment,
  getWalkins, createWalkin, updateWalkin, getServices, getAppointments, updateAppointment,
} from "@/lib/api/generic-barbershop"
import { getCustomers, createSale, approveSale, type GenericCustomer } from "@/lib/api/generic"
import { CustomerPicker } from "@/components/generic/customer-picker"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

const walkinStatusColor: Record<string, string> = { Waiting: "bg-amber-100 text-amber-800", InChair: "bg-blue-100 text-blue-800", Completed: "bg-green-100 text-green-800" }
const apptStatusColor: Record<string, string> = { Scheduled: "bg-blue-100 text-blue-800", InProgress: "bg-amber-100 text-amber-800", Completed: "bg-green-100 text-green-800", Cancelled: "bg-slate-100 text-slate-600", NoShow: "bg-red-100 text-red-800" }

type Tab = "waiting" | "appointments"

function Content() {
  const router = useRouter()
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [walkins, setWalkins] = useState<BarbershopWalkin[]>([])
  const [appointments, setAppointments] = useState<BarbershopAppointment[]>([])
  const [services, setServices] = useState<BarbershopService[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [tab, setTab] = useState<Tab>("waiting")

  // Check-in dialog
  const [dialogOpen, setDialogOpen] = useState(false)
  const [customerType, setCustomerType] = useState<"walkin" | "appointment">("walkin")
  const [selectedApptId, setSelectedApptId] = useState("")
  const [form, setForm] = useState({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" })
  const [saving, setSaving] = useState(false)

  // "Done & auto record sale" confirmation dialog
  const [doneDialogOpen, setDoneDialogOpen] = useState(false)
  const [doneTarget, setDoneTarget] = useState<{ type: "walkin"; item: BarbershopWalkin } | { type: "appointment"; item: BarbershopAppointment } | null>(null)
  const [doneFinalAmount, setDoneFinalAmount] = useState("")
  const [doneTip, setDoneTip] = useState("")
  const [doneNotes, setDoneNotes] = useState("")
  const [doneSaving, setDoneSaving] = useState(false)

  const today = companyToday()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [w, a, s, c] = await Promise.all([getWalkins(), getAppointments(), getServices(), getCustomers()])
      setWalkins(w)
      setAppointments(a)
      setServices(s)
      setCustomers(c)
    } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  // Filter today's appointments only
  const todayAppts = appointments.filter((a) => a.appointmentdate?.slice(0, 10) === today)
  const scheduledAppts = todayAppts.filter((a) => a.status === "Scheduled")

  // Stats
  const waiting = walkins.filter((w) => w.status === "Waiting").length
  const inChair = walkins.filter((w) => w.status === "InChair").length
  const completed = walkins.filter((w) => w.status === "Completed").length
  const todayApptCount = todayAppts.length
  const bookedSlots = todayAppts.filter((a) => a.status === "Scheduled" || a.status === "InProgress").length

  // Open check-in dialog
  const openCheckIn = () => {
    setCustomerType("walkin")
    setSelectedApptId("")
    setForm({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" })
    setDialogOpen(true)
  }

  // When appointment is selected, auto-fill form
  const onSelectAppointment = (apptIdStr: string) => {
    setSelectedApptId(apptIdStr)
    const appt = todayAppts.find((a) => String(a.id) === apptIdStr)
    if (appt) {
      setForm((f) => ({
        ...f,
        genericcustomerid: appt.genericcustomerid ? String(appt.genericcustomerid) : "",
        customername: appt.customerNameLinked ?? appt.customername ?? "",
        serviceid: appt.serviceid ? String(appt.serviceid) : "",
        chairnumber: appt.chairnumber ? String(appt.chairnumber) : "",
        amountcharged: appt.serviceprice ? String(appt.serviceprice) : "0",
        notes: appt.notes ?? "",
      }))
    }
  }

  // Save check-in (creates a walk-in entry and optionally marks appointment as InProgress)
  const save = async () => {
    setSaving(true)
    try {
      await createWalkin({
        ...form,
        genericcustomerid: form.genericcustomerid && form.genericcustomerid !== "__none__" ? parseInt(form.genericcustomerid) : null,
        serviceid: form.serviceid ? parseInt(form.serviceid) : undefined,
        chairnumber: form.chairnumber ? parseInt(form.chairnumber) : undefined,
        amountcharged: parseFloat(form.amountcharged) || 0,
        tip: parseFloat(form.tip) || 0,
      } as any)
      // If checking in an appointment, mark it InProgress
      if (customerType === "appointment" && selectedApptId) {
        await updateAppointment(parseInt(selectedApptId), { status: "InProgress" } as any).catch(() => {})
      }
      toast({ title: "Customer checked in" })
      setDialogOpen(false)
      load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const setWalkinStatus = async (w: BarbershopWalkin, status: string) => {
    try { await updateWalkin(w.id, { status } as any); toast({ title: `Marked ${status}` }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  // Open the "Done & auto record sale" confirmation popup
  const openDonePopup = (target: typeof doneTarget) => {
    if (!target) return
    const item = target.item
    const price = target.type === "walkin"
      ? ((item as BarbershopWalkin).amountcharged ?? (item as BarbershopWalkin).serviceprice ?? 0)
      : ((item as BarbershopAppointment).serviceprice ?? 0)
    const tip = target.type === "walkin" ? (item as BarbershopWalkin).tip ?? 0 : 0
    setDoneTarget(target)
    setDoneFinalAmount(String(price))
    setDoneTip(String(tip))
    setDoneNotes("")
    setDoneDialogOpen(true)
  }

  // Execute "Done & auto record sale": mark done + create + approve sale
  const executeDoneAndRecord = async () => {
    if (!doneTarget) return
    setDoneSaving(true)
    try {
      const amount = parseFloat(doneFinalAmount) || 0
      const tip = parseFloat(doneTip) || 0
      const item = doneTarget.item

      // 1. Mark as completed
      if (doneTarget.type === "walkin") {
        await updateWalkin(item.id, { status: "Completed", amountcharged: amount, tip } as any)
      } else {
        await updateAppointment(item.id, { status: "Completed" } as any)
      }

      // 2. Auto-record the sale
      const customerId = item.genericcustomerid ?? null
      const customerName = ("customerNameLinked" in item ? item.customerNameLinked : null) ?? ("customername" in item ? item.customername : null) ?? ""
      const serviceName = ("servicename" in item ? item.servicename : null) ?? "Barbershop service"
      const chairNo = ("chairnumber" in item ? item.chairnumber : null)

      const saleResult = await createSale({
        saleDate: today,
        genericCustomerId: customerId,
        salesType: "Walk-in",
        salesChannel: "Barbershop",
        headerDiscountAmount: 0,
        taxAmount: 0,
        amountPaid: amount + tip,
        paymentMethod: "Cash",
        notes: doneNotes || `Barbershop: ${serviceName}${chairNo ? ` (Chair ${chairNo})` : ""}${tip > 0 ? ` · Tip: ${tip}` : ""}`,
        items: [{
          itemType: "Service" as const,
          description: serviceName,
          quantity: 1,
          unitPrice: amount + tip,
          discountAmount: 0,
        }],
      })

      // 3. Auto-approve the sale
      if (saleResult?.genericSaleId) {
        await approveSale(saleResult.genericSaleId).catch(() => {})
      }

      toast({ title: "Done & sale recorded", description: `${customerName || "Customer"} — ${fmt(amount)}${tip > 0 ? ` + ${fmt(tip)} tip` : ""}` })
      setDoneDialogOpen(false)
      load()
    } catch (e: any) {
      toast({ title: "Error recording sale", description: e?.message, variant: "destructive" })
    } finally { setDoneSaving(false) }
  }

  // Navigate to New Sale page pre-populated (full record sale for multiple services)
  const fullRecordSale = (w: BarbershopWalkin) => {
    sessionStorage.setItem("barbershop_sale_prefill", JSON.stringify({
      customerId: w.genericcustomerid ?? null,
      customerName: w.customerNameLinked ?? w.customername ?? "",
      serviceName: w.servicename ?? "",
      servicePrice: w.amountcharged ?? w.serviceprice ?? 0,
      notes: `Barbershop service${w.chairnumber ? ` (Chair ${w.chairnumber})` : ""}`,
    }))
    router.push("/generic-sales/new?from=barbershop")
  }

  const fullRecordSaleAppt = (a: BarbershopAppointment) => {
    sessionStorage.setItem("barbershop_sale_prefill", JSON.stringify({
      customerId: a.genericcustomerid ?? null,
      customerName: a.customerNameLinked ?? a.customername ?? "",
      serviceName: a.servicename ?? "",
      servicePrice: a.serviceprice ?? 0,
      notes: `Barbershop appointment${a.chairnumber ? ` (Chair ${a.chairnumber})` : ""}`,
    }))
    router.push("/generic-sales/new?from=barbershop")
  }

  const markApptStatus = async (a: BarbershopAppointment, status: string) => {
    try { await updateAppointment(a.id, { status } as any); toast({ title: `Marked ${status}` }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  return (
    <BarbershopShell title="Reception Area" wide subtitle="Check in and manage today's customers">
      {/* Stats cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Waiting</p>
          <p className="text-lg font-semibold text-amber-600">{waiting}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">In Chair</p>
          <p className="text-lg font-semibold text-blue-600">{inChair}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Completed</p>
          <p className="text-lg font-semibold text-green-600">{completed}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Today's Appointments</p>
          <p className="text-lg font-semibold text-blue-600">{todayApptCount}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Booked Slots</p>
          <p className="text-lg font-semibold text-purple-600">{bookedSlots}</p>
        </div>
      </div>

      {/* Action bar + tabs */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg border bg-white p-1">
          <button onClick={() => setTab("waiting")} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition", tab === "waiting" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <Clock className="h-4 w-4" /> Waiting Queue
          </button>
          <button onClick={() => setTab("appointments")} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition", tab === "appointments" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <CalendarCheck className="h-4 w-4" /> Today's Appointments
          </button>
        </div>
        <Button className="bg-amber-700 hover:bg-amber-800" onClick={openCheckIn}>
          <Plus className="h-4 w-4 mr-1" /> Check In
        </Button>
      </div>

      {/* TAB: Waiting Queue */}
      {tab === "waiting" && (
        loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" />
        : walkins.length === 0
        ? <div className="rounded-lg border bg-white p-8 text-center"><Armchair className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No customers in the queue.</p></div>
        : <div className="space-y-2">{walkins.map((w) => (
          <div key={w.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium">{(w.customerNameLinked ?? w.customername) || "Customer"}</span>
                {w.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}
                <Badge className={walkinStatusColor[w.status] ?? ""}>{w.status}</Badge>
                {w.chairnumber && <span className="text-xs text-slate-500">Chair {w.chairnumber}</span>}
              </div>
              <p className="text-xs text-slate-500">{w.servicename ?? "Service"} · {new Date(w.starttime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</p>
            </div>
            <div className="text-right text-sm">
              <p className="font-medium">{fmt(w.amountcharged)}</p>
              {w.tip > 0 && <p className="text-xs text-green-600">+{fmt(w.tip)} tip</p>}
            </div>
            <div className="flex flex-wrap gap-1">
              {w.status === "Waiting" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setWalkinStatus(w, "InChair")}>Start</Button>
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => openDonePopup({ type: "walkin", item: w })}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Done & record sale
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => fullRecordSale(w)}>
                    <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Record sale (full)
                  </Button>
                </>
              )}
              {w.status === "InChair" && (
                <>
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => openDonePopup({ type: "walkin", item: w })}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Done & record sale
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => fullRecordSale(w)}>
                    <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Record sale (full)
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}</div>
      )}

      {/* TAB: Today's Appointments */}
      {tab === "appointments" && (
        loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
        : todayAppts.length === 0
        ? <div className="rounded-lg border bg-white p-8 text-center"><CalendarCheck className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No appointments scheduled for today.</p></div>
        : <div className="space-y-2">{todayAppts.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium">{(a.customerNameLinked ?? a.customername) || "Walk-in"}</span>
                {a.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}
                <Badge className={apptStatusColor[a.status] ?? ""}>{a.status}</Badge>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {a.appointmenttime ?? "No time"} · {a.servicename ?? "No service"}
                {a.chairnumber ? ` · Chair ${a.chairnumber}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {a.status === "Scheduled" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => { setCustomerType("appointment"); setSelectedApptId(String(a.id)); onSelectAppointment(String(a.id)); setDialogOpen(true) }}>
                    <UserCheck className="h-3.5 w-3.5 mr-1" /> Check In
                  </Button>
                  <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700" onClick={() => markApptStatus(a, "NoShow")}>No-Show</Button>
                </>
              )}
              {a.status === "InProgress" && (
                <>
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => openDonePopup({ type: "appointment", item: a })}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Done & record sale
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => fullRecordSaleAppt(a)}>
                    <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Record sale (full)
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}</div>
      )}

      {/* Check-in Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Check In Customer</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {/* Customer type selector */}
            <div>
              <Label>Customer Type</Label>
              <div className="flex gap-2 mt-1">
                <button
                  onClick={() => { setCustomerType("walkin"); setSelectedApptId(""); setForm({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" }) }}
                  className={cn("flex-1 rounded-md border px-3 py-2 text-sm transition", customerType === "walkin" ? "border-amber-700 bg-amber-50 text-amber-800 font-medium" : "border-slate-200 text-slate-600 hover:bg-slate-50")}
                >
                  Walk-in
                </button>
                <button
                  onClick={() => setCustomerType("appointment")}
                  className={cn("flex-1 rounded-md border px-3 py-2 text-sm transition", customerType === "appointment" ? "border-amber-700 bg-amber-50 text-amber-800 font-medium" : "border-slate-200 text-slate-600 hover:bg-slate-50")}
                >
                  Appointment
                </button>
              </div>
            </div>

            {/* If appointment, show today's scheduled appointments */}
            {customerType === "appointment" && (
              <div>
                <Label>Select Appointment</Label>
                <Select value={selectedApptId} onValueChange={onSelectAppointment}>
                  <SelectTrigger><SelectValue placeholder="Pick from today's bookings..." /></SelectTrigger>
                  <SelectContent>
                    {scheduledAppts.length === 0 && <div className="px-3 py-2 text-sm text-slate-500">No scheduled appointments today</div>}
                    {scheduledAppts.map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>
                        {(a.customerNameLinked ?? a.customername) || "Customer"} — {a.appointmenttime ?? "No time"} · {a.servicename ?? ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Walk-in fields (or editable after appointment selection) */}
            {customerType === "walkin" && (
              <CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id, c) => setForm((f) => ({ ...f, genericcustomerid: id, customername: c?.customerName ?? "" }))} />
            )}
            {customerType === "walkin" && (
              <div>
                <Label>Customer Name {form.genericcustomerid ? "(auto)" : ""}</Label>
                <Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} />
              </div>
            )}

            <div>
              <Label>Service</Label>
              <Select value={form.serviceid} onValueChange={(v) => { const svc = services.find((s) => String(s.id) === v); setForm((f) => ({ ...f, serviceid: v, amountcharged: svc ? String(svc.price) : f.amountcharged })) }}>
                <SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger>
                <SelectContent>{services.filter((s) => s.isactive).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.servicename} — {fmt(s.price)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex gap-2">
              <div className="flex-1"><Label>Chair # (optional)</Label><Input type="number" value={form.chairnumber} onChange={(e) => setForm((f) => ({ ...f, chairnumber: e.target.value }))} /></div>
              <div className="flex-1"><Label>Amount</Label><Input type="number" step="0.01" value={form.amountcharged} onChange={(e) => setForm((f) => ({ ...f, amountcharged: e.target.value }))} /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>
              {saving ? "Checking in..." : "Check In"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* "Done & auto record sale" Confirmation Dialog */}
      <Dialog open={doneDialogOpen} onOpenChange={setDoneDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm final price</DialogTitle>
            <DialogDescription>
              The service price is pre-filled. Edit it if extra services were added (hair wash, waves, etc.). This will mark the customer as done and auto-record the sale.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Final amount</Label>
              <Input type="number" step="0.01" value={doneFinalAmount} onChange={(e) => setDoneFinalAmount(e.target.value)} />
            </div>
            <div>
              <Label>Tip (optional)</Label>
              <Input type="number" step="0.01" value={doneTip} onChange={(e) => setDoneTip(e.target.value)} />
            </div>
            <div>
              <Label>Notes (optional)</Label>
              <Input value={doneNotes} onChange={(e) => setDoneNotes(e.target.value)} placeholder="Extra services, comments..." />
            </div>
            {(parseFloat(doneFinalAmount) || 0) > 0 && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                Total: <strong>{fmt((parseFloat(doneFinalAmount) || 0) + (parseFloat(doneTip) || 0))}</strong>
                {(parseFloat(doneTip) || 0) > 0 && <span className="text-emerald-600"> (includes {fmt(parseFloat(doneTip))} tip)</span>}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDoneDialogOpen(false)}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={executeDoneAndRecord} disabled={doneSaving}>
              {doneSaving ? "Recording..." : "Confirm & record sale"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BarbershopShell>
  )
}
