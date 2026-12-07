"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Tag, Trash2, Pencil, CheckCircle, XCircle } from "lucide-react"
import { GroceryShell } from "@/components/generic/grocery/grocery-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type Promotion, getPromotions, createPromotion, updatePromotion, deletePromotion } from "@/lib/api/generic-grocery"

import { companyToday } from "@/lib/regional/business-time"
export default function PromotionsPage() { return <Suspense fallback={null}><Promos /></Suspense> }

const PROMO_TYPES = ["PercentOff", "FixedDiscount", "BuyXGetY", "BundleDeal"]
const PROMO_LABELS: Record<string, string> = { PercentOff: "% Off", FixedDiscount: "Fixed Discount", BuyXGetY: "Buy X Get Y", BundleDeal: "Bundle Deal" }

function Promos() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [promos, setPromos] = useState<Promotion[]>([]); const [search, setSearch] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<Promotion | null>(null); const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ promotionname: "", promotiontype: "PercentOff", discountpercent: "0", discountamount: "0", buyquantity: "0", getquantity: "0", categoryname: "", startdate: companyToday(), enddate: "", isactive: true })

  const load = useCallback(async () => { setLoading(true); try { setPromos(await getPromotions()) } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm({ promotionname: "", promotiontype: "PercentOff", discountpercent: "0", discountamount: "0", buyquantity: "0", getquantity: "0", categoryname: "", startdate: companyToday(), enddate: "", isactive: true }); setDialogOpen(true) }
  const openEdit = (p: Promotion) => { setEditing(p); setForm({ promotionname: p.promotionname, promotiontype: p.promotiontype, discountpercent: String(p.discountpercent), discountamount: String(p.discountamount), buyquantity: String(p.buyquantity), getquantity: String(p.getquantity), categoryname: p.categoryname ?? "", startdate: p.startdate, enddate: p.enddate ?? "", isactive: p.isactive }); setDialogOpen(true) }

  const save = async () => {
    if (!form.promotionname.trim()) { toast({ title: "Promotion name required", variant: "destructive" }); return }
    setSaving(true); try {
      const data = { ...form, discountpercent: parseFloat(form.discountpercent) || 0, discountamount: parseFloat(form.discountamount) || 0, buyquantity: parseInt(form.buyquantity) || 0, getquantity: parseInt(form.getquantity) || 0, enddate: form.enddate || null }
      if (editing) { await updatePromotion(editing.genericgrocerypromotionid, data); toast({ title: "Updated" }) }
      else { await createPromotion(data); toast({ title: "Promotion created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) }
  }
  const handleDelete = async (p: Promotion) => { if (!confirm(`Delete "${p.promotionname}"?`)) return; try { await deletePromotion(p.genericgrocerypromotionid); toast({ title: "Deleted" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const filtered = promos.filter((p) => { const q = search.toLowerCase(); return !q || p.promotionname.toLowerCase().includes(q) || (p.categoryname ?? "").toLowerCase().includes(q) })
  const active = promos.filter((p) => p.isCurrentlyActive).length

  return (
    <GroceryShell title="Promotions & Deals" wide subtitle="Create discounts, buy-one-get-one, and bundle deals to drive sales"
      actions={isAdmin ? <Button className="bg-green-600 hover:bg-green-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Promo</Button> : undefined}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Promotions</p><p className="text-lg font-semibold">{promos.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Currently Active</p><p className="text-lg font-semibold text-green-700">{active}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Ended / Inactive</p><p className="text-lg font-semibold text-slate-500">{promos.length - active}</p></div>
      </div>

      <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search promotions..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>

      {loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-200" />)}</div>
      : filtered.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Tag className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">{promos.length === 0 ? "No promotions yet." : "No promotions match."}</p></div>
      : <div className="space-y-2">{filtered.map((p) => (
        <div key={p.genericgrocerypromotionid} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {p.isCurrentlyActive ? <CheckCircle className="h-4 w-4 text-green-500 shrink-0" /> : <XCircle className="h-4 w-4 text-slate-400 shrink-0" />}
              <span className="font-medium text-slate-900">{p.promotionname}</span>
              <Badge variant="outline" className="bg-indigo-50 text-indigo-700">{PROMO_LABELS[p.promotiontype] ?? p.promotiontype}</Badge>
              {p.categoryname && <Badge variant="outline">{p.categoryname}</Badge>}
            </div>
            <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-500">
              {p.promotiontype === "PercentOff" && <span>{p.discountpercent}% off</span>}
              {p.promotiontype === "FixedDiscount" && <span>{fmt(p.discountamount)} off</span>}
              {p.promotiontype === "BuyXGetY" && <span>Buy {p.buyquantity} get {p.getquantity} free</span>}
              {p.promotiontype === "BundleDeal" && <span>Bundle: {fmt(p.discountamount)} off</span>}
              <span>{p.startdate} → {p.enddate ?? "ongoing"}</span>
              {p.productNameLinked && <span>Product: {p.productNameLinked}</span>}
            </div>
          </div>
          <div className="flex gap-1">
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => openEdit(p)}><Pencil className="h-4 w-4" /></Button>}
            {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(p)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
          </div>
        </div>
      ))}</div>}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{editing ? "Edit Promotion" : "New Promotion"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Name *</Label><Input value={form.promotionname} onChange={(e) => setForm((f) => ({ ...f, promotionname: e.target.value }))} placeholder="e.g. Weekend Special, Buy 2 Get 1" /></div>
          <div><Label>Type</Label><Select value={form.promotiontype} onValueChange={(v) => setForm((f) => ({ ...f, promotiontype: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{PROMO_TYPES.map((t) => <SelectItem key={t} value={t}>{PROMO_LABELS[t]}</SelectItem>)}</SelectContent></Select></div>
          {(form.promotiontype === "PercentOff") && <div><Label>Discount %</Label><Input type="number" step="0.01" value={form.discountpercent} onChange={(e) => setForm((f) => ({ ...f, discountpercent: e.target.value }))} /></div>}
          {(form.promotiontype === "FixedDiscount" || form.promotiontype === "BundleDeal") && <div><Label>Discount Amount</Label><Input type="number" step="0.01" value={form.discountamount} onChange={(e) => setForm((f) => ({ ...f, discountamount: e.target.value }))} /></div>}
          {form.promotiontype === "BuyXGetY" && <><div><Label>Buy Quantity</Label><Input type="number" value={form.buyquantity} onChange={(e) => setForm((f) => ({ ...f, buyquantity: e.target.value }))} /></div><div><Label>Get Free</Label><Input type="number" value={form.getquantity} onChange={(e) => setForm((f) => ({ ...f, getquantity: e.target.value }))} /></div></>}
          <div><Label>Category (optional)</Label><Input value={form.categoryname} onChange={(e) => setForm((f) => ({ ...f, categoryname: e.target.value }))} placeholder="e.g. Beverages, Dairy" /></div>
          <div><Label>Start Date</Label><Input type="date" value={form.startdate} onChange={(e) => setForm((f) => ({ ...f, startdate: e.target.value }))} /></div>
          <div><Label>End Date</Label><Input type="date" value={form.enddate} onChange={(e) => setForm((f) => ({ ...f, enddate: e.target.value }))} /></div>
          <div className="flex items-center gap-2"><input type="checkbox" checked={form.isactive} onChange={(e) => setForm((f) => ({ ...f, isactive: e.target.checked }))} id="isactive" /><Label htmlFor="isactive">Active</Label></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-green-600 hover:bg-green-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create"}</Button></DialogFooter>
      </DialogContent></Dialog>
    </GroceryShell>
  )
}
