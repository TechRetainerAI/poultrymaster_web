"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  Plus, Search, Smartphone, Trash2, Pencil, Eye,
  Package, AlertTriangle, ShoppingCart, CheckCircle,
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
  type ElectronicsDevice, type DeviceCondition, type DeviceStatus,
  getDevices, createDevice, updateDevice, deleteDevice, quickSellDevice,
} from "@/lib/api/generic-electronics"

export default function DevicesPage() {
  return <Suspense fallback={null}><Devices /></Suspense>
}

const CONDITIONS: DeviceCondition[] = ["New", "Used", "Refurbished", "Faulty"]
const STATUSES: DeviceStatus[] = ["InStock", "Sold", "Reserved", "Returned", "TradeIn"]

const STATUS_COLORS: Record<DeviceStatus, string> = {
  InStock: "bg-green-100 text-green-800",
  Sold: "bg-blue-100 text-blue-800",
  Reserved: "bg-yellow-100 text-yellow-800",
  Returned: "bg-red-100 text-red-800",
  TradeIn: "bg-purple-100 text-purple-800",
}

const CONDITION_COLORS: Record<DeviceCondition, string> = {
  New: "bg-emerald-100 text-emerald-800",
  Used: "bg-slate-100 text-slate-800",
  Refurbished: "bg-sky-100 text-sky-800",
  Faulty: "bg-red-100 text-red-800",
}

interface DeviceForm {
  devicename: string; brand: string; model: string; imei: string; imei2: string
  serialnumber: string; color: string; storage: string; ram: string
  condition: DeviceCondition; status: DeviceStatus
  costprice: string; sellingprice: string; notes: string
}

const emptyForm: DeviceForm = {
  devicename: "", brand: "", model: "", imei: "", imei2: "",
  serialnumber: "", color: "", storage: "", ram: "",
  condition: "New", status: "InStock",
  costprice: "0", sellingprice: "0", notes: "",
}

