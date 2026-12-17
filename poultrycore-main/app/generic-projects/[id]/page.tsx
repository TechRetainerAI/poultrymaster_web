"use client"

// One project's workspace: its own dashboard, with "work inside the project"
// actions that open the EXISTING forms with this project already chosen.
// Nothing here posts money; every figure comes from the engine (484).

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Suspense } from "react"
import {
  Archive, Briefcase, Flag, HandCoins, LayoutDashboard, ListChecks, Loader2, Package, Pencil, PiggyBank, Receipt,
  RotateCcw, ShoppingCart, Sprout, TrendingUp, Users, Wallet, Handshake,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ProjectPage } from "@/components/generic/projects/project-page"
import { ProjectKpis } from "@/components/generic/projects/project-kpis"
import { ProjectStatusBadge } from "@/components/generic/projects/project-status-badge"
import { ProjectPicker } from "@/components/generic/projects/project-picker"
import {
  BudgetTab, CashTab, ExpensesTab, InventoryTab, MilestonesTab, PnlStatement, SalesTab, TransactionsTab,
} from "@/components/generic/projects/project-tabs"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { invalidateProjectOptions, useProjectsEnabled } from "@/hooks/use-generic-projects"
import { useFmt } from "@/lib/currency"
import { TeamTab } from "@/components/generic/projects/team-tab"
import { ProjectWorkspacePartnersTab } from "@/components/generic/partners/tabs-other"
import { usePartnershipsEnabled } from "@/components/generic/partners/shared"
import { useGenericModules } from "@/hooks/use-generic-modules"
import {
  archiveProject, getProject, getProjectSummary, getProjectTransactions, restoreProject, setProjectStatus,
  PROJECT_STATUSES, type GenericProject, type ProjectSummary, type ProjectTransactions,
} from "@/lib/api/generic-projects"

/** Colours of the "Record" buttons in the work bar. */
const ACTION_TONES: Record<string, { btn: string; icon: string }> = {
  orange:  { btn: "border-orange-200 bg-orange-50 text-orange-900 hover:bg-orange-100",    icon: "bg-orange-500" },
  rose:    { btn: "border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100",            icon: "bg-rose-500" },
  emerald: { btn: "border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100", icon: "bg-emerald-600" },
  violet:  { btn: "border-violet-200 bg-violet-50 text-violet-900 hover:bg-violet-100",    icon: "bg-violet-600" },
}

const TABS = [
  ["overview", "Overview", LayoutDashboard], ["transactions", "Transactions", ListChecks],
  ["inventory", "Purchases & Inventory", Package], ["sales", "Sales & Receivables", ShoppingCart],
  ["costs", "Expenses & Costs", Receipt], ["cash", "Cash Flow & Funding", Wallet],
  ["pnl", "Profit & Loss", TrendingUp], ["budget", "Budget", PiggyBank],
  ["production", "Production Cycles", Sprout],
  ["milestones", "Milestones", Flag], ["team", "Team", Users], ["partners", "Partners & Profit Sharing", Handshake],
] as const

