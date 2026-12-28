"use client"

// Advanced Flock Costing & Profitability (migrations 509+).
//
// An OPTIONAL management analysis beside the Standard P&L. It is off until an
// owner / admin switches it on, and it never changes a sale, expense, payment,
// stock movement or the P&L: every figure is built from the existing records
// plus the feature's own allocation decisions.

import { PrintLogoHeader } from "@/components/company/company-logo"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Bird, Download, Egg, History, LayoutDashboard, Printer, Scale, Layers, ListTree, Loader2, Settings2, Sparkles, Sprout, Users } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger, PROMINENT_TABS_LIST, PROMINENT_TABS_TRIGGER } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { useBusinessDate } from "@/hooks/use-business-date"
import { useAuthStore } from "@/lib/store/auth-store"
import {
  approveMany, generateSuggestions, getAdvancedCostingBatches, getAdvancedCostingSettings, getSourceCosts,
  type AdvancedCostingBatch, type AdvancedCostingSettings, type SourceCostRow, type SourceCosts,
} from "@/lib/api/advanced-costing"
import { SettingsPanel } from "@/components/advanced-costing/settings-panel"
import { BatchesPanel } from "@/components/advanced-costing/batches-panel"
import { SourcesPanel } from "@/components/advanced-costing/sources-panel"
import { AuditPanel } from "@/components/advanced-costing/audit-panel"
import { AllocationDialog } from "@/components/advanced-costing/allocation-dialog"
import { StaffPanel } from "@/components/advanced-costing/staff-panel"
import { RulesPanel } from "@/components/advanced-costing/rules-panel"
import { EstablishmentPanel } from "@/components/advanced-costing/establishment-panel"
import { BatchProfitPanel } from "@/components/advanced-costing/batch-profit-panel"
import { ComparePanel } from "@/components/advanced-costing/compare-panel"
import { OverviewPanel } from "@/components/advanced-costing/overview-panel"

type Period = "all" | "month" | "last30" | "quarter" | "year" | "custom"
const DAY = 86_400_000
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY)
// the reports accept three years at most (509-514), suggestions one year at a time (510)
const MAX_REPORT_DAYS = 1100
const MAX_SUGGEST_DAYS = 365

