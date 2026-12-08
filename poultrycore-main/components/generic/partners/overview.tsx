"use client"

// Partners & Capital — Overview tab: KPIs, the partner summary table and charts.
// Charts follow one rule set: each partner keeps one colour everywhere (fixed
// order by partner code), one axis per chart, tooltip on every mark, legend for
// two or more series. Capital, loans and profit are never drawn as one figure.

import { useMemo } from "react"
import Link from "next/link"
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts"
import { AlertTriangle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useFmt, useFmtShort } from "@/lib/currency"
import type { Dashboard, Partner } from "@/lib/api/generic-partners"
import { BALANCE_NOT_CASH, GLOSSARY } from "@/lib/generic/partner-math"
import { Hint, Kpi } from "./shared"
import { ScopeSummaryCard, useScopeSummary } from "./scope-summary"

/** Reference categorical palette (dataviz palette.md), fixed order — never cycled. */
const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]
const OTHER = "#9ca3af"
export const partnerColor = (index: number) => SERIES[index] ?? OTHER

const pct = (v?: number | null) => (v == null ? "—" : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`)

export function OverviewTab({ dash, partners, onOpenPartner, formal, onOpenScope }: { dash: Dashboard | null; partners: Partner[]; onOpenPartner: (id: number) => void; formal?: boolean; scope?: string; onOpenScope?: (scope: string) => void }) {
  const fmt = useFmt()
  const fmtShort = useFmtShort()
  const k = dash?.kpis

  // Colour follows the partner, by code order, whatever the filter shows.
  const order = useMemo(() => [...partners].sort((a, b) => a.partnerCode.localeCompare(b.partnerCode)).map((p) => p.name), [partners])
  const colorOf = (name: string) => partnerColor(order.indexOf(name) >= 8 ? 99 : order.indexOf(name))

  const rows = partners.filter((p) => p.status !== "Exited" || (p.balance ?? 0) !== 0)
  const tot = (f: (p: Partner) => number | undefined | null) => rows.reduce((s, p) => s + Number(f(p) ?? 0), 0)

  const lineData = (dash?.balancesOverTime ?? []).map((m) => ({ month: m.month, ...m.partners }))
  const linePartners = order.filter((n) => lineData.some((d: any) => Number(d[n] ?? 0) !== 0)).slice(0, 8)
  const byPartner = dash?.byPartner ?? []
  const totalCapital = byPartner.reduce((s, r) => s + Math.max(r.contributed - r.withdrawn, 0), 0)
  const concentration = byPartner
    .map((r) => ({ name: r.name, share: totalCapital > 0 ? Math.round((Math.max(r.contributed - r.withdrawn, 0) * 1000) / totalCapital) / 10 : 0 }))
    .filter((r) => r.share > 0).sort((a, b) => b.share - a.share)

  const cashShort = dash && dash.liquidity.cash < (k?.undistributedProfit ?? 0)
  // the company-wide P&L (all scopes), shared with the scope summary card below
  const summary = useScopeSummary(dash)
  const companyPnl = summary.data?.company.netPnl
  const undistributed = k?.undistributedProfit ?? 0

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2">
        <Kpi label="Active partners" value={String(k?.activePartners ?? 0)} />
        <Kpi label="Capital contributed" value={fmt(k?.capitalContributed ?? 0)} hint={GLOSSARY.capitalContributed} />
        <Kpi label="Capital withdrawn" value={fmt(k?.capitalWithdrawn ?? 0)} hint="Capital taken back out, including settlements to leaving partners." />
        <Kpi label="Net capital" value={fmt(k?.netCapital ?? 0)} hint={GLOSSARY.netCapital} />
        <Kpi label="Company net P&L" value={companyPnl == null ? (summary.loading ? "…" : "—") : fmt(companyPnl)}
          tone={companyPnl == null ? "muted" : companyPnl < 0 ? "bad" : "good"} hint="The authoritative Generic P&L for the company, all scopes together." />
        <Kpi label={formal ? "Profit allocated" : "Calculated profit share"} value={fmt(k?.profitAllocated ?? 0)} hint={formal ? GLOSSARY.profitAllocated : "Net profit share of every scope that made a profit, by its agreement. Calculated from the P&L; moves no money."} tone="good" />
        <Kpi label={formal ? "Losses allocated" : "Calculated loss share"} value={fmt(k?.lossAllocated ?? 0)} hint={formal ? GLOSSARY.lossAllocated : "Net loss share of every scope that made a loss. Calculated from the P&L; moves no money."} tone={(k?.lossAllocated ?? 0) > 0 ? "bad" : undefined} />
        <Kpi label="Profit distributed" value={fmt(k?.profitDistributed ?? 0)} hint={GLOSSARY.profitDistributed} />
        <Kpi label="Undistributed profit" value={fmt(undistributed)} hint={GLOSSARY.undistributedProfit}
          tone={undistributed > 0 ? "good" : undistributed < 0 ? "bad" : undefined} />
        <Kpi label="Partner account balances" value={fmt(k?.accountBalances ?? 0)} hint={GLOSSARY.balance} />
        <Kpi label="Loans owed to partners" value={fmt(k?.loansFromPartners ?? 0)} hint={GLOSSARY.loans} />
        <Kpi label="Loans owed by partners" value={fmt(k?.loansToPartners ?? 0)} hint={GLOSSARY.loans} />
        {formal && <Kpi label="Pending allocations" value={String(k?.pendingAllocations ?? 0)} sub={k?.pendingAllocations ? fmt(k.pendingAllocationAmount) : undefined} tone={k?.pendingAllocations ? "warn" : "muted"} hint="Calculated but not approved. They are not in any balance yet." />}
        <Kpi label="Approved, awaiting payment" value={fmt(k?.approvedUnpaid ?? 0)} hint={GLOSSARY.approvedUnpaid} tone={(k?.approvedUnpaid ?? 0) > 0 ? "warn" : "muted"} />
        <Kpi label="Retained profit" value={fmt(k?.retainedAvailable ?? 0)} hint={GLOSSARY.retained} />
        <Kpi label="Cash in all accounts" value={fmt(dash?.liquidity.cash ?? 0)} hint="Actual money in the company's cash accounts today — not the same as profit or partner balances." />
        {formal && <Kpi label="Allocations needing a correction" value={String(k?.driftCount ?? 0)} tone={k?.driftCount ? "warn" : "muted"} hint="Approved allocations whose figures changed afterwards (a corrected sale, a reversed expense...). See Profit Allocations." />}
      </div>

      <ScopeSummaryCard onOpenScope={onOpenScope} summary={summary} />

      {cashShort && (
        <div className="flex gap-2 rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          Undistributed profit ({fmt(k?.undistributedProfit ?? 0)}) is more than the cash the company holds ({fmt(dash?.liquidity.cash ?? 0)}).
          Profit can be tied up in stock and customer debts — check liquidity before distributing.
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-1">Partner financial summary <Hint text={BALANCE_NOT_CASH} /></CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Partner</TableHead>
                <TableHead className="text-right">Ownership</TableHead>
                <TableHead className="text-right">Profit share</TableHead>
                <TableHead className="text-right">Capital contributed</TableHead>
                <TableHead className="text-right">Allocated profit</TableHead>
                <TableHead className="text-right">Allocated losses</TableHead>
                <TableHead className="text-right">Withdrawals &amp; distributions</TableHead>
                <TableHead className="text-right">Account balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-slate-500 py-6">No partners yet. Register partners on the Partners tab, or run the setup wizard.</TableCell></TableRow>}
              {rows.map((p) => (
                <TableRow key={p.partnerId} className="cursor-pointer hover:bg-slate-50" onClick={() => onOpenPartner(p.partnerId)}>
                  <TableCell>
                    <span className="inline-block h-2.5 w-2.5 rounded-sm mr-2 align-middle" style={{ background: colorOf(p.name) }} />
                    <Link href={`/generic-partners/${p.partnerId}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                    <span className="ml-1 text-xs text-slate-500">{p.partnerCode}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{pct(p.ownershipPct)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(p.profitPct)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt((p.openingCapital ?? 0) + (p.contributed ?? 0))}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(p.profitAllocated ?? 0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(p.lossAllocated ?? 0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt((p.capitalWithdrawn ?? 0) + (p.distributed ?? 0) + (p.drawings ?? 0) + (p.settlements ?? 0))}</TableCell>
                  <TableCell className={`text-right tabular-nums font-medium ${(p.balance ?? 0) < 0 ? "text-rose-700" : ""}`}>{fmt(p.balance ?? 0)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            {rows.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(rows.some((p) => p.ownershipPct != null) ? tot((p) => p.ownershipPct) : null)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(rows.some((p) => p.profitPct != null) ? tot((p) => p.profitPct) : null)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(tot((p) => (p.openingCapital ?? 0) + (p.contributed ?? 0)))}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(tot((p) => p.profitAllocated))}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(tot((p) => p.lossAllocated))}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(tot((p) => (p.capitalWithdrawn ?? 0) + (p.distributed ?? 0) + (p.drawings ?? 0) + (p.settlements ?? 0)))}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(tot((p) => p.balance))}</TableCell>
                </TableRow>
              </TableFooter>
            )}
          </Table>
          <p className="mt-2 text-xs text-slate-500">{BALANCE_NOT_CASH}</p>
        </CardContent>
      </Card>

      {dash && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <ChartCard title="Capital and profit by partner" note="Contributed capital, allocated profit and money paid out. Capital is not profit.">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={byPartner} barGap={2} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#e5e7eb" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} tickLine={false} />
                <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => fmt(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="contributed" name="Capital contributed" fill={SERIES[0]} radius={[4, 4, 0, 0]} />
                <Bar dataKey="profit" name="Profit allocated" fill={SERIES[2]} radius={[4, 4, 0, 0]} />
                <Bar dataKey="distributed" name="Profit distributed" fill={SERIES[1]} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="Money in and out by month" note="Contributions in; withdrawals, settlements and distributions out. Allocations move no money and are not shown.">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={dash.flowsByMonth} barGap={2} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#e5e7eb" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} />
                <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => fmt(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="contributions" name="Contributions" fill={SERIES[0]} radius={[4, 4, 0, 0]} />
                <Bar dataKey="withdrawals" name="Capital withdrawn" fill={SERIES[1]} radius={[4, 4, 0, 0]} />
                <Bar dataKey="distributed" name="Profit distributed" fill={SERIES[2]} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="Partner account balances over time" note={`Month-end balances. ${order.length > 8 ? "First eight partners shown; see the table for all." : ""}`}>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={lineData} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#e5e7eb" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} />
                <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => fmt(v)} />
                {linePartners.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
                {linePartners.map((n) => <Line key={n} type="monotone" dataKey={n} stroke={colorOf(n)} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />)}
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="Funding concentration" note="Each partner's share of net capital in the current filter.">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={concentration} layout="vertical" margin={{ left: 8, right: 24 }}>
                <CartesianGrid horizontal={false} stroke="#e5e7eb" />
                <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={110} />
                <Tooltip formatter={(v: number) => `${v}%`} />
                <Bar dataKey="share" name="Share of capital" fill={SERIES[0]} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {dash.byProject.some((r) => r.projectId != null) && (
            <Card className="xl:col-span-2">
              <CardHeader className="pb-2"><CardTitle className="text-base">Investment and profit by project</CardTitle></CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow><TableHead>Project</TableHead><TableHead>Partner</TableHead><TableHead className="text-right">Capital contributed</TableHead><TableHead className="text-right">Profit / loss allocated</TableHead></TableRow></TableHeader>
                  <TableBody>{dash.byProject.map((r, i) => (
                    <TableRow key={i}><TableCell>{r.label}</TableCell><TableCell>{r.partnerName}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(r.contributed)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${r.profit < 0 ? "text-rose-700" : ""}`}>{fmt(r.profit)}</TableCell></TableRow>
                  ))}</TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

function ChartCard({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardTitle className="text-base">{title}</CardTitle>
        {note && <p className="text-xs text-slate-500">{note}</p>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}
