"use client"

// Product Tracker — the complete stock history of one product: every movement
// (purchases, sales, adjustments, transfers, returns, internal use…) with a
// running balance.
//
// The running balance starts at 0: opening stock is itself a movement
// (OpeningStock), and the product's current stock is the sum of all its
// movements. Starting from product.openingStock counted it twice.

import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Check, CheckCircle2, ChevronsUpDown, Download, History, Package, Search, X,
} from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { usePagination } from "@/hooks/use-pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { getStockMovements, getProducts, type GenericStockMovement, type GenericProduct } from "@/lib/api/generic"
import { getScopeStock } from "@/lib/api/generic-inventory-visibility"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { exportTableToPdf, type PdfExportOptions } from "@/lib/utils/pdf-export"

// ---- movement types -----------------------------------------------------------
// Friendly name + badge tone per stored movement type. Unknown types get a
// readable name from their CamelCase and a neutral badge.
const MOVE_META: Record<string, { label: string; tone: string }> = {
  OpeningStock: { label: "Opening stock", tone: "bg-slate-100 text-slate-700 border-slate-200" },
  "Opening Stock": { label: "Opening stock", tone: "bg-slate-100 text-slate-700 border-slate-200" },
  PurchaseIn: { label: "Purchase", tone: "bg-blue-50 text-blue-700 border-blue-200" },
  Purchase: { label: "Purchase", tone: "bg-blue-50 text-blue-700 border-blue-200" },
  PurchaseReversal: { label: "Purchase reversed", tone: "bg-slate-100 text-slate-700 border-slate-200" },
  SaleOut: { label: "Sale", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  Sale: { label: "Sale", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ReturnIn: { label: "Customer return", tone: "bg-violet-50 text-violet-700 border-violet-200" },
  Return: { label: "Return", tone: "bg-violet-50 text-violet-700 border-violet-200" },
  SupplierReturnOut: { label: "Returned to supplier", tone: "bg-violet-50 text-violet-700 border-violet-200" },
  AdjustmentIn: { label: "Adjustment (+)", tone: "bg-green-50 text-green-700 border-green-200" },
  AdjustmentUp: { label: "Adjustment (+)", tone: "bg-green-50 text-green-700 border-green-200" },
  AdjustmentOut: { label: "Adjustment (−)", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  AdjustmentDown: { label: "Adjustment (−)", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  Adjustment: { label: "Adjustment", tone: "bg-slate-100 text-slate-700 border-slate-200" },
  InternalUseOut: { label: "Internal use", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  InternalUse: { label: "Internal use", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  "Internal Use": { label: "Internal use", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  Loss: { label: "Loss", tone: "bg-red-50 text-red-700 border-red-200" },
  Damage: { label: "Damage", tone: "bg-red-50 text-red-700 border-red-200" },
  "Damage/Loss": { label: "Damage / loss", tone: "bg-red-50 text-red-700 border-red-200" },
  TransferIn: { label: "Transfer in", tone: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  TransferOut: { label: "Transfer out", tone: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  Transfer: { label: "Transfer", tone: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  ProjectTransfer: { label: "Project transfer", tone: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  "Delivery Load": { label: "Delivery load", tone: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  Production: { label: "Production", tone: "bg-teal-50 text-teal-700 border-teal-200" },
  Reversal: { label: "Reversal", tone: "bg-slate-100 text-slate-700 border-slate-200" },
  ManualMovement: { label: "Manual movement", tone: "bg-purple-50 text-purple-700 border-purple-200" },
}
const moveMeta = (t: string) =>
  MOVE_META[t] ?? { label: t.replace(/([a-z])([A-Z])/g, "$1 $2"), tone: "bg-slate-100 text-slate-700 border-slate-200" }

const num = (n: number) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 })
const signed = (n: number) => (n > 0 ? `+${num(n)}` : n < 0 ? `−${num(Math.abs(n))}` : "0")

type Row = GenericStockMovement & { runningBalance: number }
type Direction = "all" | "in" | "out"

function ProductTrackerInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const gh = useFmt()

  const [allMovements, setAllMovements] = useState<GenericStockMovement[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [loading, setLoading] = useState(true)

  // product list
  const [pickerOpen, setPickerOpen] = useState(false)
  const [lowOnly, setLowOnly] = useState(false)

  // history filters
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [direction, setDirection] = useState<Direction>("all")
  const [typeFilter, setTypeFilter] = useState("All")
  const [newestFirst, setNewestFirst] = useState(true)

  const urlProductId = searchParams.get("productId")
  const [selectedProductId, setSelectedProductId] = useState<string>(urlProductId ?? "")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  async function load() {
    setLoading(true)
    try {
      const [movements, prods] = await Promise.all([getStockMovements(), getProducts()])
      setAllMovements(movements)
      setProducts(prods)
      if (urlProductId) setSelectedProductId(urlProductId)
      else if (prods.length > 0 && !selectedProductId) setSelectedProductId(String(prods[0].genericProductId))
    } catch (e: any) {
      toast({ title: "Could not load product data", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setLoading(false) }
  }

  const isLow = (p: GenericProduct) => p.minimumStockAlert > 0 && p.currentStock <= p.minimumStockAlert

  const listed = useMemo(() => products
    .filter((p) => !lowOnly || isLow(p))
    .sort((a, b) => a.productName.localeCompare(b.productName)), [products, lowOnly])
  const lowCount = useMemo(() => products.filter(isLow).length, [products])

  const selectedProduct = useMemo(
    () => products.find((p) => String(p.genericProductId) === selectedProductId),
    [products, selectedProductId],
  )
  const unit = selectedProduct?.unitOfMeasure || "units"

  // An item with no cost price of its own (a vehicle model: every car has its own cost) is worth what its stock really cost.
  const [heldValue, setHeldValue] = useState<{ id: number; value: number } | null>(null)
  const valueFromCosts = !!selectedProduct && !selectedProduct.costPrice && selectedProduct.currentStock > 0
  useEffect(() => {
    if (!valueFromCosts || !selectedProductId) return
    let live = true
    const id = Number(selectedProductId)
    getScopeStock().then((r) => { if (live) setHeldValue({ id, value: Number(r.find((x) => x.productId === id)?.deferredValue || 0) }) }).catch(() => {})
    return () => { live = false }
  }, [valueFromCosts, selectedProductId])
  const costValue = !selectedProduct ? 0
    : valueFromCosts ? (heldValue?.id === selectedProduct.genericProductId ? heldValue.value : 0)
    : selectedProduct.currentStock * selectedProduct.costPrice

  // Every movement of the product, oldest first, with the running balance
  // over the WHOLE history — filters only hide rows, they never change a balance.
  const history: Row[] = useMemo(() => {
    if (!selectedProductId) return []
    let balance = 0
    return allMovements
      .filter((m) => String(m.genericProductId) === selectedProductId)
      .sort((a, b) => new Date(a.movementDate).getTime() - new Date(b.movementDate).getTime()
        || a.genericStockMovementId - b.genericStockMovementId)
      .map((m) => { balance += Number(m.quantity || 0); return { ...m, runningBalance: balance } })
  }, [allMovements, selectedProductId])

  const inRange = (m: GenericStockMovement) =>
    (!dateFrom || m.movementDate.slice(0, 10) >= dateFrom) && (!dateTo || m.movementDate.slice(0, 10) <= dateTo)

  // the date window alone: drives the period figures
  const windowRows = useMemo(() => history.filter(inRange), [history, dateFrom, dateTo]) // eslint-disable-line react-hooks/exhaustive-deps
  const before = useMemo(() => (dateFrom ? history.filter((m) => m.movementDate.slice(0, 10) < dateFrom) : []), [history, dateFrom])
  const periodOpening = before.length ? before[before.length - 1].runningBalance : 0
  const periodClosing = windowRows.length ? windowRows[windowRows.length - 1].runningBalance : periodOpening

  const typesPresent = useMemo(() => Array.from(new Set(history.map((m) => m.movementType))), [history])

  // the table: date window + direction + type + search
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = windowRows
      .filter((m) => direction === "all" || (direction === "in" ? m.quantity > 0 : m.quantity < 0))
      .filter((m) => typeFilter === "All" || m.movementType === typeFilter)
      .filter((m) => !q || `${m.movementType} ${moveMeta(m.movementType).label} ${m.reason ?? ""} ${m.notes ?? ""} ${m.createdBy ?? ""}`.toLowerCase().includes(q))
    return newestFirst ? [...rows].reverse() : rows
  }, [windowRows, direction, typeFilter, search, newestFirst])

  const totals = useMemo(() => {
    let inQty = 0, outQty = 0
    for (const m of shown) { if (m.quantity > 0) inQty += m.quantity; else outQty += Math.abs(m.quantity) }
    return { inQty, outQty }
  }, [shown])

  const filtersOn = !!search.trim() || !!dateFrom || !!dateTo || direction !== "all" || typeFilter !== "All"
  function clearFilters() { setSearch(""); setDateFrom(""); setDateTo(""); setDirection("all"); setTypeFilter("All") }

  const pg = usePagination(shown)

  function doExport() {
    if (!selectedProduct) return
    const opts: PdfExportOptions = {
      title: `Product Tracker: ${selectedProduct.productName}`,
      subtitle: dateFrom || dateTo ? `${dateFrom || "start"} to ${dateTo || "now"}` : "Full history",
      columns: [
        { header: "Date", key: "date", width: 70 },
        { header: "Type", key: "movementType", width: 70 },
        { header: "In", key: "in", width: 50, align: "right" },
        { header: "Out", key: "out", width: 50, align: "right" },
        { header: "Balance", key: "runningBalance", width: 60, align: "right" },
        { header: "Reason", key: "reason", width: 120 },
      ],
      rows: shown.map((m) => ({
        date: fmtDateTime(m.movementDate, m),
        movementType: moveMeta(m.movementType).label,
        in: m.quantity > 0 ? `+${m.quantity}` : "",
        out: m.quantity < 0 ? String(m.quantity) : "",
        runningBalance: m.runningBalance,
        reason: m.reason ?? m.notes ?? "",
      })),
    }
    exportTableToPdf(opts)
  }

  function onProductChange(val: string) {
    setSelectedProductId(val)
    setTypeFilter("All")
    const url = new URL(window.location.href)
    url.searchParams.set("productId", val)
    window.history.replaceState({}, "", url.toString())
  }

  const low = selectedProduct ? isLow(selectedProduct) : false
  const margin = selectedProduct && selectedProduct.sellingPrice > 0
    ? ((selectedProduct.sellingPrice - selectedProduct.costPrice) / selectedProduct.sellingPrice) * 100 : null

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 space-y-4 overflow-auto p-3 md:p-5">
          {/* header */}
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={() => router.back()} className="rounded-full p-1.5 transition hover:bg-slate-200" title="Go back">
              <ArrowLeft className="h-5 w-5 text-slate-600" />
            </button>
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <History className="h-5 w-5" />
            </div>
            <div className="mr-auto min-w-0">
              <h1 className="text-xl font-semibold text-slate-900">Product Tracker</h1>
              <p className="text-xs text-slate-500">Every stock movement of a product, with a running balance.</p>
            </div>
            <Button size="sm" variant="outline" onClick={doExport} disabled={loading || shown.length === 0 || !selectedProduct}>
              <Download className="mr-1 h-4 w-4" /> Export PDF
            </Button>
          </div>

          {/* product picker */}
          <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
            <Label className="text-sm font-medium text-slate-700">Product</Label>
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" aria-expanded={pickerOpen} className="h-10 min-w-0 flex-1 justify-between sm:max-w-xl">
                  <span className="flex min-w-0 items-center gap-2">
                    <Package className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="truncate">{selectedProduct ? selectedProduct.productName : loading ? "Loading products…" : "Choose a product to track"}</span>
                    {selectedProduct && <span className="shrink-0 text-xs text-slate-500">{num(selectedProduct.currentStock)} in stock</span>}
                  </span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[320px] p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search product, SKU or category…" />
                  <CommandList className="max-h-80">
                    <CommandEmpty>No products match.</CommandEmpty>
                    {listed.map((p) => {
                      const on = String(p.genericProductId) === selectedProductId
                      const pLow = isLow(p)
                      return (
                        <CommandItem key={p.genericProductId} value={`${p.productName} ${p.sku ?? ""} ${p.categoryName ?? ""} #${p.genericProductId}`}
                          onSelect={() => { onProductChange(String(p.genericProductId)); setPickerOpen(false) }} className="gap-2">
                          <Check className={cn("h-4 w-4 shrink-0", on ? "opacity-100" : "opacity-0")} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{p.productName}</span>
                            <span className="block truncate text-[11px] text-slate-500">{[p.sku, p.categoryName].filter(Boolean).join(" · ") || "—"}</span>
                          </span>
                          <span className={cn("shrink-0 text-xs tabular-nums", pLow ? "font-semibold text-red-600" : "text-slate-500")}>
                            {num(p.currentStock)}{pLow ? " · Low" : ""}
                          </span>
                        </CommandItem>
                      )
                    })}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
              <Switch checked={lowOnly} onCheckedChange={setLowOnly} />
              Low stock only{lowCount > 0 && <span className="rounded-full bg-red-50 px-1.5 py-0.5 text-red-700">{lowCount}</span>}
            </label>
          </div>

          <div>
            <div className="min-w-0 space-y-4">
              {loading ? (
                <Card><CardContent className="py-16 text-center text-slate-600">Loading product history…</CardContent></Card>
              ) : !selectedProduct ? (
                <Card><CardContent className="py-16 text-center text-slate-500">
                  <Package className="mx-auto mb-2 h-8 w-8 text-slate-300" />Pick a product on the left to see its stock history.
                </CardContent></Card>
              ) : (
                <>
                  {/* product */}
                  <Card className="gap-0 py-0">
                    <CardContent className="space-y-4 p-4">
                      <div className="flex flex-wrap items-start gap-3">
                        <div className="mr-auto min-w-0">
                          <h2 className="truncate text-lg font-semibold text-slate-900">{selectedProduct.productName}</h2>
                          <div className="text-xs text-slate-500">
                            {[selectedProduct.categoryName, selectedProduct.sku && `SKU ${selectedProduct.sku}`, unit].filter(Boolean).join(" · ")}
                          </div>
                        </div>
                        {low ? (
                          <Badge variant="outline" className="border-red-200 bg-red-50 text-red-700"><AlertTriangle className="mr-1 h-3.5 w-3.5" />Low stock</Badge>
                        ) : (
                          <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700"><CheckCircle2 className="mr-1 h-3.5 w-3.5" />Stock OK</Badge>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                        <Stat label="Current stock" value={num(selectedProduct.currentStock)} sub={unit} strong tone={low ? "text-red-600" : undefined} />
                        <Stat label="Minimum alert" value={num(selectedProduct.minimumStockAlert)} sub={selectedProduct.minimumStockAlert > 0 ? unit : "not set"} />
                        <Stat label="Value at cost" value={gh(costValue)} />
                        <Stat label="Cost price" value={gh(valueFromCosts ? costValue / selectedProduct.currentStock : selectedProduct.costPrice)} sub={valueFromCosts ? "average of those in stock" : `per ${unit}`} />
                        <Stat label="Selling price" value={gh(selectedProduct.sellingPrice)} sub={margin != null ? `${margin.toFixed(1)}% margin` : undefined} />
                        <Stat label={selectedProduct.expiryDate ? "Expiry" : "Movements"} value={selectedProduct.expiryDate ? selectedProduct.expiryDate.slice(0, 10) : String(history.length)} sub={selectedProduct.expiryDate ? undefined : "all time"} />
                      </div>
                    </CardContent>
                  </Card>

                  {/* filters */}
                  <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-white p-3">
                    <div className="space-y-1">
                      <Label className="text-xs text-slate-600">From</Label>
                      <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-9 w-40" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-slate-600">To</Label>
                      <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-9 w-40" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-slate-600">Direction</Label>
                      <div className="flex h-9 rounded-md border p-0.5 text-sm">
                        {([["all", "All"], ["in", "In"], ["out", "Out"]] as const).map(([v, l]) => (
                          <button key={v} type="button" onClick={() => setDirection(v)}
                            className={cn("rounded px-3", direction === v ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100")}>{l}</button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-slate-600">Type</Label>
                      <Select value={typeFilter} onValueChange={setTypeFilter}>
                        <SelectTrigger className="h-9 w-44"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="All">All types</SelectItem>
                          {typesPresent.map((t) => <SelectItem key={t} value={t}>{moveMeta(t).label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="min-w-[12rem] flex-1 space-y-1">
                      <Label className="text-xs text-slate-600">Search</Label>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Reason, notes, who…" className="h-9 pl-8" />
                      </div>
                    </div>
                    {filtersOn && (
                      <Button variant="ghost" size="sm" className="h-9" onClick={clearFilters}><X className="mr-1 h-4 w-4" />Clear</Button>
                    )}
                  </div>

                  {/* period figures */}
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <PeriodTile label={dateFrom ? `Balance before ${dateFrom}` : "Starting balance"} value={num(periodOpening)} unit={unit} />
                    <PeriodTile label="Total in" value={`+${num(totals.inQty)}`} unit={unit} icon={<ArrowUp className="h-3.5 w-3.5 text-emerald-600" />} />
                    <PeriodTile label="Total out" value={`−${num(totals.outQty)}`} unit={unit} icon={<ArrowDown className="h-3.5 w-3.5 text-red-600" />} />
                    <PeriodTile label={dateTo ? `Balance on ${dateTo}` : "Balance now"} value={num(periodClosing)} unit={unit} strong
                      hint={`${signed(periodClosing - periodOpening)} over the period`} />
                  </div>

                  {/* history */}
                  <Card className="gap-0 py-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                      <div>
                        <div className="font-semibold text-slate-900">Stock history</div>
                        <div className="text-xs text-slate-500">
                          {shown.length} movement{shown.length === 1 ? "" : "s"}{filtersOn ? ` of ${history.length}` : ""} · balance is after each movement
                        </div>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => setNewestFirst((v) => !v)}>
                        <ArrowUpDown className="mr-1 h-4 w-4" />{newestFirst ? "Newest first" : "Oldest first"}
                      </Button>
                    </div>
                    {shown.length === 0 ? (
                      <div className="py-12 text-center text-sm text-slate-500">
                        <History className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                        {history.length === 0 ? "No stock movements for this product yet." : "No movements match these filters."}
                        {filtersOn && <div className="mt-2"><Button variant="link" size="sm" onClick={clearFilters}>Clear filters</Button></div>}
                      </div>
                    ) : (
                      <div className="p-0 md:p-2">
                        <MobileCardList
                          defaultOpen
                          striped
                          stripeAccent="blue"
                          items={pg.pageItems}
                          pagination={pg.paginationProps}
                          getKey={(r: Row) => r.genericStockMovementId}
                          primary={(r: Row) => moveMeta(r.movementType).label}
                          secondary={(r: Row) => fmtDateTime(r.movementDate, r)}
                          trailing={(r: Row) => <Badge variant="outline" className={moveMeta(r.movementType).tone}>{moveMeta(r.movementType).label}</Badge>}
                          highlights={(r: Row) => [
                            { label: r.quantity >= 0 ? "In" : "Out", value: signed(r.quantity), accent: r.quantity >= 0 ? "emerald" : "rose" },
                            { label: "Balance", value: num(r.runningBalance), accent: "blue" },
                          ]}
                          details={(r: Row) => [
                            { label: "Reason", value: r.reason ?? "—" },
                            { label: "Notes", value: r.notes ?? "—" },
                            { label: "Unit cost", value: r.unitCost != null ? gh(r.unitCost) : "—" },
                            { label: "Total value", value: r.totalCostValue != null ? gh(Math.abs(r.totalCostValue)) : "—" },
                            { label: "By", value: r.createdBy ?? "—" },
                          ]}
                          desktopTable={
                            <div className="overflow-x-auto">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead>Date</TableHead>
                                    <TableHead>Type</TableHead>
                                    <TableHead className="text-right">In</TableHead>
                                    <TableHead className="text-right">Out</TableHead>
                                    <TableHead className="text-right">Balance</TableHead>
                                    <TableHead className="text-right">Unit cost</TableHead>
                                    <TableHead className="text-right">Value</TableHead>
                                    <TableHead>Reason / notes</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {pg.pageItems.map((r: Row) => {
                                    const belowMin = selectedProduct.minimumStockAlert > 0 && r.runningBalance <= selectedProduct.minimumStockAlert
                                    return (
                                      <TableRow key={r.genericStockMovementId}>
                                        <TableCell className="whitespace-nowrap align-top">
                                          {fmtDateTime(r.movementDate, r)}
                                          {r.createdBy && <div className="text-[11px] text-slate-500">{r.createdBy}</div>}
                                        </TableCell>
                                        <TableCell className="align-top">
                                          <Badge variant="outline" className={cn("font-normal", moveMeta(r.movementType).tone)}>{moveMeta(r.movementType).label}</Badge>
                                        </TableCell>
                                        <TableCell className="text-right align-top font-medium tabular-nums text-emerald-700">{r.quantity > 0 ? `+${num(r.quantity)}` : ""}</TableCell>
                                        <TableCell className="text-right align-top font-medium tabular-nums text-red-600">{r.quantity < 0 ? `−${num(Math.abs(r.quantity))}` : ""}</TableCell>
                                        <TableCell className={cn("text-right align-top font-semibold tabular-nums", belowMin ? "text-red-600" : "text-slate-900")}>
                                          {num(r.runningBalance)}
                                        </TableCell>
                                        <TableCell className="text-right align-top tabular-nums text-slate-600">{r.unitCost != null ? gh(r.unitCost) : "—"}</TableCell>
                                        <TableCell className="text-right align-top tabular-nums text-slate-600">{r.totalCostValue != null ? gh(Math.abs(r.totalCostValue)) : "—"}</TableCell>
                                        <TableCell className="max-w-xs whitespace-normal break-words align-top text-sm text-slate-600">
                                          {r.reason ?? "—"}
                                          {r.notes && r.notes !== r.reason && <div className="text-xs text-slate-500">{r.notes}</div>}
                                        </TableCell>
                                      </TableRow>
                                    )
                                  })}
                                </TableBody>
                              </Table>
                            </div>
                          }
                        />
                      </div>
                    )}
                  </Card>
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

function Stat({ label, value, sub, strong, tone }: { label: string; value: string; sub?: string; strong?: boolean; tone?: string }) {
  return (
    <div className="min-w-0 rounded-md bg-slate-50 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={cn("truncate tabular-nums", strong ? "text-xl font-bold" : "text-base font-semibold", tone ?? "text-slate-900")}>{value}</div>
      {sub && <div className="truncate text-[11px] text-slate-500">{sub}</div>}
    </div>
  )
}

function PeriodTile({ label, value, unit, icon, hint, strong }: { label: string; value: string; unit: string; icon?: React.ReactNode; hint?: string; strong?: boolean }) {
  return (
    <div className={cn("rounded-lg border bg-white px-3 py-2.5", strong && "border-emerald-200")}>
      <div className="flex items-center gap-1 text-[11px] uppercase tracking-wide text-slate-500">{icon}{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">{value} <span className="text-xs font-normal text-slate-500">{unit}</span></div>
      {hint && <div className="text-[11px] text-slate-500">{hint}</div>}
    </div>
  )
}

export default function GenericProductTrackerPage() {
  return (
    <Suspense fallback={null}>
      <ProductTrackerInner />
    </Suspense>
  )
}