function Devices() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [devices, setDevices] = useState<ElectronicsDevice[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [filterCondition, setFilterCondition] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ElectronicsDevice | null>(null)
  const [form, setForm] = useState<DeviceForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [viewDevice, setViewDevice] = useState<ElectronicsDevice | null>(null)

  // Quick sell
  const [sellDialogOpen, setSellDialogOpen] = useState(false)
  const [sellDevice, setSellDevice] = useState<ElectronicsDevice | null>(null)
  const [sellForm, setSellForm] = useState({ sellingPrice: "", customerName: "", customerPhone: "", paymentMethod: "Cash" })
  const [selling, setSelling] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setDevices(await getDevices())
    } catch (e: any) {
      toast({ title: "Could not load devices", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  const openNew = () => {
    setEditing(null)
    setForm(emptyForm)
    setDialogOpen(true)
  }

  const openEdit = (d: ElectronicsDevice) => {
    setEditing(d)
    setForm({
      devicename: d.devicename, brand: d.brand ?? "", model: d.model ?? "",
      imei: d.imei ?? "", imei2: d.imei2 ?? "", serialnumber: d.serialnumber ?? "",
      color: d.color ?? "", storage: d.storage ?? "", ram: d.ram ?? "",
      condition: d.condition, status: d.status,
      costprice: String(d.costprice), sellingprice: String(d.sellingprice),
      notes: d.notes ?? "",
    })
    setDialogOpen(true)
  }

  const save = async () => {
    if (!form.devicename.trim()) {
      toast({ title: "Device name is required", variant: "destructive" }); return
    }
    setSaving(true)
    try {
      const data = {
        ...form,
        costprice: parseFloat(form.costprice) || 0,
        sellingprice: parseFloat(form.sellingprice) || 0,
      }
      if (editing) {
        await updateDevice(editing.genericelectronicsdeviceid, data)
        toast({ title: "Device updated" })
      } else {
        await createDevice(data)
        toast({ title: "Device added" })
      }
      setDialogOpen(false)
      load()
    } catch (e: any) {
      toast({ title: "Could not save device", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const handleDelete = async (d: ElectronicsDevice) => {
    if (!confirm(`Delete "${d.devicename}"?`)) return
    try {
      await deleteDevice(d.genericelectronicsdeviceid)
      toast({ title: "Device deleted" })
      load()
    } catch (e: any) {
      toast({ title: "Could not delete", description: e?.message, variant: "destructive" })
    }
  }

  const openQuickSell = (d: ElectronicsDevice) => {
    setSellDevice(d)
    setSellForm({ sellingPrice: String(d.sellingprice), customerName: "", customerPhone: "", paymentMethod: "Cash" })
    setSellDialogOpen(true)
  }

  const handleQuickSell = async () => {
    if (!sellDevice) return
    setSelling(true)
    try {
      const result = await quickSellDevice(sellDevice.genericelectronicsdeviceid, {
        sellingPrice: parseFloat(sellForm.sellingPrice) || 0,
        customerName: sellForm.customerName || undefined,
        customerPhone: sellForm.customerPhone || undefined,
        paymentMethod: sellForm.paymentMethod,
      })
      toast({
        title: "Device sold!",
        description: `${result.devicename} sold for ${fmt(result.sellingprice)} (profit: ${fmt(result.profit)})`,
      })
      setSellDialogOpen(false)
      load()
    } catch (e: any) {
      toast({ title: "Could not sell device", description: e?.message, variant: "destructive" })
    } finally { setSelling(false) }
  }

  const filtered = devices.filter((d) => {
    const q = search.toLowerCase()
    const matchSearch = !q || d.devicename.toLowerCase().includes(q)
      || (d.imei ?? "").toLowerCase().includes(q)
      || (d.brand ?? "").toLowerCase().includes(q)
      || (d.model ?? "").toLowerCase().includes(q)
      || (d.serialnumber ?? "").toLowerCase().includes(q)
    const matchStatus = filterStatus === "all" || d.status === filterStatus
    const matchCondition = filterCondition === "all" || d.condition === filterCondition
    return matchSearch && matchStatus && matchCondition
  })

  const inStock = devices.filter((d) => d.status === "InStock").length
  const stockValue = devices.filter((d) => d.status === "InStock").reduce((s, d) => s + d.costprice, 0)
  const retailValue = devices.filter((d) => d.status === "InStock").reduce((s, d) => s + d.sellingprice, 0)

  return (
    <ElectronicsShell title="Device Inventory" wide
      subtitle="Track every phone and gadget by IMEI, serial number, brand and model"
      actions={
        <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}>
          <Plus className="h-4 w-4 mr-1" /> Add Device
        </Button>
      }>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Devices</p>
          <p className="text-lg font-semibold">{devices.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">In Stock</p>
          <p className="text-lg font-semibold text-green-700">{inStock}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Stock Value (Cost)</p>
          <p className="text-lg font-semibold">{fmt(stockValue)}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Retail Value</p>
          <p className="text-lg font-semibold">{fmt(retailValue)}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input placeholder="Search by name, IMEI, brand, model, serial..." className="pl-9"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filterCondition} onValueChange={setFilterCondition}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All conditions</SelectItem>
            {CONDITIONS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* Device list */}
      {loading ? (
        <div className="space-y-3">
          {[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center">
          <Smartphone className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm text-slate-500">
            {devices.length === 0 ? "No devices yet. Add your first device to start tracking." : "No devices match your filters."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((d) => (
            <div key={d.genericelectronicsdeviceid}
              className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 hover:shadow-sm transition">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-900 truncate">{d.devicename}</span>
                  <Badge variant="outline" className={STATUS_COLORS[d.status]}>{d.status}</Badge>
                  <Badge variant="outline" className={CONDITION_COLORS[d.condition]}>{d.condition}</Badge>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-xs text-slate-500">
                  {d.brand && <span>{d.brand} {d.model}</span>}
                  {d.imei && <span>IMEI: {d.imei}</span>}
                  {d.serialnumber && <span>S/N: {d.serialnumber}</span>}
                  {d.storage && <span>{d.storage}{d.ram ? ` / ${d.ram} RAM` : ""}</span>}
                  {d.color && <span>{d.color}</span>}
                </div>
              </div>
              <div className="text-right text-sm">
                <p className="font-medium text-slate-900">{fmt(d.sellingprice)}</p>
                <p className="text-xs text-slate-500">Cost: {fmt(d.costprice)}</p>
              </div>
              <div className="flex gap-1">
                {(d.status === "InStock" || d.status === "Reserved") && (
                  <Button size="sm" className="bg-green-600 hover:bg-green-700 text-white h-8 px-2" onClick={() => openQuickSell(d)} title="Quick sell">
                    <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Sell
                  </Button>
                )}
                <Button variant="ghost" size="icon" onClick={() => setViewDevice(d)} title="View">
                  <Eye className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" onClick={() => openEdit(d)} title="Edit">
                  <Pencil className="h-4 w-4" />
                </Button>
                {isAdmin && (
                  <Button variant="ghost" size="icon" onClick={() => handleDelete(d)} title="Delete">
                    <Trash2 className="h-4 w-4 text-red-500" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Device" : "Add New Device"}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Label>Device Name *</Label>
              <Input value={form.devicename} onChange={(e) => setForm((f) => ({ ...f, devicename: e.target.value }))}
                placeholder="e.g. iPhone 15 Pro Max" />
            </div>
            <div>
              <Label>Brand</Label>
              <Input value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))}
                placeholder="e.g. Apple, Samsung" />
            </div>
            <div>
              <Label>Model</Label>
              <Input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
                placeholder="e.g. A2849" />
            </div>
            <div>
              <Label>IMEI</Label>
              <Input value={form.imei} onChange={(e) => setForm((f) => ({ ...f, imei: e.target.value }))}
                placeholder="15-digit IMEI" maxLength={20} />
            </div>
            <div>
              <Label>IMEI 2 (Dual SIM)</Label>
              <Input value={form.imei2} onChange={(e) => setForm((f) => ({ ...f, imei2: e.target.value }))}
                placeholder="Second IMEI" maxLength={20} />
            </div>
            <div>
              <Label>Serial Number</Label>
              <Input value={form.serialnumber} onChange={(e) => setForm((f) => ({ ...f, serialnumber: e.target.value }))} />
            </div>
            <div>
              <Label>Color</Label>
              <Input value={form.color} onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
                placeholder="e.g. Space Black" />
            </div>
            <div>
              <Label>Storage</Label>
              <Input value={form.storage} onChange={(e) => setForm((f) => ({ ...f, storage: e.target.value }))}
                placeholder="e.g. 256GB" />
            </div>
            <div>
              <Label>RAM</Label>
              <Input value={form.ram} onChange={(e) => setForm((f) => ({ ...f, ram: e.target.value }))}
                placeholder="e.g. 8GB" />
            </div>
            <div>
              <Label>Condition</Label>
              <Select value={form.condition} onValueChange={(v) => setForm((f) => ({ ...f, condition: v as DeviceCondition }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CONDITIONS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v as DeviceStatus }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Cost Price</Label>
              <Input type="number" step="0.01" value={form.costprice}
                onChange={(e) => setForm((f) => ({ ...f, costprice: e.target.value }))} />
            </div>
            <div>
              <Label>Selling Price</Label>
              <Input type="number" step="0.01" value={form.sellingprice}
                onChange={(e) => setForm((f) => ({ ...f, sellingprice: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Any extra info about this device" rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>
              {saving ? "Saving..." : editing ? "Update" : "Add Device"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View dialog */}
      <Dialog open={!!viewDevice} onOpenChange={() => setViewDevice(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Device Details</DialogTitle>
          </DialogHeader>
          {viewDevice && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div><span className="text-slate-500">Name:</span> <span className="font-medium">{viewDevice.devicename}</span></div>
                <div><span className="text-slate-500">Brand:</span> {viewDevice.brand ?? "—"} {viewDevice.model ?? ""}</div>
                <div><span className="text-slate-500">IMEI:</span> {viewDevice.imei ?? "—"}</div>
                <div><span className="text-slate-500">IMEI 2:</span> {viewDevice.imei2 ?? "—"}</div>
                <div><span className="text-slate-500">Serial:</span> {viewDevice.serialnumber ?? "—"}</div>
                <div><span className="text-slate-500">Color:</span> {viewDevice.color ?? "—"}</div>
                <div><span className="text-slate-500">Storage:</span> {viewDevice.storage ?? "—"}</div>
                <div><span className="text-slate-500">RAM:</span> {viewDevice.ram ?? "—"}</div>
                <div><span className="text-slate-500">Condition:</span> <Badge variant="outline" className={CONDITION_COLORS[viewDevice.condition]}>{viewDevice.condition}</Badge></div>
                <div><span className="text-slate-500">Status:</span> <Badge variant="outline" className={STATUS_COLORS[viewDevice.status]}>{viewDevice.status}</Badge></div>
                <div><span className="text-slate-500">Cost:</span> {fmt(viewDevice.costprice)}</div>
                <div><span className="text-slate-500">Selling:</span> {fmt(viewDevice.sellingprice)}</div>
                {viewDevice.customerName && <div><span className="text-slate-500">Customer:</span> {viewDevice.customerName}</div>}
                {viewDevice.supplierName && <div><span className="text-slate-500">Supplier:</span> {viewDevice.supplierName}</div>}
              </div>
              {viewDevice.notes && <div><span className="text-slate-500">Notes:</span> {viewDevice.notes}</div>}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Quick sell dialog */}
      <Dialog open={sellDialogOpen} onOpenChange={setSellDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShoppingCart className="h-5 w-5 text-green-600" /> Quick Sell
            </DialogTitle>
          </DialogHeader>
          {sellDevice && (
            <div className="space-y-3">
              <div className="rounded-md bg-slate-50 p-2 text-sm">
                <p className="font-medium">{sellDevice.devicename}</p>
                <p className="text-xs text-slate-500">
                  {sellDevice.brand} {sellDevice.model}
                  {sellDevice.imei ? ` | IMEI: ${sellDevice.imei}` : ""}
                </p>
                <p className="text-xs text-slate-500">Cost: {fmt(sellDevice.costprice)}</p>
              </div>
              <div>
                <Label>Selling Price *</Label>
                <Input type="number" step="0.01" value={sellForm.sellingPrice}
                  onChange={(e) => setSellForm({ ...sellForm, sellingPrice: e.target.value })} />
                {parseFloat(sellForm.sellingPrice) > 0 && (
                  <p className="text-xs mt-0.5">
                    Profit: <span className={parseFloat(sellForm.sellingPrice) - sellDevice.costprice >= 0 ? "text-green-600 font-medium" : "text-red-600 font-medium"}>
                      {fmt(parseFloat(sellForm.sellingPrice) - sellDevice.costprice)}
                    </span>
                  </p>
                )}
              </div>
              <div>
                <Label>Customer Name</Label>
                <Input value={sellForm.customerName} onChange={(e) => setSellForm({ ...sellForm, customerName: e.target.value })}
                  placeholder="Optional" />
              </div>
              <div>
                <Label>Customer Phone</Label>
                <Input value={sellForm.customerPhone} onChange={(e) => setSellForm({ ...sellForm, customerPhone: e.target.value })}
                  placeholder="Optional" />
              </div>
              <div>
                <Label>Payment Method</Label>
                <Select value={sellForm.paymentMethod} onValueChange={(v) => setSellForm({ ...sellForm, paymentMethod: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Cash">Cash</SelectItem>
                    <SelectItem value="MobileMoney">Mobile Money</SelectItem>
                    <SelectItem value="BankTransfer">Bank Transfer</SelectItem>
                    <SelectItem value="Card">Card</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSellDialogOpen(false)}>Cancel</Button>
            <Button className="bg-green-600 hover:bg-green-700" onClick={handleQuickSell} disabled={selling}>
              {selling ? "Selling..." : "Confirm Sale"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ElectronicsShell>
  )
}
