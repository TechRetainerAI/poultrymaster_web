"use client"

// Generic Stock Movements (574) -- every inventory change (purchases, sales,
// adjustments, internal use, losses) with a running balance per item. Manual
// movements carry an ADJ- reference, a reason, a status (Active / Reversed /
// Reversal), their acquisition value and the expense they put on the P&L,
// and can be reversed exactly from here.

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { ListFilters, filterByDateAndSearch } from "@/components/ui/list-filters"
import { SortableHeader, sortData, type SortDirection } from "@/components/ui/sortable-header"
import { usePagination } from "@/hooks/use-pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  ArrowLeft, ArrowRightLeft, Boxes, TrendingUp, TrendingDown, ArrowUpDown, Download, Plus, Eye, Undo2, AlertTriangle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { defaultReportRange } from "@/lib/date-ranges"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import { getStockMovementRows, type StockMovementRow } from "@/lib/api/generic-stock-movements"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { exportTableToPdf, type PdfExportOptions } from "@/lib/utils/pdf-export"
import { ProjectFilter } from "@/components/generic/projects/project-filter"
import { ProjectCell, ProjectHead, ProjectLabels, PROJECT_COLUMN_TITLE } from "@/components/generic/projects/project-column"
import { useProjectLabels } from "@/hooks/use-project-labels"
import { ALL_PROJECTS, type ProjectFilterValue } from "@/lib/generic/project-math"
import { ManualMovementDialog } from "@/components/generic/stock-movements/manual-movement-dialog"
import { ReverseMovementDialog } from "@/components/generic/stock-movements/reverse-movement-dialog"
import { MovementDetailsDialog } from "@/components/generic/stock-movements/movement-details-dialog"
import { fmtQty } from "@/components/generic/stock-movements/impact-panel"
import { TransferStockDialog, type TransferPrefill } from "@/components/generic/stock-movements/transfer-stock-dialog"
import { TransferDetailsDialog } from "@/components/generic/stock-movements/transfer-details-dialog"

const DEFAULT = defaultReportRange()

const MOVE_COLORS: Record<string, string> = {
  Purchase: "bg-blue-100 text-blue-700",
  PurchaseReversal: "bg-rose-100 text-rose-700",
  Sale: "bg-emerald-100 text-emerald-700",
  SaleReturn: "bg-violet-100 text-violet-700",
  AdjustmentIn: "bg-green-100 text-green-700",
  AdjustmentOut: "bg-amber-100 text-amber-700",
  InternalUse: "bg-amber-100 text-amber-700",
  Loss: "bg-red-100 text-red-700",
  Damage: "bg-red-100 text-red-700",
  OpeningStock: "bg-slate-200 text-slate-800",
  Return: "bg-violet-100 text-violet-700",
  Transfer: "bg-indigo-100 text-indigo-700",
  ProjectTransfer: "bg-indigo-100 text-indigo-700",
  ProjectTransferReversal: "bg-slate-200 text-slate-800",
}
const MOVE_COLOR_FALLBACK = "bg-slate-200 text-slate-800"

const STATUS_TONE: Record<string, string> = {
  Active: "bg-emerald-100 text-emerald-700",
  Reversed: "bg-rose-100 text-rose-700",
  Reversal: "bg-slate-200 text-slate-800",
}

/** What the type column shows: manual movements by their operation and reason. */
function typeLabel(r: StockMovementRow): string {
  if (r.status === "Reversal") return "Reversal"
  if ((r.isManual || r.isTransfer) && r.reasonLabel) return r.reasonLabel
  return r.movementType
}

