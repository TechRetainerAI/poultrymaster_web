"use client"

// One partner's financial profile (Partners & Capital, 545-549).

import { PrintLogoHeader } from "@/components/company/company-logo"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { ArrowDownCircle, ArrowLeft, ArrowUpCircle, Banknote, FileText, Handshake, Landmark, Loader2, Settings2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  getPartner, getPartnerMovements, getPartnerSharing, getPartnerTransactions, listAgreements, listAllocations, listDistributions, listPartners,
  type Agreement, type Allocation, type Distribution, type LedgerRow, type Movement, type Partner, type PartnerMovement, type PartnerSharing,
} from "@/lib/api/generic-partners"
import { sharingModeLabel } from "@/components/generic/partners/sharing-mode"
import { RecoveryPanel } from "@/components/generic/partners/recovery"
import { BALANCE_NOT_CASH, GLOSSARY, KIND_LABELS } from "@/lib/generic/partner-math"
import { MovementDialog, PartnerStatusDialog } from "@/components/generic/partners/dialogs"
import { LoansTab, MovementsTab } from "@/components/generic/partners/tabs-money"
import { HistoryTab, StatementView } from "@/components/generic/partners/tabs-other"
import { ImpactDialog, Kpi, PartnerScopeFilter, StatusBadge, usePartnerAccess, usePartnershipsEnabled } from "@/components/generic/partners/shared"

