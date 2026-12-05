"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, Cog, Trash2 } from "lucide-react"
import { AutoRepairShell } from "@/components/generic/autorepair/autorepair-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { type RepairJob, type RepairPart, getJobs, createPart, deletePart } from "@/lib/api/generic-autorepair"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import { ProductPicker } from "@/components/generic/product-picker"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true); const [jobs, setJobs] = useState<RepairJob[]>([]); const [products, setProducts] = useState<GenericProduct[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({ genericproductid: "", jobid: "", partname: "", partnumber: "", quantity: "1", unitcost: "0", totalcost: "0", supplier: "" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { const [j, p] = await Promise.all([getJobs(), getProducts()]); setJobs(j); setProducts(p) } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])

  const openNew = () => { setForm({ genericproductid: "", jobid: "", partname: "", partnumber: "", quantity: "1", unitcost: "0", totalcost: "0", supplier: "" }); setDialogOpen(true) }
  const save = async () => { if (!form.jobid || !form.partname.trim()) { toast({ title: "Job and part name required", variant: "destructive" }); return }; setSaving(true); try { await createPart({ genericproductid: form.genericproductid && form.genericproductid !== "__none__" ? parseInt(form.genericproductid) : null, jobid: parseInt(form.jobid), partname: form.partname, partnumber: form.partnumber || null, quantity: parseInt(form.quantity) || 1, unitcost: parseFloat(form.unitcost) || 0, totalcost: parseFloat(form.totalcost) || 0, supplier: form.supplier || null } as any); toast({ title: "Part added" }); setDialogOpen(false); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (p: RepairPart) => { if (!confirm(`Remove "${p.partname}"?`)) return; try { await deletePart(p.id); toast({ title: "Removed" }); load() } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } }

  const allParts = jobs.flatMap((j) => j.parts.map((p) => ({ ...p, jobLabel: `${j.vehiclemake ?? ""} ${j.vehiclemodel ?? ""} #${j.jobnumber ?? j.id}` })))

  return (
    <AutoRepairShell title="Parts Tracker" wide subtitle="All parts across jobs">
      <div className="flex justify-between items-center"><div className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">Total Parts</p><p className="text-lg font-semibold">{allParts.length}</p></div><Button className="bg-orange-600 hover:bg-orange-700" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Part</Button></div>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : allParts.length === 0 ? <div className="rounded-lg border bg-white p-8 text-center"><Cog className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No parts tracked.</p></div>
      : <div className="rounded-lg border bg-white overflow-hidden"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="px-4 py-2">Part</th><th className="px-4 py-2">Job</th><th className="px-4 py-2 text-right">Qty</th><th className="px-4 py-2 text-right">Cost</th><th className="px-4 py-2"></th></tr></thead><tbody>{allParts.map((p) => <tr key={p.id} className="border-b last:border-0"><td className="px-4 py-2"><div className="font-medium">{p.productNameLinked ?? p.partname}{p.genericproductid && <span className="ml-1 text-[10px] text-blue-600">✓</span>}</div>{p.partnumber && <div className="text-xs text-slate-400">#{p.partnumber}</div>}</td><td className="px-4 py-2 text-xs text-slate-500">{p.jobLabel}</td><td className="px-4 py-2 text-right">{p.quantity}</td><td className="px-4 py-2 text-right font-medium">{fmt(p.totalcost)}</td><td className="px-4 py-2"><Button variant="ghost" size="icon" onClick={() => handleDelete(p)}><Trash2 className="h-4 w-4 text-red-500" /></Button></td></tr>)}</tbody></table></div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Add Part</DialogTitle></DialogHeader>
        <div className="space-y-3"><ProductPicker products={products} value={form.genericproductid} onChange={(id, p) => setForm((f) => ({ ...f, genericproductid: id, partname: p?.productName ?? f.partname, unitcost: p?.costPrice != null ? String(p.costPrice) : f.unitcost, totalcost: p?.costPrice != null ? String(p.costPrice * (parseInt(f.quantity) || 1)) : f.totalcost }))} label="Part from inventory (optional)" /><div><Label>Job *</Label><Select value={form.jobid} onValueChange={(v) => setForm((f) => ({ ...f, jobid: v }))}><SelectTrigger><SelectValue placeholder="Pick job..." /></SelectTrigger><SelectContent>{jobs.filter((j) => !["Delivered","Cancelled"].includes(j.status)).map((j) => <SelectItem key={j.id} value={String(j.id)}>{j.vehiclemake} {j.vehiclemodel} #{j.jobnumber ?? j.id}</SelectItem>)}</SelectContent></Select></div><div><Label>Part Name *</Label><Input value={form.partname} onChange={(e) => setForm((f) => ({ ...f, partname: e.target.value }))} /></div><div className="flex gap-2"><div className="flex-1"><Label>Qty</Label><Input type="number" value={form.quantity} onChange={(e) => { const q = parseInt(e.target.value) || 1; setForm((f) => ({ ...f, quantity: e.target.value, totalcost: String(q * (parseFloat(form.unitcost) || 0)) })) }} /></div><div className="flex-1"><Label>Unit Cost</Label><Input type="number" step="0.01" value={form.unitcost} onChange={(e) => { const c = parseFloat(e.target.value) || 0; setForm((f) => ({ ...f, unitcost: e.target.value, totalcost: String(c * (parseInt(form.quantity) || 1)) })) }} /></div></div><div><Label>Total</Label><Input type="number" step="0.01" value={form.totalcost} onChange={(e) => setForm((f) => ({ ...f, totalcost: e.target.value }))} /></div><div><Label>Supplier</Label><Input value={form.supplier} onChange={(e) => setForm((f) => ({ ...f, supplier: e.target.value }))} /></div></div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button className="bg-orange-600 hover:bg-orange-700" onClick={save} disabled={saving}>{saving ? "Saving..." : "Add"}</Button></DialogFooter></DialogContent></Dialog>
    </AutoRepairShell>
  )
}
