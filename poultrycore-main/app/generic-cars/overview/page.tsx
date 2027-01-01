"use client"

// Car dealership -> Dealership overview (Phase 4, Part 15). Everything comes from spgenericcar_overview:
//   stock     owned cars only (consignment cars are counted apart, never as our stock or value);
//   period    car sales in the chosen dates: revenue (net of tax), gross profit from each car's own cost,
//             profit after direct vehicle expenses, cash in / out on car sales and purchases;
//   balances  buyers' balances, suppliers owed, consignment owners owed, customer deposits held;
//   alerts    each opens the page that fixes it.
// Cost, value and profit show only to people allowed to see cost (the server sends null otherwise).

import { useEffect, useState } from "react"
import Link from "next/link"
import { FitAmount } from "@/components/ui/fit-amount"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AlertTriangle, HandCoins, Loader2, PackagePlus } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell } from "@/components/generic/cars/car-shell"
import { getCarOverview, type CarOverview } from "@/lib/api/generic-car-dealer"
import { getProjectOptions, type ProjectOption } from "@/lib/api/generic-projects"
import { usePermissions } from "@/hooks/use-permissions"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

/** Where each alert is fixed: the server sends a filter ("stage=...", "alert=...", "report=...", "reservations=..."). */
function alertHref(filter: string | null | undefined): string {
  if (!filter) return "/generic-cars"
  const [k, v] = filter.split("=")
  if (k === "report") return `/generic-cars/reports?kind=${v}`
  if (k === "reservations") return "/generic-cars/reservations"
  if (k === "alert" && v === "delayed") return "/generic-cars/importation"
  return `/generic-cars?${k}=${encodeURIComponent(v)}`
}

