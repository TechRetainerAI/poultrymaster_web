"use client"

import { logoAndNameHtml } from "@/lib/company/logo"
import { Suspense, useCallback, useEffect, useState } from "react"
import {
  Plus, Search, Wrench, Trash2, Pencil, ChevronDown, ChevronUp,
  Clock, Package, Phone, Printer, Hash,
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
  type ElectronicsRepair, type RepairStatus, type RepairPriority, type RepairPart,
  getRepairs, createRepair, updateRepair, deleteRepair,
  addRepairPart, deleteRepairPart,
} from "@/lib/api/generic-electronics"
import { getServices as getGenericServices, createService as createGenericService, getProducts, createGenericProduct, type GenericService, type GenericProduct } from "@/lib/api/generic"

import { companyToday } from "@/lib/regional/business-time"
export default function RepairsPage() {
  return <Suspense fallback={null}><Repairs /></Suspense>
}

const REPAIR_STATUSES: RepairStatus[] = ["Received", "Diagnosing", "AwaitingParts", "Repairing", "Ready", "Collected", "Cancelled"]
const PRIORITIES: RepairPriority[] = ["Low", "Normal", "High", "Urgent"]

const STATUS_COLORS: Record<RepairStatus, string> = {
  Received: "bg-blue-100 text-blue-800",
  Diagnosing: "bg-yellow-100 text-yellow-800",
  AwaitingParts: "bg-orange-100 text-orange-800",
  Repairing: "bg-purple-100 text-purple-800",
  Ready: "bg-green-100 text-green-800",
  Collected: "bg-slate-100 text-slate-800",
  Cancelled: "bg-red-100 text-red-800",
}

const PRIORITY_COLORS: Record<RepairPriority, string> = {
  Low: "bg-slate-100 text-slate-700",
  Normal: "bg-blue-100 text-blue-700",
  High: "bg-orange-100 text-orange-700",
  Urgent: "bg-red-100 text-red-700",
}

interface RepairForm {
  devicename: string; brand: string; model: string; imei: string
  faultdescription: string; diagnosis: string
  status: RepairStatus; priority: RepairPriority
  estimateddate: string; labourcost: string; totalcharge: string
  amountpaid: string; technicianname: string
  customername: string; customerphone: string; notes: string
}

const emptyForm: RepairForm = {
  devicename: "", brand: "", model: "", imei: "",
  faultdescription: "", diagnosis: "",
  status: "Received", priority: "Normal",
  estimateddate: "", labourcost: "0", totalcharge: "0",
  amountpaid: "0", technicianname: "",
  customername: "", customerphone: "", notes: "",
}

