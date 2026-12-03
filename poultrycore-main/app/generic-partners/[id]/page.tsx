"use client"

// One partner's financial profile (Partners & Capital, 545-549).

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
  getPartner, getPartnerMovements, getPartnerTransactions, listAgreements, listAllocations, listDistributions, listPartners,
  type Agreement, type Allocation, type Distribution, type LedgerRow, type Movement, type Partner, type PartnerMovement,
} from "@/lib/api/generic-partners"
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
    } catch (e: any) { toast({ title: "Could not load partner", description: e?.message ?? String(e), variant: "destructive" }) }
  }, [partnerId, scope]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])

  const setTab = (t: string) => { const q = new URLSearchParams(params.toString()); q.set("tab", t); router.replace(`/generic-partners/${partnerId}?${q}`) }
  const byProject = useMemo(() => {
    const m = new Map<string, { label: string; contributed: number; profit: number; out: number; balance: number }>()
    for (const r of ledger.filter((x) => x.posted && x.account !== "Loan")) {
      const k = r.projectLabel
      const e = m.get(k) ?? { label: k, contributed: 0, profit: 0, out: 0, balance: 0 }
      if (r.kind === "Contribution" || (r.kind === "Opening" && r.account === "Capital")) e.contributed += r.amount
      if (r.kind === "ProfitAllocation" || r.kind === "LossAllocation") e.profit += r.amount
      if (["CapitalWithdrawal", "ProfitDistribution", "Drawing", "Settlement"].includes(r.kind)) e.out -= r.amount
      e.balance += r.amount
      m.set(k, e)
    }
    return [...m.values()]
  }, [ledger])

  if (!p) return <div className="p-6"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
  const can = enabled && p.status !== "Exited"
  const tabs = [["overview", "Overview"], ["transactions", "Transactions"], ["capital", "Capital"], ["allocations", "Profit Allocations"], ["distributions", "Distributions"],
    ...(projectsEnabled ? [["projects", "Projects"]] : []), ["loans", "Loans"], ["statements", "Statements"], ["history", "Agreements & History"]] as [string, string][]

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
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
              {access.agreements && <Button variant="outline" asChild><Link href="/generic-partners?tab=sharing">Manage agreement</Link></Button>}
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
              <Kpi label="Allocated profit" value={fmt(p.profitAllocated ?? 0)} tone="good" hint={GLOSSARY.profitAllocated} />
              <Kpi label="Allocated losses" value={fmt(p.lossAllocated ?? 0)} hint={GLOSSARY.lossAllocated} />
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
          {p.agreedSettlement != null && <p className="text-sm">Agreed settlement {fmt(p.agreedSettlement)} · paid {fmt(p.settlements ?? 0)} · remaining {fmt(Math.max(p.agreedSettlement - (p.settlements ?? 0), 0))}</p>}
          <p className="text-xs text-slate-500">{BALANCE_NOT_CASH}</p>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="flex h-auto flex-wrap justify-start">{tabs.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList>
            <TabsContent value="overview">
              <Card><CardHeader className="pb-2"><CardTitle className="text-base">Latest activity</CardTitle></CardHeader>
                <CardContent><LedgerTable rows={ledger.slice(0, 12)} onImpact={setImpact} /></CardContent></Card>
            </TabsContent>
            <TabsContent value="transactions"><LedgerTable rows={ledger} onImpact={setImpact} /></TabsContent>
            <TabsContent value="capital"><MovementsTab rows={moves} direction="in" onChanged={load} onRecord={() => setRecord("Contribution")} /></TabsContent>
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
                <TableHeader><TableRow><TableHead>Project</TableHead><TableHead className="text-right">Capital</TableHead><TableHead className="text-right">Profit / loss</TableHead><TableHead className="text-right">Paid out</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
                <TableBody>{byProject.map((r) => (
                  <TableRow key={r.label}><TableCell>{r.label}</TableCell><TableCell className="text-right tabular-nums">{fmt(r.contributed)}</TableCell><TableCell className="text-right tabular-nums">{fmt(r.profit)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(r.out)}</TableCell><TableCell className="text-right tabular-nums font-medium">{fmt(r.balance)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </TabsContent>}
            <TabsContent value="loans"><LoansTab partners={all} partnerId={partnerId} onChanged={load} /></TabsContent>
            <TabsContent value="statements"><StatementView partners={all} partnerId={partnerId} scope={scope} /></TabsContent>
            <TabsContent value="history">
              <Card className="mb-3"><CardHeader className="pb-2"><CardTitle className="text-base">Agreements this partner is in</CardTitle></CardHeader>
                <CardContent><Table>
                  <TableHeader><TableRow><TableHead>Agreement</TableHead><TableHead>Scope</TableHead><TableHead>Effective</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Ownership</TableHead><TableHead className="text-right">Profit / loss</TableHead></TableRow></TableHeader>
                  <TableBody>{agreements.map((a) => { const l = a.lines.find((x) => x.partnerId === partnerId)!; return (
                    <TableRow key={a.agreementId}><TableCell>{a.agreementNumber} {a.name}</TableCell><TableCell>{a.scope === "Company" ? "Company" : a.projectLabel}</TableCell>
                      <TableCell>{a.effectiveFrom} – {a.effectiveTo ?? "…"}</TableCell><TableCell><StatusBadge status={a.status} /></TableCell>
                      <TableCell className="text-right tabular-nums">{pct(l.ownershipPct)}</TableCell><TableCell className="text-right tabular-nums">{pct(l.profitPct)} / {pct(l.lossPct)}</TableCell></TableRow>
                  ) })}</TableBody>
                </Table></CardContent></Card>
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