export default function AdvancedFlockCostingPage() {
  const router = useRouter()
  const logout = useLogout()
  const { can, isAdmin } = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const { businessDate: today } = useBusinessDate()

  useEffect(() => { if (activeFarmType && activeFarmType !== "Poultry") router.replace("/dashboard") }, [activeFarmType, router])

  const canView = can("poultry.advanced-costing.view")
  const canEdit = can("poultry.advanced-costing.edit")
  const canCreate = can("poultry.advanced-costing.create")
  const canApprove = can("poultry.advanced-costing.approve")
  const { toast } = useToast()
  const [openRow, setOpenRow] = useState<SourceCostRow | null>(null)
  const [generating, setGenerating] = useState(false)

  const [settings, setSettings] = useState<AdvancedCostingSettings | null>(null)
  const [batches, setBatches] = useState<AdvancedCostingBatch[]>([])
  const [batchesLoaded, setBatchesLoaded] = useState(false)
  const [sources, setSources] = useState<SourceCosts | null>(null)
  const [tab, setTab] = useState("overview")
  const [period, setPeriod] = useState<Period>("all")
  const [customStart, setCustomStart] = useState("")
  const [customEnd, setCustomEnd] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  // CSV of the Overview, handed up by OverviewPanel once its figures have loaded
  const [exportCsv, setExportCsv] = useState<(() => void) | null>(null)
  const onExportChange = useCallback((fn: (() => void) | null) => setExportCsv(() => fn), [])

  const [startDate, endDate] = useMemo((): [string, string] => {
    if (!today) return ["", ""]
    switch (period) {
      case "all": {
        // from the first batch, at most three years back; wait for the batches so nothing loads twice
        if (!batchesLoaded) return ["", ""]
        const first = batches.map((b) => b.startDate?.slice(0, 10)).filter(Boolean).sort()[0] ?? `${today.slice(0, 4)}-01-01`
        const floor = shift(today, -MAX_REPORT_DAYS)
        return [first < floor ? floor : first > today ? today : first, today]
      }
      case "month": return [`${today.slice(0, 8)}01`, today]
      case "last30": return [shift(today, -29), today]
      case "quarter": return [shift(today, -89), today]
      case "year": return [`${today.slice(0, 4)}-01-01`, today]
      case "custom": return [customStart || shift(today, -29), customEnd || today]
    }
  }, [period, today, customStart, customEnd, batches, batchesLoaded])
  const allTimeCapped = period === "all" && !!today && startDate === shift(today, -MAX_REPORT_DAYS)

  const loadSettings = useCallback(async () => {
    if (!activeFarmId) return
    const r = await getAdvancedCostingSettings()
    if (!r.success || !r.data) { setError(r.message ?? "Could not load the settings."); return }
    setSettings(r.data)
  }, [activeFarmId])

  const loadBatches = useCallback(async () => {
    const r = await getAdvancedCostingBatches()
    if (r.success && r.data) setBatches(r.data.batches)
    setBatchesLoaded(true)
  }, [])

  const loadSources = useCallback(async () => {
    if (!startDate || !endDate) return
    if (endDate < startDate) { setError("The period must end on or after it starts."); return }
    setLoading(true); setError(null)
    const r = await getSourceCosts(startDate, endDate)
    setLoading(false)
    if (!r.success || !r.data) { setError(r.message ?? "Could not load the costs."); return }
    setSources(r.data)
  }, [startDate, endDate])

  useEffect(() => { void loadSettings() }, [loadSettings])
  useEffect(() => { if (settings?.enabled) { void loadBatches(); void loadSources() } }, [settings?.enabled, loadBatches, loadSources])

  const partial = batches.some((b) => !b.participates)
  const refresh = () => { setRefreshKey((k) => k + 1); void loadBatches(); void loadSources() }

  async function generate() {
    setGenerating(true)
    // one year per call (the server's limit), oldest first
    const d = { suggested: 0, autoApproved: 0, noBasis: 0 }
    for (let from = startDate; from <= endDate; from = shift(from, MAX_SUGGEST_DAYS + 1)) {
      const to = daysBetween(from, endDate) > MAX_SUGGEST_DAYS ? shift(from, MAX_SUGGEST_DAYS) : endDate
      const r = await generateSuggestions(from, to)
      if (!r.success || !r.data) { setGenerating(false); toast({ title: "No suggestions made", description: r.message, variant: "destructive" }); refresh(); return }
      d.suggested += r.data.suggested; d.autoApproved += r.data.autoApproved; d.noBasis += r.data.noBasis
    }
    setGenerating(false)
    toast({
      title: `${d.suggested} suggestion(s)${d.autoApproved ? `, ${d.autoApproved} allocated by rules` : ""}`,
      description: d.noBasis ? `${d.noBasis} cost(s) had no evidence to split by and stay unallocated.` : "Review them below before they count.",
    })
    refresh()
  }

  async function approveShown(ids: number[]) {
    if (!ids.length) return
    const r = await approveMany(ids)
    if (!r.success || !r.data) { toast({ title: "Not approved", description: r.message, variant: "destructive" }); return }
    toast({ title: `${r.data.approved} allocation(s) approved`, description: r.data.failed.length ? `${r.data.failed.length} could not be approved: ${r.data.failed[0].message}` : undefined,
      variant: r.data.failed.length ? "destructive" : undefined })
    refresh()
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <div className="print:hidden"><DashboardSidebar onLogout={logout} /></div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="print:hidden"><DashboardHeader /></div>
        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4 pb-16 sm:p-6 lg:pb-6">
          <PrintLogoHeader />
          <div className="space-y-4">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100"><Sprout className="h-5 w-5 text-emerald-700" /></div>
              <div className="min-w-0 flex-1">
                <h1 className="text-2xl font-bold text-slate-900">Advanced Flock Costing &amp; Profitability</h1>
                <p className="text-sm text-slate-500">
                  The economic cost of each batch -- from chicks to spent layers -- alongside your Standard P&amp;L, which stays exactly as it is.
                </p>
              </div>
              {canView && settings?.enabled && tab === "overview" && (
                <div className="flex shrink-0 gap-2 print:hidden">
                  <Button size="sm" variant="outline" disabled={!exportCsv} onClick={() => exportCsv?.()}><Download className="mr-1 h-4 w-4" />CSV</Button>
                  <Button size="sm" variant="outline" onClick={() => window.print()}><Printer className="mr-1 h-4 w-4" />Print</Button>
                </div>
              )}
            </div>

            {!canView ? (
              <p className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">You do not have access to Advanced Flock Costing.</p>
            ) : error && !settings ? (
              <p className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertTriangle className="h-4 w-4" />{error}</p>
            ) : !settings ? (
              <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
            ) : !settings.enabled ? (
              <>
                {!isAdmin && (
                  <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
                    Advanced Flock Costing is switched off for this company. The owner or an administrator can switch it on.
                  </p>
                )}
                <SettingsPanel settings={settings} canManage={isAdmin} onSaved={setSettings} />
              </>
            ) : (
              <>
                {(tab === "overview" || tab === "sources" || tab === "profit" || tab === "compare") && (
                <Card className="border-slate-200">
                  <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1">
                      <Label className="text-xs">Period</Label>
                      <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All time</SelectItem>
                          <SelectItem value="month">This month</SelectItem>
                          <SelectItem value="last30">Last 30 days</SelectItem>
                          <SelectItem value="quarter">Last 90 days</SelectItem>
                          <SelectItem value="year">This year</SelectItem>
                          <SelectItem value="custom">Custom range</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {/* From / To are always shown: a preset fills them, editing either one switches to Custom range */}
                    <div className="grid grid-cols-2 gap-2 lg:col-span-2">
                      <div className="space-y-1"><Label htmlFor="afc-from" className="text-xs">From</Label><Input id="afc-from" type="date" value={startDate} max={endDate || undefined} onChange={(e) => { setCustomStart(e.target.value); setCustomEnd(endDate); setPeriod("custom") }} /></div>
                      <div className="space-y-1"><Label htmlFor="afc-to" className="text-xs">To{allTimeCapped ? " · all time is capped at 3 years" : ""}{loading ? " · loading…" : ""}</Label><Input id="afc-to" type="date" value={endDate} min={startDate || undefined} onChange={(e) => { setCustomEnd(e.target.value); setCustomStart(startDate); setPeriod("custom") }} /></div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Coverage</Label>
                      <p className={`flex h-9 items-center text-sm ${partial ? "text-amber-800" : "text-slate-700"}`}>
                        {partial ? `${batches.filter((b) => b.participates).length} of ${batches.length} batches analysed` : "All batches analysed"}
                      </p>
                    </div>
                  </CardContent>
                </Card>
                )}

              <Tabs value={tab} onValueChange={setTab}>
                <TabsList className={`${PROMINENT_TABS_LIST} print:hidden`}>
                  <TabsTrigger value="overview" className={PROMINENT_TABS_TRIGGER}><LayoutDashboard className="mr-1.5 h-4 w-4" />Overview</TabsTrigger>
                  <TabsTrigger value="compare" className={PROMINENT_TABS_TRIGGER}><Scale className="mr-1.5 h-4 w-4" />Standard vs Advanced</TabsTrigger>
                  <TabsTrigger value="sources" className={PROMINENT_TABS_TRIGGER}><ListTree className="mr-1.5 h-4 w-4" />Cost attribution</TabsTrigger>
                  <TabsTrigger value="profit" className={PROMINENT_TABS_TRIGGER}><Egg className="mr-1.5 h-4 w-4" />Batch profitability</TabsTrigger>
                  <TabsTrigger value="batches" className={PROMINENT_TABS_TRIGGER}><Layers className="mr-1.5 h-4 w-4" />Batches &amp; laying</TabsTrigger>
                  <TabsTrigger value="flockcost" className={PROMINENT_TABS_TRIGGER}><Bird className="mr-1.5 h-4 w-4" />Flock cost</TabsTrigger>
                  <TabsTrigger value="labour" className={PROMINENT_TABS_TRIGGER}><Users className="mr-1.5 h-4 w-4" />Labour</TabsTrigger>
                  <TabsTrigger value="settings" className={PROMINENT_TABS_TRIGGER}><Settings2 className="mr-1.5 h-4 w-4" />Settings</TabsTrigger>
                  <TabsTrigger value="history" className={PROMINENT_TABS_TRIGGER}><History className="mr-1.5 h-4 w-4" />History</TabsTrigger>
                </TabsList>

                <TabsContent value="sources" className="mt-4 space-y-4">
                  {error && <p className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertTriangle className="h-4 w-4" />{error}</p>}
                  {sources ? (
                    <SourcesPanel data={sources}
                      onOpenRow={setOpenRow}
                      onApproveShown={canApprove ? (ids) => void approveShown(ids) : undefined}
                      toolbar={canCreate && settings.allocationMode !== "Manual" ? (
                        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={generating} onClick={() => void generate()}>
                          {generating ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}Suggest allocations
                        </Button>
                      ) : undefined} />
                  ) : loading && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Gathering cost records…</p>}
                </TabsContent>

                <TabsContent value="overview" className="mt-4">
                  {tab === "overview" && <OverviewPanel startDate={startDate} endDate={endDate} onGoTo={setTab} onExportChange={onExportChange} />}
                </TabsContent>

                <TabsContent value="compare" className="mt-4">
                  {tab === "compare" && <ComparePanel startDate={startDate} endDate={endDate} canApprove={canApprove} today={today ?? ""} />}
                </TabsContent>

                <TabsContent value="profit" className="mt-4">
                  {tab === "profit" && <BatchProfitPanel startDate={startDate} endDate={endDate} />}
                </TabsContent>

                <TabsContent value="batches" className="mt-4">
                  <BatchesPanel batches={batches} partial={partial} canManageParticipation={isAdmin} canEdit={canEdit} onChanged={refresh} />
                </TabsContent>

                <TabsContent value="flockcost" className="mt-4">
                  <EstablishmentPanel batches={batches} canManage={isAdmin} today={today ?? ""} />
                </TabsContent>

                <TabsContent value="labour" className="mt-4">
                  <StaffPanel batches={batches} canEdit={canEdit} today={today ?? ""} />
                </TabsContent>

                <TabsContent value="settings" className="mt-4 space-y-4">
                  <SettingsPanel settings={settings} canManage={isAdmin} onSaved={(s) => { setSettings(s); refresh() }} />
                  <RulesPanel batches={batches} canManage={isAdmin} mode={settings.allocationMode} today={today ?? ""} />
                </TabsContent>

                <TabsContent value="history" className="mt-4">
                  <AuditPanel refreshKey={refreshKey} />
                </TabsContent>
              </Tabs>
              </>
            )}
          </div>
        </main>
      </div>
      <AllocationDialog row={openRow} batches={batches} canCreate={canCreate} canApprove={canApprove}
        onClose={() => setOpenRow(null)} onChanged={refresh} />
    </div>
  )
}
