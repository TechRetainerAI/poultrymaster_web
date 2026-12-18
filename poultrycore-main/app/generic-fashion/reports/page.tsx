"use client"

// Fashion -> Reports (migration 693): for a period, orders taken and delivered, what was billed
// (fabric, sewing, trims), yards sold per fabric, the styles sewn, each tailor's finished
// pieces, orders past their pickup date, and who still owes. The money itself is in the
// normal Generic reports (Cash Flow, Profit & Loss), since every order is a Generic sale.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, F, FashionShell, StageBadge } from "@/components/generic/fashion/fashion-shell"
import { getFashionReports, type FashionReports } from "@/lib/api/generic-fashion"
import { addDays, qty, STAGES } from "@/lib/generic/fashion"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${tone ?? "text-slate-900"}`}>{value}</div>
    </div>
  )
}

export default function FashionReportsPage() {
  const { toast } = useToast()
  const today = companyToday()
  const [range, setRange] = useState({ from: addDays(today, -29), to: today })
  const [r, setR] = useState<FashionReports | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    setBusy(true)
    getFashionReports(range.from, range.to).then(setR)
      .catch((e) => toast({ title: "Could not load the report", description: e?.message, variant: "destructive" }))
      .finally(() => setBusy(false))
  }, [range, toast])
  useEffect(() => { load() }, [load])

  const s = r?.summary
  return (
    <FashionShell title="Fashion reports" subtitle="Orders, fabric and the workshop for a period. The money is also in Cash Flow and Profit & Loss.">
      <div className="flex flex-wrap items-end gap-3">
        <F label="From"><Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></F>
        <F label="To"><Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></F>
        {busy && <Loader2 className="mb-2 h-4 w-4 animate-spin text-slate-400" />}
      </div>

      {s && (<>
        <div className="grid gap-3 grid-cols-2 md:grid-cols-4 xl:grid-cols-6">
          <Stat label="Billed" value={fmtMoney(s.billed)} />
          <Stat label="Fabric sold" value={fmtMoney(s.fabricSales)} />
          <Stat label="Sewing" value={fmtMoney(s.sewing)} />
          <Stat label="Trims" value={fmtMoney(s.trims)} />
          <Stat label="Yards sold" value={qty(Number(s.yards))} />
          <Stat label="Still owed (all orders)" value={fmtMoney(s.owed)} tone={s.owed > 0 ? "text-amber-700" : undefined} />
          <Stat label="Orders taken" value={s.placed - s.fabricOnly} />
          <Stat label="Fabric-only sales" value={s.fabricOnly} />
          <Stat label="Delivered" value={s.delivered} />
          <Stat label="In the workshop" value={s.inProgress} />
          <Stat label="Past pickup date" value={s.overdue} tone={s.overdue > 0 ? "text-rose-600" : undefined} />
          <Stat label="Cancelled" value={s.cancelled} />
        </div>
        <p className="text-xs text-slate-400">Fabric, sewing and trims are before order discounts; Billed is the bills' total.</p>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Workshop now">
            <div className="flex flex-wrap gap-2">
              {STAGES.slice(0, 6).map((st) => <span key={st.value} className="inline-flex items-center gap-1"><StageBadge stage={st.value} /> <span className="text-sm tabular-nums">{r!.stages[st.value] ?? 0}</span></span>)}
            </div>
          </Card>
          <Card title="Tailors">
            <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Name</th><th className="text-right">Delivered</th><th className="text-right">Pieces sewn</th><th className="text-right">In work now</th></tr></thead>
              <tbody>{r!.tailors.map((x) => <tr key={x.staffId} className="border-t"><td className="py-1">{x.name}</td><td className="text-right">{x.delivered}</td><td className="text-right">{qty(Number(x.pieces))}</td><td className="text-right">{x.inProgress}</td></tr>)}
                {r!.tailors.length === 0 && <tr><td className="py-2 text-slate-400" colSpan={4}>No orders given to a tailor yet.</td></tr>}</tbody></table>
          </Card>
          <Card title="Yards sold per fabric">
            <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Fabric</th><th className="text-right">Yards</th><th className="text-right">Value</th><th className="text-right">Left</th></tr></thead>
              <tbody>{r!.fabrics.map((x) => <tr key={x.productId} className="border-t"><td className="py-1">{x.name}</td><td className="text-right tabular-nums">{qty(Number(x.yards))}</td><td className="text-right tabular-nums">{fmtMoney(x.value)}</td><td className="text-right tabular-nums">{qty(Number(x.inStock))}</td></tr>)}
                {r!.fabrics.length === 0 && <tr><td className="py-2 text-slate-400" colSpan={4}>No fabric sold in this period.</td></tr>}</tbody></table>
          </Card>
          <Card title="Styles sewn">
            <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Style / work</th><th className="text-right">Pieces</th><th className="text-right">Value</th></tr></thead>
              <tbody>{r!.styles.map((x) => <tr key={x.description} className="border-t"><td className="py-1">{x.description}</td><td className="text-right">{qty(Number(x.pieces))}</td><td className="text-right tabular-nums">{fmtMoney(x.value)}</td></tr>)}
                {r!.styles.length === 0 && <tr><td className="py-2 text-slate-400" colSpan={3}>No sewing billed in this period.</td></tr>}</tbody></table>
          </Card>
          <Card title="Past their pickup date">
            <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Order</th><th>Client</th><th>Stage</th><th>Pickup</th><th className="text-right">Owed</th></tr></thead>
              <tbody>{r!.overdue.map((x) => <tr key={x.orderId} className="border-t"><td className="py-1"><Link className="text-violet-700 hover:underline" href={`/generic-fashion/orders/${x.orderId}`}>{x.orderNumber}</Link></td><td>{x.customerName}<div className="text-xs text-slate-400">{x.customerPhone}</div></td><td><StageBadge stage={x.stage} /></td><td>{x.pickupDate ? fmtBusinessDate(x.pickupDate) : ""}</td><td className="text-right tabular-nums">{fmtMoney(x.balance)}</td></tr>)}
                {r!.overdue.length === 0 && <tr><td className="py-2 text-slate-400" colSpan={5}>Nothing late.</td></tr>}</tbody></table>
          </Card>
          <Card title="Who still owes">
            <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Order</th><th>Client</th><th>Stage</th><th className="text-right">Total</th><th className="text-right">Owed</th></tr></thead>
              <tbody>{r!.balances.map((x) => <tr key={x.orderId} className="border-t"><td className="py-1"><Link className="text-violet-700 hover:underline" href={`/generic-fashion/orders/${x.orderId}`}>{x.orderNumber}</Link></td><td>{x.customerName}<div className="text-xs text-slate-400">{x.customerPhone}</div></td><td><StageBadge stage={x.stage} /></td><td className="text-right tabular-nums">{fmtMoney(x.total)}</td><td className="text-right tabular-nums text-amber-700">{fmtMoney(x.balance)}</td></tr>)}
                {r!.balances.length === 0 && <tr><td className="py-2 text-slate-400" colSpan={5}>Nobody owes.</td></tr>}</tbody></table>
          </Card>
        </div>
      </>)}
    </FashionShell>
  )
}