const pct = (v?: number | null) => (v == null ? "—" : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 })}%`)

function PartnerProfile() {
  const { id } = useParams<{ id: string }>()
  const partnerId = Number(id)
  const router = useRouter()
  const params = useSearchParams()
  const logout = useLogout()
  const { toast } = useToast()
  const fmt = useFmt()
  const access = usePartnerAccess()
  const { enabled, projectsEnabled } = usePartnershipsEnabled()
  const [scope, setScope] = useState(params.get("project") ?? "all")
  const tab = params.get("tab") ?? "overview"
  const [p, setP] = useState<Partner | null>(null)
  const [all, setAll] = useState<Partner[]>([])
  const [ledger, setLedger] = useState<LedgerRow[]>([])
  const [moves, setMoves] = useState<Movement[]>([])
  const [allocs, setAllocs] = useState<Allocation[]>([])
  const [dists, setDists] = useState<Distribution[]>([])
  const [agreements, setAgreements] = useState<Agreement[]>([])
  const [record, setRecord] = useState<PartnerMovement | null>(null)
  const [status, setStatus] = useState(false)
  const [impact, setImpact] = useState<{ type: string; id: number } | null>(null)
  const [sharing, setSharing] = useState<PartnerSharing | null>(null)

  const load = useCallback(async () => {
    try {
      const [one, list, l, m, a, d, ag] = await Promise.all([
        getPartner(partnerId, scope), listPartners(scope),
        getPartnerTransactions({ project: scope, partnerId }).catch(() => []),
        getPartnerMovements({ project: scope }).catch(() => []),
        listAllocations(scope).catch(() => []), listDistributions(scope).catch(() => []), listAgreements().catch(() => []),
      ])
      setP(one); setAll(list.partners); setLedger(l); setMoves(m.filter((x) => x.partnerId === partnerId))
      setAllocs(a.filter((x) => x.partners.some((y) => y.partnerId === partnerId)))
      setDists(d.filter((x) => x.lines.some((y) => y.partnerId === partnerId)))
      setAgreements(ag.filter((x) => x.lines.some((y) => y.partnerId === partnerId)))
      getPartnerSharing({ project: scope }).then(setSharing).catch(() => setSharing(null))
    } catch (e: any) { toast({ title: "Could not load partner", description: e?.message ?? String(e), variant: "destructive" }) }
  }, [partnerId, scope]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])

  const setTab = (t: string) => { const q = new URLSearchParams(params.toString()); q.set("tab", t); router.replace(`/generic-partners/${partnerId}?${q}`) }
  // 586: capital and payouts come from posted transactions; the profit share is
  // the calculated NET share per scope (the ledger no longer lists daily shares).
  const byProject = useMemo(() => {
    const m = new Map<number, { projectId: number | null; label: string; contributed: number; share: number; out: number; eligible: number }>()
    const row = (id: number | null, label: string) => {
      const k = id ?? 0
      const e = m.get(k) ?? { projectId: id, label, contributed: 0, share: 0, out: 0, eligible: 0 }
      m.set(k, e); return e
    }
    for (const r of ledger.filter((x) => x.posted && x.account !== "Loan")) {
      const e = row(r.projectId ?? null, r.projectLabel)
      if (r.kind === "Contribution" || (r.kind === "Opening" && r.account === "Capital")) e.contributed += r.amount
      if (["CapitalWithdrawal", "ProfitDistribution", "Drawing", "Settlement"].includes(r.kind)) e.out -= r.amount
    }
    const sp = sharing?.partners.find((x) => x.partnerId === partnerId)
    for (const x of sp?.byProject ?? []) { const e = row(x.projectId ?? null, x.project); e.share += x.estimated; e.eligible += x.eligible }
    return [...m.values()].sort((a, b) => (a.projectId ?? 0) - (b.projectId ?? 0))
  }, [ledger, sharing, partnerId])

  if (!p) return <div className="p-6"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
  const can = enabled && p.status !== "Exited"
  const sh = sharing?.partners.find((x) => x.partnerId === partnerId)
  const formal = sharing?.mode === "FORMAL"
  const automatic = sharing?.mode === "AUTOMATIC"
  // 586: under Automatic sharing there is no allocation workflow, so its tab is
  // hidden; historical approved runs stay readable on History and the Statement.
  const tabs = [["overview", "Summary"], ["transactions", "Transactions"], ["capital", "Contributions"], ["withdrawals", "Withdrawals"],
    ["agreements", "Profit Agreements"], ["sharing", "Profit Sharing"], ...(automatic ? [] : [["allocations", "Profit Allocations"]]), ["distributions", "Distributions"],
    ...(projectsEnabled ? [["projects", "Projects"]] : []), ["loans", "Loans"], ["statements", "Statement"], ["history", "History"]] as [string, string][]
  const historicalAllocs = allocs.filter((a) => a.status === "Approved")
  const showApproved = formal || (sh?.approved ?? 0) !== 0

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
          <PrintLogoHeader />
          <Link href="/generic-partners" className="text-sm text-slate-600 hover:underline inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" />Partners &amp; Capital</Link>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold flex items-center gap-2"><Handshake className="h-6 w-6 text-emerald-600" />{p.name} <StatusBadge status={p.status} /></h1>
              <p className="text-sm text-slate-500">
                {p.partnerCode} · {p.kind}{p.role ? ` · ${p.role}` : ""} · joined {p.joinedDate?.slice(0, 10) ?? "—"}
                {" · "}ownership {pct(p.ownershipPct)} · profit share {pct(p.profitPct)} · loss share {pct(p.lossPct)}
                {p.exitDate ? ` · left ${p.exitDate}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {can && access.recordCapital && <Button onClick={() => setRecord("Contribution")}><ArrowDownCircle className="h-4 w-4 mr-1" />Record contribution</Button>}
              {enabled && access.recordCapital && <Button variant="outline" onClick={() => setRecord(p.status === "Exited" ? "Settlement" : "CapitalWithdrawal")}><ArrowUpCircle className="h-4 w-4 mr-1" />Record withdrawal</Button>}
              {can && access.recordCapital && <Button variant="outline" onClick={() => setRecord("ProfitDistribution")}><Banknote className="h-4 w-4 mr-1" />Distribute profit</Button>}
              {can && access.loans && <Button variant="outline" onClick={() => setTab("loans")}><Landmark className="h-4 w-4 mr-1" />Partner loan</Button>}
              <Button variant="outline" onClick={() => setTab("statements")}><FileText className="h-4 w-4 mr-1" />Statement</Button>
              {access.agreements && <Button variant="outline" asChild><Link href="/generic-partners?tab=agreements">Manage agreement</Link></Button>}
              {enabled && access.editPartners && <Button variant="outline" onClick={() => setStatus(true)}><Settings2 className="h-4 w-4 mr-1" />Status / exit</Button>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded border bg-white p-2">
            <PartnerScopeFilter value={scope} onChange={setScope} />
            {scope !== "all" && <span className="text-xs text-slate-500">Showing only the part of this partner's account that belongs to the chosen project.</span>}
          </div>

          {p.balancesHidden ? <p className="text-sm text-slate-500">You can see the partner but not their balances.</p> : (
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2">
              <Kpi label="Capital contributed" value={fmt((p.openingCapital ?? 0) + (p.contributed ?? 0))} hint={GLOSSARY.capitalContributed} />
              <Kpi label="Net capital" value={fmt(p.netCapital ?? 0)} hint={GLOSSARY.netCapital} />
              <Kpi label={formal ? "Profit share (approved + calculated)" : "Calculated profit share"} value={fmt(p.profitAllocated ?? 0)} tone="good" hint={formal ? GLOSSARY.profitAllocated : "Net profit share per scope (General and each project) where the scope made a profit. Calculated from the P&L; moves no money."} />
              <Kpi label={formal ? "Loss share (approved + calculated)" : "Calculated loss share"} value={fmt(p.lossAllocated ?? 0)} hint={formal ? GLOSSARY.lossAllocated : "Net loss share per scope where the scope made a loss. Calculated from the P&L; moves no money."} />
              <Kpi label="Capital withdrawn" value={fmt((p.capitalWithdrawn ?? 0) + (p.settlements ?? 0))} />
              <Kpi label="Profit distributed" value={fmt((p.distributed ?? 0) + (p.drawings ?? 0))} hint={GLOSSARY.profitDistributed} />
              <Kpi label="Undistributed profit" value={fmt(p.undistributedProfit ?? 0)} hint={GLOSSARY.undistributedProfit} />
              <Kpi label="Drawn ahead of profit" value={fmt(p.drawnAhead ?? 0)} tone={(p.drawnAhead ?? 0) > 0 ? "warn" : "muted"} hint={GLOSSARY.drawnAhead} />
              <Kpi label="Approved, awaiting payment" value={fmt(dists.filter((d) => d.status === "Approved" || d.status === "PartPaid").flatMap((d) => d.lines).filter((l) => l.partnerId === partnerId && l.status === "Pending").reduce((s, l) => s + l.amount, 0))} hint={GLOSSARY.approvedUnpaid} />
              <Kpi label="Account balance" value={fmt(p.balance ?? 0)} tone={(p.balance ?? 0) < 0 ? "bad" : undefined} hint={GLOSSARY.balance} />
              <Kpi label="Company owes partner (loans)" value={fmt(p.loanFromPartner ?? 0)} hint={GLOSSARY.loans} />
              <Kpi label="Partner owes company (loans)" value={fmt(p.loanToPartner ?? 0)} hint={GLOSSARY.loans} />
            </div>
          )}
          {!p.balancesHidden && sh && (
            <div className="rounded border bg-white p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-slate-800">Profit sharing</span>
                <span className="text-xs text-slate-500">{sharingModeLabel(sharing?.mode)}{sharing && !sharing.modeConfirmed ? " (not chosen yet)" : ""}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                <Kpi label="Estimated profit share" value={fmt(sh.estimated)} tone={sh.estimated < 0 ? "bad" : "good"} hint="Live from the P&L by the agreements; moves no money." />
                {showApproved && <Kpi label="Approved profit share" value={fmt(sh.approved)} hint="From approved profit allocations." />}
                <Kpi label="Undistributed (estimated)" value={fmt(sh.estimatedUndistributed)} />
                {showApproved && <Kpi label="Undistributed (approved)" value={fmt(sh.formalUndistributed)} />}
                <Kpi label="Eligible to distribute" value={fmt(sh.eligible)} tone={sh.eligible < 0 ? "bad" : "good"}
                  hint={formal ? "Approved profit not yet paid (less any overstatement). Not cash." : "Estimated profit not yet paid, less retained profit. Not cash."} />
                <Kpi label="Estimated financial interest" value={fmt((p.netCapital ?? 0) + sh.estimatedUndistributed)} hint="Net invested capital + estimated undistributed profit. Not market value, not cash." />
                {showApproved && <Kpi label="Formal financial interest" value={fmt((p.netCapital ?? 0) + sh.formalUndistributed)} hint="Net invested capital + approved undistributed profit." />}
              </div>
            </div>
          )}
          {p.agreedSettlement != null && <p className="text-sm">Agreed settlement {fmt(p.agreedSettlement)} · paid {fmt(p.settlements ?? 0)} · remaining {fmt(Math.max(p.agreedSettlement - (p.settlements ?? 0), 0))}</p>}
          <p className="text-xs text-slate-500">{BALANCE_NOT_CASH}</p>

          <Tabs value={tabs.some(([k]) => k === tab) ? tab : "overview"} onValueChange={setTab}>
            <TabsList className="flex h-auto flex-wrap justify-start">{tabs.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList>
            <TabsContent value="overview" className="space-y-4">
              {/* 580: this partner's position per scope (overdistribution, reserve, obligations) */}
              <RecoveryPanel scope={scope} partners={all} partnerId={partnerId} onChanged={load} title={`${p.name}: distribution position by scope`} />
              <Card><CardHeader className="pb-2"><CardTitle className="text-base">Latest activity</CardTitle></CardHeader>
                <CardContent><LedgerTable rows={ledger.slice(0, 12)} onImpact={setImpact} /></CardContent></Card>
            </TabsContent>
            <TabsContent value="transactions"><LedgerTable rows={ledger} onImpact={setImpact} /></TabsContent>
            <TabsContent value="capital"><MovementsTab rows={moves.filter((m) => m.entryType === "Contribution")} direction="in" onChanged={load} onRecord={() => setRecord("Contribution")} /></TabsContent>
            <TabsContent value="withdrawals"><MovementsTab rows={moves.filter((m) => m.entryType === "Draw")} direction="out" onChanged={load} onRecord={() => setRecord(p.status === "Exited" ? "Settlement" : "CapitalWithdrawal")} /></TabsContent>
            <TabsContent value="agreements"><AgreementsOfPartner agreements={agreements} partnerId={partnerId} /></TabsContent>
            <TabsContent value="sharing">
              {!sh ? <p className="text-sm text-slate-500">No profit has been shared to this partner in this scope.</p> : (
                <Card><CardHeader className="pb-2"><CardTitle className="text-base">Estimated profit share by project</CardTitle></CardHeader>
                  <CardContent><Table>
                    <TableHeader><TableRow><TableHead>Project / contract</TableHead><TableHead className="text-right">Estimated share</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {sh.byProject.map((x) => (
                        <TableRow key={x.projectId ?? 0}><TableCell>{x.projectId ? <Link className="text-blue-700 hover:underline" href={`/generic-projects/${x.projectId}`}>{x.project}</Link> : x.project}</TableCell>
                          <TableCell className="text-right tabular-nums">{fmt(x.estimated)}</TableCell></TableRow>
                      ))}
                      <TableRow className="font-semibold"><TableCell>Total</TableCell><TableCell className="text-right tabular-nums">{fmt(sh.estimated)}</TableCell></TableRow>
                    </TableBody>
                  </Table>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
                    {showApproved && <Kpi label="Approved" value={fmt(sh.approved)} />}
                    {showApproved && <Kpi label="Unallocated" value={fmt(sh.unallocated)} tone={sh.unallocated < 0 ? "bad" : undefined} />}
                    {sh.retained !== 0 && <Kpi label="Retained" value={fmt(sh.retained)} />}
                    <Kpi label="Distributed" value={fmt(sh.distributed)} />
                    {sh.committed !== 0 && <Kpi label="Approved, awaiting payment" value={fmt(sh.committed)} />}
                    {sh.drift !== 0 && <Kpi label="Approved vs current P&L" value={fmt(sh.drift)} tone="warn" />}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">A calculation from the P&amp;L, not a posted transaction. Full detail on the <Link className="underline" href="/generic-partners?tab=sharing">Profit Sharing</Link> tab.</p>
                  </CardContent></Card>
              )}
            </TabsContent>
            <TabsContent value="allocations">
              <Table>
                <TableHeader><TableRow><TableHead>Allocation</TableHead><TableHead>Scope</TableHead><TableHead>Period</TableHead><TableHead>Status</TableHead><TableHead className="text-right">This partner</TableHead></TableRow></TableHeader>
                <TableBody>{allocs.map((a) => (
                  <TableRow key={a.allocationId}><TableCell>{a.allocationNumber}</TableCell><TableCell>{a.scope === "Company" ? "Company" : a.projectLabel}</TableCell><TableCell>{a.from} – {a.to}</TableCell>
                    <TableCell><StatusBadge status={a.status} /></TableCell><TableCell className="text-right tabular-nums">{fmt(a.partners.find((x) => x.partnerId === partnerId)?.amount ?? 0)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </TabsContent>
            <TabsContent value="distributions">
              <Table>
                <TableHeader><TableRow><TableHead>Distribution</TableHead><TableHead>Pay date</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                <TableBody>{dists.map((d) => { const l = d.lines.find((x) => x.partnerId === partnerId)!; return (
                  <TableRow key={d.distributionId}><TableCell>{d.distributionNumber}</TableCell><TableCell>{d.payDate}</TableCell><TableCell><StatusBadge status={l.status} /></TableCell><TableCell className="text-right tabular-nums">{fmt(l.amount)}</TableCell></TableRow>
                ) })}</TableBody>
              </Table>
            </TabsContent>
            {projectsEnabled && <TabsContent value="projects">
              <Table>
                <TableHeader><TableRow><TableHead>Project</TableHead><TableHead className="text-right">Capital</TableHead><TableHead className="text-right">Net profit / loss share</TableHead><TableHead className="text-right">Paid out</TableHead><TableHead className="text-right">Remaining eligible</TableHead></TableRow></TableHeader>
                <TableBody>{byProject.map((r) => (
                  <TableRow key={r.projectId ?? 0}><TableCell>{r.projectId ? <Link className="text-blue-700 hover:underline" href={`/generic-projects/${r.projectId}`}>{r.label}</Link> : r.label}</TableCell><TableCell className="text-right tabular-nums">{fmt(r.contributed)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${r.share < 0 ? "text-rose-700" : ""}`}>{fmt(r.share)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(r.out)}</TableCell><TableCell className="text-right tabular-nums font-medium">{fmt(r.eligible)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </TabsContent>}
            <TabsContent value="loans"><LoansTab partners={all} partnerId={partnerId} onChanged={load} /></TabsContent>
            <TabsContent value="statements"><StatementView partners={all} partnerId={partnerId} scope={scope} /></TabsContent>
            <TabsContent value="history" className="space-y-4">
              {automatic && historicalAllocs.length > 0 && (
                <Card><CardHeader className="pb-2"><CardTitle className="text-base">Historical approved allocations</CardTitle>
                  <p className="text-xs text-slate-500">Approved while Formal profit allocation was on. Kept as they are (read only); they are part of this partner's posted transactions.</p></CardHeader>
                  <CardContent><Table>
                    <TableHeader><TableRow><TableHead>Allocation</TableHead><TableHead>Scope</TableHead><TableHead>Period</TableHead><TableHead className="text-right">This partner</TableHead></TableRow></TableHeader>
                    <TableBody>{historicalAllocs.map((a) => (
                      <TableRow key={a.allocationId}><TableCell>{a.allocationNumber}</TableCell><TableCell>{a.scope === "Company" ? "Company" : a.projectLabel}</TableCell><TableCell>{a.from} – {a.to}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(a.partners.find((x) => x.partnerId === partnerId)?.amount ?? 0)}</TableCell></TableRow>
                    ))}</TableBody>
                  </Table></CardContent></Card>
              )}
              <HistoryTab partnerId={partnerId} />
            </TabsContent>
          </Tabs>
        </main>
      </div>
      <MovementDialog open={!!record} onOpenChange={(o) => !o && setRecord(null)} partners={all} partnerId={partnerId} movement={record ?? undefined}
        projectId={/^\d+$/.test(scope) ? Number(scope) : null} onSaved={load} />
      <PartnerStatusDialog open={status} onOpenChange={setStatus} partner={p} onSaved={load} />
      <ImpactDialog source={impact} onOpenChange={(o) => !o && setImpact(null)} />
    </div>
  )
}

/** The agreements this partner is in, with their shares (moved from History). */
function AgreementsOfPartner({ agreements, partnerId }: { agreements: Agreement[]; partnerId: number }) {
  if (agreements.length === 0) return <p className="text-sm text-slate-500">This partner is not in any agreement yet.</p>
  return (
              <Card className="mb-3"><CardHeader className="pb-2"><CardTitle className="text-base">Agreements this partner is in</CardTitle></CardHeader>
                <CardContent><Table>
                  <TableHeader><TableRow><TableHead>Agreement</TableHead><TableHead>Scope</TableHead><TableHead>Effective</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Ownership</TableHead><TableHead className="text-right">Profit / loss</TableHead></TableRow></TableHeader>
                  <TableBody>{agreements.map((a) => { const l = a.lines.find((x) => x.partnerId === partnerId)!; return (
                    <TableRow key={a.agreementId}><TableCell>{a.agreementNumber} {a.name}</TableCell><TableCell>{a.scope === "Company" ? "Company" : a.projectLabel}</TableCell>
                      <TableCell>{a.effectiveFrom} – {a.effectiveTo ?? "…"}</TableCell><TableCell><StatusBadge status={a.status} /></TableCell>
                      <TableCell className="text-right tabular-nums">{pct(l.ownershipPct)}</TableCell><TableCell className="text-right tabular-nums">{pct(l.profitPct)} / {pct(l.lossPct)}</TableCell></TableRow>
                  ) })}</TableBody>
                </Table></CardContent></Card>
  )
}

function LedgerTable({ rows, onImpact }: { rows: LedgerRow[]; onImpact: (s: { type: string; id: number }) => void }) {
  const fmt = useFmt()
  return (
    <div className="rounded border bg-white overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Description</TableHead><TableHead>Project</TableHead><TableHead>Account</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-slate-500 py-6">Nothing yet.</TableCell></TableRow>}
          {rows.map((r, i) => (
            <TableRow key={i} className={r.posted ? "" : "text-slate-400"}>
              <TableCell className="whitespace-nowrap">{r.date}</TableCell><TableCell>{KIND_LABELS[r.kind] ?? r.kind}</TableCell><TableCell>{r.description}</TableCell>
              <TableCell className="text-xs">{r.projectLabel}</TableCell><TableCell className="text-xs">{r.account === "Current" ? "Profit" : r.account}</TableCell>
              <TableCell><button className="text-xs text-sky-700 hover:underline" onClick={() => onImpact({ type: r.sourceType, id: r.sourceId })}>{r.reference}</button></TableCell>
              <TableCell className={`text-right tabular-nums ${r.amount < 0 ? "text-rose-700" : ""}`}>{fmt(r.amount)}</TableCell>
              <TableCell>{r.posted ? <StatusBadge status={r.status ?? "Posted"} /> : <StatusBadge status="Pending" />}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export default function Page() {
  return <Suspense fallback={null}><PartnerProfile /></Suspense>
}
