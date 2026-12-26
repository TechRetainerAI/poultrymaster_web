"use client"

// Partners & Capital (Generic, migrations 545-549).
//
// Who the partners are, what each has put in and taken out, how profit is
// shared, and each partner's account — all derived from the one set of books:
// partner money is Owner Money, profit comes from the existing P&L, and an
// allocation moves no cash. Switching the module off keeps every record
// readable here; only new activity stops.

import { PrintLogoHeader } from "@/components/company/company-logo"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowDownCircle, ArrowUpCircle, BookOpen, Calculator, FileText, Handshake, HandCoins, History, Landmark, LayoutDashboard, Link2, Loader2,
  PieChart, Scale, Settings2, Share2, Users, Wallet, Wand2, Briefcase, type LucideIcon,
} from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getPartnerDashboard, getPartnerMovements, getSharingMode, listPartners,
  type Dashboard, type Movement, type Partner, type PartnerMovement,
} from "@/lib/api/generic-partners"
import { MovementDialog } from "@/components/generic/partners/dialogs"
import { OverviewTab } from "@/components/generic/partners/overview"
import { AllocationsTab, DistributionsTab, HistoricalAllocations, LoansTab, MovementsTab } from "@/components/generic/partners/tabs-money"
import { AgreementsTab, HistoryTab, PartnersTab, ProjectParticipationTab, StatementView } from "@/components/generic/partners/tabs-other"
import { ProfitSharingTab } from "@/components/generic/partners/profit-sharing"
import { ContributionSummaryDialog, RecoveryPanel } from "@/components/generic/partners/recovery"
import { PartnerAccountsTab } from "@/components/generic/partners/partner-accounts"
import { PartnerScopeFilter, usePartnerAccess, usePartnershipsEnabled, yearStartIso, todayIso } from "@/components/generic/partners/shared"

// The same pill tabs as Projects & Contracts (app/generic-projects/[id]).
const TABS: readonly (readonly [string, string, LucideIcon])[] = [
  ["overview", "Overview", LayoutDashboard], ["partners", "Partners", Users], ["accounts", "Partner Accounts", Wallet],
  ["contributions", "Contributions", ArrowDownCircle], ["withdrawals", "Withdrawals", ArrowUpCircle],
  ["agreements", "Profit Agreements", Scale], ["sharing", "Profit Sharing", Share2], ["allocations", "Profit Allocations", Calculator],
  ["distributions", "Distributions", HandCoins], ["projects", "Project Participation", Briefcase], ["loans", "Partner Loans", Landmark],
  ["statements", "Statements", FileText], ["history", "History", History],
]

