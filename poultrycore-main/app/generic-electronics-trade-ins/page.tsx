"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import {
  Plus, Search, ArrowLeftRight, Trash2, Pencil,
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
  type ElectronicsTradeIn, type TradeInGrade, type TradeInStatus,
  getTradeIns, createTradeIn, updateTradeIn, deleteTradeIn,
} from "@/lib/api/generic-electronics"
import { getProducts, createGenericProduct, type GenericProduct } from "@/lib/api/generic"

import { companyToday } from "@/lib/regional/business-time"
export default function TradeInsPage() {
  return <Suspense fallback={null}><TradeIns /></Suspense>
}

const GRADES: TradeInGrade[] = ["A", "B", "C", "D", "ForParts"]
const STATUSES: TradeInStatus[] = ["Received", "Testing", "Refurbishing", "ForSale", "Sold", "Rejected"]

const GRADE_LABELS: Record<TradeInGrade, string> = {
  A: "A - Excellent", B: "B - Good", C: "C - Fair", D: "D - Poor", ForParts: "For Parts Only",
}
const STATUS_COLORS: Record<TradeInStatus, string> = {
  Received: "bg-blue-100 text-blue-800",
  Testing: "bg-yellow-100 text-yellow-800",
  Refurbishing: "bg-purple-100 text-purple-800",
  ForSale: "bg-green-100 text-green-800",
  Sold: "bg-slate-100 text-slate-800",
  Rejected: "bg-red-100 text-red-800",
}
const GRADE_COLORS: Record<TradeInGrade, string> = {
  A: "bg-emerald-100 text-emerald-800", B: "bg-green-100 text-green-800",
  C: "bg-yellow-100 text-yellow-800", D: "bg-orange-100 text-orange-800",
  ForParts: "bg-red-100 text-red-800",
}

interface TradeInForm {
  devicename: string; brand: string; model: string; imei: string; serialnumber: string
  storage: string; conditiongrade: TradeInGrade; conditionnotes: string
  offeredprice: string; resaleprice: string; status: TradeInStatus
  customername: string; customerphone: string; notes: string
}

const emptyForm: TradeInForm = {
  devicename: "", brand: "", model: "", imei: "", serialnumber: "", storage: "",
  conditiongrade: "C", conditionnotes: "",
  offeredprice: "0", resaleprice: "0", status: "Received",
  customername: "", customerphone: "", notes: "",
}