export default function DealershipOverviewPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const t = companyToday()
  const [from, setFrom] = useState(`${t.slice(0, 7)}-01`)
  const [to, setTo] = useState(t)
  const [projectId, setProjectId] = useState("all")
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const { enabled: projectsOn } = useProjectsEnabled()
  const [data, setData] = useState<CarOverview | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => { if (projectsOn) getProjectOptions(true).then(setProjects).catch(() => {}) }, [projectsOn])
  useEffect(() => {
    setLoading(true)
    getCarOverview({ from, to, projectId: projectId === "all" ? null : Number(projectId) })
      .then(setData)
      .catch((e) => toast({ title: "Could not load the overview", description: e?.message, variant: "destructive" }))
      .finally(() => setLoading(false))
  }, [from, to, projectId, toast])

  const { canOpen } = usePermissions()
  const m = (v: number | null | undefined) => (v == null ? "—" : fmt(v))

  return (
    <CarShell title="Dealership overview" subtitle="Stock, sales, money owed and what needs attention"
      actions={<>
        {canOpen("/generic-cars/buy") && <Button asChild variant="outline"><Link href="/generic-cars/buy"><PackagePlus className="h-4 w-4 mr-1" /> Buy a car</Link></Button>}
        {canOpen("/generic-cars/sell") && <Button asChild><Link href="/generic-cars/sell"><HandCoins className="h-4 w-4 mr-1" /> Sell a car</Link></Button>}
      </>}>
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-white p-3">
        <label className="space-y-1 text-xs text-slate-600">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="space-y-1 text-xs text-slate-600">To<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {projectsOn && (
          <label className="space-y-1 text-xs text-slate-600 w-56">Project / contract
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {projects.map((p) => <SelectItem key={p.projectId} value={String(p.projectId)}>{p.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
        )}
        {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400 mb-2" />}
      </div>

      {data && (<>
        <Group title="Stock today" note="Owned cars only. Consignment cars belong to their owners and are counted separately. The stages overlap: a reserved car can also be in transit.">
          <Kpi k="Owned vehicles" v={data.stock.ownedStock} />
          <Kpi k="Available for sale" v={data.stock.availableOwned} />
          <Kpi k="In transit" v={data.stock.inTransit} />
          <Kpi k="Reserved" v={data.stock.reservedOwned} />
          <Kpi k="Consignment (not ours)" v={data.stock.consignment} />
          {data.canSeeCost && <Kpi k="Owned stock value" v={m(data.stock.ownedValue)} strong />}
        </Group>

        <Group title={`Car sales ${data.from} to ${data.to}`} note="Revenue is net of tax. Gross profit uses each car's own cost; money still owed does not change profit.">
          <Kpi k="Vehicles sold" v={data.period.vehiclesSold} />
          <Kpi k="Revenue" v={m(data.period.revenue)} />
          {data.canSeeCost && <Kpi k="Gross profit" v={m(data.period.grossProfit)} strong tone={(data.period.grossProfit ?? 0) < 0 ? "text-rose-600" : "text-emerald-700"} />}
          {data.canSeeCost && <Kpi k="After direct expenses" v={m(data.period.profitAfterDirect)} />}
          <Kpi k="Cash in (car sales)" v={m(data.period.cashIn)} />
          <Kpi k="Cash out (car buying)" v={m(data.period.cashOut)} />
        </Group>

        <Group title="Money owed today">
          <Kpi k="Buyers owe us" v={m(data.balances.customerBalances)} />
          <Kpi k="We owe suppliers" v={m(data.balances.supplierBalances)} />
          <Kpi k="We owe consignment owners" v={m(data.balances.ownerSettlementsDue)} />
          <Kpi k="Customer deposits held" v={m(data.balances.depositsHeld)} />
        </Group>

        <section className="rounded-lg border bg-white p-4 space-y-2">
          <h2 className="font-semibold text-slate-800">Needs attention</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.alerts.map((a) => {
              const href = alertHref(a.filter)
              return (
                <Link key={a.key} href={href} className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-sm transition hover:bg-slate-50",
                  a.count > 0 ? "border-amber-200 bg-amber-50 text-amber-900" : "text-slate-500")}>
                  <AlertTriangle className={cn("h-4 w-4", a.count > 0 ? "text-amber-600" : "text-slate-300")} />
                  <span className="flex-1">{a.label}</span><b>{a.count}</b>
                </Link>
              )
            })}
          </div>
        </section>

        <section className="rounded-lg border bg-white p-4 space-y-2">
          <h2 className="font-semibold text-slate-800">Recent car sales</h2>
          {data.recentSales.length === 0 ? <p className="text-sm text-slate-500">No car sold in these dates.</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="py-1 pr-4">Date</th><th className="pr-4">Vehicle</th><th className="pr-4">Buyer</th><th className="pr-4 text-right">Price</th><th className="pr-6 text-right whitespace-nowrap">Still owed</th><th>Released</th></tr></thead>
              <tbody>{data.recentSales.map((s: any, i) => (
                <tr key={i} className="border-t">
                  <td className="py-1 pr-4 whitespace-nowrap">{s.saleDate}</td>
                  <td className="pr-4">{s.vehicleId ? <Link className="text-indigo-700 hover:underline" href={`/generic-cars/${s.vehicleId}`}>{s.vehicle}</Link> : s.vehicle}<div className="font-mono text-xs text-slate-500">{s.vin}</div></td>
                  <td className="pr-4">{s.buyer}</td><td className="pr-4 text-right whitespace-nowrap">{m(s.price)}</td>
                  <td className={cn("pr-6 text-right whitespace-nowrap", s.balance > 0 && "text-rose-600")}>{m(s.balance)}</td>
                  <td className="whitespace-nowrap">{s.released ? "Yes" : "Not yet"}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      </>)}
    </CarShell>
  )
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div><h2 className="font-semibold text-slate-800">{title}</h2>{note && <p className="text-xs text-slate-500">{note}</p>}</div>
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">{children}</div>
    </section>
  )
}

function Kpi({ k, v, strong, tone }: { k: string; v: string | number; strong?: boolean; tone?: string }) {
  return (
    <div className="rounded-lg border bg-white px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{k}</div>
      <FitAmount max="1.125rem" className={cn(strong ? "font-semibold" : "font-medium", tone ?? "text-slate-900")}>{v}</FitAmount>
    </div>
  )
}
