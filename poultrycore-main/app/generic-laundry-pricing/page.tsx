"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Tag, Pencil, Trash2 } from "lucide-react"
import { LaundryShell } from "@/components/generic/laundry/laundry-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type LaundryPricing, getPricing, createPricing, updatePricing, deletePricing } from "@/lib/api/generic-laundry"
import { getServices as getGenericServices, createService as createGenericService, type GenericService } from "@/lib/api/generic"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
const SERVICES = ["Wash & Iron","Dry Clean","Iron Only","Wash Only","Starch & Iron","Duvet/Blanket","Curtains","Other"]

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<LaundryPricing[]>([]); const [genericServices, setGenericServices] = useState<GenericService[]>([])
  const [dialogOpen, setDialogOpen] = useState(false); const [editing, setEditing] = useState<LaundryPricing|null>(null)
  const [form, setForm] = useState({ servicetype:"Wash & Iron", itemtype:"Per Item", price:"0", expressmultiplier:"1.5" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [p, gs] = await Promise.all([getPricing(), getGenericServices().catch(() => [] as GenericService[])]); setData(p); setGenericServices(gs) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setEditing(null); setForm({ servicetype:"Wash & Iron", itemtype:"Per Item", price:"0", expressmultiplier:"1.5" }); setDialogOpen(true) }
  const openEdit = (p:LaundryPricing) => { setEditing(p); setForm({ servicetype:p.servicetype??"", itemtype:p.itemtype, price:String(p.price), expressmultiplier:String(p.expressmultiplier) }); setDialogOpen(true) }
  const save = async () => { setSaving(true); try { const d = { ...form, price:parseFloat(form.price)||0, expressmultiplier:parseFloat(form.expressmultiplier)||1.5 }; const svcName = `${d.servicetype} (${d.itemtype})`; if (editing) { await updatePricing(editing.id, d); const matchGs = genericServices.find((gs) => gs.serviceName.toLowerCase() === svcName.toLowerCase()); if (matchGs) { import("@/lib/api/generic").then(({ updateService }) => updateService(matchGs.genericServiceId, { serviceName: svcName, defaultPrice: d.price, pricingUnit: d.itemtype === "Per Kg" ? "Per Kg" : d.itemtype === "Flat Rate" ? "Per Job" : "Per Item" }).catch(() => {})) }; toast({ title:"Updated" }) } else { await createPricing(d); await createGenericService({ serviceName: svcName, defaultPrice: d.price, pricingUnit: d.itemtype === "Per Kg" ? "Per Kg" : d.itemtype === "Flat Rate" ? "Per Job" : "Per Item", isActive: true }).catch(() => {}); toast({ title:"Created (synced to main services)" }) }; setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (p:LaundryPricing) => { if (!confirm("Delete?")) return; try { await deletePricing(p.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }

  return (
    <LaundryShell title="Service Pricing" wide subtitle="Set prices for each service type" actions={isAdmin ? <Button className="bg-cyan-600 hover:bg-cyan-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Price</Button> : undefined}>
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">Pricing entries are automatically synced to the main Services page for P&L tracking.</div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : data.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><Tag className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No pricing set.</p></div>
      : <div className="rounded-lg border bg-white overflow-hidden"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="px-4 py-2">Service</th><th className="px-4 py-2">Type</th><th className="px-4 py-2 text-right">Price</th><th className="px-4 py-2 text-right">Express ×</th><th className="px-4 py-2">Status</th><th className="px-4 py-2"></th></tr></thead><tbody>{data.map((p)=><tr key={p.id} className="border-b last:border-0"><td className="px-4 py-2 font-medium">{p.servicetype}</td><td className="px-4 py-2">{p.itemtype}</td><td className="px-4 py-2 text-right">{fmt(p.price)}</td><td className="px-4 py-2 text-right">{p.expressmultiplier}×</td><td className="px-4 py-2">{p.isactive ? <Badge className="bg-green-100 text-green-800">Active</Badge> : <Badge variant="outline">Inactive</Badge>}</td><td className="px-4 py-2">{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={()=>openEdit(p)}><Pencil className="h-4 w-4"/></Button><Button variant="ghost" size="icon" onClick={()=>handleDelete(p)}><Trash2 className="h-4 w-4 text-red-500"/></Button></div>}</td></tr>)}</tbody></table></div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{editing?"Edit Price":"Add Price"}</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Service</Label><Select value={form.servicetype} onValueChange={(v)=>setForm((f)=>({...f,servicetype:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SERVICES.map((s)=><SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div><div><Label>Charge Type</Label><Select value={form.itemtype} onValueChange={(v)=>setForm((f)=>({...f,itemtype:v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Per Item">Per Item</SelectItem><SelectItem value="Per Kg">Per Kg</SelectItem><SelectItem value="Flat Rate">Flat Rate</SelectItem></SelectContent></Select></div><div><Label>Price</Label><Input type="number" step="0.01" value={form.price} onChange={(e)=>setForm((f)=>({...f,price:e.target.value}))} /></div><div><Label>Express Multiplier</Label><Input type="number" step="0.1" value={form.expressmultiplier} onChange={(e)=>setForm((f)=>({...f,expressmultiplier:e.target.value}))} /></div></div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-cyan-600 hover:bg-cyan-700" onClick={save} disabled={saving}>{saving?"Saving...":editing?"Update":"Add"}</Button></DialogFooter></DialogContent></Dialog>
    </LaundryShell>
  )
}
