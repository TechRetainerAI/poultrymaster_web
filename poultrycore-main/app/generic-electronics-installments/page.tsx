"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import {
  Plus, Search, CreditCard, Trash2, Pencil, ChevronDown, ChevronUp,
  AlertTriangle, CheckCircle,
} from "lucide-react"
import { ElectronicsShell } from "@/components/generic/electronics/electronics-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  type ElectronicsInstallment, type InstallmentStatus, type InstallmentFrequency,
  getInstallments, createInstallment, updateInstallment, recordInstallmentPayment, deleteInstallment,
} from "@/lib/api/generic-electronics"

import { companyToday } from "@/lib/regional/business-time"
export default function InstallmentsPage() {
  return <Suspense fallback={null}><Installments /></Suspense>
}

const INST_STATUSES: InstallmentStatus[] = ["Active", "Completed", "Defaulted", "Cancelled"]
const FREQUENCIES: InstallmentFrequency[] = ["Weekly", "BiWeekly", "Monthly"]

const STATUS_COLORS: Record<InstallmentStatus, string> = {
  Active: "bg-green-100 text-green-800",
  Completed: "bg-blue-100 text-blue-800",
  Defaulted: "bg-red-100 text-red-800",
  Cancelled: "bg-slate-100 text-slate-800",
}

interface InstForm {
  customername: string; customerphone: string; devicename: string
  totalprice: string; downpayment: string; numberofinstallments: string
  frequency: InstallmentFrequency; startdate: string; nextduedate: string
  status: InstallmentStatus; notes: string
}

const emptyForm: InstForm = {
  customername: "", customerphone: "", devicename: "",
  totalprice: "0", downpayment: "0", numberofinstallments: "3",
  frequency: "Monthly", startdate: companyToday(),
  nextduedate: "", status: "Active", notes: "",
}