export default function GenericStockMovementsPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const gh = useFmt()
  const { can } = usePermissions()
  const canCreate = can("generic.stock.create" as any)
  const canReverse = can("generic.stock.reverse" as any)

  const [rows, setRows] = useState<StockMovementRow[]>([])
  // The Project / contract column. 587: stock itself carries a scope, so a
  // movement shows whose stock it changed (one row, several projects when it
  // touched several). A sale still shows the project of the sale itself.
  const saleProjects = useProjectLabels("Sale", rows)
  const purchaseProjects = useProjectLabels("Purchase", rows)
  const showProject = saleProjects.enabled
  const scopeLabels = (r: StockMovementRow) => {
    const sc = r.scopes ?? []
    return sc.length > 1 || sc.some((x) => x.scopeKind !== "General")
      ? sc.map((x) => (sc.length > 1 ? `${x.scope} ${x.quantity > 0 ? "+" : "−"}${fmtQty(Math.abs(x.quantity))}` : x.scope))
      : []
  }
  const projectsOfMove = (r: StockMovementRow) =>
    r.referenceType === "Sale" ? saleProjects.labelsOf(r.referenceId)
      : scopeLabels(r).length > 0 ? scopeLabels(r)
      : r.referenceType === "Purchase" ? purchaseProjects.labelsOf(r.referenceId)
      : []
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [loading, setLoading] = useState(true)
  const [dateFrom, setDateFrom] = useState(DEFAULT.from)
  const [dateTo, setDateTo] = useState(DEFAULT.to)
  const [search, setSearch] = useState("")
  const [typeFilter, setTypeFilter] = useState("ALL")
  const [productFilter, setProductFilter] = useState("ALL")
  /** ALL / MANUAL (manual movements only) / Active / Reversed / Reversal */
  const [statusFilter, setStatusFilter] = useState("ALL")
  const [sortKey, setSortKey] = useState<string>("date")
  const [sortDir, setSortDir] = useState<SortDirection>("desc")
  const [projectFilter, setProjectFilter] = useState<ProjectFilterValue>(ALL_PROJECTS)

  const [manualOpen, setManualOpen] = useState(false)
  const [detailRow, setDetailRow] = useState<StockMovementRow | null>(null)
  const [reverseId, setReverseId] = useState<number | null>(null)
  const [focusId, setFocusId] = useState<number | null>(null)
  // 589: transfers between projects
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferPrefill, setTransferPrefill] = useState<TransferPrefill | null>(null)
  const [transferId, setTransferId] = useState<number | null>(null)
  const [transferReversing, setTransferReversing] = useState(false)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    // ?movement=123 (from a purchase's inventory usage) opens that movement.
    const m = Number(new URLSearchParams(window.location.search).get("movement"))
    if (m > 0) setFocusId(m)
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  // reload when the period changes
  useEffect(() => { if (!loading) void load() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dateFrom, dateTo])

  useEffect(() => {
    if (focusId == null || rows.length === 0) return
    const r = rows.find((x) => x.genericStockMovementId === focusId)
    if (r) { setDetailRow(r); setFocusId(null) }
  }, [focusId, rows])

  async function load() {
    setLoading(true)
    try {
      const [data, prods] = await Promise.all([
        getStockMovementRows(dateFrom, dateTo),
        getProducts().catch(() => []),
      ])
      setRows(data)
      setProducts(prods)
    } catch (e: any) {
      toast({ title: "Could not load stock movements", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setLoading(false) }
  }

  function openMovement(id: number) {
    const r = rows.find((x) => x.genericStockMovementId === id)
    if (r) setDetailRow(r)
    else toast({ title: "Outside this period", description: "Widen the date range to see that movement." })
  }

  const typeOptions = useMemo(() => [...new Set(rows.map(typeLabel))].sort(), [rows])

  const productOptions = useMemo(() => {
    const seen = new Map<number, string>()
    for (const r of rows) if (r.genericProductId && r.productName) seen.set(r.genericProductId, r.productName)
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [rows])

  const filtered = useMemo(() => {
    let data = rows
    if (typeFilter !== "ALL") data = data.filter((r) => typeLabel(r) === typeFilter)
    if (productFilter !== "ALL") data = data.filter((r) => String(r.genericProductId) === productFilter)
    if (statusFilter === "MANUAL") data = data.filter((r) => r.isManual || r.status === "Reversal")
    else if (statusFilter !== "ALL") data = data.filter((r) => r.status === statusFilter)
    // 587: by whose stock the movement changed
    if (projectFilter.kind === "general") {
      data = data.filter((r) => !(r.scopes ?? []).length || (r.scopes ?? []).some((x) => x.scopeKind === "General"))
    } else if (projectFilter.kind === "projects") {
      const ids = new Set(projectFilter.ids)
      data = data.filter((r) => (r.scopes ?? []).some((x) => x.projectId != null && ids.has(x.projectId)))
    }
    return filterByDateAndSearch(data, {
      search,
      searchKeys: ["productName", "movementType", "reason", "reasonLabel", "reference", "notes", "createdBy"],
      dateKey: "movementDate",
    })
  }, [rows, typeFilter, productFilter, statusFilter, projectFilter, search])

  const totals = useMemo(() => {
    let inQty = 0, outQty = 0, inVal = 0, outVal = 0, manual = 0, lossExpense = 0, reversed = 0
    for (const r of filtered) {
      // a transfer moves ownership only: company stock and value unchanged
      if (r.isTransfer) continue
      if (r.quantity > 0) { inQty += r.quantity; inVal += Math.abs(r.acquisitionValue ?? r.totalCostValue ?? 0) }
      else { outQty += Math.abs(r.quantity); outVal += Math.abs(r.acquisitionValue ?? r.totalCostValue ?? 0) }
      if (r.isManual) manual++
      if (r.status === "Reversed") reversed++
      if (r.isManual || r.status === "Reversal") lossExpense += r.recognizedExpense ?? 0
    }
    return { inQty, outQty, inVal, outVal, netQty: inQty - outQty, manual, lossExpense, reversed }
  }, [filtered])

  const sorted = useMemo(
    () => sortData(filtered, sortKey, sortDir, (item: any, key: string) => {
      switch (key) {
        case "date": return new Date(item.movementDate).getTime() * 1e3 + (item.genericStockMovementId % 1000)
        case "product": return item.productName ?? ""
        case "type": return typeLabel(item)
        case "qty": return item.quantity
        case "balance": return item.runningBalance
        case "cost": return Math.abs(item.acquisitionValue ?? item.totalCostValue ?? 0)
        case "expense": return item.recognizedExpense ?? 0
        default: return item[key]
      }
    }),
    [filtered, sortKey, sortDir],
  )

  const pg = usePagination(sorted)
  const unknownCostRows = rows.filter((r) => r.needsValuation && r.status !== "Reversed").length

  function doExport() {
    const opts: PdfExportOptions = {
      title: "Stock Movements",
      subtitle: `${dateFrom} to ${dateTo}`,
      columns: [
        { header: "Date", key: "movementDate", width: 70 },
        { header: "Reference", key: "reference", width: 55 },
        { header: "Product", key: "productName", width: 100 },
        { header: "Type / reason", key: "typeLabel", width: 90 },
        { header: "Qty", key: "quantity", width: 40, align: "right" },
        { header: "Balance", key: "runningBalance", width: 45, align: "right" },
        { header: "Value", key: "value", width: 60, align: "right", format: "currency" },
        { header: "P&L expense", key: "recognizedExpense", width: 60, align: "right", format: "currency" },
        { header: "Status", key: "status", width: 50 },
        { header: "By", key: "createdBy", width: 60 },
      ],
      rows: sorted.map((r) => ({
        ...r,
        movementDate: fmtDateTime(r.movementDate, r),
        reference: r.reference ?? "",
        typeLabel: typeLabel(r),
        value: Math.abs(r.acquisitionValue ?? r.totalCostValue ?? 0),
        status: r.status ?? "",
        createdBy: r.createdBy ?? "",
      })),
    }
    exportTableToPdf(opts)
  }

  const reversible = (r: StockMovementRow) => canReverse && (r.isManual || r.isTransfer) && r.status === "Active"
  // transfer rows open the transfer, not the movement
  const view = (r: StockMovementRow) => {
    if (r.isTransfer && r.transferId) { setTransferReversing(false); setTransferId(r.transferId) } else setDetailRow(r)
  }
  const reverse = (r: StockMovementRow) => {
    if (r.isTransfer && r.transferId) { setTransferReversing(true); setTransferId(r.transferId) } else setReverseId(r.genericStockMovementId)
  }
  const qtyText = (r: StockMovementRow) =>
    r.isTransfer ? `${fmtQty(r.transferQuantity ?? 0)} moved` : `${r.quantity >= 0 ? "+" : "−"}${fmtQty(Math.abs(r.quantity))}`
  const valueOf = (r: StockMovementRow) => {
    const v = r.acquisitionValue ?? r.totalCostValue
    return v == null ? "—" : gh(Math.abs(v))
  }

  const Kpi = ({ icon: Icon, label, value, sub, tone }: { icon: any; label: string; value: string; sub?: string; tone?: string }) => (
    <Card><CardContent className="p-3">
      <div className="flex items-center gap-1 text-[11px] uppercase tracking-wide text-slate-500"><Icon className="h-3.5 w-3.5" /> {label}</div>
      <div className={cn("mt-1 text-lg font-semibold tabular-nums", tone ?? "text-slate-900")}>{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </CardContent></Card>
  )

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-3 md:p-4 space-y-3">

          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
              <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                <ArrowUpDown className="h-6 w-6 text-emerald-600" /> Stock Movements
              </h1>
              <p className="text-xs text-slate-500">
                Every inventory change — purchases, sales, manual adjustments, internal use and losses — with the stock after each one.
              </p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" variant="outline" onClick={doExport} disabled={loading || sorted.length === 0}>
                <Download className="h-4 w-4 mr-1" /> Export PDF
              </Button>
              {showProject && (
                <Button size="sm" variant="outline" onClick={() => router.push("/generic-stock-by-project")}>
                  <Boxes className="h-4 w-4 mr-1" /> Stock by project
                </Button>
              )}
              {canCreate && showProject && (
                <Button size="sm" variant="outline" onClick={() => { setTransferPrefill(null); setTransferOpen(true) }}>
                  <ArrowRightLeft className="h-4 w-4 mr-1" /> Transfer stock
                </Button>
              )}
              {canCreate && (
                <Button size="sm" onClick={() => setManualOpen(true)}>
                  <Plus className="h-4 w-4 mr-1" /> Record Manual Movement
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
            <Kpi icon={TrendingUp} label="Stock in" value={`${fmtQty(totals.inQty)} units`} sub={gh(totals.inVal)} tone="text-emerald-700" />
            <Kpi icon={TrendingDown} label="Stock out" value={`${fmtQty(totals.outQty)} units`} sub={gh(totals.outVal)} tone="text-red-700" />
            <Kpi icon={Boxes} label="Net change" value={`${totals.netQty >= 0 ? "+" : ""}${fmtQty(totals.netQty)} units`}
                 tone={totals.netQty >= 0 ? "text-emerald-700" : "text-red-700"} />
            <Kpi icon={ArrowUpDown} label="Movements" value={String(filtered.length)} sub={`${totals.manual} manual`} />
            <Kpi icon={AlertTriangle} label="Adjustment expense" value={gh(totals.lossExpense)} sub="Net P&L effect of manual movements"
                 tone={totals.lossExpense > 0 ? "text-red-700" : "text-slate-900"} />
            <Kpi icon={Undo2} label="Reversed" value={String(totals.reversed)} sub="manual movements" />
          </div>

          {unknownCostRows > 0 && (
            <p className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {unknownCostRows} manual movement{unknownCostRows === 1 ? "" : "s"} in this period added stock with an UNKNOWN cost.
              Profit on that stock is not reliable until it is valued.
            </p>
          )}

          <ListFilters
            search={search} setSearch={setSearch}
            searchPlaceholder="Search product, reference, reason, user…"
            dateFrom={dateFrom} setDateFrom={setDateFrom}
            dateTo={dateTo} setDateTo={setDateTo}
          />

          {loading ? (
            <Card><CardContent className="py-12 text-center text-slate-600">Loading stock movements…</CardContent></Card>
          ) : rows.length === 0 ? (
            <Card><CardContent className="py-12 text-center text-slate-500">No stock movements in this period.</CardContent></Card>
          ) : (
            <Card>
              <CardHeader className="pb-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="text-base">Movement History</CardTitle>
                    <CardDescription className="text-xs">{sorted.length} movement(s)</CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Select value={productFilter} onValueChange={setProductFilter}>
                      <SelectTrigger className="h-8 w-full sm:w-[14rem]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All products</SelectItem>
                        {productOptions.map(([id, name]) => <SelectItem key={id} value={String(id)}>{name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Select value={typeFilter} onValueChange={setTypeFilter}>
                      <SelectTrigger className="h-8 w-full sm:w-[12rem]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All types</SelectItem>
                        {typeOptions.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger className="h-8 w-full sm:w-[12rem]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All movements</SelectItem>
                        <SelectItem value="MANUAL">Manual adjustments</SelectItem>
                        <SelectItem value="Active">Active (manual)</SelectItem>
                        <SelectItem value="Reversed">Reversed</SelectItem>
                        <SelectItem value="Reversal">Reversal entries</SelectItem>
                      </SelectContent>
                    </Select>
                    <ProjectFilter value={projectFilter} onChange={setProjectFilter} />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0 md:p-2">
                <MobileCardList
                  defaultOpen
                  striped
                  stripeAccent="blue"
                  items={pg.pageItems}
                  pagination={pg.paginationProps}
                  getKey={(r: StockMovementRow) => r.genericStockMovementId}
                  primary={(r: StockMovementRow) => r.productName ?? `Product #${r.genericProductId}`}
                  secondary={(r: StockMovementRow) => `${r.reference ? `${r.reference} · ` : ""}${fmtDateTime(r.movementDate, r)}`}
                  trailing={(r: StockMovementRow) => (
                    <div className="flex flex-col items-end gap-1">
                      <Badge className={MOVE_COLORS[r.movementType] ?? MOVE_COLOR_FALLBACK}>{typeLabel(r)}</Badge>
                      {r.status && <Badge className={STATUS_TONE[r.status]}>{r.status}</Badge>}
                    </div>
                  )}
                  highlights={(r: StockMovementRow) => [
                    { label: r.isTransfer ? "Transfer" : r.quantity >= 0 ? "In" : "Out", value: r.isTransfer ? `${qtyText(r)} · ${r.transferFrom} → ${r.transferTo}` : qtyText(r), accent: r.isTransfer ? "blue" : r.quantity >= 0 ? "emerald" : "rose" },
                    { label: "Balance", value: fmtQty(r.runningBalance), accent: "blue" as const },
                    ...(r.recognizedExpense ? [{ label: "P&L", value: gh(r.recognizedExpense), accent: "rose" as const }] : []),
                  ]}
                  details={(r: StockMovementRow) => [
                    { label: "Value", value: valueOf(r) },
                    { label: "Reason", value: r.reason ?? "—" },
                    ...(showProject ? [{ label: PROJECT_COLUMN_TITLE, value: <ProjectLabels labels={projectsOfMove(r)} /> }] : []),
                    { label: "By", value: r.createdBy ?? "—" },
                    { label: "Notes", value: r.notes ?? "—" },
                    { label: "", value: (
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => view(r)}><Eye className="h-4 w-4 mr-1" />View</Button>
                        <ViewImpactButton type="stock-movement" id={r.genericStockMovementId} label className="border" />
                        {reversible(r) && (
                          <Button size="sm" variant="outline" className="border-rose-200 text-rose-700" onClick={() => reverse(r)}>
                            <Undo2 className="h-4 w-4 mr-1" />Reverse
                          </Button>
                        )}
                      </div>
                    ) },
                  ]}
                  desktopTable={
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {([
                              ["date", "Date", ""],
                              ["product", "Product", ""],
                              ["type", "Type / reason", ""],
                              ["qty", "Qty", "text-right [&>div]:justify-end"],
                              ["balance", "Balance", "text-right [&>div]:justify-end"],
                              ["cost", "Value", "text-right [&>div]:justify-end"],
                              ["expense", "P&L expense", "text-right [&>div]:justify-end"],
                            ] as const).map(([key, label, cls]) => (
                              <SortableHeader
                                key={key} label={label} sortKey={key}
                                currentSort={sortKey} currentDirection={sortDir}
                                onSort={(k) => {
                                  if (k === sortKey) setSortDir(sortDir === "asc" ? "desc" : "asc")
                                  else { setSortKey(k); setSortDir("asc") }
                                }}
                                className={cls}
                              />
                            ))}
                            {showProject && <ProjectHead />}
                            <TableHead>Status</TableHead>
                            <TableHead>By</TableHead>
                            <TableHead className="text-right">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pg.pageItems.map((r: StockMovementRow) => (
                            <TableRow key={r.genericStockMovementId} className={cn(r.status === "Reversed" && "opacity-70")}>
                              <TableCell className="whitespace-nowrap">
                                {fmtDateTime(r.movementDate, r)}
                                {r.reference && <div className="text-xs text-slate-500">{r.reference}</div>}
                              </TableCell>
                              <TableCell className="font-medium">
                                {r.productName ?? `#${r.genericProductId}`}
                                {r.tracking && r.tracking.count > 0 && (
                                  <div className="text-[11px] font-normal text-slate-500">
                                    {r.tracking.rows.map((t) => t.unitId ? t.label : `${t.label} × ${Math.abs(t.quantity)}`).join(", ")}
                                    {r.tracking.count > r.tracking.rows.length && ` +${r.tracking.count - r.tracking.rows.length} more`}
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="max-w-[14rem]">
                                <Badge className={MOVE_COLORS[r.movementType] ?? MOVE_COLOR_FALLBACK}>{typeLabel(r)}</Badge>
                                {r.isCorrection && <span className="ml-1 text-[11px] text-slate-500">correction</span>}
                                {r.needsValuation && <span className="ml-1 text-[11px] text-amber-700">cost unknown</span>}
                                {!r.isManual && r.reason && <div className="mt-0.5 truncate text-xs text-slate-500" title={r.reason}>{r.reason}</div>}
                              </TableCell>
                              <TableCell className={cn("text-right tabular-nums font-medium", r.isTransfer ? "text-indigo-700" : r.quantity >= 0 ? "text-emerald-700" : "text-red-600")}>
                                {qtyText(r)}
                                {r.isTransfer && <div className="text-[11px] font-normal text-slate-500">{r.transferFrom} → {r.transferTo}</div>}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{fmtQty(r.runningBalance)}</TableCell>
                              <TableCell className="text-right tabular-nums">{valueOf(r)}</TableCell>
                              <TableCell className={cn("text-right tabular-nums", r.recognizedExpense > 0 ? "text-red-600" : r.recognizedExpense < 0 ? "text-emerald-700" : "text-slate-400")}>
                                {r.recognizedExpense ? gh(r.recognizedExpense) : "—"}
                              </TableCell>
                              {showProject && <ProjectCell labels={projectsOfMove(r)} />}
                              <TableCell>{r.status && <Badge className={STATUS_TONE[r.status]}>{r.status}</Badge>}</TableCell>
                              <TableCell className="text-sm text-slate-600">{r.createdBy ?? "—"}</TableCell>
                              <TableCell className="text-right whitespace-nowrap">
                                <Button size="icon" variant="ghost" className="h-8 w-8" title="View" onClick={() => view(r)}>
                                  <Eye className="h-4 w-4" />
                                </Button>
                                <ViewImpactButton type="stock-movement" id={r.genericStockMovementId} />
                                {reversible(r) && (
                                  <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" title={r.isTransfer ? "Reverse transfer" : "Reverse movement"}
                                          onClick={() => reverse(r)}>
                                    <Undo2 className="h-4 w-4" />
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
          )}
        </main>
      </div>

      <ManualMovementDialog open={manualOpen} onOpenChange={setManualOpen} products={products} onPosted={() => void load()}
                            onTransfer={showProject ? (p) => { setTransferPrefill(p); setTransferOpen(true) } : undefined} />
      <MovementDetailsDialog
        row={detailRow}
        onClose={() => setDetailRow(null)}
        onOpenMovement={openMovement}
        onReverse={(id) => { setDetailRow(null); setReverseId(id) }}
      />
      <ReverseMovementDialog movementId={reverseId} onClose={() => setReverseId(null)} onReversed={() => void load()} />
      <TransferStockDialog open={transferOpen} onOpenChange={setTransferOpen} products={products} prefill={transferPrefill} onPosted={() => void load()} />
      <TransferDetailsDialog transferId={transferId} startReversing={transferReversing} canReverse={canReverse}
                             onClose={() => setTransferId(null)} onReversed={() => void load()} />
    </div>
  )
}
