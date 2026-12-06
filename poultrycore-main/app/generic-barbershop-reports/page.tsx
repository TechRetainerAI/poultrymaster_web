"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { BarChart3 } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { type BarbershopReport, getBarbershopReport } from "@/lib/api/generic-barbershop"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10) })
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10))
  const [report, setReport] = useState<BarbershopReport | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => { setLoading(true); try { setReport(await getBarbershopReport(from, to)) } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) } finally { setLoading(false) } }, [from, to, toast])
  useEffect(() => { load() }, [load])

  return (
    <BarbershopShell title="Barbershop Reports" subtitle="Service breakdown and revenue analysis">
      <div className="flex items-center gap-2 flex-wrap">
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" />
        <span className="text-sm text-slate-500">to</span>
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" />
        <Button variant="outline" onClick={load} disabled={loading}>Refresh</Button>
      </div>
      {!report ? <div className="text-center py-12 text-slate-500">{loading ? "Loading..." : "No data"}</div> : <>
        {report.serviceBreakdown.length > 0 && <div className="rounded-lg border bg-white overflow-hidden">
          <div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm">Service Breakdown</div>
          <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="px-4 py-2">Service</th><th className="px-4 py-2 text-right">Count</th><th className="px-4 py-2 text-right">Revenue</th></tr></thead>
          <tbody>{report.serviceBreakdown.map((r, i) => <tr key={i} className="border-b last:border-0"><td className="px-4 py-2">{r.servicename}</td><td className="px-4 py-2 text-right">{r.count}</td><td className="px-4 py-2 text-right font-medium">{fmt(r.revenue)}</td></tr>)}</tbody></table>
        </div>}
      </>}
    </BarbershopShell>
  )
}
