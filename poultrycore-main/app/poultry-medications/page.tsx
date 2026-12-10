"use client"

// Medications & Vaccinations (migrations 538 + 539).
//
// A workspace on top of what already exists, not beside it:
//  - medicines are ordinary inventory items, bought with the ordinary Record
//    Purchase; their purchases are the lots shown here;
//  - an administration becomes a medication line on each treated flock's
//    production record for the day -- the one place medicine leaves stock --
//    so stock, lot, cost, flock/batch attribution and the existing expense
//    rule (when bought, or when used) all happen once, in the database;
//  - the vaccination planner is the Flock Lifecycle schedule;
//  - write-offs go through Stock Movements.
// Planning never moves stock. Nothing on this page prescribes a dose or a
// withdrawal period: those are the label's, the vet's or the farm's own.
//
// Reports live on their own page: Flock Health & Medicine Report
// (/poultry-health-report, Reports → Trackers).
//
// URL: ?tab=overview|stock|administration|planner  &flockId= (record form)
//      &healthRecordId= (administrations of one health record)  &record=1
//      Old links with ?tab=reports are sent to the report page.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  AlertTriangle, CalendarClock, CalendarPlus, Loader2, PackagePlus, Pill as PillIcon, ShoppingCart, Syringe, Wallet,
} from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { tabCountCls, tabListCls, tabTriggerCls } from "@/lib/ui/tab-styles"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { useLogout } from "@/hooks/use-logout"
import { useBusinessDate } from "@/hooks/use-business-date"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import {
  getMedicationSummary, listAdministrations, listMedicineLots, listMedicineStock, listVaccinationHistory,
  listVaccinationPlan, listWithdrawalStatus, saveMedicationSettings, stateTone,
  type AdministrationRow, type MedicationSummary, type MedicineLot, type MedicineStockRow,
  type VaccinationHistoryRow, type VaccinationPlanRow, type WithdrawalRow,
} from "@/lib/api/medications"
import { RecordAdministrationDialog, type AdministrationPrefill } from "@/components/medications/record-administration-dialog"
import { StockTab } from "@/components/medications/stock-tab"
import { PurchasesTab } from "@/components/medications/purchases-tab"
import { ImagesTab } from "@/components/medications/images-tab"
import { AdministrationTab, AdministrationDetailDialog } from "@/components/medications/administration-tab"
import { PlannerTab } from "@/components/medications/planner-tab"
import { WithdrawalPanel } from "@/components/medications/reports-tab"
import { Empty, Panel, Pill, fmtQ } from "@/components/medications/bits"
import { PoultryPurchaseDialog } from "@/components/raw-materials/poultry-purchase-dialog"
import { AddMedicationDialog } from "@/components/medications/add-medication-dialog"
import { listPoultryRawMaterialItems, type PoultryRawMaterialItem } from "@/lib/api/poultry-inventory"
import { listPoultryCashAccounts, type PoultryCashAccount } from "@/lib/api/poultry-finance"
import { isHealthStockCategory } from "@/lib/api/medications"

type Tab = "overview" | "stock" | "purchases" | "images" | "administration" | "planner"
const TABS: Tab[] = ["overview", "stock", "purchases", "images", "administration", "planner"]

const daysBefore = (d: string, n: number) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10) }

function Kpi({ icon: Icon, label, value, sub, tone, onClick }: {
  icon: React.ComponentType<{ className?: string }>; label: string; value: string; sub?: React.ReactNode; tone?: "bad" | "warn"; onClick?: () => void
}) {
  return (
    <button type="button" onClick={onClick} className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-slate-300">
      <div className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", tone === "bad" ? "bg-rose-100 text-rose-700" : tone === "warn" ? "bg-amber-100 text-amber-700" : "bg-violet-100 text-violet-700")}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
        <div className="text-lg font-semibold tabular-nums text-slate-900">{value}</div>
        {sub && <div className="text-xs text-slate-500">{sub}</div>}
      </div>
    </button>
  )
}