function Repairs() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [repairs, setRepairs] = useState<ElectronicsRepair[]>([])
  const [genericServices, setGenericServices] = useState<GenericService[]>([])
  const [genericProducts, setGenericProducts] = useState<GenericProduct[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ElectronicsRepair | null>(null)
  const [form, setForm] = useState<RepairForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)

  // Part form
  const [partDialogOpen, setPartDialogOpen] = useState(false)
  const [partRepairId, setPartRepairId] = useState<number | null>(null)
  const [partForm, setPartForm] = useState({ partname: "", quantity: "1", unitcost: "0", totalcost: "0" })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [r, gs, gp] = await Promise.all([getRepairs(), getGenericServices().catch(() => [] as GenericService[]), getProducts().catch(() => [] as GenericProduct[])])
      setRepairs(r); setGenericServices(gs); setGenericProducts(gp)
    } catch (e: any) {
      toast({ title: "Could not load repairs", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  // Sync repair parts as GenericProducts
  useEffect(() => { if (genericProducts.length === 0 && repairs.length === 0) return; const existingNames = new Set(genericProducts.map((p) => p.productName.toLowerCase())); const partsToSync = new Map<string, number>(); repairs.forEach((r) => r.parts.forEach((p) => { if (!existingNames.has(p.partname.toLowerCase()) && !partsToSync.has(p.partname.toLowerCase())) { partsToSync.set(p.partname.toLowerCase(), p.unitcost) } })); partsToSync.forEach((cost, name) => { createGenericProduct({ productName: name.charAt(0).toUpperCase() + name.slice(1), costPrice: cost, sellingPrice: cost, openingStock: 0, minimumStockAlert: 0, trackInventory: true, isActive: true, canSell: true, itemType: "Product", notes: "Auto-synced from electronics repair parts" } as any).catch(() => {}) }) }, [repairs, genericProducts])

  const openNew = () => { setEditing(null); setForm(emptyForm); setDialogOpen(true) }

  const openEdit = (r: ElectronicsRepair) => {
    setEditing(r)
    setForm({
      devicename: r.devicename, brand: r.brand ?? "", model: r.model ?? "", imei: r.imei ?? "",
      faultdescription: r.faultdescription, diagnosis: r.diagnosis ?? "",
      status: r.status, priority: r.priority,
      estimateddate: r.estimateddate ?? "", labourcost: String(r.labourcost),
      totalcharge: String(r.totalcharge), amountpaid: String(r.amountpaid),
      technicianname: r.technicianname ?? "",
      customername: r.customername ?? "", customerphone: r.customerphone ?? "",
      notes: r.notes ?? "",
    })
    setDialogOpen(true)
  }

  const save = async () => {
    if (!form.devicename.trim() || !form.faultdescription.trim()) {
      toast({ title: "Device name and fault description are required", variant: "destructive" }); return
    }
    setSaving(true)
    try {
      const data = {
        ...form,
        labourcost: parseFloat(form.labourcost) || 0,
        totalcharge: parseFloat(form.totalcharge) || 0,
        amountpaid: parseFloat(form.amountpaid) || 0,
        estimateddate: form.estimateddate || null,
        completeddate: (form.status === "Ready" || form.status === "Collected") ? companyToday() : null,
        collecteddate: form.status === "Collected" ? companyToday() : null,
      }
      if (editing) {
        await updateRepair(editing.genericelectronicsrepairid, data)
        toast({ title: "Repair updated" })
      } else {
        await createRepair(data)
        // Ensure a "Device Repair Service" exists in GenericService for P&L
        const svcName = "Device Repair Service"
        if (!genericServices.some((gs) => gs.serviceName.toLowerCase() === svcName.toLowerCase())) {
          await createGenericService({ serviceName: svcName, defaultPrice: data.totalcharge, pricingUnit: "Per Job", description: "Electronics device repair service", isActive: true }).catch(() => {})
        }
        toast({ title: "Repair job created" })
      }
      setDialogOpen(false)
      load()
    } catch (e: any) {
      toast({ title: "Could not save repair", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const handleDelete = async (r: ElectronicsRepair) => {
    if (!confirm(`Delete repair for "${r.devicename}"?`)) return
    try { await deleteRepair(r.genericelectronicsrepairid); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const openAddPart = (repairId: number) => {
    setPartRepairId(repairId)
    setPartForm({ partname: "", quantity: "1", unitcost: "0", totalcost: "0" })
    setPartDialogOpen(true)
  }

  const savePart = async () => {
    if (!partRepairId || !partForm.partname.trim()) return
    try {
      await addRepairPart(partRepairId, {
        partname: partForm.partname,
        quantity: parseInt(partForm.quantity) || 1,
        unitcost: parseFloat(partForm.unitcost) || 0,
        totalcost: parseFloat(partForm.totalcost) || 0,
      })
      toast({ title: "Part added" })
      setPartDialogOpen(false)
      load()
    } catch (e: any) {
      toast({ title: "Could not add part", description: e?.message, variant: "destructive" })
    }
  }

  const handleDeletePart = async (partId: number) => {
    try { await deleteRepairPart(partId); toast({ title: "Part removed" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const esc = (s: string | null | undefined) => {
    if (!s) return ""
    const d = document.createElement("div"); d.textContent = s; return d.innerHTML
  }

  const printReceipt = (r: ElectronicsRepair) => {
    const w = window.open("", "_blank", "width=400,height=600")
    if (!w) return
    w.document.write(`<!DOCTYPE html><html><head><title>Repair Receipt</title>
      <style>body{font-family:monospace;padding:20px;max-width:350px;margin:0 auto}
      h2{text-align:center;margin-bottom:4px}
      .ticket{text-align:center;font-size:24px;font-weight:bold;border:2px dashed #333;padding:8px;margin:12px 0}
      table{width:100%;border-collapse:collapse}td{padding:3px 0;vertical-align:top}
      .label{color:#666;width:40%}.divider{border-top:1px dashed #999;margin:10px 0}
      .footer{text-align:center;font-size:11px;color:#888;margin-top:16px}
      @media print{button{display:none}}</style></head><body>
      ${logoAndNameHtml()}<h2>REPAIR RECEIPT</h2>
      <div class="ticket">${esc(r.ticketnumber) || "---"}</div>
      <table>
        <tr><td class="label">Device:</td><td><strong>${esc(r.devicename)}</strong></td></tr>
        ${r.brand ? `<tr><td class="label">Brand/Model:</td><td>${esc(r.brand)} ${esc(r.model)}</td></tr>` : ""}
        ${r.imei ? `<tr><td class="label">IMEI:</td><td>${esc(r.imei)}</td></tr>` : ""}
        <tr><td class="label">Customer:</td><td>${esc(r.customername || r.customerName) || "Walk-in"}</td></tr>
        ${r.customerphone ? `<tr><td class="label">Phone:</td><td>${esc(r.customerphone)}</td></tr>` : ""}
      </table>
      <div class="divider"></div>
      <table>
        <tr><td class="label">Fault:</td><td>${esc(r.faultdescription)}</td></tr>
        ${r.diagnosis ? `<tr><td class="label">Diagnosis:</td><td>${esc(r.diagnosis)}</td></tr>` : ""}
        <tr><td class="label">Status:</td><td><strong>${r.status}</strong></td></tr>
        <tr><td class="label">Priority:</td><td>${r.priority}</td></tr>
        <tr><td class="label">Received:</td><td>${r.receiveddate}</td></tr>
        ${r.estimateddate ? `<tr><td class="label">Est. Ready:</td><td>${r.estimateddate}</td></tr>` : ""}
      </table>
      <div class="divider"></div>
      <table>
        <tr><td class="label">Labour:</td><td>${fmt(r.labourcost)}</td></tr>
        <tr><td class="label">Parts:</td><td>${fmt(r.totalpartscost)}</td></tr>
        <tr><td class="label"><strong>Total:</strong></td><td><strong>${fmt(r.totalcharge)}</strong></td></tr>
        <tr><td class="label">Paid:</td><td>${fmt(r.amountpaid)}</td></tr>
        <tr><td class="label">Balance:</td><td><strong>${fmt(r.totalcharge - r.amountpaid)}</strong></td></tr>
      </table>
      <div class="footer">
        <p>Please keep this receipt for collection.</p>
        <p>Quote ticket number <strong>${r.ticketnumber ?? ""}</strong> when checking status.</p>
      </div>
      <button onclick="window.print()" style="display:block;margin:16px auto;padding:8px 24px;cursor:pointer">Print</button>
      </body></html>`)
    w.document.close()
  }

  const filtered = repairs.filter((r) => {
    const q = search.toLowerCase()
    const matchSearch = !q || r.devicename.toLowerCase().includes(q)
      || (r.customername ?? "").toLowerCase().includes(q)
      || (r.customerName ?? "").toLowerCase().includes(q)
      || (r.imei ?? "").toLowerCase().includes(q)
      || (r.ticketnumber ?? "").toLowerCase().includes(q)
    return matchSearch && (filterStatus === "all" || r.status === filterStatus)
  })

  const active = repairs.filter((r) => !["Collected", "Cancelled"].includes(r.status)).length
  const ready = repairs.filter((r) => r.status === "Ready").length

  return (
    <ElectronicsShell title="Repair Jobs" wide
      subtitle="Track device repairs from intake to collection"
      actions={
        <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}>
          <Plus className="h-4 w-4 mr-1" /> New Repair
        </Button>
      }>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Jobs</p>
          <p className="text-lg font-semibold">{repairs.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Active</p>
          <p className="text-lg font-semibold text-orange-700">{active}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Ready for Collection</p>
          <p className="text-lg font-semibold text-green-700">{ready}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Revenue (Charges)</p>
          <p className="text-lg font-semibold">{fmt(repairs.reduce((s, r) => s + r.totalcharge, 0))}</p>
        </div>
      </div>

      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">Repair services are synced to the main Services page for P&L tracking.</div>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input placeholder="Search by device, customer, IMEI..." className="pl-9"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {REPAIR_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1,2,3].map((i) => <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-200" />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center">
          <Wrench className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm text-slate-500">
            {repairs.length === 0 ? "No repair jobs yet." : "No repairs match your filters."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((r) => {
            const isExpanded = expanded === r.genericelectronicsrepairid
            return (
              <div key={r.genericelectronicsrepairid} className="rounded-lg border bg-white overflow-hidden">
                <div className="flex flex-wrap items-center gap-3 p-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {r.ticketnumber && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-mono font-bold text-indigo-700 border border-indigo-200">
                          <Hash className="h-3 w-3" />{r.ticketnumber}
                        </span>
                      )}
                      <span className="font-medium text-slate-900">{r.devicename}</span>
                      <Badge variant="outline" className={STATUS_COLORS[r.status]}>{r.status}</Badge>
                      <Badge variant="outline" className={PRIORITY_COLORS[r.priority]}>{r.priority}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-xs text-slate-500">
                      {(r.customername || r.customerName) && (
                        <span><Phone className="inline h-3 w-3 mr-0.5" />{r.customername || r.customerName}</span>
                      )}
                      {r.imei && <span>IMEI: {r.imei}</span>}
                      <span><Clock className="inline h-3 w-3 mr-0.5" />Received: {r.receiveddate}</span>
                      {r.estimateddate && <span>Est: {r.estimateddate}</span>}
                    </div>
                  </div>
                  <div className="text-right text-sm">
                    <p className="font-medium">{fmt(r.totalcharge)}</p>
                    <p className="text-xs text-slate-500">Paid: {fmt(r.amountpaid)}</p>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" onClick={() => printReceipt(r)} title="Print receipt">
                      <Printer className="h-4 w-4 text-indigo-500" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => setExpanded(isExpanded ? null : r.genericelectronicsrepairid)}>
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => openEdit(r)}><Pencil className="h-4 w-4" /></Button>
                    {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(r)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
                  </div>
                </div>
                {isExpanded && (
                  <div className="border-t bg-slate-50 p-3 space-y-3">
                    <div className="text-sm">
                      <p><strong>Fault:</strong> {r.faultdescription}</p>
                      {r.diagnosis && <p><strong>Diagnosis:</strong> {r.diagnosis}</p>}
                      {r.technicianname && <p><strong>Technician:</strong> {r.technicianname}</p>}
                      <p><strong>Labour:</strong> {fmt(r.labourcost)} | <strong>Parts:</strong> {fmt(r.totalpartscost)}</p>
                      {r.notes && <p className="text-slate-500">{r.notes}</p>}
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-medium">Parts Used ({r.parts.length})</span>
                        <Button size="sm" variant="outline" onClick={() => openAddPart(r.genericelectronicsrepairid)}>
                          <Plus className="h-3 w-3 mr-1" /> Add Part
                        </Button>
                      </div>
                      {r.parts.length > 0 && (
                        <div className="space-y-1">
                          {r.parts.map((p) => (
                            <div key={p.genericelectronicsrepairpartid} className="flex items-center gap-2 text-xs bg-white rounded px-2 py-1 border">
                              <span className="flex-1">{p.partname}</span>
                              <span>Qty: {p.quantity}</span>
                              <span>{fmt(p.totalcost)}</span>
                              <Button variant="ghost" size="icon" className="h-5 w-5" onClick={() => handleDeletePart(p.genericelectronicsrepairpartid)}>
                                <Trash2 className="h-3 w-3 text-red-400" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Repair dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Repair" : "New Repair Job"}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Label>Device Name *</Label>
              <Input value={form.devicename} onChange={(e) => setForm((f) => ({ ...f, devicename: e.target.value }))} placeholder="e.g. Samsung Galaxy S24" />
            </div>
            <div><Label>Brand</Label><Input value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} /></div>
            <div><Label>Model</Label><Input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} /></div>
            <div><Label>IMEI</Label><Input value={form.imei} onChange={(e) => setForm((f) => ({ ...f, imei: e.target.value }))} maxLength={20} /></div>
            <div><Label>Customer Name</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} /></div>
            <div><Label>Customer Phone</Label><Input value={form.customerphone} onChange={(e) => setForm((f) => ({ ...f, customerphone: e.target.value }))} /></div>
            <div><Label>Technician</Label><Input value={form.technicianname} onChange={(e) => setForm((f) => ({ ...f, technicianname: e.target.value }))} /></div>
            <div className="col-span-2">
              <Label>Fault Description *</Label>
              <Textarea value={form.faultdescription} onChange={(e) => setForm((f) => ({ ...f, faultdescription: e.target.value }))}
                placeholder="Describe the problem" rows={2} />
            </div>
            <div className="col-span-2">
              <Label>Diagnosis</Label>
              <Textarea value={form.diagnosis} onChange={(e) => setForm((f) => ({ ...f, diagnosis: e.target.value }))}
                placeholder="What you found after inspection" rows={2} />
            </div>
            <div>
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v as RepairStatus }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REPAIR_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Priority</Label>
              <Select value={form.priority} onValueChange={(v) => setForm((f) => ({ ...f, priority: v as RepairPriority }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Estimated Completion</Label><Input type="date" value={form.estimateddate} onChange={(e) => setForm((f) => ({ ...f, estimateddate: e.target.value }))} /></div>
            <div><Label>Labour Cost</Label><Input type="number" step="0.01" value={form.labourcost} onChange={(e) => setForm((f) => ({ ...f, labourcost: e.target.value }))} /></div>
            <div><Label>Total Charge</Label><Input type="number" step="0.01" value={form.totalcharge} onChange={(e) => setForm((f) => ({ ...f, totalcharge: e.target.value }))} /></div>
            <div><Label>Amount Paid</Label><Input type="number" step="0.01" value={form.amountpaid} onChange={(e) => setForm((f) => ({ ...f, amountpaid: e.target.value }))} /></div>
            <div className="col-span-2"><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>
              {saving ? "Saving..." : editing ? "Update" : "Create Repair"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add part dialog */}
      <Dialog open={partDialogOpen} onOpenChange={setPartDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Add Part</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Part Name *</Label><Input value={partForm.partname} onChange={(e) => setPartForm({ ...partForm, partname: e.target.value })} placeholder="e.g. LCD Screen" /></div>
            <div><Label>Quantity</Label><Input type="number" value={partForm.quantity} onChange={(e) => setPartForm({ ...partForm, quantity: e.target.value })} /></div>
            <div><Label>Unit Cost</Label><Input type="number" step="0.01" value={partForm.unitcost} onChange={(e) => {
              const uc = parseFloat(e.target.value) || 0
              setPartForm({ ...partForm, unitcost: e.target.value, totalcost: String(uc * (parseInt(partForm.quantity) || 1)) })
            }} /></div>
            <div><Label>Total Cost</Label><Input type="number" step="0.01" value={partForm.totalcost} onChange={(e) => setPartForm({ ...partForm, totalcost: e.target.value })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPartDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={savePart}>Add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ElectronicsShell>
  )
}
