"use client"

export const dynamic = "force-dynamic"

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Check, Eye, ImageIcon, Loader2, Package, Pencil, Plus, ArrowLeft, RotateCcw, Undo2, Briefcase, ArrowRightLeft, Trash2 } from "lucide-react"
import { ChangeCostRecognitionDialog, useCostRecognitionAccess } from "@/components/generic/cost-recognition"
import { ChangeProjectDialog, type ChangeProjectTarget } from "@/components/generic/projects/change-project-dialog"
import { ReversePurchaseDialog } from "@/components/purchases/reverse-purchase-dialog"
import { getSelectedCurrency } from "@/lib/utils/currency"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { getUserContext } from "@/lib/api/config"

/** A link to the purchase's receipt photo, when it has one. */
function ReceiptLink({ path }: { path?: string | null }) {
  const url = toReceiptViewUrl(path, getUserContext().farmId)
  if (!url) return null
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
       className="inline-flex shrink-0 align-middle text-blue-600 hover:text-blue-800" title="View receipt">
      <ImageIcon className="h-4 w-4" />
    </a>
  )
}
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { CancelPurchaseDialog } from "@/components/generic/cancel-purchase-dialog"
import { approvePurchase, getPurchases, type GenericPurchase } from "@/lib/api/generic"
import { ListFilters, filterByDateAndSearch } from "@/components/ui/list-filters"
import { usePagination } from "@/hooks/use-pagination"
import { SortableHeader, type SortDirection, toggleSort, sortData } from "@/components/ui/sortable-header"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { ProjectFilter } from "@/components/generic/projects/project-filter"
import { useProjectLabels } from "@/hooks/use-project-labels"
import { ProjectCell, ProjectHead, ProjectLabels, PROJECT_COLUMN_TITLE } from "@/components/generic/projects/project-column"
import { ALL_PROJECTS, type ProjectFilterValue } from "@/lib/generic/project-math"

const STATUS_FILTERS = ["All", "Draft", "Approved", "Cancelled"] as const

function StatusBadge({ p }: { p: GenericPurchase }) {
  if (p.purchaseReversalId) return <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-600">Reversed</Badge>
  return <Badge className={badgeClass(p.status)}>{p.status}</Badge>
}

function badgeClass(s: string) {
  switch (s) {
    case "Approved":  return "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
    case "Cancelled": return "bg-rose-100 text-rose-800 hover:bg-rose-100"
    default:          return "bg-slate-100 text-slate-800 hover:bg-slate-100"
  }
}

// Same rule as the Purchases tab on Inventory: something still owed on a live purchase.
const isUnpaid = (p: GenericPurchase) => p.status !== "Cancelled" && (p.balance ?? 0) > 0