function ProductionCyclesProjectTab({ projectId }: { projectId: number }) {
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const [cycles, setCycles] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const fmt = useFmt()
  useEffect(() => {
    if (!farmId) return
    import("@/lib/api/generic-crop-production").then(({ getProductionCycles }) =>
      getProductionCycles(farmId).then((all) => setCycles(all.filter((c: any) => c.genericProjectId === projectId)))
    ).catch(() => {}).finally(() => setLoading(false))
  }, [farmId, projectId])
  if (loading) return <div className="flex items-center gap-2 text-slate-500 py-8"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
  if (cycles.length === 0) return (
    <Card><CardContent className="py-8 text-center"><Sprout className="h-10 w-10 mx-auto text-slate-300 mb-3" /><p className="text-sm text-slate-500">No production cycles linked to this project.</p><p className="text-xs text-slate-400 mt-1">Create a production cycle and select this project as the related project.</p></CardContent></Card>
  )
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Production Cycles</CardTitle></CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader><TableRow><TableHead>Cycle</TableHead><TableHead>Product</TableHead><TableHead>Method</TableHead><TableHead className="text-right">Costs</TableHead><TableHead className="text-right">Harvested</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {cycles.map((c: any) => (
              <TableRow key={c.genericProductionCycleId}>
                <TableCell><Link href={`/generic-crop-production/cycles/${c.genericProductionCycleId}`} className="text-blue-600 hover:underline font-medium">{c.cycleName}</Link></TableCell>
                <TableCell>{c.productName ?? "—"}</TableCell>
                <TableCell className="text-xs">{c.harvestMethod}</TableCell>
                <TableCell className="text-right">{fmt(c.totalCosts)}</TableCell>
                <TableCell className="text-right">{c.totalHarvested > 0 ? `${c.totalHarvested.toLocaleString()} ${c.yieldUnit}` : "—"}</TableCell>
                <TableCell><Badge variant="outline" className="text-xs">{c.status}</Badge></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function Workspace() {
  const { id } = useParams<{ id: string }>()
  const projectId = Number(id)
  const router = useRouter()
  const sp = useSearchParams()
  const fmt = useFmt()
  const { toast } = useToast()
  const { can } = usePermissions()
  const { enabled } = useProjectsEnabled()
  // 545: the Partners tab, only when Partners & Capital is on (or has history) and the user may see partners.
  const partnerships = usePartnershipsEnabled()
  const showPartners = partnerships.enabled && can("generic.partners.view")
  // Production Cycles tab only when Crop Production & Harvest is turned on.
  const showProduction = useGenericModules().showNew("enableCropProduction")
  const [tab, setTab] = useState<string>(sp.get("tab") ?? "overview")
  const [project, setProject] = useState<GenericProject | null>(null)
  const [summary, setSummary] = useState<ProjectSummary | null>(null)
  const [tx, setTx] = useState<ProjectTransactions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [statusOpen, setStatusOpen] = useState(false)
  const [newStatus, setNewStatus] = useState("Active")
  const [statusNote, setStatusNote] = useState("")
  const [newMilestone, setNewMilestone] = useState(false)

  const load = useCallback(async () => {
    try {
      const [p, s, t] = await Promise.all([getProject(projectId), getProjectSummary(projectId), getProjectTransactions(projectId)])
      setProject(p); setSummary(s); setTx(t); setError(null)
    } catch (e: any) {
      setError(e?.message ?? String(e))
    }
  }, [projectId])
  useEffect(() => { void load() }, [load])

  const go = (t: string) => { setTab(t); router.replace(`/generic-projects/${projectId}?tab=${t}`, { scroll: false }) }

  const archived = project?.status === "Archived"
  const canWork = enabled && !archived
  const q = `projectId=${projectId}`
  const actions = useMemo(() => canWork ? [
    { label: "Record purchase", href: `/generic-purchases/new?${q}`, icon: Package, tone: "orange", show: can("generic.purchases.create") },
    { label: "Add expense", href: `/generic-expenses/new?${q}`, icon: Receipt, tone: "rose", show: can("generic.expenses.create") },
    { label: "Record sale", href: `/generic-sales/new?${q}`, icon: ShoppingCart, tone: "emerald", show: can("generic.sales.create") },
    { label: "Owner contribution", href: `/generic-owner-money?${q}&new=Contribution`, icon: HandCoins, tone: "violet", show: can("generic.owner-money.create") },
  ] : [], [canWork, q, can])

  const changeStatus = async () => {
    try {
      setProject(await setProjectStatus(projectId, newStatus, statusNote || undefined))
      invalidateProjectOptions(); setStatusOpen(false); setStatusNote("")
    } catch (e: any) { toast({ title: "Could not change status", description: e?.message, variant: "destructive" }) }
  }
  const archive = async () => {
    if (!window.confirm("Archive this project? It disappears from pickers and lists. Nothing linked to it changes, and you can restore it later.")) return
    try { await archiveProject(projectId); invalidateProjectOptions(); await load() }
    catch (e: any) { toast({ title: "Could not archive", description: e?.message, variant: "destructive" }) }
  }
  const restore = async () => {
    try { setProject(await restoreProject(projectId)); invalidateProjectOptions() }
    catch (e: any) { toast({ title: "Could not restore", description: e?.message, variant: "destructive" }) }
  }

  if (error) return <ProjectPage title="Project" back="/generic-projects"><p className="text-sm text-rose-600">{error}</p></ProjectPage>
  if (!project || !summary || !tx) {
    return <ProjectPage title="Project" back="/generic-projects"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></ProjectPage>
  }

  return (
    <ProjectPage
      back="/generic-projects"
      icon={<Briefcase className="h-5 w-5" />}
      title={<>{project.projectNumber} — {project.name} <ProjectStatusBadge status={project.status} className="ml-1" /></>}
      subtitle={<>
        {project.kind}
        {(project.customerName || project.contractingOrganization) && <> · {project.customerName ?? project.contractingOrganization}</>}
        {project.externalContractNumber && <> · Contract {project.externalContractNumber}</>}
        {project.awardValue != null && <> · Award {fmt(project.awardValue)}</>}
        {project.expectedEndDate && <> · Due {project.expectedEndDate}</>}
      </>}
      actions={<>
        {/* Jump to another project, staying on the same tab. */}
        <ProjectPicker value={projectId} includeClosed allowGeneral={false} placeholder="Switch project…"
          className="h-9 w-64 min-w-0"
          onChange={(p) => { if (p != null && p !== projectId) router.push(`/generic-projects/${p}?tab=${tab}`) }} />
        {!archived && can("generic.projects.edit") && <>
          <Button variant="outline" size="sm" asChild><Link href={`/generic-projects/${projectId}/edit`}><Pencil className="mr-1 h-4 w-4" />Edit</Link></Button>
          <Button variant="outline" size="sm" onClick={() => { setNewStatus(project.status); setStatusOpen(true) }}><Flag className="mr-1 h-4 w-4" />Status</Button>
        </>}
        {can("generic.projects.delete") && (archived
          ? <Button variant="outline" size="sm" onClick={restore}><RotateCcw className="mr-1 h-4 w-4" />Restore</Button>
          : <Button variant="ghost" size="sm" onClick={archive}><Archive className="mr-1 h-4 w-4" />Archive</Button>)}
      </>}>

      {actions.some((a) => a.show) && (
        <Card className="gap-0 overflow-x-auto rounded-xl border-slate-200 py-0 shadow-sm">
          {/* Title and every action on one line; scrolls sideways on narrow screens. */}
          <CardContent className="px-3 py-2">
            <div className="flex w-max min-w-full items-center gap-2">
              <span className="mr-1 flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-indigo-900">
                <Briefcase className="h-4 w-4 text-indigo-600" /> Work inside this project
              </span>
              <span className="mx-1 h-6 w-px shrink-0 bg-slate-200" aria-hidden />
              {actions.filter((a) => a.show).map((a) => {
                const t = ACTION_TONES[a.tone]
                return (
                  <Link key={a.label} href={a.href}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-sm font-medium shadow-sm transition-colors ${t.btn}`}>
                    <span className={`flex h-5 w-5 items-center justify-center rounded-md text-white ${t.icon}`}><a.icon className="h-3 w-3" /></span>
                    {a.label}
                  </Link>
                )
              })}
              {actions.some((a) => a.show) && <span className="mx-1 h-6 w-px shrink-0 bg-slate-200" aria-hidden />}
              {([
                ["View inventory", Package, () => go("inventory")],
                ["View P&L", TrendingUp, () => go("pnl")],
                ["View cash flow", Wallet, () => go("cash")],
                ["Add milestone", Flag, () => { go("milestones"); setNewMilestone(true) }],
              ] as const).map(([label, Icon, onClick]) => (
                <button key={label} type="button" onClick={onClick}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800">
                  <Icon className="h-4 w-4 text-indigo-500" />{label}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs key={projectId} value={tab} onValueChange={go}>
        {/* One row of pill tabs; scrolls sideways on narrow screens instead of wrapping. */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
          <TabsList className="flex h-auto w-max min-w-full justify-start gap-1 bg-transparent p-0">
            {TABS.filter(([v]) => (v !== "partners" || showPartners) && (v !== "production" || showProduction)).map(([v, l, Icon]) => (
              <TabsTrigger key={v} value={v}
                className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 data-[state=active]:bg-indigo-600 data-[state=active]:text-white data-[state=active]:shadow-sm data-[state=active]:hover:bg-indigo-600">
                <Icon className="h-4 w-4" />{l}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="overview" className="space-y-4">
          <ProjectKpis s={summary} />
          {project.description && <Card><CardHeader className="pb-1"><CardTitle className="text-sm">About</CardTitle></CardHeader><CardContent className="text-sm text-slate-700">{project.description}</CardContent></Card>}
          {project.statusHistory && project.statusHistory.length > 0 && (
            <Card>
              <CardHeader className="pb-1"><CardTitle className="text-sm">Status history</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-sm">
                {project.statusHistory.map((h, i) => (
                  <div key={i} className="flex flex-wrap gap-2 text-slate-600">
                    <span className="text-slate-400">{new Date(h.changedAt).toLocaleString()}</span>
                    <span>{h.fromStatus ? `${h.fromStatus} → ` : ""}<b>{h.toStatus}</b></span>
                    {h.note && <span>· {h.note}</span>}{h.changedBy && <span className="text-slate-400">· {h.changedBy}</span>}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </TabsContent>
        <TabsContent value="transactions"><TransactionsTab tx={tx} /></TabsContent>
        <TabsContent value="inventory">{tab === "inventory" && <InventoryTab projectId={projectId} tx={tx} />}</TabsContent>
        <TabsContent value="sales"><SalesTab tx={tx} projectId={projectId} /></TabsContent>
        <TabsContent value="costs"><ExpensesTab tx={tx} /></TabsContent>
        <TabsContent value="cash"><CashTab cash={tx.cash} /></TabsContent>
        <TabsContent value="pnl"><PnlStatement rows={tx.pnl} projectId={projectId} /></TabsContent>
        <TabsContent value="budget">{tab === "budget" && <BudgetTab projectId={projectId} />}</TabsContent>
        {showProduction && <TabsContent value="production">{tab === "production" && <ProductionCyclesProjectTab projectId={projectId} />}</TabsContent>}
        <TabsContent value="milestones">{tab === "milestones" && <MilestonesTab projectId={projectId} openNew={newMilestone} />}</TabsContent>
        <TabsContent value="team">{tab === "team" && <TeamTab projectId={projectId} />}</TabsContent>
        {showPartners && <TabsContent value="partners">{tab === "partners" && <ProjectWorkspacePartnersTab projectId={projectId} />}</TabsContent>}
      </Tabs>

      <Dialog open={statusOpen} onOpenChange={setStatusOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Change status</DialogTitle>
            <DialogDescription>Kept in the project&apos;s status history. Marking it Completed fills in the actual completion date.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <Select value={newStatus} onValueChange={setNewStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{PROJECT_STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
            <div className="space-y-1"><Label>Note (optional)</Label><Input value={statusNote} onChange={(e) => setStatusNote(e.target.value)} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setStatusOpen(false)}>Cancel</Button><Button onClick={changeStatus}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </ProjectPage>
  )
}

export default function GenericProjectWorkspacePage() {
  return <Suspense fallback={null}><Workspace /></Suspense>
}
