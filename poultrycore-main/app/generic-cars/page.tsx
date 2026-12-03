"use client"

// Car dealership -> Vehicle stock (migration 553). Every car the dealer holds or has sold, by
// stage: on the way, clearing, in prep, on the lot, reserved, sold awaiting DVLA, delivered.
// Search by chassis number, plate, make or model. Cost and margin columns show only for the
// owner / an admin (the server leaves them out for staff).

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2, PackagePlus, Search, HandCoins } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell, StatusBadge } from "@/components/generic/cars/car-shell"
import { useCarSettings } from "@/components/generic/cars/use-car-settings"
import { getCarSetup, getCars, type CarVehicle } from "@/lib/api/generic-cars"
import { ACQUISITIONS, CONDITIONS, IN_STOCK, STATUSES, carTitle, labelOf } from "@/lib/generic/cars"

type View = "stock" | "sold" | "all"

export default function CarStockPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [cars, setCars] = useState<CarVehicle[]>([])
  // 554: "slow-moving" follows Dealership settings.
  const slowDays = useCarSettings()?.slowDays ?? 90
  const [canSeeCost, setCanSeeCost] = useState(false)
  const [q, setQ] = useState("")
  const [view, setView] = useState<View>("stock")
  const [stage, setStage] = useState("all")
  const [cond, setCond] = useState("all")

  useEffect(() => {
    ;(async () => {
      try {
        const [setup, list] = await Promise.all([getCarSetup(), getCars()])
        setCanSeeCost(setup.canSeeCost); setCars(list)
      } catch (e: any) {
        toast({ title: "Could not load the cars", description: e?.message, variant: "destructive" })
      } finally { setLoading(false) }
    })()
  }, [toast])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return cars.filter((c) => {
      if (view === "stock" && !IN_STOCK.includes(c.status)) return false
      if (view === "sold" && !["Reserved", "SoldPendingDvla", "Delivered"].includes(c.status)) return false
      if (stage !== "all" && c.status !== stage) return false
      if (cond !== "all" && c.condition !== cond) return false
      if (!s) return true
      return [c.vin, c.plateNo, c.make, c.model, c.stockNumber, c.trimLevel, c.exteriorColour, c.sale?.buyerName]
        .some((x) => (x ?? "").toLowerCase().includes(s))
    })
  }, [cars, q, view, stage, cond])

  const kpi = useMemo(() => {
    const stock = cars.filter((c) => IN_STOCK.includes(c.status))
    const onLot = stock.filter((c) => c.status === "Available")
    const incoming = stock.filter((c) => ["InTransit", "AtPort", "Clearing"].includes(c.status))
    const reserved = cars.filter((c) => c.status === "Reserved")
    const dvla = cars.filter((c) => c.status === "SoldPendingDvla")
    const owed = cars.reduce((a, c) => a + (c.sale?.balance ?? 0), 0)
    const stockValue = stock.reduce((a, c) => a + (c.landedCost ?? 0), 0)
    const aged = stock.filter((c) => c.daysInStock > slowDays).length
    return { stock: stock.length, onLot: onLot.length, incoming: incoming.length, reserved: reserved.length, dvla: dvla.length, owed, stockValue, aged }
  }, [cars, slowDays])

  return (
    <CarShell title="Vehicle stock" subtitle="Every car, from the ship to the buyer's hands"
      actions={<>
        <Button asChild variant="outline"><Link href="/generic-cars/sell"><HandCoins className="h-4 w-4 mr-1" /> Sell a car</Link></Button>
        <Button asChild><Link href="/generic-cars/buy"><PackagePlus className="h-4 w-4 mr-1" /> Buy / receive a car</Link></Button>
      </>}>
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4 lg:grid-cols-7">
        <Kpi label="In stock" value={kpi.stock} />
        <Kpi label="On the lot" value={kpi.onLot} />
        <Kpi label="On the way / clearing" value={kpi.incoming} />
        <Kpi label="Reserved" value={kpi.reserved} />
        <Kpi label="Sold, DVLA pending" value={kpi.dvla} />
        <Kpi label={`Over ${slowDays} days in stock`} value={kpi.aged} warn={kpi.aged > 0} />
        <Kpi label="Owed by buyers" value={fmt(kpi.owed)} />
        {canSeeCost && <Kpi label="Stock at cost" value={fmt(kpi.stockValue)} />}
      </div>

      <Card>
        <CardContent className="p-3 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-8" placeholder="Chassis no., plate, make, model, buyer…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex rounded-md border bg-white p-0.5 text-sm">
            {(["stock", "sold", "all"] as View[]).map((v) => (
              <button key={v} onClick={() => setView(v)}
                className={`rounded px-3 py-1 ${view === v ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
                {v === "stock" ? "In stock" : v === "sold" ? "Sold / reserved" : "All"}
              </button>
            ))}
          </div>
          <div className="w-44">
            <Select value={stage} onValueChange={setStage}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Every stage</SelectItem>
                {STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="w-48">
            <Select value={cond} onValueChange={setCond}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Every condition</SelectItem>
                {CONDITIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : shown.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-slate-500">
          {cars.length === 0 ? <>No cars yet. <Link href="/generic-cars/buy" className="text-indigo-600 underline">Record the first car</Link>.</> : "No car matches."}
        </CardContent></Card>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2">Car</th>
                <th className="px-3 py-2">Chassis / plate</th>
                <th className="px-3 py-2">Condition</th>
                <th className="px-3 py-2">Stage</th>
                <th className="px-3 py-2 text-right">Days</th>
                <th className="px-3 py-2 text-right">Asking</th>
                {canSeeCost && <th className="px-3 py-2 text-right">Cost so far</th>}
                {canSeeCost && <th className="px-3 py-2 text-right">Margin</th>}
                <th className="px-3 py-2">Buyer / balance</th>
                <th className="px-3 py-2">DVLA</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const margin = c.landedCost != null ? (c.sale ? c.sale.saleTotal : c.askingPrice ?? 0) - c.landedCost : null
                return (
                  <tr key={c.genericCarVehicleId} className="border-t hover:bg-slate-50">
                    <td className="px-3 py-2">
                      <Link href={`/generic-cars/${c.genericCarVehicleId}`} className="font-medium text-indigo-700 hover:underline">{carTitle(c)}</Link>
                      <div className="text-xs text-slate-500">{c.stockNumber} · {labelOf(ACQUISITIONS, c.acquisition)}{c.exteriorColour ? ` · ${c.exteriorColour}` : ""}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{c.vin}<div className="text-slate-500">{c.plateNo ?? "No plate"}</div></td>
                    <td className="px-3 py-2">{labelOf(CONDITIONS, c.condition)}</td>
                    <td className="px-3 py-2"><StatusBadge status={c.status} /></td>
                    <td className={`px-3 py-2 text-right ${c.daysInStock > slowDays && IN_STOCK.includes(c.status) ? "text-rose-600 font-medium" : ""}`}>{c.daysInStock}</td>
                    <td className="px-3 py-2 text-right">{c.askingPrice != null ? fmt(c.askingPrice) : "—"}</td>
                    {canSeeCost && <td className="px-3 py-2 text-right">{fmt(c.landedCost ?? 0)}</td>}
                    {canSeeCost && <td className={`px-3 py-2 text-right ${margin != null && margin < 0 ? "text-rose-600" : "text-emerald-700"}`}>{margin != null ? fmt(margin) : "—"}</td>}
                    <td className="px-3 py-2">
                      {c.sale ? <>{c.sale.buyerName}<div className={`text-xs ${c.sale.balance > 0 ? "text-rose-600" : "text-slate-500"}`}>{c.sale.balance > 0 ? `Owes ${fmt(c.sale.balance)}` : "Paid"}</div></> : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="px-3 py-2 text-xs">{c.dvlaSteps ? `${c.dvlaDone}/${c.dvlaSteps}` : "—"}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </CarShell>
  )
}

function Kpi({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return (
    <div className="rounded-lg border bg-white px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`text-lg font-semibold ${warn ? "text-rose-600" : "text-slate-900"}`}>{value}</div>
    </div>
  )
}
