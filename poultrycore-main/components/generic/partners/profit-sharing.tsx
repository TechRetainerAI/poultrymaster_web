"use client"

// Profit Sharing dashboard (567/568). Shows the RESULTS of the profit
// agreements: what the business made, each partner's share, what was
// approved, paid and is still eligible. Every figure comes from the one
// server calculation (spgenericpartner_sharing); this page only adds up what
// it returns. The agreements themselves live on the Profit Agreements tab.

import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { AlertTriangle, ChevronDown, ChevronRight, Info, Loader2, Settings2 } from "lucide-react"
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useFmt, useFmtShort } from "@/lib/currency"
import { getPartnerSharing, type PartnerSharing, type PartnerSharingRow, type SharingAgreementUsed } from "@/lib/api/generic-partners"
import { AGREEMENT_SOURCE_LABEL, isProjectFilter, sharingAgreementSource } from "@/lib/generic/partner-agreements"
import { partnerColor } from "./overview"
import { Kpi } from "./shared"
import { sharingModeLabel } from "./sharing-mode"

const pctText = (v: number | null | undefined, vary: boolean) =>
  vary ? "Varies" : v == null ? "—" : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`

export function ProfitSharingTab({ scope, onOpenPartner }: { scope: string; onOpenPartner?: (id: number) => void }) {
  const fmt = useFmt()
  const fmtShort = useFmtShort()
  const [data, setData] = useState<PartnerSharing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<number>>(new Set())

  // 612: a response for a scope the user has already left never replaces the current one
  const latest = useRef(0)
  useEffect(() => {
    const ticket = ++latest.current
    setData(null); setError(null)
    getPartnerSharing({ project: scope })
      .then((d) => { if (ticket === latest.current) setData(d) })
      .catch((e) => { if (ticket === latest.current) setError(e?.message ?? String(e)) })
  }, [scope])

  const rows = data?.partners ?? []
  const formal = data?.mode === "FORMAL"
  const t = data?.totals
  const showApproved = !!t && (formal || t.approved !== 0)
  const vary = !!data?.percentagesVary

  // charts: same figures as the grid
  const byPartner = useMemo(() => rows.map((r) => ({
    name: r.name, estimated: r.estimated, approved: r.approved, distributed: r.distributed,
    undistributed: formal ? r.formalUndistributed : r.estimatedUndistributed,
  })), [rows, formal])
  const months = useMemo(() => {
    const m = new Map<string, Record<string, number | string>>()
    for (const x of data?.monthly ?? []) {
      const row = m.get(x.month) ?? { month: x.month }
      row[`p${x.partnerId}`] = x.estimated
      m.set(x.month, row)
    }
    return Array.from(m.values())
  }, [data])
  const projects = data?.byProjectNet ?? []

  if (error) return <Card><CardContent className="p-4 text-sm text-rose-700">{error}</CardContent></Card>
  if (!data || !t) return <div className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="outline" className={formal ? "border-indigo-300 bg-indigo-50 text-indigo-800" : "border-emerald-300 bg-emerald-50 text-emerald-800"}>
          {sharingModeLabel(data.mode)}
        </Badge>
        <span className="text-slate-500">
          {formal ? "Estimates are shown; only approved allocations can be distributed." : "Partners' shares follow the P&L; no allocation run is needed."}
        </span>
        {!data.modeConfirmed && <span className="text-xs text-amber-700">(not chosen yet — running as Automatic)</span>}
        <Button asChild variant="ghost" size="sm" className="ml-auto"><Link href="/generic-partners/setup"><Settings2 className="mr-1 h-4 w-4" />Change method</Link></Button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label={data.netResult >= 0 ? "Net profit" : "Net loss"} value={fmt(data.netResult)} tone={data.netResult >= 0 ? "good" : "bad"}
          hint="From the Profit & Loss for this scope. Owner money, loans and asset purchases are not profit." />
        <Kpi label="Partners' estimated share" value={fmt(t.estimated)} hint="The profit or loss shared by the agreements, live from the P&L." />
        {showApproved && <Kpi label="Approved allocations" value={fmt(t.approved)} hint="Profit formally attributed by approved allocation runs." />}
        {showApproved && <Kpi label="Unallocated" value={fmt(t.unallocated)} tone={t.unallocated < 0 ? "bad" : undefined}
          hint="Estimated share not yet approved (negative = an approved run is now overstated)." />}
        {t.retained !== 0 && <Kpi label="Retained" value={fmt(t.retained)} hint="Profit an approved run kept back in the business." />}
        <Kpi label="Distributed" value={fmt(t.distributed)} hint="Profit distributions and drawings actually paid." />
        <Kpi label="Still eligible to distribute" value={fmt(t.eligible)} tone="good"
          hint={formal ? "Approved profit not yet paid (less any overstatement)." : "Estimated profit not yet paid, less retained profit."} />
        {data.unassigned !== 0 && <Kpi label="Unassigned profit" value={fmt(data.unassigned)} tone="warn"
          hint="P&L result on days no approved agreement covers. Add an agreement to share it." />}
      </div>

      {t.drift !== 0 && (
        <div className="flex gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <div>
            Approved allocations differ from the current P&amp;L by <b>{fmt(t.drift)}</b>. The approved figures are kept; review the
            difference {formal
              ? <>on the <Link className="underline" href="/generic-partners?tab=allocations">Profit Allocations</Link> tab.</>
              : <>under the historical allocations on the <Link className="underline" href="/generic-partners?tab=history">History</Link> tab.</>}
            {formal && t.drift < 0 && " Until it is corrected, the overstated part cannot be distributed."}
          </div>
        </div>
      )}

      <ApplicableAgreement scope={scope} data={data} />
      {scope === "all" && projects.length > 0 && <ScopeBreakdown data={data} />}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Partners</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <Table className="text-sm">
            <TableHeader><TableRow>
              <TableHead className="w-6" /><TableHead>Partner</TableHead>
              <TableHead className="text-right">Profit %</TableHead><TableHead className="text-right">Loss %</TableHead>
              <TableHead className="text-right">Estimated share</TableHead>
              {showApproved && <TableHead className="text-right">Approved</TableHead>}
              {showApproved && <TableHead className="text-right">Unallocated</TableHead>}
              <TableHead className="text-right">Distributed</TableHead>
              <TableHead className="text-right">Undistributed</TableHead>
              <TableHead className="text-right">Eligible</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={10} className="py-6 text-center text-slate-500">No partners with profit in this scope.</TableCell></TableRow>}
              {rows.map((r, i) => <PartnerRow key={r.partnerId} r={r} i={i} vary={vary} showApproved={showApproved} formal={formal}
                open={open.has(r.partnerId)} onToggle={() => setOpen((s) => { const n = new Set(s); n.has(r.partnerId) ? n.delete(r.partnerId) : n.add(r.partnerId); return n })}
                onOpenPartner={onOpenPartner} />)}
            </TableBody>
            {rows.length > 0 && (
              <TableFooter><TableRow className="font-semibold">
                <TableCell /><TableCell>Total</TableCell><TableCell /><TableCell />
                <TableCell className="text-right tabular-nums">{fmt(t.estimated)}</TableCell>
                {showApproved && <TableCell className="text-right tabular-nums">{fmt(t.approved)}</TableCell>}
                {showApproved && <TableCell className="text-right tabular-nums">{fmt(t.unallocated)}</TableCell>}
                <TableCell className="text-right tabular-nums">{fmt(t.distributed)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(formal ? t.formalUndistributed : t.estimatedUndistributed)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(t.eligible)}</TableCell>
              </TableRow></TableFooter>
            )}
          </Table>
          {vary && (
            <div className="flex gap-2 border-t px-4 py-2 text-xs text-slate-600">
              <Info className="h-4 w-4 shrink-0 text-slate-400" />
              Percentages vary: {(data.agreements ?? []).map((a) => `${a.number} ${a.name} (${a.days} day${a.days === 1 ? "" : "s"})`).join(", ")}. Open a partner for the breakdown.
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Estimated, approved and distributed by partner">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={byPartner} barGap={2} margin={{ left: 8, right: 8 }}>
              <CartesianGrid vertical={false} stroke="#e5e7eb" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} tickLine={false} />
              <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v: number) => fmt(v)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="estimated" name="Estimated share" fill={partnerColor(0)} radius={[4, 4, 0, 0]} />
              {showApproved && <Bar dataKey="approved" name="Approved" fill={partnerColor(6)} radius={[4, 4, 0, 0]} />}
              <Bar dataKey="distributed" name="Distributed" fill={partnerColor(1)} radius={[4, 4, 0, 0]} />
              <Bar dataKey="undistributed" name="Undistributed" fill={partnerColor(2)} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        {projects.length > 1 ? (
          <ChartCard title="Profit or loss by project">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={projects} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#e5e7eb" />
                <XAxis dataKey="project" tick={{ fontSize: 11 }} tickLine={false} />
                <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => fmt(v)} />
                <Bar dataKey="result" name="Result" fill={partnerColor(0)} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        ) : months.length > 1 ? (
          <ChartCard title="Partners' estimated share by month">
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={months} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#e5e7eb" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} />
                <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => fmt(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {rows.map((r, i) => <Line key={r.partnerId} dataKey={`p${r.partnerId}`} name={r.name} stroke={partnerColor(i)} strokeWidth={2} dot={false} />)}
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        ) : null}
      </div>
      {projects.length > 1 && months.length > 1 && (
        <ChartCard title="Partners' estimated share by month">
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={months} margin={{ left: 8, right: 8 }}>
              <CartesianGrid vertical={false} stroke="#e5e7eb" />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} />
              <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v: number) => fmt(v)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {rows.map((r, i) => <Line key={r.partnerId} dataKey={`p${r.partnerId}`} name={r.name} stroke={partnerColor(i)} strokeWidth={2} dot={false} />)}
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
      )}

      <p className="text-xs text-slate-500">
        Sharing profit moves no money and creates no expense. Eligible profit is not cash: a payment still needs money in the chosen
        cash account. Agreements are on the <Link className="underline" href="/generic-partners?tab=agreements">Profit Agreements</Link> tab.
      </p>
    </div>
  )
}

function PartnerRow({ r, i, vary, showApproved, formal, open, onToggle, onOpenPartner }: {
  r: PartnerSharingRow; i: number; vary: boolean; showApproved: boolean; formal: boolean
  open: boolean; onToggle: () => void; onOpenPartner?: (id: number) => void
}) {
  const fmt = useFmt()
  const cols = 6 + (showApproved ? 2 : 0) + 2
  return (
    <Fragment>
      <TableRow>
        <TableCell>
          {r.byProject.length > 0 && (
            <button type="button" onClick={onToggle} title="Breakdown by project" className="text-slate-500">
              {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          )}
        </TableCell>
        <TableCell>
          <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: partnerColor(i) }} />
          {onOpenPartner ? <button type="button" className="font-medium text-slate-900 hover:underline" onClick={() => onOpenPartner(r.partnerId)}>{r.name}</button>
            : <span className="font-medium text-slate-900">{r.name}</span>}
          <span className="ml-1 text-xs text-slate-400">{r.partnerCode}</span>
        </TableCell>
        <TableCell className="text-right tabular-nums">{pctText(r.profitPct, vary)}</TableCell>
        <TableCell className="text-right tabular-nums">{pctText(r.lossPct, vary)}</TableCell>
        <TableCell className={`text-right tabular-nums ${r.estimated < 0 ? "text-rose-700" : ""}`}>{fmt(r.estimated)}</TableCell>
        {showApproved && <TableCell className="text-right tabular-nums">{fmt(r.approved)}</TableCell>}
        {showApproved && <TableCell className={`text-right tabular-nums ${r.unallocated < 0 ? "text-rose-700" : ""}`}>{fmt(r.unallocated)}</TableCell>}
        <TableCell className="text-right tabular-nums">{fmt(r.distributed)}</TableCell>
        <TableCell className="text-right tabular-nums">{fmt(formal ? r.formalUndistributed : r.estimatedUndistributed)}</TableCell>
        <TableCell className={`text-right font-semibold tabular-nums ${r.eligible < 0 ? "text-rose-700" : "text-emerald-700"}`}>{fmt(r.eligible)}</TableCell>
      </TableRow>
      {open && (
        <TableRow className="bg-slate-50">
          <TableCell />
          <TableCell colSpan={cols - 1} className="py-2">
            <div className="text-xs font-semibold text-slate-600 mb-1">{r.name} — estimated share by project</div>
            <div className="grid gap-1 text-xs sm:max-w-md">
              {r.byProject.map((p) => (
                <div key={p.projectId ?? 0} className="flex justify-between gap-3">
                  {p.projectId ? <Link className="text-blue-700 hover:underline" href={`/generic-projects/${p.projectId}`}>{p.project}</Link> : <span>{p.project}</span>}
                  <span className="tabular-nums">{fmt(p.estimated)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{fmt(r.estimated)}</span></div>
            </div>
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  )
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

// ------------------------------------------------------------ 612: which agreement was used

const ratioText = (a: SharingAgreementUsed) =>
  (a.lines ?? []).map((l) => `${l.partnerName}: ${pctText(l.profitPct, false)} profit share, ${pctText(l.lossPct, false)} loss share`).join(" · ")
const ratioShort = (a: SharingAgreementUsed) =>
  (a.lines ?? []).map((l) => `${l.partnerName} ${Number(l.profitPct ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}/${Number(l.lossPct ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`).join(" · ")
const periodText = (a: SharingAgreementUsed) =>
  a.effectiveFrom ? `effective ${a.effectiveFrom}${a.effectiveTo ? ` to ${a.effectiveTo}` : " (until replaced)"}` : ""

/** The agreement(s) the server calculation actually applied to this scope -- never chosen here. */
function ApplicableAgreement({ scope, data }: { scope: string; data: PartnerSharing }) {
  const fmt = useFmt()
  const used = data.agreements ?? []
  const source = sharingAgreementSource(scope, used)
  const scopeLabel = scope === "all" ? "All Projects — Entire Company" : scope === "general" ? "General Company Activities"
    : data.byProjectNet?.[0]?.project ?? "Selected project"
  const tone = source === "ProjectSpecific" ? "border-indigo-300 bg-indigo-50 text-indigo-800"
    : source === "None" ? "border-amber-300 bg-amber-50 text-amber-800"
    : source === "Multiple" ? "border-slate-300 bg-slate-50 text-slate-700" : "border-emerald-300 bg-emerald-50 text-emerald-800"
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex flex-wrap items-center gap-2">
          Applicable agreement <Badge variant="outline" className={tone}>{AGREEMENT_SOURCE_LABEL[source]}</Badge>
        </CardTitle>
        <p className="text-xs text-slate-500">Scope: {scopeLabel}. The figures on this tab were calculated with exactly these agreements.</p>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {used.length === 0 && (
          <p className="text-slate-600">
            {isProjectFilter(scope) ? "No applicable profit agreement exists for this project." : "No approved agreement covers this scope."}
            {" "}Its result is unassigned until one is approved on the <Link className="underline" href="/generic-partners?tab=agreements">Profit Agreements</Link> tab.
          </p>
        )}
        {used.length === 1 && (
          <div className="space-y-1">
            <p><b>{used[0].number} — {used[0].name}</b>{used[0].version ? ` · version ${used[0].version}` : ""}{periodText(used[0]) ? ` · ${periodText(used[0])}` : ""}</p>
            <p className="text-slate-600">{ratioText(used[0])}</p>
          </div>
        )}
        {used.length > 1 && (
          <>
            <p className="text-slate-600">
              {scope === "all"
                ? "Varies by project — each scope is shared by its own agreement, then the results are added up."
                : "Multiple agreements applied over time; each one covered its own days."}
            </p>
            <div className="overflow-x-auto">
              <Table className="text-sm">
                <TableHeader><TableRow><TableHead>Agreement</TableHead><TableHead>Applies to</TableHead><TableHead>Period</TableHead><TableHead>Ratios (profit/loss %)</TableHead><TableHead className="text-right">Days</TableHead><TableHead className="text-right">Result covered</TableHead></TableRow></TableHeader>
                <TableBody>{used.map((a) => (
                  <TableRow key={a.agreementId}>
                    <TableCell className="whitespace-nowrap">{a.number} — {a.name}{a.version ? ` (v${a.version})` : ""}</TableCell>
                    <TableCell>{a.scope === "Project" ? `Project-specific · ${a.projectLabel ?? ""}` : "Company"}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{a.effectiveFrom ?? "—"}{a.effectiveTo ? ` – ${a.effectiveTo}` : " →"}</TableCell>
                    <TableCell className="text-xs">{ratioShort(a)}</TableCell>
                    <TableCell className="text-right tabular-nums">{a.days}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(a.result)}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

/** All Projects: each scope's net P&L, its agreement and each partner's share -- the total is their sum, never re-shared. */
function ScopeBreakdown({ data }: { data: PartnerSharing }) {
  const fmt = useFmt()
  const scopes = useMemo(() => data.byProjectNet ?? [], [data])
  const partners = useMemo(() => {
    const m = new Map<number, string>()
    for (const s of scopes) for (const p of s.partners ?? []) m.set(p.partnerId, p.name)
    return Array.from(m, ([partnerId, name]) => ({ partnerId, name }))
  }, [scopes])
  const share = (s: (typeof scopes)[number], id: number) => s.partners?.find((p) => p.partnerId === id)?.estimated ?? 0
  const varies = new Set(scopes.flatMap((s) => (s.agreements ?? []).map((a) => a.agreementId))).size > 1
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">By scope</CardTitle>
        <p className="text-xs text-slate-500">Each project and General is shared by its own agreement. A partner&apos;s total is the sum of these columns — not a contractual percentage.</p>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <Table className="text-sm">
          <TableHeader><TableRow>
            <TableHead>Scope</TableHead><TableHead>Agreement</TableHead><TableHead>Ratios (profit/loss %)</TableHead><TableHead className="text-right">Net P&amp;L</TableHead>
            {partners.map((p) => <TableHead key={p.partnerId} className="text-right">{p.name}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>{scopes.map((s) => (
            <TableRow key={s.projectId ?? "general"}>
              <TableCell className="whitespace-nowrap">{s.project}</TableCell>
              <TableCell className="text-xs">
                {(s.agreements ?? []).length === 0 ? <span className="text-amber-700">None — unassigned</span>
                  : (s.agreements ?? []).map((a) => <div key={a.agreementId}>{a.number} {a.scope === "Project" ? "(project)" : s.projectId != null ? "(inherited)" : "(company)"}</div>)}
                {!!s.unassigned && (s.agreements ?? []).length > 0 && <div className="text-amber-700">{fmt(s.unassigned)} unassigned</div>}
              </TableCell>
              <TableCell className="text-xs">{(s.agreements ?? []).map((a) => <div key={a.agreementId}>{ratioShort(a)}</div>)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(s.result)}</TableCell>
              {partners.map((p) => <TableCell key={p.partnerId} className="text-right tabular-nums">{fmt(share(s, p.partnerId))}</TableCell>)}
            </TableRow>
          ))}</TableBody>
          <TableFooter><TableRow className="font-semibold">
            <TableCell>Entire company</TableCell>
            <TableCell className="text-xs font-normal">{varies ? "Varies by project" : ""}</TableCell><TableCell />
            <TableCell className="text-right tabular-nums">{fmt(scopes.reduce((t, s) => t + s.result, 0))}</TableCell>
            {partners.map((p) => <TableCell key={p.partnerId} className="text-right tabular-nums">{fmt(scopes.reduce((t, s) => t + share(s, p.partnerId), 0))}</TableCell>)}
          </TableRow></TableFooter>
        </Table>
      </CardContent>
    </Card>
  )
}
