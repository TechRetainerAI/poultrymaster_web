"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import {
  Plus, Search, Shield, Trash2, Pencil, AlertTriangle, CheckCircle,
} from "lucide-react"
import { ElectronicsShell } from "@/components/generic/electronics/electronics-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  type ElectronicsWarranty, type WarrantyType, type WarrantyStatus,
  getWarranties, createWarranty, updateWarranty, claimWarranty, deleteWarranty,
} from "@/lib/api/generic-electronics"

import { companyToday } from "@/lib/regional/business-time"
export default function WarrantyPage() {
  return <Suspense fallback={null}><Warranties /></Suspense>
}

const WARRANTY_TYPES: WarrantyType[] = ["Shop", "Supplier", "Manufacturer"]
const WARRANTY_STATUSES: WarrantyStatus[] = ["Active", "Expired", "Claimed", "Voided"]

const STATUS_COLORS: Record<WarrantyStatus, string> = {
  Active: "bg-green-100 text-green-800",
  Expired: "bg-slate-100 text-slate-800",
  Claimed: "bg-blue-100 text-blue-800",
  Voided: "bg-red-100 text-red-800",
}

interface WarrantyForm {
  devicename: string; imei: string; warrantytype: WarrantyType
  startdate: string; enddate: string; coveragenotes: string; maxclaims: string
}

const emptyForm: WarrantyForm = {
  devicename: "", imei: "", warrantytype: "Shop",
  startdate: companyToday(),
  enddate: "", coveragenotes: "", maxclaims: "1",
}

function daysUntil(dateStr: string): number {
  return Math.ceil((new Date(dateStr).getTime() - Date.now()) / 86400000)
}