function GenericPurchasesPageInner() {
  const router = useRouter()
  const sp = useSearchParams()
  const status = sp.get("status") || "All"
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const fmt = useFmt()
  const { toast } = useToast()
  const permissions = usePermissions()
  const canCreate = permissions.can("generic.purchases.create" as any)
  const canApprove = permissions.can("generic.purchases.approve" as any)
  const [rows, setRows] = useState<GenericPurchase[]>([])
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [payFilter, setPayFilter] = useState<"all" | "unpaid" | "paid">("all")
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try {
      const data = await getPurchases(status === "All" ? null : status)
      setRows(data)
    } catch (e: any) {
      toast({ title: "Could not load purchases", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, router, status])

  // 483: Project / Contract filter (hidden unless the module is on).
  const [projectFilter, setProjectFilter] = useState<ProjectFilterValue>(ALL_PROJECTS)
  const projectLabels = useProjectLabels("Purchase", rows)
  const visibleRows = useMemo(
    () => filterByDateAndSearch(rows, {
      search, dateFrom, dateTo,
      searchKeys: ["supplierName", "status", "notes"],
      dateKey: "purchaseDate",
    })
      .filter((p) => projectLabels.matches(p.genericPurchaseId, projectFilter))
      .filter((p) => payFilter === "all" || (payFilter === "unpaid" ? isUnpaid(p) : !isUnpaid(p))),
    [rows, search, dateFrom, dateTo, projectLabels, projectFilter, payFilter],
  )
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDirection>(null)
  const handleSort = (key: string) => { const n = toggleSort(key, sortKey, sortDir); setSortKey(n.key); setSortDir(n.direction) }
  const sortedRows = useMemo(() => sortData(visibleRows as any[], sortKey, sortDir) as typeof visibleRows, [visibleRows, sortKey, sortDir])
  const pg = usePagination(sortedRows, 25)

  const unpaidCount = useMemo(() => rows.filter(isUnpaid).length, [rows])

  // Same actions as the Purchases tab on Inventory: reverse, change project,
  // change cost recognition, cancel a draft.
  const [reverseTarget, setReverseTarget] = useState<GenericPurchase | null>(null)
  const recAccess = useCostRecognitionAccess()
  const [recognitionFor, setRecognitionFor] = useState<GenericPurchase | null>(null)
  const [projectFor, setProjectFor] = useState<ChangeProjectTarget | null>(null)

  const [cancelId, setCancelId] = useState<number | null>(null)
  const onCancel = (id: number) => setCancelId(id)

  const onApprove = async (id: number) => {
    try {
      await approvePurchase(id)
      toast({ title: `Purchase #${id} approved`, description: "Inventory and cash/supplier balances updated." })
      await load()
    } catch (e: any) {
      toast({ title: "Approve failed", description: e?.message ?? String(e), variant: "destructive" })
    }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between flex-wrap gap-2">
            <div>
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <Package className="h-6 w-6 text-orange-600" /> Purchases
              </h1>
              <p className="text-sm text-slate-500">{rows.length} purchase(s)</p>
            </div>
            {canCreate && <Button asChild className="w-full sm:w-auto h-11 sm:h-10"><Link href="/generic-purchases/new"><Plus className="h-4 w-4 mr-1" />New purchase</Link></Button>}
          </div>

          <ListFilters
            search={search} setSearch={setSearch}
            dateFrom={dateFrom} setDateFrom={setDateFrom}
            dateTo={dateTo} setDateTo={setDateTo}
            searchPlaceholder="Search supplier, status or notes" searchWidthClassName="sm:w-[220px]"
            leading={<>
              <Select value={payFilter} onValueChange={(v) => setPayFilter(v as typeof payFilter)}>
                <SelectTrigger className="w-full sm:w-[150px]" aria-label="Payment state"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All ({rows.length})</SelectItem>
                  <SelectItem value="unpaid">Unpaid ({unpaidCount})</SelectItem>
                  <SelectItem value="paid">Paid ({rows.length - unpaidCount})</SelectItem>
                </SelectContent>
              </Select>
              <Select value={status}
                onValueChange={(s) => router.replace(s === "All" ? "/generic-purchases" : `/generic-purchases?status=${s}`)}>
                <SelectTrigger className="w-full sm:w-[150px]" aria-label="Record status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUS_FILTERS.map((s) => <SelectItem key={s} value={s}>{s === "All" ? "All status" : s}</SelectItem>)}
                </SelectContent>
              </Select>
            </>}
            extras={<ProjectFilter value={projectFilter} onChange={setProjectFilter} showWhenDisabled />}
          />

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
          ) : rows.length === 0 ? (
            <Card><CardContent className="py-8 text-center text-slate-500">No purchases yet.</CardContent></Card>
          ) : (
            <>
            <Card>
              <CardContent className="p-0">
                <MobileCardList
                  items={pg.pageItems}
                  pagination={pg.paginationProps}
                  getKey={(p) => p.genericPurchaseId}
                  primary={(p) => `#${p.genericPurchaseId} · ${p.supplierName ?? "–"}`}
                  secondary={(p) => (
                    <>
                      <span>{fmtDateTime(p.purchaseDate, p)}</span>
                      {p.invoiceNumber && <><span>·</span><span className="text-xs">Inv {p.invoiceNumber}</span></>}
                      <ReceiptLink path={p.receiptUrl} />
                    </>
                  )}
                  trailing={(p) => <StatusBadge p={p} />}
                  details={(p) => [
                    { label: "Date", value: fmtDateTime(p.purchaseDate, p) },
                    { label: "Supplier", value: p.supplierName ?? "–" },
                    ...(projectLabels.enabled ? [{ label: PROJECT_COLUMN_TITLE, value: <ProjectLabels labels={projectLabels.labelsOf(p.genericPurchaseId)} /> }] : []),
                    { label: "Invoice", value: p.invoiceNumber ?? "–" },
                    { label: "Total", value: fmt(p.totalAmount) },
                    { label: "Paid", value: fmt(p.amountPaid) },
                    { label: "Balance", value: <span className={p.balance > 0 ? "text-rose-700 font-semibold" : ""}>{fmt(p.balance)}</span> },
                  ]}
                  actions={(p) => (
                    <>
                      <Button asChild size="sm" variant="outline" className="flex-1 h-10">
                        <Link href={`/generic-purchases/${p.genericPurchaseId}`}><Eye className="h-4 w-4 mr-1" /> View</Link>
                      </Button>
                      <ViewImpactButton type="purchase" id={p.genericPurchaseId} label className="flex-1 h-10 border" />
                      {canCreate && !!p.purchaseReversalId && !p.correctedByPurchaseId && (
                        <Button asChild size="sm" variant="outline" className="flex-1 h-10">
                          <Link href={`/generic-purchases/new?corrects=${p.genericPurchaseId}`}><RotateCcw className="h-4 w-4 mr-1" /> Edit &amp; repost</Link>
                        </Button>
                      )}
                      {p.status === "Draft" && (
                        <Button asChild size="sm" variant="outline" className="flex-1 h-10">
                          <Link href={`/generic-purchases/new?edit=${p.genericPurchaseId}`}><Pencil className="h-4 w-4 mr-1" /> Edit</Link>
                        </Button>
                      )}
                      {canApprove && p.status === "Draft" && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button size="sm" variant="outline" className="flex-1 h-10 text-emerald-700 border-emerald-200">
                              <Check className="h-4 w-4 mr-1" /> Approve
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Approve purchase #{p.genericPurchaseId}?</AlertDialogTitle>
                              <AlertDialogDescription>Inventory will go up, cash will go down by the amount paid, and any unpaid balance will be added to the supplier ledger. All atomic.</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction onClick={() => onApprove(p.genericPurchaseId)}>Approve</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                      {p.status === "Draft" && (
                        <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600" onClick={() => onCancel(p.genericPurchaseId)}>
                          <Trash2 className="h-4 w-4 mr-1" /> Cancel
                        </Button>
                      )}
                      {projectLabels.enabled && p.status === "Approved" && !p.purchaseReversalId && (
                        <Button size="sm" variant="outline" className="flex-1 h-10"
                          onClick={() => setProjectFor({ kind: "Purchase", id: p.genericPurchaseId, label: `Purchase #${p.genericPurchaseId}` })}>
                          <Briefcase className="h-4 w-4 mr-1" /> Project
                        </Button>
                      )}
                      {recAccess.view && p.status === "Approved" && !p.purchaseReversalId && (
                        <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => setRecognitionFor(p)}>
                          <ArrowRightLeft className="h-4 w-4 mr-1" /> Recognition
                        </Button>
                      )}
                      {p.status === "Approved" && !p.purchaseReversalId && (
                        <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600" onClick={() => setReverseTarget(p)}>
                          <Undo2 className="h-4 w-4 mr-1" /> Reverse
                        </Button>
                      )}
                    </>
                  )}
                  desktopTable={
                    <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <SortableHeader label="#" sortKey="genericPurchaseId" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                          <SortableHeader label="Date" sortKey="purchaseDate" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                          <SortableHeader label="Supplier" sortKey="supplierName" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                          {projectLabels.enabled && <ProjectHead />}
                          <SortableHeader label="Invoice" sortKey="invoiceNumber" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                          <SortableHeader label="Total" sortKey="totalAmount" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="text-right" />
                          <SortableHeader label="Paid" sortKey="amountPaid" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="text-right" />
                          <SortableHeader label="Balance" sortKey="balance" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="text-right" />
                          <SortableHeader label="Status" sortKey="status" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                          <TableHead></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pg.pageItems.map((p) => (
                          <TableRow key={p.genericPurchaseId}>
                            <TableCell>
                              <Link href={`/generic-purchases/${p.genericPurchaseId}`} className="text-emerald-700 underline">#{p.genericPurchaseId}</Link>
                            </TableCell>
                            <TableCell>{fmtDateTime(p.purchaseDate, p)}</TableCell>
                            <TableCell>{p.supplierName ?? "–"}</TableCell>
                            {projectLabels.enabled && <ProjectCell labels={projectLabels.labelsOf(p.genericPurchaseId)} />}
                            <TableCell><span className="inline-flex items-center gap-1.5">{p.invoiceNumber ?? "–"}<ReceiptLink path={p.receiptUrl} /></span></TableCell>
                            <TableCell className="text-right">{fmt(p.totalAmount)}</TableCell>
                            <TableCell className="text-right">{fmt(p.amountPaid)}</TableCell>
                            <TableCell className={`text-right ${p.balance > 0 ? "text-rose-700 font-semibold" : ""}`}>{fmt(p.balance)}</TableCell>
                            <TableCell><StatusBadge p={p} /></TableCell>
                            <TableCell>
                              <Button asChild size="icon" variant="ghost" className="h-8 w-8 mr-1.5" title="View purchase">
                                <Link href={`/generic-purchases/${p.genericPurchaseId}`}><Eye className="h-4 w-4" /></Link>
                              </Button>
                              <ViewImpactButton type="purchase" id={p.genericPurchaseId} className="h-8 w-8 mr-1.5" />
                              {canCreate && !!p.purchaseReversalId && !p.correctedByPurchaseId && (
                                <Button asChild size="sm" variant="outline" className="mr-1.5" title="Enter this purchase again, corrected">
                                  <Link href={`/generic-purchases/new?corrects=${p.genericPurchaseId}`}><RotateCcw className="h-3 w-3 mr-1" />Edit &amp; repost</Link>
                                </Button>
                              )}
                              {p.status === "Draft" && (
                                <Button asChild size="sm" variant="outline" className="mr-1.5">
                                  <Link href={`/generic-purchases/new?edit=${p.genericPurchaseId}`}><Pencil className="h-3 w-3 mr-1" />Edit</Link>
                                </Button>
                              )}
                              {canApprove && p.status === "Draft" && (
                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <Button size="sm" variant="default" className="bg-emerald-600 hover:bg-emerald-700"><Check className="h-3 w-3 mr-1" />Approve</Button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent>
                                    <AlertDialogHeader>
                                      <AlertDialogTitle>Approve purchase #{p.genericPurchaseId}?</AlertDialogTitle>
                                      <AlertDialogDescription>Inventory will go up, cash will go down by the amount paid, and any unpaid balance will be added to the supplier ledger. All atomic.</AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                                      <AlertDialogAction onClick={() => onApprove(p.genericPurchaseId)}>Approve</AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              )}
                              {p.status === "Draft" && (
                                <Button size="icon" variant="ghost" className="h-8 w-8 ml-1.5" title="Cancel purchase" onClick={() => onCancel(p.genericPurchaseId)}>
                                  <Trash2 className="h-4 w-4 text-red-500" />
                                </Button>
                              )}
                              {projectLabels.enabled && p.status === "Approved" && !p.purchaseReversalId && (
                                <Button size="icon" variant="ghost" className="h-8 w-8 mr-1.5" title="Change project / contract (no reversal needed)"
                                  onClick={() => setProjectFor({ kind: "Purchase", id: p.genericPurchaseId, label: `Purchase #${p.genericPurchaseId}` })}>
                                  <Briefcase className="h-4 w-4 text-indigo-700" />
                                </Button>
                              )}
                              {recAccess.view && p.status === "Approved" && !p.purchaseReversalId && (
                                <Button size="icon" variant="ghost" className="h-8 w-8 mr-1.5" title="Change cost recognition (no reversal needed)" onClick={() => setRecognitionFor(p)}>
                                  <ArrowRightLeft className="h-4 w-4 text-teal-700" />
                                </Button>
                              )}
                              {p.status === "Approved" && !p.purchaseReversalId && (
                                <Button size="icon" variant="ghost" className="h-8 w-8 mr-1.5" title="Reverse purchase" onClick={() => setReverseTarget(p)}>
                                  <Undo2 className="h-4 w-4 text-red-500" />
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    </div>
                  }
                />
              </CardContent>
            </Card>
            </>
          )}
        </main>
      </div>

      <ChangeProjectDialog target={projectFor}
        onOpenChange={(o) => { if (!o) { setProjectFor(null); void projectLabels.reload() } }} />
      <ChangeCostRecognitionDialog
        purchaseId={recognitionFor?.genericPurchaseId ?? null}
        open={!!recognitionFor}
        onOpenChange={(o) => { if (!o) { setRecognitionFor(null); void load() } }}
      />
      {cancelId != null && (
        <CancelPurchaseDialog purchaseId={cancelId} onClose={() => setCancelId(null)} onCancelled={load} />
      )}
      <ReversePurchaseDialog
        open={!!reverseTarget}
        module="generic"
        purchaseId={reverseTarget?.genericPurchaseId ?? null}
        purchaseLabel={reverseTarget ? `#${reverseTarget.genericPurchaseId}` : ""}
        farmId={getUserContext().farmId ?? ""}
        userId={getUserContext().userId ?? undefined}
        currencyCode={getSelectedCurrency()}
        onOpenChange={(o) => { if (!o) setReverseTarget(null) }}
        onReversed={async ({ reversal }) => {
          setReverseTarget(null)
          toast({
            title: `Purchase reversed${reversal?.reversalNumber ? ` (${reversal.reversalNumber})` : ""}`,
            description: reversal
              ? [reversal.refunded > 0 ? `${fmt(reversal.refunded)} refunded` : "",
                 reversal.creditCreated > 0 ? `${fmt(reversal.creditCreated)} kept as supplier credit` : ""]
                  .filter(Boolean).join(" · ") || "Stock taken back out; nothing was paid."
              : undefined,
          })
          await load()
        }}
      />
    </div>
  )
}

export default function GenericPurchasesPage() {
  return (
    <Suspense fallback={<div className="p-6 text-slate-500">Loading...</div>}>
      <GenericPurchasesPageInner />
    </Suspense>
  )
}