function PartnersPage() {
  const router = useRouter()
  const params = useSearchParams()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const access = usePartnerAccess()
  const { enabled, projectsEnabled, loading: modLoading } = usePartnershipsEnabled()

  const tab = params.get("tab") ?? "overview"
  const [scope, setScope] = useState(params.get("project") ?? "all")
  const [from, setFrom] = useState(yearStartIso())
  const [to, setTo] = useState(todayIso())
  const [partners, setPartners] = useState<Partner[]>([])
  const [dash, setDash] = useState<Dashboard | null>(null)
  const [moves, setMoves] = useState<Movement[]>([])
  const [loading, setLoading] = useState(true)
  const [record, setRecord] = useState<PartnerMovement | null>(null)
  const [registerNow, setRegisterNow] = useState(false)
  const [summary, setSummary] = useState(false)
  // 580/586: under Automatic sharing there are no allocation runs to manage, so
  // the Profit Allocations tab is hidden completely -- also for a direct
  // ?tab=allocations link (it opens Overview). Historical approved runs stay
  // readable on History and in partner statements.
  const [formal, setFormal] = useState<boolean | null>(null)
  useEffect(() => { getSharingMode().then((m) => setFormal(m.mode === "FORMAL")).catch(() => setFormal(null)) }, [])

  // Phase 5: sidebar shortcuts open the existing dialogs (?action=...), then
  // drop the action from the address so a refresh does not reopen them.
  useEffect(() => {
    const action = params.get("action")
    if (!action || !enabled) return
    if (action === "contribution") setRecord("Contribution")
    else if (action === "withdrawal") setRecord("CapitalWithdrawal")
    else if (action === "register") setRegisterNow(true)
    const q = new URLSearchParams(params.toString()); q.delete("action")
    router.replace(`/generic-partners${q.toString() ? `?${q}` : ""}`)
  }, [params, enabled]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard") }, [activeFarmType, router])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [list, d, m] = await Promise.all([
        listPartners(scope),
        access.viewBalances ? getPartnerDashboard({ project: scope, from, to }).catch(() => null) : Promise.resolve(null),
        getPartnerMovements({ project: scope, from, to }).catch(() => []),
      ])
      setPartners(list.partners); setDash(d); setMoves(m)
    } catch (e: any) {
      toast({ title: "Could not load partners", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setLoading(false) }
  }, [scope, from, to, access.viewBalances]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])

  const setTab = (t: string) => {
    const q = new URLSearchParams(params.toString()); q.set("tab", t); router.replace(`/generic-partners?${q}`)
  }
  const inMoves = useMemo(() => moves.filter((m) => m.movement === "Contribution"), [moves])
  const outMoves = useMemo(() => moves.filter((m) => ["CapitalWithdrawal", "ProfitDistribution", "Drawing", "Settlement"].includes(m.movement)), [moves])
  const tabs = TABS.filter(([k]) => (k !== "projects" || projectsEnabled) && (k !== "allocations" || formal === true))
  const readOnly = !enabled

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
          <PrintLogoHeader />
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Handshake className="h-6 w-6 text-emerald-600" />Partners &amp; Capital</h1>
              <p className="text-sm text-slate-500 max-w-3xl">Manage partners, investments, profit sharing, withdrawals and each partner's financial position. Capital is not revenue, distributions are not expenses, and sharing profit moves no money.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!readOnly && access.recordCapital && <Button onClick={() => setRecord("Contribution")}><ArrowDownCircle className="h-4 w-4 mr-1" />Record contribution</Button>}
              {!readOnly && access.recordCapital && <Button variant="outline" onClick={() => setRecord("CapitalWithdrawal")}><ArrowUpCircle className="h-4 w-4 mr-1" />Record withdrawal</Button>}
              {!readOnly && access.recordCapital && <Button variant="outline" asChild><Link href="/generic-partners/link"><Link2 className="h-4 w-4 mr-1" />Link older Owner Money</Link></Button>}
              {access.viewBalances && <Button variant="outline" onClick={() => setSummary(true)}><PieChart className="h-4 w-4 mr-1" />Contribution summary</Button>}
              {access.settings && <Button variant="outline" asChild><Link href="/generic-partners/setup"><Wand2 className="h-4 w-4 mr-1" />Setup</Link></Button>}
            </div>
          </div>

          {!modLoading && readOnly && (
            <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 flex flex-wrap items-center gap-2">
              <Settings2 className="h-4 w-4" />Partnership & Capital is switched off. Existing partners, statements and history stay readable; nothing new can be recorded.
              {access.settings && <Link className="underline" href="/generic-partners/setup">Switch it on</Link>}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 rounded border bg-white p-2">
            <PartnerScopeFilter value={scope} onChange={setScope} />
            <span className="text-xs text-slate-500">Period</span>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
            {scope !== "all" && <span className="text-xs text-slate-500">A project-filtered balance is the part of each partner's account that belongs to that project — not a separate bank account.</span>}
            {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
          </div>

          <Tabs value={tabs.some(([k]) => k === tab) ? tab : "overview"} onValueChange={setTab}>
            {/* One row of pill tabs; scrolls sideways on narrow screens instead of wrapping. */}
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
              <TabsList className="flex h-auto w-max min-w-full justify-start gap-1 bg-transparent p-0">
                {tabs.map(([k, label, Icon]) => (
                  <TabsTrigger key={k} value={k}
                    className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 data-[state=active]:bg-indigo-600 data-[state=active]:text-white data-[state=active]:shadow-sm data-[state=active]:hover:bg-indigo-600">
                    <Icon className="h-4 w-4" />{label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            <TabsContent value="overview" className="space-y-4">
              <OverviewTab dash={dash} partners={partners} formal={formal === true} scope={scope} onOpenScope={setScope} onOpenPartner={(id) => router.push(`/generic-partners/${id}${scope !== "all" ? `?project=${scope}` : ""}`)} />
              <RecoveryPanel scope={scope} partners={partners} onChanged={load} title="Overdistribution & recovery" />
            </TabsContent>
            <TabsContent value="partners"><PartnersTab partners={partners} onChanged={load} openRegister={registerNow} onRegisterOpened={() => setRegisterNow(false)} /></TabsContent>
            {/* Phase 3: each partner's financial relationship (Partners = the person) */}
            <TabsContent value="accounts"><PartnerAccountsTab scope={scope} onOpenPartner={(id) => router.push(`/generic-partners/${id}${scope !== "all" ? `?project=${scope}` : ""}`)} /></TabsContent>
            <TabsContent value="contributions" className="space-y-2">
              {access.viewBalances && <div className="flex justify-end"><Button size="sm" variant="outline" onClick={() => setSummary(true)}><PieChart className="h-4 w-4 mr-1" />Contribution summary</Button></div>}
              <MovementsTab rows={inMoves} direction="in" onChanged={load} onRecord={() => setRecord("Contribution")} />
            </TabsContent>
            <TabsContent value="withdrawals"><MovementsTab rows={outMoves} direction="out" onChanged={load} onRecord={() => setRecord("CapitalWithdrawal")} /></TabsContent>
            {/* 568: the rules (Profit Agreements) and their results (Profit Sharing) are separate tabs */}
            <TabsContent value="agreements"><AgreementsTab partners={partners} filter={scope} onChanged={load} /></TabsContent>
            <TabsContent value="sharing"><ProfitSharingTab scope={scope} onOpenPartner={(id) => router.push(`/generic-partners/${id}${scope !== "all" ? `?project=${scope}` : ""}`)} /></TabsContent>
            {formal === true && <TabsContent value="allocations"><AllocationsTab scope={scope} onChanged={load} /></TabsContent>}
            <TabsContent value="distributions"><DistributionsTab scope={scope} partners={partners} onChanged={load} /></TabsContent>
            {projectsEnabled && <TabsContent value="projects"><ProjectParticipationTab partners={partners} onChanged={load} /></TabsContent>}
            <TabsContent value="loans"><LoansTab partners={partners} onChanged={load} /></TabsContent>
            <TabsContent value="statements"><StatementView partners={partners} scope={scope} /></TabsContent>
            <TabsContent value="history" className="space-y-4">
              {formal === false && <HistoricalAllocations scope={scope} />}
              <HistoryTab />
            </TabsContent>
          </Tabs>
        </main>
      </div>
      <ContributionSummaryDialog open={summary} onOpenChange={setSummary} partners={partners} scope={scope} />
      <MovementDialog open={!!record} onOpenChange={(o) => !o && setRecord(null)} partners={partners} movement={record ?? undefined}
        projectId={/^\d+$/.test(scope) ? Number(scope) : null} onSaved={load} />
    </div>
  )
}

export default function Page() {
  return <Suspense fallback={null}><PartnersPage /></Suspense>
}
