"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Search, Tag, Trash2, Pencil, ChevronDown, ChevronUp, Percent } from "lucide-react"
import { WholesalerShell } from "@/components/generic/wholesaler/wholesaler-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { type PriceTier, type TierPrice, getTiers, createTier, updateTier, deleteTier, saveTierPrice, deleteTierPrice } from "@/lib/api/generic-wholesaler"

export default function PricingPage() { return <Suspense fallback={null}><Pricing /></Suspense> }

interface TierForm { tiername: string; discountpercent: string; description: string; sortorder: string; isdefault: boolean }
const emptyTierForm: TierForm = { tiername: "", discountpercent: "0", description: "", sortorder: "0", isdefault: false }

interface PriceForm { genericproductid: string; tierprice: string; minquantity: string }
const emptyPriceForm: PriceForm = { genericproductid: "", tierprice: "0", minquantity: "1" }

function Pricing() {
  const { toast } = useToast()
  const fmt = useFmt()
  const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [tiers, setTiers] = useState<PriceTier[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<PriceTier | null>(null)
  const [form, setForm] = useState<TierForm>(emptyTierForm)
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [priceDialogOpen, setPriceDialogOpen] = useState(false)
  const [priceTierId, setPriceTierId] = useState<number | null>(null)
  const [priceForm, setPriceForm] = useState<PriceForm>(emptyPriceForm)

  const load = useCallback(async () => {
    setLoading(true)
    try { setTiers(await getTiers()) }
    catch (e: any) { toast({ title: "Could not load tiers", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  const openNew = () => { setEditing(null); setForm(emptyTierForm); setDialogOpen(true) }
  const openEdit = (t: PriceTier) => {
    setEditing(t)
    setForm({ tiername: t.tiername, discountpercent: String(t.discountpercent), description: t.description ?? "", sortorder: String(t.sortorder), isdefault: t.isdefault })
    setDialogOpen(true)
  }

  const save = async () => {
    if (!form.tiername.trim()) { toast({ title: "Tier name is required", variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = { ...form, discountpercent: parseFloat(form.discountpercent) || 0, sortorder: parseInt(form.sortorder) || 0 }
      if (editing) { await updateTier(editing.genericwholesalerpricetierId, data); toast({ title: "Tier updated" }) }
      else { await createTier(data); toast({ title: "Tier created" }) }
      setDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const handleDelete = async (t: PriceTier) => {
    if (!confirm(`Delete tier "${t.tiername}"?`)) return
    try { await deleteTier(t.genericwholesalerpricetierId); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const openAddPrice = (tierId: number) => { setPriceTierId(tierId); setPriceForm(emptyPriceForm); setPriceDialogOpen(true) }

  const savePrice = async () => {
    if (!priceTierId || !priceForm.genericproductid) return
    try {
      await saveTierPrice(priceTierId, {
        genericproductid: parseInt(priceForm.genericproductid),
        tierprice: parseFloat(priceForm.tierprice) || 0,
        minquantity: parseInt(priceForm.minquantity) || 1,
      } as any)
      toast({ title: "Price saved" }); setPriceDialogOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const handleDeletePrice = async (id: number) => {
    try { await deleteTierPrice(id); toast({ title: "Price removed" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  return (
    <WholesalerShell title="Price Tiers" wide subtitle="Set up customer price tiers with default discounts and per-product overrides"
      actions={isAdmin ? <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> New Tier</Button> : undefined}>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Price Tiers</p><p className="text-lg font-semibold">{tiers.length}</p></div>
        <div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Product Overrides</p><p className="text-lg font-semibold">{tiers.reduce((s, t) => s + t.prices.length, 0)}</p></div>
      </div>

      {loading ? (
        <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200" />)}</div>
      ) : tiers.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center">
          <Tag className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm text-slate-500">No price tiers yet. Create tiers to offer different prices to different customer groups.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {tiers.map((t) => {
            const isOpen = expanded === t.genericwholesalerpricetierId
            return (
              <div key={t.genericwholesalerpricetierId} className="rounded-lg border bg-white overflow-hidden">
                <div className="flex flex-wrap items-center gap-3 p-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-900">{t.tiername}</span>
                      {t.isdefault && <Badge variant="outline" className="bg-indigo-50 text-indigo-700">Default</Badge>}
                      <Badge variant="outline"><Percent className="h-3 w-3 mr-0.5" />{t.discountpercent}% off</Badge>
                    </div>
                    {t.description && <p className="text-xs text-slate-500 mt-0.5">{t.description}</p>}
                    <p className="text-xs text-slate-400">{t.prices.length} product override(s)</p>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" onClick={() => setExpanded(isOpen ? null : t.genericwholesalerpricetierId)}>
                      {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </Button>
                    {isAdmin && <Button variant="ghost" size="icon" onClick={() => openEdit(t)}><Pencil className="h-4 w-4" /></Button>}
                    {isAdmin && <Button variant="ghost" size="icon" onClick={() => handleDelete(t)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
                  </div>
                </div>
                {isOpen && (
                  <div className="border-t bg-slate-50 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">Product Price Overrides</span>
                      {isAdmin && <Button size="sm" variant="outline" onClick={() => openAddPrice(t.genericwholesalerpricetierId)}><Plus className="h-3 w-3 mr-1" /> Add Override</Button>}
                    </div>
                    {t.prices.length > 0 ? (
                      <div className="space-y-1">
                        {t.prices.map((p) => (
                          <div key={p.genericwholesalertierpriceId} className="flex items-center gap-2 text-xs bg-white rounded px-2 py-1.5 border">
                            <span className="flex-1">Product #{p.genericproductid}</span>
                            <span>Min qty: {p.minquantity}</span>
                            <span className="font-medium">{fmt(p.tierprice)}</span>
                            {isAdmin && <Button variant="ghost" size="icon" className="h-5 w-5" onClick={() => handleDeletePrice(p.genericwholesalertierpriceId)}><Trash2 className="h-3 w-3 text-red-400" /></Button>}
                          </div>
                        ))}
                      </div>
                    ) : <p className="text-xs text-slate-400">No overrides — the {t.discountpercent}% default discount applies to all products.</p>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{editing ? "Edit Tier" : "New Price Tier"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Tier Name *</Label><Input value={form.tiername} onChange={(e) => setForm((f) => ({ ...f, tiername: e.target.value }))} placeholder="e.g. Tier 1 - Premium Retailers" /></div>
            <div><Label>Default Discount %</Label><Input type="number" step="0.01" value={form.discountpercent} onChange={(e) => setForm((f) => ({ ...f, discountpercent: e.target.value }))} /></div>
            <div><Label>Description</Label><Textarea value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} rows={2} /></div>
            <div><Label>Sort Order</Label><Input type="number" value={form.sortorder} onChange={(e) => setForm((f) => ({ ...f, sortorder: e.target.value }))} /></div>
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={form.isdefault} onChange={(e) => setForm((f) => ({ ...f, isdefault: e.target.checked }))} id="isdefault" />
              <Label htmlFor="isdefault">Default tier for new customers</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={save} disabled={saving}>{saving ? "Saving..." : editing ? "Update" : "Create Tier"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={priceDialogOpen} onOpenChange={setPriceDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Add Price Override</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Product ID *</Label><Input type="number" value={priceForm.genericproductid} onChange={(e) => setPriceForm({ ...priceForm, genericproductid: e.target.value })} placeholder="Product ID from catalog" /></div>
            <div><Label>Tier Price *</Label><Input type="number" step="0.01" value={priceForm.tierprice} onChange={(e) => setPriceForm({ ...priceForm, tierprice: e.target.value })} /></div>
            <div><Label>Min Quantity</Label><Input type="number" value={priceForm.minquantity} onChange={(e) => setPriceForm({ ...priceForm, minquantity: e.target.value })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPriceDialogOpen(false)}>Cancel</Button>
            <Button className="bg-indigo-600 hover:bg-indigo-700" onClick={savePrice}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </WholesalerShell>
  )
}