function MedicationsPage() {
  const logout = useLogout()
  const router = useRouter()
  const params = useSearchParams()
  const { toast } = useToast()
  const fmt = useFmt()
  const { businessDate } = useBusinessDate()
  const permissions = usePermissions()
  const canCreate = permissions.can("poultry.medication.create") || permissions.canCreate
  const canEdit = permissions.can("poultry.medication.edit") || permissions.canEdit
  const canReverse = permissions.can("poultry.medication.delete") || permissions.canDelete

  const initialTab = (params.get("tab") as Tab) || "overview"
  const [tab, setTab] = useState<Tab>(TABS.includes(initialTab) ? initialTab : "overview")
  const flockParam = Number(params.get("flockId")) || null
  const [healthRecordId, setHealthRecordId] = useState<number | null>(Number(params.get("healthRecordId")) || null)

  const [summary, setSummary] = useState<MedicationSummary | null>(null)
  const [stock, setStock] = useState<MedicineStockRow[]>([])
  const [lots, setLots] = useState<MedicineLot[]>([])
  const [plan, setPlan] = useState<VaccinationPlanRow[]>([])
  const [history, setHistory] = useState<VaccinationHistoryRow[]>([])
  const [withdrawal, setWithdrawal] = useState<WithdrawalRow[]>([])
  const [admins, setAdmins] = useState<AdministrationRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [recordOpen, setRecordOpen] = useState(false)
  const [prefill, setPrefill] = useState<AdministrationPrefill | null>(null)
  const [openAdmin, setOpenAdmin] = useState<AdministrationRow | null>(null)
  // Buying happens here, in the SAME Record Purchase dialog Inventory & Supply
  // Purchases uses -- one purchase engine, only opened from this page.
  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [purchaseItemId, setPurchaseItemId] = useState<number | null>(null)
  const [purchaseItems, setPurchaseItems] = useState<PoultryRawMaterialItem[]>([])
  const [cashAccounts, setCashAccounts] = useState<PoultryCashAccount[]>([])
  const [purchaseLoading, setPurchaseLoading] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  // Bumped after a purchase is recorded so the Medication Purchases tab reloads.
  const [purchasesKey, setPurchasesKey] = useState(0)

  useEffect(() => {
    if (!businessDate || from) return
    setFrom(daysBefore(businessDate, 90)); setTo(businessDate)
  }, [businessDate, from])

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const [s, st, l, p, h, w] = await Promise.all([
        getMedicationSummary(), listMedicineStock(), listMedicineLots(), listVaccinationPlan(),
        listVaccinationHistory(), listWithdrawalStatus(),
      ])
      setSummary(s); setStock(st); setLots(l); setPlan(p); setHistory(h); setWithdrawal(w)
    } catch (e: any) {
      setLoadError(e?.message ?? "Could not load medicines.")
    } finally {
      setLoading(false)
    }
  }, [])

  const loadAdmins = useCallback(async () => {
    if (!from || !to) return
    try { setAdmins(await listAdministrations({ from, to })) } catch { /* shown as empty */ }
  }, [from, to])

  useEffect(() => { load() }, [load])
  useEffect(() => { loadAdmins() }, [loadAdmins])

  // Reports moved to their own page; keep old bookmarks working.
  useEffect(() => {
    if (params.get("tab") !== "reports") return
    router.replace(flockParam ? `/poultry-health-report?flockId=${flockParam}` : "/poultry-health-report")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  // ?record=1 opens the form (e.g. from a flock page).
  useEffect(() => {
    if (params.get("record") !== "1") return
    setPrefill({ flockId: flockParam, healthRecordId })
    setRecordOpen(true)
    router.replace("/poultry-medications", { scroll: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const refresh = () => { load(); loadAdmins() }

  async function openPurchase(itemId: number | null = null) {
    setPurchaseLoading(true)
    try {
      const [items, accounts] = await Promise.all([listPoultryRawMaterialItems(), listPoultryCashAccounts().catch(() => [])])
      // Only medicines, vaccines, supplements and disinfectants are offered here.
      setPurchaseItems(items.filter((i) => isHealthStockCategory(i.category)))
      setCashAccounts(accounts)
      setPurchaseItemId(itemId)
      setPurchaseOpen(true)
    } catch (e: any) {
      toast({ title: "Could not open the purchase form", description: e?.message, variant: "destructive" })
    } finally {
      setPurchaseLoading(false)
    }
  }
  const defaultCashAccountId = useMemo(() => {
    const main = cashAccounts.find((a) => a.accountName.trim().toLowerCase() === "main cash account")
    return (main ?? cashAccounts[0])?.poultryCashAccountId ?? null
  }, [cashAccounts])
  function changeTab(t: string) { setTab(t as Tab) }

  function openRecord(p: AdministrationPrefill | null = null) { setPrefill(p); setRecordOpen(true) }
  function recordPlanned(r: VaccinationPlanRow) {
    openRecord({ itemId: r.planneditemid, lifecycle: { flockId: r.flockid, milestoneId: r.milestoneid, occurrence: r.occurrence, title: `${r.title} · ${r.flockname}` } })
  }

  async function changeWarnDays(d: number) {
    try { await saveMedicationSettings(d); toast({ title: `Lots now flagged ${d} days before expiry` }); load() }
    catch (e: any) { toast({ title: "Could not save", description: e?.message, variant: "destructive" }) }
  }

  const today = summary?.today ?? businessDate
  const dueToday = plan.filter((p) => p.status === "Due" || p.status === "Overdue").sort((a, b) => a.duedate.localeCompare(b.duedate))
  const upcoming = plan.filter((p) => p.status === "Upcoming" || (p.status === "Scheduled" && p.daysuntildue <= 14))
  const attentionStock = stock.filter((s) => s.isactive && s.status !== "Available")
  const attentionLots = lots.filter((l) => ["Expiring soon", "Expired", "Quarantined", "Recalled"].includes(l.state))
    .sort((a, b) => (a.expirydate ?? "9999").localeCompare(b.expirydate ?? "9999"))
  const recent = admins.filter((a) => a.status === "Posted").slice(0, 6)
  const treatingNow = useMemo(() => {
    const since = daysBefore(today, 7)
    const m = new Map<string, string>()
    admins.filter((a) => a.status === "Posted" && a.administereddate >= since && a.admintype !== "Vaccination")
      .forEach((a) => m.set(a.batchname ?? a.flocks ?? a.adminno, a.products ?? ""))
    return [...m.entries()]
  }, [admins, today])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardHeader />
        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4 pb-6 sm:p-6">
          <div className="space-y-4">
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-100"><PillIcon className="h-5 w-5 text-violet-700" /></div>
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Medications & Vaccinations</h1>
                  <p className="text-sm text-slate-600">Manage medicine stock, vaccinations, treatments, health schedules, and Batch/Flock medication costs.</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {canCreate && <Button onClick={() => openRecord()}><Syringe className="mr-1.5 h-4 w-4" />Record administration</Button>}
                <Button asChild variant="outline"><Link href="/poultry-lifecycle?tab=assignments"><CalendarPlus className="mr-1.5 h-4 w-4" />Schedule vaccination</Link></Button>
                <Button variant="outline" onClick={() => openPurchase()} disabled={purchaseLoading}>
                  {purchaseLoading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ShoppingCart className="mr-1.5 h-4 w-4" />}Purchase medication
                </Button>
                <Button variant="outline" onClick={() => setAddOpen(true)}><PackagePlus className="mr-1.5 h-4 w-4" />Add medication</Button>
              </div>
            </div>

            {loadError && (
              <div className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {loadError}<Button size="sm" variant="outline" onClick={() => { setLoading(true); load() }}>Try again</Button>
              </div>
            )}

            {/* One compact KPI row */}
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Kpi icon={Wallet} label="Medicine stock value" value={summary ? fmt(summary.stockValue) : "…"}
                sub={summary ? `${summary.products} product${summary.products === 1 ? "" : "s"}${summary.lowStock ? ` · ${summary.lowStock} low` : ""}` : undefined}
                tone={summary?.lowStock ? "warn" : undefined} onClick={() => setTab("stock")} />
              <Kpi icon={AlertTriangle} label="Expiring soon" value={summary ? String(summary.expiringLots) : "…"}
                sub={summary ? <>{summary.expiredLots > 0 && <span className="text-rose-700">{summary.expiredLots} expired · </span>}within {summary.expiryWarningDays} days</> : undefined}
                tone={summary?.expiredLots ? "bad" : summary?.expiringLots ? "warn" : undefined} onClick={() => setTab("stock")} />
              <Kpi icon={CalendarClock} label="Vaccinations due" value={summary ? String(summary.vaccinationsDue + summary.vaccinationsOverdue) : "…"}
                sub={summary ? <>{summary.vaccinationsOverdue > 0 && <span className="text-rose-700">{summary.vaccinationsOverdue} overdue · </span>}{summary.vaccinationsUpcoming} in next 14 days</> : undefined}
                tone={summary?.vaccinationsOverdue ? "bad" : summary?.vaccinationsDue ? "warn" : undefined} onClick={() => setTab("planner")} />
              <Kpi icon={Syringe} label="Administrations this month" value={summary ? String(summary.administrationsThisMonth) : "…"}
                sub={summary ? `${fmt(summary.consumedThisMonth)} medicine used` : undefined} onClick={() => setTab("administration")} />
            </div>

            <Tabs value={tab} onValueChange={changeTab}>
              <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList className={tabListCls}>
                <TabsTrigger value="overview" className={tabTriggerCls}>Overview</TabsTrigger>
                <TabsTrigger value="stock" className={tabTriggerCls}>Medicine Stock{attentionStock.length > 0 && <span className={tabCountCls}>{attentionStock.length}</span>}</TabsTrigger>
                <TabsTrigger value="purchases" className={tabTriggerCls}>Medication Purchases</TabsTrigger>
                <TabsTrigger value="images" className={tabTriggerCls}>Medication Images</TabsTrigger>
                <TabsTrigger value="administration" className={tabTriggerCls}>Administration</TabsTrigger>
                <TabsTrigger value="planner" className={tabTriggerCls}>Vaccination Planner{dueToday.length > 0 && <span className={tabCountCls}>{dueToday.length}</span>}</TabsTrigger>
              </TabsList>
              <Link href="/poultry-health-report" className="text-sm font-medium text-violet-700 hover:underline">Flock Health & Medicine Report →</Link>
              </div>

              {loading ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div> : <>
                <TabsContent value="overview" className="mt-3">
                  <div className="grid gap-3 lg:grid-cols-2">
                    <Panel title="Vaccinations due" right={<button className="text-xs text-violet-700 hover:underline" onClick={() => setTab("planner")}>Planner</button>}>
                      {dueToday.length === 0 ? (
                        <Empty title={plan.length ? "Nothing due today" : "No vaccination schedule yet"}
                          body={plan.length ? (upcoming.length ? `${upcoming.length} coming up in the next two weeks.` : undefined) : "Assign a vaccination plan to your batches on Vaccination & Farm Activity Schedules."}
                          action={!plan.length ? <Button asChild size="sm" variant="outline"><Link href="/poultry-lifecycle?tab=plans">Create vaccination schedule</Link></Button> : undefined} />
                      ) : (
                        <ul className="divide-y divide-slate-100">
                          {dueToday.slice(0, 8).map((r) => (
                            <li key={`${r.flockid}-${r.milestoneid}-${r.occurrence}`} className="flex items-center gap-2 px-4 py-2 text-sm">
                              <Pill tone={r.status === "Overdue" ? "bad" : "warn"}>{r.status === "Overdue" ? `${-r.daysuntildue}d late` : "Due"}</Pill>
                              <div className="min-w-0 flex-1"><div className="truncate font-medium">{r.title}</div><div className="truncate text-xs text-slate-500">{r.flockname}{r.batchcode ? ` · ${r.batchcode}` : ""} · due {r.duedate}</div></div>
                              {canCreate && <Button size="sm" variant="outline" className="h-7" onClick={() => recordPlanned(r)}>Record</Button>}
                            </li>
                          ))}
                          {dueToday.length > 8 && <li className="px-4 py-2 text-xs text-slate-500">+{dueToday.length - 8} more on the Planner</li>}
                        </ul>
                      )}
                    </Panel>

                    <Panel title="Stock needing attention" right={<button className="text-xs text-violet-700 hover:underline" onClick={() => setTab("stock")}>Medicine stock</button>}>
                      {attentionLots.length === 0 && attentionStock.length === 0 ? (
                        <Empty title={stock.length ? "All medicine stock is fine" : "No medicines yet"}
                          body={stock.length ? (summary?.lotsWithoutExpiry ? `${summary.lotsWithoutExpiry} lots have no expiry date recorded, so they cannot be warned about.` : undefined) : "Add a medicine, then record its purchase."}
                          action={!stock.length ? <Button size="sm" onClick={() => setAddOpen(true)}>Add medication</Button> : undefined} />
                      ) : (
                        <ul className="divide-y divide-slate-100">
                          {attentionStock.filter((s) => ["Low stock", "Out of stock"].includes(s.status)).slice(0, 4).map((s) => (
                            <li key={`s${s.itemid}`} className="flex items-center gap-2 px-4 py-2 text-sm">
                              <Pill tone={stateTone(s.status)}>{s.status}</Pill>
                              <div className="min-w-0 flex-1 truncate">{s.itemname} <span className="text-xs text-slate-500">{fmtQ(s.usable)} {s.unitofmeasure} usable</span></div>
                              <Button size="sm" variant="outline" className="h-7" onClick={() => openPurchase(s.itemid)}>Purchase more</Button>
                            </li>
                          ))}
                          {attentionLots.slice(0, 6).map((l) => (
                            <li key={`l${l.lotid}`} className="flex items-center gap-2 px-4 py-2 text-sm">
                              <Pill tone={stateTone(l.state)}>{l.state}</Pill>
                              <div className="min-w-0 flex-1 truncate">{l.itemname} <span className="text-xs text-slate-500">{l.lotnumber ?? `lot #${l.lotid}`} · {fmtQ(l.remainingqty)} {l.unitofmeasure}{l.expirydate ? ` · exp ${l.expirydate}` : ""}</span></div>
                              <button className="text-xs text-violet-700 hover:underline" onClick={() => setTab("stock")}>Review</button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Panel>

                    <WithdrawalPanel rows={withdrawal} compact />

                    <Panel title="Recent administrations" right={<button className="text-xs text-violet-700 hover:underline" onClick={() => setTab("administration")}>All</button>}>
                      {recent.length === 0 ? (
                        <Empty title="No administrations recorded yet" action={canCreate ? <Button size="sm" onClick={() => openRecord()}>Record first administration</Button> : undefined} />
                      ) : (
                        <ul className="divide-y divide-slate-100">
                          {recent.map((a) => (
                            <li key={a.id} className="flex cursor-pointer items-center gap-2 px-4 py-2 text-sm hover:bg-slate-50" onClick={() => setOpenAdmin(a)}>
                              <div className="w-20 shrink-0 tabular-nums text-xs text-slate-500">{a.administereddate}</div>
                              <div className="min-w-0 flex-1"><div className="truncate">{a.products}</div><div className="truncate text-xs text-slate-500">{a.admintype} · {a.scope === "Batch" ? a.batchname : a.flocks}</div></div>
                              <div className="tabular-nums text-xs">{fmt(a.totalcost)}</div>
                            </li>
                          ))}
                        </ul>
                      )}
                      {treatingNow.length > 0 && (
                        <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-600">
                          <span className="font-medium">Treated in the last 7 days:</span> {treatingNow.map(([who, what]) => `${who} (${what})`).join("; ")}
                        </div>
                      )}
                    </Panel>
                  </div>
                </TabsContent>

                <TabsContent value="stock" className="mt-3">
                  <StockTab stock={stock} lots={lots} businessDate={today} warnDays={summary?.expiryWarningDays ?? 60}
                    canEdit={canEdit} canCreate={canCreate} onChanged={refresh} onWarnDays={changeWarnDays}
                    onAdminister={(itemId) => openRecord({ itemId })} onBuy={openPurchase} onAdd={() => setAddOpen(true)} />
                </TabsContent>

                <TabsContent value="purchases" className="mt-3">
                  <PurchasesTab stock={stock} lots={lots} from={from} to={to} onRange={(a, b) => { setFrom(a); setTo(b) }}
                    canCreate={canCreate} onBuy={openPurchase} reloadKey={purchasesKey} />
                </TabsContent>

                <TabsContent value="images" className="mt-3">
                  <ImagesTab stock={stock} canEdit={canEdit} onChanged={refresh} />
                </TabsContent>

                <TabsContent value="administration" className="mt-3">
                  <AdministrationTab rows={admins} from={from} to={to} onRange={(a, b) => { setFrom(a); setTo(b) }}
                    canCreate={canCreate} canReverse={canReverse} onRecord={() => openRecord()} onChanged={refresh}
                    healthRecordId={healthRecordId} onClearHealth={() => setHealthRecordId(null)} />
                </TabsContent>

                <TabsContent value="planner" className="mt-3">
                  <PlannerTab plan={plan} history={history} stock={stock} today={today} canCreate={canCreate} canEdit={canEdit}
                    onRecord={recordPlanned} onChanged={load} onBuy={openPurchase} />
                </TabsContent>

              </>}
            </Tabs>
          </div>
        </main>
      </div>

      <RecordAdministrationDialog open={recordOpen} onOpenChange={setRecordOpen} stock={stock} businessDate={today}
        prefill={prefill} onSaved={async () => { refresh() }} />
      <AddMedicationDialog open={addOpen} onOpenChange={setAddOpen}
        onCreated={(itemId, buyNow) => { refresh(); if (buyNow) openPurchase(itemId) }} />
      <PoultryPurchaseDialog
        open={purchaseOpen}
        onOpenChange={setPurchaseOpen}
        items={purchaseItems}
        cashAccounts={cashAccounts}
        defaults={{ itemId: purchaseItemId }}
        defaultCashAccountId={defaultCashAccountId}
        onSaved={() => { refresh(); setPurchasesKey((k) => k + 1) }}
      />
      <AdministrationDetailDialog row={openAdmin} canReverse={canReverse} onClose={() => setOpenAdmin(null)} onChanged={refresh} />
    </div>
  )
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <MedicationsPage />
    </Suspense>
  )
}
