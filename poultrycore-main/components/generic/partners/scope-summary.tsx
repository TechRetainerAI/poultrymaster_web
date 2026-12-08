"use client"

// 586: company profitability vs distribution eligibility, one row per scope
// (General and each project). Every figure comes from
// spgenericpartner_scopesummary; nothing here recalculates.

import { useEffect, useState } from "react"
import Link from "next/link"
import { Layers, Loader2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useFmt } from "@/lib/currency"
import { getScopeSummary, type ScopeSummary } from "@/lib/api/generic-partners"
import { RESTRICTION_TEXT } from "./recovery"
import { Hint, Kpi, usePartnerAccess } from "./shared"

/** The company-wide scope summary, loaded once and shared (Overview scorecards + this card). */
export function useScopeSummary(refreshKey?: unknown, enabled = true) {
  const [data, setData] = useState<ScopeSummary | null>(null)
  const [loading, setLoading] = useState(enabled)
  useEffect(() => {
    if (!enabled) return
    setLoading(true)
    getScopeSummary().then(setData).catch(() => setData(null)).finally(() => setLoading(false))
  }, [refreshKey, enabled])
  return { data, loading }
}

export function ScopeSummaryCard({ onOpenScope, refreshKey, summary }: {
  onOpenScope?: (scope: string) => void; refreshKey?: unknown
  /** already loaded by the page; when given, the card does not fetch again */
  summary?: { data: ScopeSummary | null; loading: boolean }
}) {
  const fmt = useFmt()
  const access = usePartnerAccess()
  const own = useScopeSummary(refreshKey, !summary)
  const { data, loading } = summary ?? own
  if (!access.viewBalances) return null
  if (!data) return loading ? <div className="p-3 text-sm text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading scope summary…</div> : null
  const c = data.company
  const consolidated = data.basis === "CONSOLIDATED"
  const formal = data.mode === "FORMAL"
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex flex-wrap items-center gap-2">
          <Layers className="h-4 w-4 text-sky-600" />Profitability and distribution eligibility by scope
          <span className="ml-auto text-xs font-normal text-slate-500">
            {formal ? "Formal profit allocation" : "Automatic profit sharing"} · {consolidated ? "Consolidated" : "Independent"} distribution basis
          </span>
        </CardTitle>
        <p className="text-xs text-slate-500">
          The company P&amp;L and what partners may receive are different figures. Each scope (General activities and each project) is netted on its own and shared by its own agreement.
          {consolidated
            ? " Under the Consolidated basis the company as a whole must have distributable profit: one shared capacity limits every partner together."
            : " Under the Independent basis a loss on one scope does not stop profit earned on another."}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Company net P&L" value={fmt(c.netPnl)} tone={c.netPnl < 0 ? "bad" : "good"} hint="The authoritative Generic P&L for the company, all scopes together." />
          <Kpi label="Profitable / loss scopes" value={`${c.profitableScopes} / ${c.lossScopes}`} />
          <Kpi label={formal ? "Partner shares (calculated)" : "Calculated partner shares"} value={fmt(c.partnerShares)} hint="Sum of each scope's net share by its agreement. Calculated, not posted." />
          <Kpi label="Distributed (net of repayments)" value={fmt(c.distributed)} />
          <Kpi label="Eligible (Independent)" value={fmt(c.eligibleIndependent)} tone={!consolidated ? "good" : "muted"} hint="Sum of each scope's own eligibility." />
          <Kpi label="Eligible (Consolidated)" value={fmt(c.eligibleConsolidated)} tone={consolidated ? "good" : "muted"} hint="Limited by the one company-wide capacity, shared by all partners." />
        </div>
        {consolidated && c.restricted && (
          <p className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
            Profitable scopes exist, but the company as a whole can distribute only {fmt(c.companyCapacity)} more, shared by all partners (Consolidated basis).
          </p>
        )}
        {Math.abs(c.reconciliationDifference) > 0.005 && (
          <p className="rounded border border-rose-300 bg-rose-50 p-2 text-sm text-rose-900">
            The scopes add up to {fmt(c.netPnl)} but the company P&amp;L shows {fmt(c.authoritativePnl)} (difference {fmt(c.reconciliationDifference)}). Report this; distribution figures may be incomplete.
          </p>
        )}
        <div className="overflow-x-auto rounded border bg-white">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Scope</TableHead><TableHead className="text-right">Net P&amp;L</TableHead>
              <TableHead className="text-right">Partner shares</TableHead>
              {formal && <TableHead className="text-right">Approved</TableHead>}
              <TableHead className="text-right">Retained</TableHead><TableHead className="text-right">Distributed</TableHead>
              <TableHead className="text-right">Committed</TableHead><TableHead className="text-right">Reserve / obligations</TableHead>
              <TableHead className="text-right">Eligible<Hint text={consolidated ? "This scope's own eligibility. The final amount is also limited by the company-wide capacity." : "This scope's own eligibility."} /></TableHead>
              <TableHead>Note</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {data.scopes.map((s) => (
                <TableRow key={s.projectId ?? 0}>
                  <TableCell>
                    {onOpenScope ? <button className="text-sky-700 hover:underline text-left" onClick={() => onOpenScope(s.projectId ? String(s.projectId) : "general")}>{s.label}</button> : s.label}
                    {s.projectId && <Link className="ml-2 text-[11px] text-slate-500 hover:underline" href={`/generic-projects/${s.projectId}`}>project</Link>}
                  </TableCell>
                  <TableCell className={`text-right tabular-nums ${s.netPnl < 0 ? "text-rose-700" : ""}`}>{fmt(s.netPnl)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${s.partnerShares < 0 ? "text-rose-700" : ""}`}>{fmt(s.partnerShares)}</TableCell>
                  {formal && <TableCell className="text-right tabular-nums">{fmt(s.approved)}</TableCell>}
                  <TableCell className="text-right tabular-nums">{fmt(s.retained)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(s.distributed)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(s.committed)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(s.reserve + s.obligations)}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{fmt(s.eligible)}</TableCell>
                  <TableCell className="text-[11px] text-amber-700 max-w-56">
                    {s.unassigned !== 0 && <div>Includes {fmt(s.unassigned)} not covered by an agreement</div>}
                    {s.restrictions.map((r) => <div key={r}>{RESTRICTION_TEXT[r] ?? r}</div>)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="font-semibold">
                <TableCell>Company</TableCell>
                <TableCell className={`text-right tabular-nums ${c.netPnl < 0 ? "text-rose-700" : ""}`}>{fmt(c.netPnl)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(c.partnerShares)}</TableCell>
                {formal && <TableCell className="text-right tabular-nums">{fmt(c.approved)}</TableCell>}
                <TableCell className="text-right tabular-nums">{fmt(c.retained)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(c.distributed)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(c.committed)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(c.reserve + c.obligations)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(c.eligible)}</TableCell>
                <TableCell className="text-[11px] text-slate-500">{consolidated ? `Company capacity ${fmt(c.companyCapacity)} (shared)` : "Sum of scopes"}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}