function Installments() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [installments, setInstallments] = useState<ElectronicsInstallment[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ElectronicsInstallment | null>(null)
  const [form, setForm] = useState<InstForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)

  // Payment form
  const [payDialogOpen, setPayDialogOpen] = useState(false)
  const [payId, setPayId] = useState<number | null>(null)
  const [payForm, setPayForm] = useState({ amount: "", paymentmethod: "Cash", reference: "", notes: "" })

  const load = useCallback(async () => {
    setLoading(true)
    try { setInstallments(await getInstallments()) }
    catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm(emptyForm); setDialogOpen(true) }

  const openEdit = (i: ElectronicsInstallment) => {
    setEditing(i)
    setForm({
      customername: i.customername ?? i.customerName ?? "",
      customerphone: i.customerphone ?? i.customerPhoneLinked ?? "",
      devicename: i.devicename, totalprice: String(i.totalprice),
      downpayment: String(i.downpayment),
      numberofinstallments: String(i.numberofinstallments),
      frequency: i.frequency, startdate: i.startdate,
      nextduedate: i.nextduedate ?? "", status: i.status,
      notes: i.notes ?? "",
    })
    setDialogOpen(true)
  }

  const save = async () => {
    if (!form.devicename.trim() || !form.customername.trim()) {
      toast({ title: "Device name and customer name are required", variant: "destructive" }); return
    }
    setSaving(true)
    try {
      const data = {
        ...form,
        totalprice: parseFloat(form.totalprice) || 0,
        downpayment: parseFloat(form.downpayment) || 0,
        numberofinstallments: parseInt(form.numberofinstallments) || 1,
        nextduedate: form.nextduedate || null,
      }
      if (editing) {
        await updateInstallment(editing.genericelectronicsinstallmentid, data)
        toast({ title: "Updated" })
      } else {
        await createInstallment(data)
        toast({ title: "Installment plan created" })
      }
      setDialogOpen(false); load()
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const openPay = (id: number, suggested: number) => {
    setPayId(id)
    setPayForm({ amount: String(suggested), paymentmethod: "Cash", reference: "", notes: "" })
    setPayDialogOpen(true)
  }

  const savePay = async () => {
    if (!payId) return
    try {
      await recordInstallmentPayment(payId, {
        amount: parseFloat(payForm.amount) || 0,
        paymentmethod: payForm.paymentmethod,
        reference: payForm.reference || undefined,
        notes: payForm.notes || undefined,
      } as any)
      toast({ title: "Payment recorded" })
      setPayDialogOpen(false); load()
    } catch (e: any) {
      toast({ title: "Could not record payment", description: e?.message, variant: "destructive" })
    }
  }

  const handleDelete = async (i: ElectronicsInstallment) => {
    if (!confirm(`Delete installment plan for "${i.devicename}"?`)) return
    try { await deleteInstallment(i.genericelectronicsinstallmentid); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = installments.filter((i) => {
    const q = search.toLowerCase()
    const matchSearch = !q || i.devicename.toLowerCase().includes(q)
      || (i.customername ?? "").toLowerCase().includes(q)
      || (i.customerName ?? "").toLowerCase().includes(q)
    return matchSearch && (filterStatus === "all" || i.status === filterStatus)
  })

  const activeCount = installments.filter((i) => i.status === "Active").length
  const totalBalance = installments.filter((i) => i.status === "Active").reduce((s, i) => s + i.balancedue, 0)
  const overdue = installments.filter((i) => i.status === "Active" && i.nextduedate && new Date(i.nextduedate) < new Date()).length

  return (
    <ElectronicsShell title="Installment Plans" wide
      subtitle="Manage layaway and installment payment plans for high-value devices"
      actions={
        <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}>
          <Plus className="h-4 w-4 mr-1" /> New Plan
        </Button>
      }>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Active Plans</p>
          <p className="text-lg font-semibold">{activeCount}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Outstanding Balance</p>
          <p className="text-lg font-semibold text-orange-700">{fmt(totalBalance)}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Overdue</p>
          <p className="text-lg font-semibold text-red-700">{overdue}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Completed</p>
          <p className="text-lg font-semibold text-green-700">{installments.filter((i) => i.status === "Completed").length}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input placeholder="Search by device or customer..." className="pl-9"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {INST_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center">
          <CreditCard className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm text-slate-500">{installments.length === 0 ? "No installment plans yet." : "No plans match your filters."}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((i) => {
            const isExpanded = expanded === i.genericelectronicsinstallmentid
            const isOverdue = i.status === "Active" && i.nextduedate && new Date(i.nextduedate) < new Date()
            const pct = i.totalprice > 0 ? Math.round((i.totalpaid / i.totalprice) * 100) : 0
            return (
              <div key={i.genericelectronicsinstallmentid} className="rounded-lg border bg-white overflow-hidden">
                <div className="flex flex-wrap items-center gap-3 p-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-slate-900">{i.devicename}</span>
                      <Badge variant="outline" className={STATUS_COLORS[i.status]}>{i.status}</Badge>
                      {isOverdue && <Badge variant="outline" className="bg-red-100 text-red-800"><AlertTriangle className="h-3 w-3 mr-0.5" /> Overdue</Badge>}
                    </div>
                    <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                      <span>{i.customername || i.customerName}</span>
                      <span>{i.frequency} x {i.numberofinstallments}</span>
                      {i.nextduedate && <span>Next due: {i.nextduedate}</span>}
                    </div>
                    <div className="mt-1.5 h-1.5 w-full max-w-[200px] rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full bg-indigo-600 rounded-full transition-all" style={{ width: `${Math.min(pct, 100)}%` }} />
                    </div>
                  </div>
                  <div className="text-right text-sm">
                    <p className="font-medium">{fmt(i.totalpaid)} / {fmt(i.totalprice)}</p>
                    <p className="text-xs text-slate-500">Balance: {fmt(i.balancedue)}</p>
                  </div>
                  <div className="flex gap-1">
                    {i.status === "Active" && (
                      <Button size="sm" className="bg-green-600 hover:bg-green-700 text-white" onClick={() => openPay(i.genericelectronicsinstallmentid, i.installmentamount)}>
                        Pay
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" onClick={() => setExpanded(isExpanded ? null : i.genericelectronicsinstallmentid)}>
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => openEdit(i)}><Pencil className="h-4 w-4" /></Button>
                    {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(i)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
                  </div>
                </div>
                {isExpanded && (
                  <div className="border-t bg-slate-50 p-3 space-y-2">
                    <div className="text-sm grid grid-cols-2 gap-1">
                      <div>Down payment: {fmt(i.downpayment)}</div>
                      <div>Per installment: {fmt(i.installmentamount)}</div>
                      <div>Start: {i.startdate}</div>
                      {i.deviceImei && <div>IMEI: {i.deviceImei}</div>}
                      {i.notes && <div className="col-span-2 text-slate-500">{i.notes}</div>}
                    </div>
                    {i.payments.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-slate-600 mb-1">Payment History ({i.payments.length})</p>
                        <div className="space-y-1">
                          {i.payments.map((p) => (
                            <div key={p.genericelectronicsinstallmentpaymentid} className="flex items-center gap-2 text-xs bg-white rounded px-2 py-1 border">
                              <CheckCircle className="h-3 w-3 text-green-500 shrink-0" />
                              <span className="flex-1">{p.paymentdate}</span>
                              <span>{p.paymentmethod ?? "Cash"}</span>
                              <span className="font-medium">{fmt(p.amount)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Edit Plan" : "New Installment Plan"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Device Name *</Label><Input value={form.devicename} onChange={(e) => setForm((f) => ({ ...f, devicename: e.target.value }))} /></div>
            <div><Label>Customer Name *</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} /></div>
            <div><Label>Customer Phone</Label><Input value={form.customerphone} onChange={(e) => setForm((f) => ({ ...f, customerphone: e.target.value }))} /></div>
            <div><Label>Total Price</Label><Input type="number" step="0.01" value={form.totalprice} onChange={(e) => setForm((f) => ({ ...f, totalprice: e.target.value }))} /></div>
            <div><Label>Down Payment</Label><Input type="number" step="0.01" value={form.downpayment} onChange={(e) => setForm((f) => ({ ...f, downpayment: e.target.value }))} /></div>
            <div><Label># Installments</Label><Input type="number" value={form.numberofinstallments} onChange={(e) => setForm((f) => ({ ...f, numberofinstallments: e.target.value }))} /></div>
            <div>
              <Label>Frequency</Label>
              <Select value={form.frequency} onValueChange={(v) => setForm((f) => ({ ...f, frequency: v as InstallmentFrequency }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{FREQUENCIES.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Start Date</Label><Input type="date" value={form.startdate} onChange={(e) => setForm((f) => ({ ...f, startdate: e.target.value }))} /></div>
            <div><Label>Next Due Date</Label><Input type="date" value={form.nextduedate} onChange={(e) => setForm((f) => ({ ...f, nextduedate: e.target.value }))} /></div>
            {editing && (
              <div>
                <Label>Status</Label>
                <Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v as InstallmentStatus }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{INST_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            <div className="col-span-2"><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>
              {saving ? "Saving..." : editing ? "Update" : "Create Plan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Record payment dialog */}
      <Dialog open={payDialogOpen} onOpenChange={setPayDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Record Payment</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Amount *</Label><Input type="number" step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} /></div>
            <div>
              <Label>Payment Method</Label>
              <Select value={payForm.paymentmethod} onValueChange={(v) => setPayForm({ ...payForm, paymentmethod: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Cash">Cash</SelectItem>
                  <SelectItem value="MobileMoney">Mobile Money</SelectItem>
                  <SelectItem value="BankTransfer">Bank Transfer</SelectItem>
                  <SelectItem value="Card">Card</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div><Label>Reference</Label><Input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} placeholder="Transaction ref / receipt #" /></div>
            <div><Label>Notes</Label><Textarea value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialogOpen(false)}>Cancel</Button>
            <Button className="bg-green-600 hover:bg-green-700" onClick={savePay}>Record Payment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ElectronicsShell>
  )
}
