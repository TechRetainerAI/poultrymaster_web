"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Armchair } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type BarbershopWalkin, type BarbershopService, getWalkins, createWalkin, updateWalkin, getServices } from "@/lib/api/generic-barbershop"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { CustomerPicker } from "@/components/generic/customer-picker"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const statusColor: Record<string, string> = { Waiting: "bg-amber-100 text-amber-800", InChair: "bg-blue-100 text-blue-800", Completed: "bg-green-100 text-green-800" }

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<BarbershopWalkin[]>([])
  const [services, setServices] = useState<BarbershopService[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [w, s, c] = await Promise.all([getWalkins(), getServices(), getCustomers()]); setData(w); setServices(s); setCustomers(c) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setForm({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" }); setDialogOpen(true) }
  const save = async () => {
    setSaving(true)
    try { await createWalkin({ ...form, genericcustomerid: form.genericcustomerid && form.genericcustomerid !== "__none__" ? parseInt(form.genericcustomerid) : null, serviceid: form.serviceid ? parseInt(form.serviceid) : undefined, chairnumber: form.chairnumber ? parseInt(form.chairnumber) : undefined, amountcharged: parseFloat(form.amountcharged) || 0, tip: parseFloat(form.tip) || 0 } as any); toast({ title: "Walk-in added" }); setDialogOpen(false); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }
  const setStatus = async (w: BarbershopWalkin, status: string) => { try { await updateWalkin(w.id, { status } as any); toast({ title: `Marked ${status}` }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const waiting = data.filter((w) => w.status === "Waiting").length
  const inChair = data.filter((w) => w.status === "InChair").length

  return (
    <BarbershopShell title="Walk-in Queue" wide subtitle="Today's walk-in customers">
      <div className="flex items-center justify-between">
        <div className="flex gap-3">
          <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Waiting</p><p className="text-lg font-semibold text-amber-600">{waiting}</p></div>
          <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">In Chair</p><p className="text-lg font-semibold text-blue-600">{inChair}</p></div>
          <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Completed</p><p className="text-lg font-semibold text-green-600">{data.filter((w) => w.status === "Completed").length}</p></div>
        </div>
        <Button className="bg-amber-700 hover:bg-amber-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Walk-in</Button>
      </div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" />
      : data.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Armchair className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No walk-ins today.</p></div>
      : <div className="space-y-2">{data.map((w) => (
        <div key={w.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2"><span className="font-medium">{(w.customerNameLinked ?? w.customername) || "Customer"}</span>{w.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}<Badge className={statusColor[w.status] ?? ""}>{w.status}</Badge>{w.chairnumber && <span className="text-xs text-slate-500">Chair {w.chairnumber}</span>}</div>
            <p className="text-xs text-slate-500">{w.servicename ?? "Service"} · {new Date(w.starttime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</p>
          </div>
          <div className="text-right text-sm"><p className="font-medium">{fmt(w.amountcharged)}</p>{w.tip > 0 && <p className="text-xs text-green-600">+{fmt(w.tip)} tip</p>}</div>
          <div className="flex gap-1">
            {w.status === "Waiting" && <Button size="sm" variant="outline" onClick={() => setStatus(w, "InChair")}>Start</Button>}
            {w.status === "InChair" && <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => setStatus(w, "Completed")}>Done</Button>}
          </div>
        </div>
      ))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Add Walk-in</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id, c) => setForm((f) => ({ ...f, genericcustomerid: id, customername: c?.customerName ?? "" }))} />
          <div><Label>Customer Name {form.genericcustomerid ? "(auto)" : ""}</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} /></div>
          <div><Label>Service</Label><Select value={form.serviceid} onValueChange={(v) => { const svc = services.find((s) => String(s.id) === v); setForm((f) => ({ ...f, serviceid: v, amountcharged: svc ? String(svc.price) : form.amountcharged })) }}><SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger><SelectContent>{services.filter((s) => s.isactive).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.servicename} — {fmt(s.price)}</SelectItem>)}</SelectContent></Select></div>
          <div className="flex gap-2"><div className="flex-1"><Label>Chair #</Label><Input type="number" value={form.chairnumber} onChange={(e) => setForm((f) => ({ ...f, chairnumber: e.target.value }))} /></div><div className="flex-1"><Label>Amount</Label><Input type="number" step="0.01" value={form.amountcharged} onChange={(e) => setForm((f) => ({ ...f, amountcharged: e.target.value }))} /></div></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>{saving ? "Saving..." : "Add"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </BarbershopShell>
  )
}
