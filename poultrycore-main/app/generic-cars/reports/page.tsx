"use client"

// Car dealership -> Car reports (migration 553).
//   1. Cars sold in the period: price, cost, commission, owner payout, profit, days to sell.
//   2. Stock on hand by age (how long each car has been with us) and its cost.
//   3. Open deals: money still owed by buyers, overdue instalments, DVLA work not finished,
//      cars not yet handed over.
// Cost and profit show only for the owner / an admin.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { CarShell, StatusBadge } from "@/components/generic/cars/car-shell"
import { Section } from "@/components/generic/cars/vehicle-fields"
import { getCarReport, getCarSetup, type CarReport } from "@/lib/api/generic-cars"
import { ACQUISITIONS, CONDITIONS, carTitle, instalmentState, labelOf } from "@/lib/generic/cars"

import { companyMonthStart, companyToday } from "@/lib/regional/business-time"
const monthStart = () => { const d = new Date(); return companyMonthStart() }
const today = () => companyToday()

export default function CarReportsPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const [r, setR] = useState<CarReport | null>(null)
  const [canSeeCost, setCanSeeCost] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [s, rep] = await Promise.all([getCarSetup(), getCarReport(from, to)])
      setCanSeeCost(s.canSeeCost); setR(rep)
    } catch (e: any) { toast({ title: "Could not load the report", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [from, to, toast])
  useEffect(() => { load() }, [load])

  const sold = r?.sold ?? []
  const totals = useMemo(() => sold.reduce((a, c) => ({
    revenue: a.revenue + (c.sale?.saleTotal ?? 0),
    cost: a.cost + (c.landedCost ?? 0),
    commission: a.commission + (c.sale?.commissionAmount ?? 0),
    payout: a.payout + (c.sale?.consignPayout ?? 0),
    profit: a.profit + (c.sale?.profit ?? 0),
    days: a.days + c.daysInStock,
  }), { revenue: 0, cost: 0, commission: 0, payout: 0, profit: 0, days: 0 }), [sold])

  const ageing = useMemo(() => {
    const bands = [{ k: "0–30 days", min: 0, max: 30 }, { k: "31–60 days", min: 31, max: 60 }, { k: "61–90 days", min: 61, max: 90 }, { k: "Over 90 days", min: 91, max: 1e9 }]
    return bands.map((b) => {
      const cars = (r?.stock ?? []).filter((c) => c.daysInStock >= b.min && c.daysInStock <= b.max)
      return { ...b, count: cars.length, cost: cars.reduce((a, c) => a + (c.landedCost ?? 0), 0), asking: cars.reduce((a, c) => a + (c.askingPrice ?? 0), 0) }
    })
  }, [r])

  const open = useMemo(() => (r?.open ?? []).map((c) => {
    const s = c.sale!
    const plan = instalmentState(s.instalments, s.amountPaid, s.deposit + s.tradeInValue)
    return { c, s, overdue: plan.filter((p) => p.state === "Overdue").reduce((a, p) => a + p.amount - p.paid, 0) }
  }), [r])

  return (
    <CarShell title="Car reports" subtitle="Sales and profit per car, stock age, and what is still open"
      actions={<div className="flex items-center gap-2">
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <span className="text-slate-400">to</span>
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        <Button variant="outline" onClick={() => window.print()}>Print</Button>
      </div>}>
      {loading || !r ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div> : (<>
        <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
          <K k="Cars sold" v={String(sold.length)} />
          <K k="Sales" v={fmt(totals.revenue)} />
          {canSeeCost && <K k="Cost of cars sold" v={fmt(totals.cost)} />}
          {canSeeCost && <K k="Profit" v={fmt(totals.profit)} tone={totals.profit < 0 ? "text-rose-600" : "text-emerald-700"} />}
          <K k="Average days to sell" v={sold.length ? String(Math.round(totals.days / sold.length)) : "—"} />
          <K k="Cars in stock" v={String(r.stock.length)} />
        </div>

        <Section title={`Cars sold ${from} to ${to}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr>
                <th className="py-1">Date</th><th>Car</th><th>Condition</th><th>Buyer</th><th className="text-right">Sale total</th>
                {canSeeCost && <th className="text-right">Cost</th>}<th className="text-right">Commission</th><th className="text-right">Owner payout</th>
                {canSeeCost && <th className="text-right">Profit</th>}<th className="text-right">Days</th><th className="text-right">Still owed</th>
              </tr></thead>
              <tbody>
                {sold.length === 0 && <tr><td colSpan={11} className="py-4 text-center text-slate-400">No cars sold in this period.</td></tr>}
                {sold.map((c) => (
                  <tr key={c.genericCarVehicleId} className="border-t">
                    <td className="py-1">{c.sale?.saleDate}</td>
                    <td><Link className="text-indigo-700 hover:underline" href={`/generic-cars/${c.genericCarVehicleId}?tab=sale`}>{carTitle(c)}</Link><div className="text-xs text-slate-500">{c.stockNumber} · {labelOf(ACQUISITIONS, c.acquisition)}</div></td>
                    <td>{labelOf(CONDITIONS, c.condition)}</td>
                    <td>{c.sale?.buyerName}</td>
                    <td className="text-right">{fmt(c.sale?.saleTotal ?? 0)}</td>
                    {canSeeCost && <td className="text-right">{fmt(c.landedCost ?? 0)}</td>}
                    <td className="text-right">{c.sale?.commissionAmount ? fmt(c.sale.commissionAmount) : "—"}</td>
                    <td className="text-right">{c.sale?.consignPayout ? fmt(c.sale.consignPayout) : "—"}</td>
                    {canSeeCost && <td className={`text-right font-medium ${(c.sale?.profit ?? 0) < 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(c.sale?.profit ?? 0)}</td>}
                    <td className="text-right">{c.daysInStock}</td>
                    <td className="text-right">{c.sale && c.sale.balance > 0 ? fmt(c.sale.balance) : "—"}</td>
                  </tr>
                ))}
              </tbody>
              {sold.length > 0 && (
                <tfoot className="border-t font-semibold"><tr>
                  <td className="py-1" colSpan={4}>Total</td><td className="text-right">{fmt(totals.revenue)}</td>
                  {canSeeCost && <td className="text-right">{fmt(totals.cost)}</td>}<td className="text-right">{fmt(totals.commission)}</td><td className="text-right">{fmt(totals.payout)}</td>
                  {canSeeCost && <td className="text-right">{fmt(totals.profit)}</td>}<td /><td />
                </tr></tfoot>
              )}
            </table>
          </div>
          {canSeeCost && <p className="text-xs text-slate-400">Profit per car = sale total − everything the car cost us − agent commission − consignment payout. The Profit &amp; Loss page counts a car's cost in the month it was paid (cash basis), so the two differ by month.</p>}
        </Section>

        <Section title="Stock by age">
          <div className="grid gap-3 sm:grid-cols-4">
            {ageing.map((b) => (
              <div key={b.k} className={`rounded-lg border px-3 py-2 ${b.min > 90 && b.count ? "border-rose-300 bg-rose-50" : ""}`}>
                <div className="text-xs text-slate-500">{b.k}</div>
                <div className="text-lg font-semibold">{b.count} car{b.count === 1 ? "" : "s"}</div>
                <div className="text-xs text-slate-500">{canSeeCost ? `Cost ${fmt(b.cost)} · ` : ""}Asking {fmt(b.asking)}</div>
              </div>
            ))}
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Car</th><th>Stage</th><th className="text-right">Days</th>{canSeeCost && <th className="text-right">Cost</th>}<th className="text-right">Asking</th></tr></thead>
            <tbody>{[...r.stock].sort((a, b) => b.daysInStock - a.daysInStock).map((c) => (
              <tr key={c.genericCarVehicleId} className="border-t">
                <td className="py-1"><Link className="text-indigo-700 hover:underline" href={`/generic-cars/${c.genericCarVehicleId}`}>{carTitle(c)}</Link> <span className="text-xs text-slate-500">{c.stockNumber}</span></td>
                <td><StatusBadge status={c.status} /></td>
                <td className={`text-right ${c.daysInStock > 90 ? "text-rose-600 font-medium" : ""}`}>{c.daysInStock}</td>
                {canSeeCost && <td className="text-right">{fmt(c.landedCost ?? 0)}</td>}
                <td className="text-right">{c.askingPrice != null ? fmt(c.askingPrice) : "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        </Section>

        <Section title="Open deals" note="Sold or reserved cars with money owed, DVLA work left, or not yet handed over.">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Car</th><th>Buyer</th><th>Plan</th><th className="text-right">Balance</th><th className="text-right">Overdue</th><th>DVLA</th><th>Handed over</th></tr></thead>
            <tbody>
              {open.filter(({ c, s }) => s.balance > 0 || c.dvlaDone < c.dvlaSteps || !s.deliveredDate).map(({ c, s, overdue }) => (
                <tr key={c.genericCarVehicleId} className="border-t">
                  <td className="py-1"><Link className="text-indigo-700 hover:underline" href={`/generic-cars/${c.genericCarVehicleId}?tab=sale`}>{carTitle(c)}</Link></td>
                  <td>{s.buyerName}{s.buyerPhone ? <div className="text-xs text-slate-500">{s.buyerPhone}</div> : null}</td>
                  <td>{s.paymentPlan === "BankFinance" ? `Bank: ${s.bankName}${s.bankDisbursedOn ? " (paid)" : " (waiting)"}` : s.paymentPlan === "Instalment" ? `${s.instalments.length} instalments` : "Full"}</td>
                  <td className={`text-right ${s.balance > 0 ? "text-rose-600" : ""}`}>{s.balance > 0 ? fmt(s.balance) : "—"}</td>
                  <td className={`text-right ${overdue > 0 ? "text-rose-600 font-medium" : ""}`}>{overdue > 0 ? fmt(overdue) : "—"}</td>
                  <td>{c.dvlaDone}/{c.dvlaSteps}{s.registrationBy === "Buyer" ? " (buyer)" : ""}</td>
                  <td>{s.deliveredDate ?? "Not yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </>)}
    </CarShell>
  )
}

function K({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return <div className="rounded-lg border bg-white px-3 py-2"><div className="text-[11px] uppercase text-slate-500">{k}</div><div className={`text-lg font-semibold ${tone ?? ""}`}>{v}</div></div>
}