function Warranties() {
  const { toast } = useToast()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [warranties, setWarranties] = useState<ElectronicsWarranty[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ElectronicsWarranty | null>(null)
  const [form, setForm] = useState<WarrantyForm>(emptyForm)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try { setWarranties(await getWarranties()) }
    catch (e: any) { toast({ title: "Could not load warranties", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm(emptyForm); setDialogOpen(true) }

  const openEdit = (w: ElectronicsWarranty) => {
    setEditing(w)
    setForm({
      devicename: w.devicename ?? w.linkedDeviceName ?? "",
      imei: w.imei ?? w.linkedImei ?? "",
      warrantytype: w.warrantytype,
      startdate: w.startdate, enddate: w.enddate,
      coveragenotes: w.coveragenotes ?? "",
      maxclaims: String(w.maxclaims),
    })
    setDialogOpen(true)
  }

  const save = async () => {
    if (!form.devicename.trim() || !form.enddate) {
      toast({ title: "Device name and end date are required", variant: "destructive" }); return
    }
    setSaving(true)
    try {
      if (editing) {
        await updateWarranty(editing.genericelectronicswarrantyid, {
          ...form, maxclaims: parseInt(form.maxclaims) || 1,
        } as any)
        toast({ title: "Warranty updated" })
      } else {
        await createWarranty({
          ...form, maxclaims: parseInt(form.maxclaims) || 1,
        } as any)
        toast({ title: "Warranty created" })
      }
      setDialogOpen(false); load()
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const handleClaim = async (w: ElectronicsWarranty) => {
    if (!confirm(`Record warranty claim for "${w.devicename ?? w.linkedDeviceName}"?`)) return
    try { await claimWarranty(w.genericelectronicswarrantyid); toast({ title: "Claim recorded" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const handleDelete = async (w: ElectronicsWarranty) => {
    if (!confirm("Delete this warranty?")) return
    try { await deleteWarranty(w.genericelectronicswarrantyid); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const filtered = warranties.filter((w) => {
    const q = search.toLowerCase()
    const matchSearch = !q
      || (w.devicename ?? "").toLowerCase().includes(q)
      || (w.linkedDeviceName ?? "").toLowerCase().includes(q)
      || (w.imei ?? "").toLowerCase().includes(q)
      || (w.customerName ?? "").toLowerCase().includes(q)
    return matchSearch && (filterStatus === "all" || w.status === filterStatus)
  })

  const active = warranties.filter((w) => w.status === "Active").length
  const expiringSoon = warranties.filter((w) => w.status === "Active" && daysUntil(w.enddate) <= 30 && daysUntil(w.enddate) >= 0).length

  return (
    <ElectronicsShell title="Warranty Tracker" wide
      subtitle="Track warranty coverage, expiry dates, and claims for every device"
      actions={
        <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}>
          <Plus className="h-4 w-4 mr-1" /> Add Warranty
        </Button>
      }>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Warranties</p>
          <p className="text-lg font-semibold">{warranties.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Active</p>
          <p className="text-lg font-semibold text-green-700">{active}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Expiring in 30 days</p>
          <p className="text-lg font-semibold text-orange-700">{expiringSoon}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Expired / Claimed</p>
          <p className="text-lg font-semibold text-slate-500">{warranties.filter((w) => ["Expired","Claimed"].includes(w.status)).length}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input placeholder="Search by device, IMEI, customer..." className="pl-9"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {WARRANTY_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center">
          <Shield className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm text-slate-500">{warranties.length === 0 ? "No warranties yet." : "No warranties match your filters."}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((w) => {
            const days = daysUntil(w.enddate)
            const name = w.devicename ?? w.linkedDeviceName ?? "Unknown device"
            return (
              <div key={w.genericelectronicswarrantyid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 hover:shadow-sm transition">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-slate-900">{name}</span>
                    <Badge variant="outline" className={STATUS_COLORS[w.status]}>{w.status}</Badge>
                    <Badge variant="outline">{w.warrantytype}</Badge>
                    {w.status === "Active" && days <= 30 && days >= 0 && (
                      <Badge variant="outline" className="bg-orange-100 text-orange-800">
                        <AlertTriangle className="h-3 w-3 mr-0.5" /> {days}d left
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
                    {w.imei && <span>IMEI: {w.imei}</span>}
                    <span>{w.startdate} &rarr; {w.enddate}</span>
                    <span>Claims: {w.claimcount}/{w.maxclaims}</span>
                    {w.customerName && <span>Customer: {w.customerName}</span>}
                  </div>
                </div>
                <div className="flex gap-1">
                  {w.status === "Active" && w.claimcount < w.maxclaims && (
                    <Button size="sm" variant="outline" onClick={() => handleClaim(w)}>
                      <CheckCircle className="h-3 w-3 mr-1" /> Claim
                    </Button>
                  )}
                  <Button variant="ghost" size="icon" onClick={() => openEdit(w)}><Pencil className="h-4 w-4" /></Button>
                  {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(w)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Edit Warranty" : "Add Warranty"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Device Name *</Label><Input value={form.devicename} onChange={(e) => setForm((f) => ({ ...f, devicename: e.target.value }))} /></div>
            <div><Label>IMEI</Label><Input value={form.imei} onChange={(e) => setForm((f) => ({ ...f, imei: e.target.value }))} /></div>
            <div>
              <Label>Warranty Type</Label>
              <Select value={form.warrantytype} onValueChange={(v) => setForm((f) => ({ ...f, warrantytype: v as WarrantyType }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{WARRANTY_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Start Date</Label><Input type="date" value={form.startdate} onChange={(e) => setForm((f) => ({ ...f, startdate: e.target.value }))} /></div>
            <div><Label>End Date *</Label><Input type="date" value={form.enddate} onChange={(e) => setForm((f) => ({ ...f, enddate: e.target.value }))} /></div>
            <div><Label>Max Claims</Label><Input type="number" value={form.maxclaims} onChange={(e) => setForm((f) => ({ ...f, maxclaims: e.target.value }))} /></div>
            <div className="col-span-2"><Label>Coverage Notes</Label><Textarea value={form.coveragenotes} onChange={(e) => setForm((f) => ({ ...f, coveragenotes: e.target.value }))} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>
              {saving ? "Saving..." : editing ? "Update" : "Add Warranty"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ElectronicsShell>
  )
}
