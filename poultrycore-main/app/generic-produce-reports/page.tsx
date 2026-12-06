"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { ProduceShell } from "@/components/generic/produce/produce-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { type ProduceReport, getProduceReport } from "@/lib/api/generic-produce"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }
function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate()-30); return d.toISOString().slice(0,10) })
  const [to, setTo] = useState(() => new Date().toISOString().slice(0,10))
  const [report, setReport] = useState<ProduceReport|null>(null); const [loading, setLoading] = useState(false)
  const load = useCallback(async () => { setLoading(true); try { setReport(await getProduceReport(from, to)) } catch (e:any) { toast({ title:"Error", description:e?.message, variant:"destructive" }) } finally { setLoading(false) } }, [from, to, toast])
  useEffect(() => { load() }, [load])
  return (
    <ProduceShell title="Produce Reports" subtitle="Harvest and spoilage analysis">
      <div className="flex items-center gap-2 flex-wrap"><Input type="date" value={from} onChange={(e)=>setFrom(e.target.value)} className="w-auto" /><span className="text-sm text-slate-500">to</span><Input type="date" value={to} onChange={(e)=>setTo(e.target.value)} className="w-auto" /><Button variant="outline" onClick={load} disabled={loading}>Refresh</Button></div>
      {!report ? <div className="text-center py-12 text-slate-500">{loading?"Loading...":"No data"}</div> : <>
        {report.harvestByProduce.length>0 && <div className="rounded-lg border bg-white overflow-hidden"><div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm">Harvest by Produce</div><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="px-4 py-2">Produce</th><th className="px-4 py-2 text-right">Quantity</th><th className="px-4 py-2 text-right">Cost</th></tr></thead><tbody>{report.harvestByProduce.map((r,i)=><tr key={i} className="border-b last:border-0"><td className="px-4 py-2">{r.producename}</td><td className="px-4 py-2 text-right">{r.qty}</td><td className="px-4 py-2 text-right font-medium">{fmt(r.cost)}</td></tr>)}</tbody></table></div>}
        {report.spoilageByReason.length>0 && <div className="rounded-lg border bg-white overflow-hidden"><div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm">Spoilage by Reason</div><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="px-4 py-2">Reason</th><th className="px-4 py-2 text-right">Qty Lost</th><th className="px-4 py-2 text-right">Est. Loss</th></tr></thead><tbody>{report.spoilageByReason.map((r,i)=><tr key={i} className="border-b last:border-0"><td className="px-4 py-2">{r.reason}</td><td className="px-4 py-2 text-right">{r.qty}</td><td className="px-4 py-2 text-right font-medium text-red-600">{fmt(r.loss)}</td></tr>)}</tbody></table></div>}
      </>}
    </ProduceShell>
  )
}
