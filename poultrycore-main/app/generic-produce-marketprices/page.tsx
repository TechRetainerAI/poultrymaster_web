"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Plus, TrendingUp, Trash2 } from "lucide-react"
import { ProduceShell } from "@/components/generic/produce/produce-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { type ProduceMarketPrice, getMarketPrices, createMarketPrice, deleteMarketPrice } from "@/lib/api/generic-produce"

import { companyToday } from "@/lib/regional/business-time"
export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true); const [data, setData] = useState<ProduceMarketPrice[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({ producename:"", variety:"", marketname:"", priceperunit:"0", unit:"kg", pricedate:"", source:"" }); const [saving, setSaving] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setData(await getMarketPrices()) } catch (e:any) { toast({ title:"Could not load", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [toast])
  useEffect(() => { load() }, [load])
  const openNew = () => { setForm({ producename:"", variety:"", marketname:"", priceperunit:"0", unit:"kg", pricedate:companyToday(), source:"" }); setDialogOpen(true) }
  const save = async () => { if (!form.producename.trim()) { toast({ title:"Produce name required", variant:"destructive" }); return }; setSaving(true); try { await createMarketPrice({ ...form, priceperunit:parseFloat(form.priceperunit)||0 }); toast({ title:"Price recorded" }); setDialogOpen(false); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setSaving(false) } }
  const handleDelete = async (p:ProduceMarketPrice) => { if (!confirm("Delete?")) return; try { await deleteMarketPrice(p.id); toast({ title:"Deleted" }); load() } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } }

  return (
    <ProduceShell title="Market Pricing" wide subtitle="Track produce prices across markets" actions={<Button className="bg-green-700 hover:bg-green-800" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Price</Button>}>
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" /> : data.length===0 ? <div className="rounded-lg border bg-white p-8 text-center"><TrendingUp className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No prices recorded.</p></div>
      : <div className="rounded-lg border bg-white overflow-hidden"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="px-4 py-2">Produce</th><th className="px-4 py-2">Market</th><th className="px-4 py-2">Date</th><th className="px-4 py-2 text-right">Price/unit</th><th className="px-4 py-2">Source</th><th className="px-4 py-2"></th></tr></thead><tbody>{data.map((p)=><tr key={p.id} className="border-b last:border-0"><td className="px-4 py-2"><span className="font-medium">{p.producename}</span>{p.variety && <span className="text-xs text-slate-400 ml-1">({p.variety})</span>}</td><td className="px-4 py-2">{p.marketname||"—"}</td><td className="px-4 py-2">{p.pricedate?.slice(0,10)}</td><td className="px-4 py-2 text-right font-medium">{fmt(p.priceperunit)}/{p.unit}</td><td className="px-4 py-2 text-xs text-slate-500">{p.source||"—"}</td><td className="px-4 py-2"><Button variant="ghost" size="icon" onClick={()=>handleDelete(p)}><Trash2 className="h-4 w-4 text-red-500"/></Button></td></tr>)}</tbody></table></div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Add Market Price</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Produce *</Label><Input value={form.producename} onChange={(e)=>setForm((f)=>({...f,producename:e.target.value}))} /></div><div><Label>Variety</Label><Input value={form.variety} onChange={(e)=>setForm((f)=>({...f,variety:e.target.value}))} /></div><div><Label>Market</Label><Input value={form.marketname} onChange={(e)=>setForm((f)=>({...f,marketname:e.target.value}))} placeholder="e.g. Makola, Kantamanto" /></div><div className="flex gap-2"><div className="flex-1"><Label>Price</Label><Input type="number" step="0.01" value={form.priceperunit} onChange={(e)=>setForm((f)=>({...f,priceperunit:e.target.value}))} /></div><div className="w-20"><Label>Unit</Label><Input value={form.unit} onChange={(e)=>setForm((f)=>({...f,unit:e.target.value}))} /></div></div><div><Label>Date</Label><Input type="date" value={form.pricedate} onChange={(e)=>setForm((f)=>({...f,pricedate:e.target.value}))} /></div><div><Label>Source</Label><Input value={form.source} onChange={(e)=>setForm((f)=>({...f,source:e.target.value}))} placeholder="Who reported" /></div></div>
        <DialogFooter><Button variant="outline" onClick={()=>setDialogOpen(false)}>Cancel</Button><Button className="bg-green-700 hover:bg-green-800" onClick={save} disabled={saving}>{saving?"Saving...":"Add"}</Button></DialogFooter></DialogContent></Dialog>
    </ProduceShell>
  )
}