function TradeIns() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [tradeIns, setTradeIns] = useState<ElectronicsTradeIn[]>([])
  const [genericProducts, setGenericProducts] = useState<GenericProduct[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ElectronicsTradeIn | null>(null)
  const [form, setForm] = useState<TradeInForm>(emptyForm)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try { const [t, gp] = await Promise.all([getTradeIns(), getProducts().catch(() => [] as GenericProduct[])]); setTradeIns(t); setGenericProducts(gp) }
    catch (e: any) { toast({ title: "Could not load trade-ins", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm(emptyForm); setDialogOpen(true) }

  const openEdit = (t: ElectronicsTradeIn) => {
    setEditing(t)
    setForm({
      devicename: t.devicename, brand: t.brand ?? "", model: t.model ?? "",
      imei: t.imei ?? "", serialnumber: t.serialnumber ?? "", storage: t.storage ?? "",
      conditiongrade: t.conditiongrade, conditionnotes: t.conditionnotes ?? "",
      offeredprice: String(t.offeredprice), resaleprice: String(t.resaleprice),
      status: t.status, customername: t.customername ?? "",
      customerphone: t.customerphone ?? "", notes: t.notes ?? "",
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
        offeredprice: parseFloat(form.offeredprice) || 0,
        resaleprice: parseFloat(form.resaleprice) || 0,
        solddate: form.status === "Sold" ? companyToday() : null,
      }
      if (editing) {
        await updateTradeIn(editing.genericelectronicstradeinid, data)
        // When marked ForSale, create as a sellable product
        if (data.status === "ForSale" && !genericProducts.some((p) => p.productName.toLowerCase() === form.devicename.toLowerCase())) {
          await createGenericProduct({ productName: `${form.devicename} (Trade-in)`, costPrice: data.offeredprice, sellingPrice: data.resaleprice, openingStock: 1, minimumStockAlert: 0, trackInventory: true, isActive: true, canSell: true, itemType: "Product", notes: `Trade-in device — Grade ${form.conditiongrade}` } as any).catch(() => {})
        }
        toast({ title: "Trade-in updated" })
      } else {
        await createTradeIn(data)
        // If immediately marked ForSale, create product
        if (data.status === "ForSale") {
          await createGenericProduct({ productName: `${form.devicename} (Trade-in)`, costPrice: data.offeredprice, sellingPrice: data.resaleprice, openingStock: 1, minimumStockAlert: 0, trackInventory: true, isActive: true, canSell: true, itemType: "Product", notes: `Trade-in device — Grade ${form.conditiongrade}` } as any).catch(() => {})
        }
        toast({ title: "Trade-in recorded" })
      }
      setDialogOpen(false); load()
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const handleDelete = async (t: ElectronicsTradeIn) => {
    if (!confirm(`Delete trade-in "${t.devicename}"?`)) return
    try { await deleteTradeIn(t.genericelectronicstradeinid); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = tradeIns.filter((t) => {
    const q = search.toLowerCase()
    const matchSearch = !q || t.devicename.toLowerCase().includes(q)
      || (t.brand ?? "").toLowerCase().includes(q)
      || (t.imei ?? "").toLowerCase().includes(q)
      || (t.customername ?? "").toLowerCase().includes(q)
    return matchSearch && (filterStatus === "all" || t.status === filterStatus)
  })

  const pending = tradeIns.filter((t) => ["Received","Testing","Refurbishing"].includes(t.status)).length
  const totalInvested = tradeIns.filter((t) => t.status !== "Rejected").reduce((s, t) => s + t.offeredprice, 0)

  return (
    <ElectronicsShell title="Trade-ins" wide
      subtitle="Manage used device intake, grading, refurbishment and resale"
      actions={
        <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}>
          <Plus className="h-4 w-4 mr-1" /> New Trade-in
        </Button>
      }>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Trade-ins</p>
          <p className="text-lg font-semibold">{tradeIns.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">In Progress</p>
          <p className="text-lg font-semibold text-orange-700">{pending}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">For Sale</p>
          <p className="text-lg font-semibold text-green-700">{tradeIns.filter((t) => t.status === "ForSale").length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Invested</p>
          <p className="text-lg font-semibold">{fmt(totalInvested)}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input placeholder="Search by device, brand, IMEI, customer..." className="pl-9"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center">
          <ArrowLeftRight className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm text-slate-500">{tradeIns.length === 0 ? "No trade-ins yet." : "No trade-ins match your filters."}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((t) => (
            <div key={t.genericelectronicstradeinid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 hover:shadow-sm transition">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-slate-900">{t.devicename}</span>
                  <Badge variant="outline" className={STATUS_COLORS[t.status]}>{t.status}</Badge>
                  <Badge variant="outline" className={GRADE_COLORS[t.conditiongrade]}>Grade {t.conditiongrade === "ForParts" ? "Parts" : t.conditiongrade}</Badge>
                </div>
                <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                  {t.brand && <span>{t.brand} {t.model}</span>}
                  {t.imei && <span>IMEI: {t.imei}</span>}
                  {t.storage && <span>{t.storage}</span>}
                  {(t.customername || t.customerName) && <span>From: {t.customername || t.customerName}</span>}
                  <span>Received: {t.receiveddate}</span>
                </div>
              </div>
              <div className="text-right text-sm">
                <p>Offered: <span className="font-medium">{fmt(t.offeredprice)}</span></p>
                <p className="text-xs text-slate-500">Resale: {fmt(t.resaleprice)}</p>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => openEdit(t)}><Pencil className="h-4 w-4" /></Button>
                {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(t)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Edit Trade-in" : "New Trade-in"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Device Name *</Label><Input value={form.devicename} onChange={(e) => setForm((f) => ({ ...f, devicename: e.target.value }))} placeholder="e.g. iPhone 13 Pro" /></div>
            <div><Label>Brand</Label><Input value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} /></div>
            <div><Label>Model</Label><Input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} /></div>
            <div><Label>IMEI</Label><Input value={form.imei} onChange={(e) => setForm((f) => ({ ...f, imei: e.target.value }))} maxLength={20} /></div>
            <div><Label>Serial Number</Label><Input value={form.serialnumber} onChange={(e) => setForm((f) => ({ ...f, serialnumber: e.target.value }))} /></div>
            <div><Label>Storage</Label><Input value={form.storage} onChange={(e) => setForm((f) => ({ ...f, storage: e.target.value }))} placeholder="e.g. 128GB" /></div>
            <div>
              <Label>Condition Grade</Label>
              <Select value={form.conditiongrade} onValueChange={(v) => setForm((f) => ({ ...f, conditiongrade: v as TradeInGrade }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{GRADES.map((g) => <SelectItem key={g} value={g}>{GRADE_LABELS[g]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="col-span-2"><Label>Condition Notes</Label><Textarea value={form.conditionnotes} onChange={(e) => setForm((f) => ({ ...f, conditionnotes: e.target.value }))} placeholder="Screen scratches, battery health, etc." rows={2} /></div>
            <div><Label>Customer Name</Label><Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} /></div>
            <div><Label>Customer Phone</Label><Input value={form.customerphone} onChange={(e) => setForm((f) => ({ ...f, customerphone: e.target.value }))} /></div>
            <div><Label>Offered Price</Label><Input type="number" step="0.01" value={form.offeredprice} onChange={(e) => setForm((f) => ({ ...f, offeredprice: e.target.value }))} /></div>
            <div><Label>Resale Price</Label><Input type="number" step="0.01" value={form.resaleprice} onChange={(e) => setForm((f) => ({ ...f, resaleprice: e.target.value }))} /></div>
            <div>
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v as TradeInStatus }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="col-span-2"><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>
              {saving ? "Saving..." : editing ? "Update" : "Record Trade-in"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ElectronicsShell>
  )
}
