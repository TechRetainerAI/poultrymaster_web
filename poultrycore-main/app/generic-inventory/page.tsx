"use client"

export const dynamic = "force-dynamic"

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { InventoryFamilyView } from "@/components/generic/variants/inventory-family-view"
import { useVariantMap } from "@/components/generic/variant-product-picker"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { FormSection, FormField } from "@/components/ui/form-section"
import { ListFilters, filterByDateAndSearch } from "@/components/ui/list-filters"
import { SortableHeader, type SortDirection, toggleSort, sortData } from "@/components/ui/sortable-header"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { REJECT_REASONS, STOCK_ADJUSTMENT_REASONS } from "@/lib/reversal-reasons"
import { ReasonSelect } from "@/components/ui/reason-select"
import {
  Plus, Pencil, Loader2, Box, ShoppingCart, Trash2, Wallet, AlertTriangle,
  History, Check, Package, ArrowUpCircle, ArrowDownCircle,
  Boxes, ExternalLink, ArrowLeft, Undo2, Eye, RotateCcw, Briefcase, ArrowRightLeft,
} from "lucide-react"
import {
  ChangeCostRecognitionDialog, RecognitionAdjustmentHistory, useCostRecognitionAccess,
} from "@/components/generic/cost-recognition"
import { ChangeProjectDialog, type ChangeProjectTarget } from "@/components/generic/projects/change-project-dialog"
import { CancelPurchaseDialog } from "@/components/generic/cancel-purchase-dialog"
import { ReversePurchaseDialog } from "@/components/purchases/reverse-purchase-dialog"
import { RecognitionBadge } from "@/components/generic/purchase-details-dialog"
import { getUserContext } from "@/lib/api/config"
import { getSelectedCurrency } from "@/lib/utils/currency"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import {
  getProducts, createGenericProduct, updateGenericProduct, deleteGenericProduct,
  getPurchases, approvePurchase, createPurchase,
  getStockAdjustments, createStockAdjustment, submitStockAdjustment,
  approveStockAdjustment, rejectStockAdjustment,
  getSuppliers, getCashAccounts,
  type GenericProduct, type GenericPurchase, type GenericStockAdjustment,
  type GenericSupplier, type GenericCashAccount, type GenericProductInput,
  type GenericPurchaseCreateInput, type GenericPurchaseItem,
  type GenericStockAdjustmentCreateInput,
} from "@/lib/api/generic"
import { ReservedStockNote, useReservedStock } from "@/components/generic/projects/reserved-stock-note"
import { ProjectFilter } from "@/components/generic/projects/project-filter"
import { ProjectCell, ProjectHead, ProjectLabels, PROJECT_COLUMN_TITLE } from "@/components/generic/projects/project-column"
import { useProjectLabels } from "@/hooks/use-project-labels"
import { ALL_PROJECTS, type ProjectFilterValue } from "@/lib/generic/project-math"
import { type StockByScope } from "@/lib/api/generic-stock-movements"
// 613: what each project / General holds comes from the cost layers; Inventory Details
import { FitAmount } from "@/components/ui/fit-amount"
import { getScopeStock, heldInScope } from "@/lib/api/generic-inventory-visibility"
import { InventoryDetailsDialog } from "@/components/generic/inventory-details-dialog"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"

import { companyToday } from "@/lib/regional/business-time"
// ---- Shared building blocks (mirrors poultry-supply-purchases) ----------------

/** Extract supplier name from notes when no registered supplier. */
function displaySupplier(p: GenericPurchase): string {
  if (p.supplierName) return p.supplierName
  if (p.notes?.startsWith("Supplier: ")) {
    const pipe = p.notes.indexOf(" | ")
    return pipe > 0 ? p.notes.slice(10, pipe) : p.notes.slice(10)
  }
  return "No supplier"
}

function Kpi({ icon, label, value, sub, tone, onClick, title }: {
  icon: React.ReactNode; label: string; value: React.ReactNode; sub?: React.ReactNode
  tone?: "warn" | "bad" | "good"; onClick?: () => void; title?: string
}) {
  const body = (
    <>
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">{icon} {label}</div>
      <FitAmount className={cn("mt-1 text-xl font-bold tabular-nums sm:text-2xl",
        tone === "warn" ? "text-amber-700" : tone === "bad" ? "text-red-600" : tone === "good" ? "text-emerald-700" : "text-slate-900")}>{value}</FitAmount>
      {sub && <div className="mt-0.5 truncate text-xs text-slate-500">{sub}</div>}
    </>
  )
  const cls = cn("min-w-0 rounded-xl border bg-white p-3 text-left shadow-sm sm:p-4",
    tone === "warn" ? "border-amber-200" : tone === "bad" ? "border-red-200" : "border-slate-200")
  return onClick
    ? <button type="button" title={title} onClick={onClick} className={cn(cls, "transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500")}>{body}</button>
    : <div title={title} className={cls}>{body}</div>
}

function FieldCard({ title, badge, fields, actions }: { title: React.ReactNode; badge?: React.ReactNode; fields: [string, React.ReactNode][]; actions?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="font-medium text-slate-900 min-w-0 truncate">{title}</div>
        {badge}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {fields.map(([l, v], idx) => <div key={idx} className="min-w-0 truncate"><span className="text-slate-500">{l}: </span><span className="tabular-nums">{v}</span></div>)}
      </div>
      {actions && <div className="mt-2 flex justify-end gap-1 border-t pt-2">{actions}</div>}
    </div>
  )
}

function IconAction({ label, onClick, href, children }: { label: string; onClick?: () => void; href?: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Button asChild variant="ghost" size="sm" aria-label={label}><Link href={href}>{children}</Link></Button>
        ) : (
          <Button variant="ghost" size="sm" aria-label={label} onClick={onClick}>{children}</Button>
        )}
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

function ItemStatus({ product }: { product: GenericProduct }) {
  if (!product.trackInventory) return <Badge variant="secondary">Not tracked</Badge>
  if (!product.isActive) return <Badge variant="secondary">Inactive</Badge>
  const s = product.currentStock ?? 0
  const min = product.minimumStockAlert ?? 0
  if (s <= 0) return <Badge className="bg-rose-100 text-rose-700 hover:bg-rose-100">Out of stock</Badge>
  if (min > 0 && s <= min) return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Low stock</Badge>
  return <Badge className="bg-emerald-50 text-emerald-700 hover:bg-emerald-50">In stock</Badge>
}

function StockLevel({ product }: { product: GenericProduct }) {
  if (!product.trackInventory) return <span className="text-slate-400">n/a</span>
  const qty = product.currentStock ?? 0
  const min = product.minimumStockAlert ?? 0
  const pct = min > 0 ? Math.min(100, (qty / (min * 2)) * 100) : null
  const low = product.isActive && product.trackInventory && min > 0 && qty <= min && qty > 0
  const out = product.isActive && product.trackInventory && qty <= 0
  return (
    <div className="min-w-[7rem]">
      <div className={cn("font-medium tabular-nums", out ? "text-rose-600" : low ? "text-amber-700" : "text-slate-900")}>
        {qty.toLocaleString()} <span className="text-xs font-normal text-slate-500">{product.unitOfMeasure ?? ""}</span>
      </div>
      {pct != null && (
        <>
          <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
            <div className={cn("h-full rounded-full", out ? "bg-rose-500" : low ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${Math.max(pct, qty > 0 ? 4 : 0)}%` }} />
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">min {min.toLocaleString()}</div>
        </>
      )}
    </div>
  )
}

function PaymentStatusBadge({ status }: { status: string }) {
  if (status === "Paid") return <Badge className="bg-emerald-50 text-emerald-700 hover:bg-emerald-50">Paid</Badge>
  if (status === "Partial") return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Part paid</Badge>
  return <Badge className="bg-red-50 text-red-700 hover:bg-red-50">Unpaid</Badge>
}

function PurchaseStatusBadge({ status , reversed }: { status: string; reversed?: boolean }) {
  if (reversed) return <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-600">Reversed</Badge>
  if (status === "Approved") return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Approved</Badge>
  if (status === "Cancelled") return <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100">Cancelled</Badge>
  return <Badge className="bg-slate-100 text-slate-800 hover:bg-slate-100">Draft</Badge>
}

function AdjustmentBadge({ status }: { status: string }) {
  switch (status) {
    case "Approved": return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Approved</Badge>
    case "Submitted": return <Badge className="bg-sky-100 text-sky-800 hover:bg-sky-100">Submitted</Badge>
    case "Rejected": return <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100">Rejected</Badge>
    default: return <Badge className="bg-slate-100 text-slate-800 hover:bg-slate-100">Draft</Badge>
  }
}

function ExpiryBadge({ product }: { product: GenericProduct }) {
  if (!product.trackExpiry || !product.expiryDate) return null
  const now = new Date()
  const exp = new Date(product.expiryDate)
  const daysUntil = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
  if (daysUntil < 0) return <Badge className="bg-rose-100 text-rose-700 ml-1">Expired {Math.abs(daysUntil)}d ago</Badge>
  if (daysUntil <= 30) return <Badge className="bg-amber-100 text-amber-700 ml-1">Expires in {daysUntil}d</Badge>
  return null
}

// Item purpose, same rules as the Products page (old rows without the 441 flags
// fall back to itemType).
type ItemPurpose = "sell" | "production" | "internal"
const PURPOSE_KEYS: ItemPurpose[] = ["sell", "production", "internal"]
const PURPOSES: Record<ItemPurpose, { label: string; match: (p: GenericProduct) => boolean }> = {
  sell: { label: "Sell to Customers", match: (p) => p.canSell === true || (p.canSell == null && p.itemType !== "SupplyItem") },
  production: { label: "Use in Production", match: (p) => p.canUseInProduction === true },
  internal: { label: "Use Internally", match: (p) => p.canUseInternally === true || (p.canUseInternally == null && p.itemType === "SupplyItem") },
}

/** 613: a product as the selected project scope sees it (see viewProducts). */
type ViewProduct = GenericProduct & { companyStock: number; stockValue: number }

// URL-reflected tabs
const TABS = ["purchases", "items", "adjustments", "recognition"] as const
type TabKey = (typeof TABS)[number]

const PAY_METHODS = ["Cash", "MoMo", "Bank", "Card", "Credit"]

function GenericInventoryPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const gh = useFmt()
  // 721: optional view with variants under their product family
  const variantMap = useVariantMap()
  const [groupFamilies, setGroupFamilies] = useState(false)

  // ---- Data ----
  const [products, setProducts] = useState<GenericProduct[]>([])
  // 485: stock reserved for projects (still on the shelf; shown, never subtracted).
  const reservedStock = useReservedStock()
  const [purchases, setPurchases] = useState<GenericPurchase[]>([])
  // The Project / contract column on the Purchases tab (only while the module is on).
  const purchaseProjects = useProjectLabels("Purchase", purchases)
  const [adjustments, setAdjustments] = useState<GenericStockAdjustment[]>([])
  const [adjustmentsLoaded, setAdjustmentsLoaded] = useState(false)
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])
  const [loading, setLoading] = useState(true)

  // ---- Filters ----
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [categoryFilter, setCategoryFilter] = useState("all")
  const [unitFilter, setUnitFilter] = useState("all")
  const [stockFilter, setStockFilter] = useState<"all" | "low" | "out" | "inactive" | "in">("all")
  const [itemTypeFilter, setItemTypeFilter] = useState<"all" | ItemPurpose>("all")
  const [recognitionFilter, setRecognitionFilter] = useState<"all" | "EXPENSE_AT_PURCHASE" | "DEFERRED" | "default">("all")
  const [payFilter, setPayFilter] = useState<"all" | "unpaid" | "paid">("all")
  const [purchaseStatusFilter, setPurchaseStatusFilter] = useState<"all" | "Draft" | "Approved" | "Cancelled">("all")
  const [purchaseProductFilter, setPurchaseProductFilter] = useState("all")
  const [projectFilter, setProjectFilter] = useState<ProjectFilterValue>(ALL_PROJECTS)
  // 613: the Items tab follows the project filter. In stock, stock value, status, low
  // stock, sorting, counts and the stock cards use what the selected scope HOLDS now
  // (its remaining cost layers), not purchases made under it. Loaded again after anything
  // that moves stock. Without projects it only values items with no cost price (cars).
  const { enabled: projectsEnabled } = useProjectsEnabled()
  const [scopeStock, setScopeStock] = useState<StockByScope[] | null>(null)
  const loadScopeStock = useCallback(async () => {
    try { setScopeStock(await getScopeStock()) } catch { setScopeStock(null) }
  }, [])
  useEffect(() => { void loadScopeStock() }, [loadScopeStock])
  const [detailsFor, setDetailsFor] = useState<number | null>(null)

  // ---- Sort ----
  const [itemsSort, setItemsSort] = useState<{ key: string | null; direction: SortDirection }>({ key: null, direction: null })
  const [purchasesSort, setPurchasesSort] = useState<{ key: string | null; direction: SortDirection }>({ key: null, direction: null })
  const [adjSort, setAdjSort] = useState<{ key: string | null; direction: SortDirection }>({ key: null, direction: null })

  // ---- Dialogs ----
  const [deleteTarget, setDeleteTarget] = useState<GenericProduct | null>(null)
  const [reverseTarget, setReverseTarget] = useState<GenericPurchase | null>(null)
  // 565: change an approved purchase's cost recognition without reversing it
  const recAccess = useCostRecognitionAccess()
  const [recognitionFor, setRecognitionFor] = useState<GenericPurchase | null>(null)
  // Bumped when a recognition change is posted, so the Recognition tab reloads.
  const [recReloadKey, setRecReloadKey] = useState(0)
  // Change the project of an approved purchase without reversing it.
  const [projectFor, setProjectFor] = useState<ChangeProjectTarget | null>(null)

  // Adjustment dialog
  const [adjOpen, setAdjOpen] = useState(false)
  const [adjSaving, setAdjSaving] = useState(false)
  const [rejectTarget, setRejectTarget] = useState<number | null>(null)
  const [adjForm, setAdjForm] = useState({
    genericProductId: "",
    adjustmentType: "Increase" as "Increase" | "Decrease",
    quantity: "0",
    reason: "",
    adjustmentDate: companyToday(),
    notes: "",
  })

  // ---- Tab ----
  const tabParam = searchParams.get("tab")
  const tab: TabKey = (TABS as readonly string[]).includes(tabParam ?? "") ? (tabParam as TabKey) : "purchases"
  const selectTab = (v: string) => {
    router.replace(v === "purchases" ? "/generic-inventory" : `/generic-inventory?tab=${v}`, { scroll: false })
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  // Lazy-load adjustments on first tab visit
  useEffect(() => {
    if (tab === "adjustments") void loadAdjustments()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  async function load() {
    setLoading(true)
    void loadScopeStock()
    try {
      const [ps, purs, sups, cas] = await Promise.all([
        getProducts(),
        getPurchases(null),
        getSuppliers().catch(() => []),
        getCashAccounts().catch(() => []),
      ])
      setProducts(Array.isArray(ps) ? ps : [])
      setPurchases(Array.isArray(purs) ? purs : [])
      setSuppliers(sups)
      setCashAccounts((cas as GenericCashAccount[]).filter((a) => a.isActive))
    } catch (e: any) {
      toast({ title: "Could not load data", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setLoading(false) }
  }

  async function loadAdjustments() {
    if (adjustmentsLoaded) return
    try {
      const data = await getStockAdjustments(null)
      setAdjustments(data)
      setAdjustmentsLoaded(true)
    } catch (e: any) {
      toast({ title: "Could not load adjustments", description: e?.message, variant: "destructive" })
    }
  }

  // ---- Derived data ----
  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const p of products) if (p.categoryName) set.add(p.categoryName)
    return Array.from(set).sort()
  }, [products])

  const unitOptions = useMemo(() => {
    const set = new Set<string>()
    products.forEach((p) => { if (p.unitOfMeasure) set.add(p.unitOfMeasure) })
    return Array.from(set).sort()
  }, [products])

  // 613: each product as the selected scope sees it. currentStock = what the scope holds,
  // stockValue = its remaining acquisition value; companyStock keeps the company figure.
  // All projects, or a company without projects = the company stock; its value is the cost
  // layers, i.e. what the stock really cost, extra costs included (plus any recorded stock no
  // layer explains, at cost price). The typed cost price alone is only used if these can't load.
  const viewProducts = useMemo<ViewProduct[]>(() => {
    const rows = new Map((scopeStock ?? []).map((r) => [r.productId, r]))
    return products.map((p) => {
      const company = p.currentStock ?? 0
      const plain = { ...p, companyStock: company, stockValue: company * (p.costPrice ?? 0) }
      if (!scopeStock || !p.trackInventory) return plain
      const row = rows.get(p.genericProductId)
      if (!projectsEnabled || projectFilter.kind === "all") {
        if (!row) return plain
        return { ...plain, stockValue: Number(row.acquisitionValue || 0) + Math.max(Number(row.notOnLayers || 0), 0) * (p.costPrice ?? 0) }
      }
      const held = heldInScope(row, projectFilter)
      return { ...plain, currentStock: held.quantity, stockValue: held.value }
    })
  }, [products, scopeStock, projectsEnabled, projectFilter])
  const scoped = projectsEnabled && projectFilter.kind !== "all"

  const stockStatus = (p: GenericProduct) => {
    if (!p.trackInventory) return "untracked" as const
    const s = p.currentStock ?? 0
    const min = p.minimumStockAlert ?? 0
    if (s <= 0) return "out" as const
    if (min > 0 && s <= min) return "low" as const
    return "ok" as const
  }

  const stats = useMemo(() => {
    let total = viewProducts.length, low = 0, out = 0, inactive = 0, trackedValue = 0
    for (const p of viewProducts) {
      const st = stockStatus(p)
      if (st === "low") low++
      else if (st === "out") out++
      if (!p.isActive) inactive++
      if (p.trackInventory) trackedValue += p.stockValue
    }
    const approvedPurchases = purchases.filter((p) => p.status === "Approved")
    const purchaseTotal = approvedPurchases.reduce((s, p) => s + (p.totalAmount ?? 0), 0)
    const paidTotal = approvedPurchases.reduce((s, p) => s + (p.amountPaid ?? 0), 0)
    const outstanding = approvedPurchases.reduce((s, p) => s + (p.balance ?? 0), 0)
    return { total, low, out, inactive, trackedValue, purchaseTotal, paidTotal, outstanding }
  }, [viewProducts, purchases])

  // ---- Filtered items ----
  const filteredItems = useMemo(() => {
    let rows = filterByDateAndSearch(viewProducts, { search, searchKeys: ["productName", "sku", "barcode", "categoryName"] })
    if (itemTypeFilter !== "all") rows = rows.filter(PURPOSES[itemTypeFilter].match)
    if (categoryFilter !== "all") rows = rows.filter((p) => p.categoryName === categoryFilter)
    if (unitFilter !== "all") rows = rows.filter((p) => p.unitOfMeasure === unitFilter)
    if (stockFilter === "low") rows = rows.filter((p) => stockStatus(p) === "low")
    else if (stockFilter === "out") rows = rows.filter((p) => stockStatus(p) === "out")
    else if (stockFilter === "inactive") rows = rows.filter((p) => !p.isActive)
    else if (stockFilter === "in") rows = rows.filter((p) => p.isActive && stockStatus(p) === "ok")
    if (recognitionFilter === "default") rows = rows.filter((p) => !p.recognitionPolicy)
    else if (recognitionFilter !== "all") rows = rows.filter((p) => p.recognitionPolicy === recognitionFilter)
    // 613: products the scope holds none of stay listed (status Out of stock); the
    // stock status filter is the way to narrow the list.
    return rows
  }, [viewProducts, search, itemTypeFilter, categoryFilter, unitFilter, stockFilter, recognitionFilter])

  // Counts shown in the Item Purpose / Stock Status dropdowns
  const purposeCounts = useMemo(() => {
    const c = { sell: 0, production: 0, internal: 0 }
    for (const p of products) for (const k of PURPOSE_KEYS) if (PURPOSES[k].match(p)) c[k]++
    return c
  }, [products])
  const inStockCount = useMemo(() => viewProducts.filter((p) => p.isActive && stockStatus(p) === "ok").length, [viewProducts])

  // ---- Filtered purchases ----
  const filteredPurchases = useMemo(() => {
    let rows = filterByDateAndSearch(purchases, { search, dateFrom, dateTo, searchKeys: ["supplierName", "invoiceNumber", "notes"], dateKey: "purchaseDate" })
    if (purchaseStatusFilter !== "all") rows = rows.filter((p) => p.status === purchaseStatusFilter)
    if (payFilter === "unpaid") rows = rows.filter((p) => p.status !== "Cancelled" && (p.balance ?? 0) > 0)
    if (payFilter === "paid") rows = rows.filter((p) => (p.balance ?? 0) <= 0)
    if (purchaseProductFilter !== "all") rows = rows.filter((p) => (p.productIds ?? []).includes(Number(purchaseProductFilter)))
    rows = rows.filter((p) => purchaseProjects.matches(p.genericPurchaseId, projectFilter))
    return rows
  }, [purchases, search, dateFrom, dateTo, purchaseStatusFilter, payFilter, purchaseProductFilter, purchaseProjects, projectFilter])

  const unpaidCount = useMemo(() => purchases.filter((p) => p.status !== "Cancelled" && (p.balance ?? 0) > 0).length, [purchases])
  // 573: products the purchases bought, by id (two products may share a name).
  const purchaseProductOptions = useMemo(() => {
    const byId = new Map<number, string>()
    purchases.forEach((p) => (p.productIds ?? []).forEach((id, i) => {
      if (!byId.has(id)) byId.set(id, p.productNameList?.[i] ?? `Product #${id}`)
    }))
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [purchases])

  // ---- Filtered adjustments ----
  const filteredAdjustments = useMemo(() => {
    return filterByDateAndSearch(adjustments, { search, dateFrom, dateTo, searchKeys: ["productName", "reason"], dateKey: "adjustmentDate" })
  }, [adjustments, search, dateFrom, dateTo])

  // ---- Sorted + paginated ----
  const sortedItems = useMemo(() => sortData(filteredItems, itemsSort.key, itemsSort.direction), [filteredItems, itemsSort])
  const pgItems = usePagination(sortedItems)
  const sortedPurchases = useMemo(() => sortData(filteredPurchases, purchasesSort.key, purchasesSort.direction), [filteredPurchases, purchasesSort])
  const pgPurchases = usePagination(sortedPurchases)
  const sortedAdj = useMemo(() => sortData(filteredAdjustments, adjSort.key, adjSort.direction), [filteredAdjustments, adjSort])
  const pgAdj = usePagination(sortedAdj)

  // ---- Delete product ----
  async function confirmDeleteProduct() {
    if (!deleteTarget) return
    try {
      await deleteGenericProduct(deleteTarget.genericProductId)
      toast({ title: "Product removed" })
      setDeleteTarget(null)
      await load()
    } catch (e: any) {
      toast({ title: "Delete failed", description: e?.message, variant: "destructive" })
    }
  }

  // ---- Purchase actions ----
  async function onApprove(id: number) {
    try {
      await approvePurchase(id)
      toast({ title: `Purchase #${id} approved`, description: "Inventory and cash/supplier balances updated." })
      await load()
    } catch (e: any) {
      toast({ title: "Approve failed", description: e?.message ?? String(e), variant: "destructive" })
    }
  }

  const [cancelId, setCancelId] = useState<number | null>(null)
  const onCancel = (id: number) => setCancelId(id)

  // ---- Adjustment actions ----
  async function saveAdjustment() {
    const qty = Number(adjForm.quantity)
    if (!adjForm.genericProductId || qty <= 0 || !adjForm.reason.trim()) {
      toast({ title: "Fill all required fields", variant: "destructive" }); return
    }
    setAdjSaving(true)
    try {
      const created = await createStockAdjustment({
        genericProductId: Number(adjForm.genericProductId),
        adjustmentType: adjForm.adjustmentType,
        quantity: qty,
        reason: adjForm.reason,
        adjustmentDate: adjForm.adjustmentDate || null,
        notes: adjForm.notes || null,
      })
      // Auto-submit + approve for convenience (same as stock adjustments page)
      if (created?.genericStockAdjustmentId) {
        await submitStockAdjustment(created.genericStockAdjustmentId).catch(() => {})
        await approveStockAdjustment(created.genericStockAdjustmentId).catch(() => {})
      }
      toast({ title: "Stock adjusted" })
      setAdjOpen(false)
      setAdjForm({ genericProductId: "", adjustmentType: "Increase", quantity: "0", reason: "", adjustmentDate: companyToday(), notes: "" })
      setAdjustmentsLoaded(false)
      await load()
      if (tab === "adjustments") await loadAdjustments()
    } catch (e: any) {
      toast({ title: "Save failed", description: e?.message, variant: "destructive" })
    } finally { setAdjSaving(false) }
  }

  async function onSubmitAdj(id: number) {
    try { await submitStockAdjustment(id); toast({ title: "Submitted for approval" }); setAdjustmentsLoaded(false); await loadAdjustments() }
    catch (e: any) { toast({ title: "Submit failed", description: e?.message, variant: "destructive" }) }
  }

  async function onApproveAdj(id: number) {
    try { await approveStockAdjustment(id); toast({ title: "Adjustment approved" }); setAdjustmentsLoaded(false); await loadAdjustments(); await load() }
    catch (e: any) { toast({ title: "Approve failed", description: e?.message, variant: "destructive" }) }
  }

  async function onRejectAdj(id: number, reason: string) {
    try { await rejectStockAdjustment(id, reason); toast({ title: "Adjustment rejected" }); setRejectTarget(null); setAdjustmentsLoaded(false); await loadAdjustments() }
    catch (e: any) { toast({ title: "Reject failed", description: e?.message, variant: "destructive" }) }
  }

  // ---- Item row actions ----
  const itemActions = (p: GenericProduct) => (
    <>
      {p.trackInventory && (
        <IconAction label="View inventory details" onClick={() => setDetailsFor(p.genericProductId)}>
          <Eye className="w-4 h-4 text-slate-600" />
        </IconAction>
      )}
      <IconAction label="Adjust stock" onClick={() => { setAdjForm({ ...adjForm, genericProductId: String(p.genericProductId) }); setAdjOpen(true) }}>
        <ArrowUpCircle className="w-4 h-4 text-emerald-600" />
      </IconAction>
      <IconAction label="Edit product" href={`/generic-products?edit=${p.genericProductId}`}>
        <Pencil className="w-4 h-4" />
      </IconAction>
      <IconAction label="Delete product" onClick={() => setDeleteTarget(p)}>
        <Trash2 className="w-4 h-4 text-red-500" />
      </IconAction>
    </>
  )

  // ---- Tab styling (same as poultry) ----
  const tabTriggerCls =
    "h-auto flex-none shrink-0 gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 sm:px-4 " +
    "transition-all hover:bg-slate-100 hover:text-slate-900 " +
    "data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-md " +
    "data-[state=active]:shadow-blue-600/25 data-[state=active]:hover:bg-blue-600 data-[state=active]:hover:text-white"
  const tabCountCls =
    "ml-0.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-slate-600 " +
    "group-data-[state=active]:bg-white/20 group-data-[state=active]:text-white"

  return (
    <div className="flex min-h-screen bg-gray-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader />
        <main className="flex-1 p-4 sm:p-6 space-y-4">
          <Tabs value={tab} onValueChange={selectTab} className="gap-4">
            {/* The title keeps the full width; the five buttons sit beside it only on very
                wide screens and otherwise wrap onto their own row below, so the title is
                never squeezed into a narrow column. */}
            <div className="flex flex-col gap-3 2xl:flex-row 2xl:items-start 2xl:justify-between">
              <div className="flex min-w-0 items-start gap-2">
                <button onClick={() => router.back()} className="mt-0.5 shrink-0 rounded-full p-1 hover:bg-slate-200 transition" title="Go back"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
                <div className="min-w-0">
                  <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Inventory &amp; Supply Purchases</h1>
                  <p className="text-sm text-slate-500">Products, purchases, and stock adjustments — what you hold, what you bought, what changed.</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center 2xl:shrink-0 2xl:justify-end">
                <Button variant="outline" className="flex-1 sm:flex-none" asChild>
                  <Link href="/generic-products"><Plus className="w-4 h-4 mr-1" /> New Product</Link>
                </Button>
                <Button className="flex-1 sm:flex-none" asChild>
                  <Link href="/generic-purchases/new"><ShoppingCart className="w-4 h-4 mr-1" /> Record Purchase</Link>
                </Button>
                <Button variant="outline" className="flex-1 sm:flex-none" onClick={() => setAdjOpen(true)}>
                  <ArrowUpCircle className="w-4 h-4 mr-1" /> Adjust Stock
                </Button>
                <Button variant="outline" className="flex-1 sm:flex-none" asChild>
                  <Link href="/generic-products"><Package className="w-4 h-4 mr-1" /> Manage Products</Link>
                </Button>
                <Button variant="outline" className="flex-1 sm:flex-none" asChild>
                  <Link href="/generic-suppliers"><Wallet className="w-4 h-4 mr-1" /> Manage Suppliers</Link>
                </Button>
              </div>
            </div>

            {loading ? (
              <div className="flex items-center gap-2 text-slate-500 p-8"><Loader2 className="w-4 h-4 animate-spin" /> Loading...</div>
            ) : (
              <>
                {/* KPI cards */}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Kpi icon={<Box className="w-4 h-4 text-blue-600" />} label={scoped ? "Stock value (this filter)" : "Stock value"}
                    value={gh(stats.trackedValue)}
                    sub={scoped ? "held by the selected project / contract" : `${stats.total} product${stats.total === 1 ? "" : "s"} total`} />
                  <Kpi icon={<AlertTriangle className={cn("w-4 h-4", stats.low > 0 ? "text-amber-600" : "text-slate-400")} />} label="Low stock"
                    value={stats.low.toLocaleString()} tone={stats.low > 0 ? "warn" : undefined}
                    sub={stats.low > 0 ? "need restocking · view" : "all stocked"}
                    onClick={stats.low > 0 ? () => { setStockFilter("low"); selectTab("items") } : undefined} />
                  <Kpi icon={<ShoppingCart className="w-4 h-4 text-emerald-600" />} label="Purchases"
                    value={gh(stats.purchaseTotal)} sub={scoped ? `All projects · paid ${gh(stats.paidTotal)}` : `Paid ${gh(stats.paidTotal)}`} />
                  <Kpi icon={<Wallet className={cn("w-4 h-4", stats.outstanding > 0 ? "text-red-600" : "text-slate-400")} />} label="Outstanding"
                    value={gh(stats.outstanding)} tone={stats.outstanding > 0 ? "bad" : "good"}
                    sub={stats.outstanding > 0 ? "owed to suppliers · view" : "nothing owed"}
                    onClick={stats.outstanding > 0 ? () => { setPayFilter("unpaid"); selectTab("purchases") } : undefined} />
                </div>

                {/* Tabs */}
                <TabsList className="h-auto w-full max-w-full justify-start gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm sm:w-fit">
                  <TabsTrigger value="purchases" className={cn("group", tabTriggerCls)}>
                    <ShoppingCart className="w-4 h-4" /> Purchases
                    <span className={tabCountCls}>{purchases.length.toLocaleString()}</span>
                  </TabsTrigger>
                  <TabsTrigger value="items" className={cn("group", tabTriggerCls)}>
                    <Box className="w-4 h-4" /> Items
                    <span className={tabCountCls}>{products.length.toLocaleString()}</span>
                  </TabsTrigger>
                  <TabsTrigger value="adjustments" className={cn("group", tabTriggerCls)}>
                    <History className="w-4 h-4" /> Adjustments
                    {adjustmentsLoaded && <span className={tabCountCls}>{adjustments.length.toLocaleString()}</span>}
                  </TabsTrigger>
                  {recAccess.view && (
                    <TabsTrigger value="recognition" className={cn("group", tabTriggerCls)}>
                      <ArrowRightLeft className="w-4 h-4" /> Recognition adjustments
                    </TabsTrigger>
                  )}
                </TabsList>

                {/* ===== ITEMS TAB ===== */}
                <TabsContent value="items">
                  <Card><CardContent className="space-y-3 p-3 sm:p-4">
                    <ListFilters search={search} setSearch={setSearch} searchOnly searchPlaceholder="Search product, SKU, or category" extras={<>
                      <Select value={itemTypeFilter} onValueChange={(v) => setItemTypeFilter(v as typeof itemTypeFilter)}>
                        <SelectTrigger className="w-full sm:w-[200px]" aria-label="Item purpose"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Items ({products.length})</SelectItem>
                          {PURPOSE_KEYS.map((k) => <SelectItem key={k} value={k}>{PURPOSES[k].label} ({purposeCounts[k]})</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={stockFilter} onValueChange={(v) => setStockFilter(v as typeof stockFilter)}>
                        <SelectTrigger className="w-full sm:w-[170px]" aria-label="Stock status"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Statuses</SelectItem>
                          <SelectItem value="low">Low Stock ({stats.low})</SelectItem>
                          <SelectItem value="out">Out of Stock ({stats.out})</SelectItem>
                          <SelectItem value="inactive">Inactive ({stats.inactive})</SelectItem>
                          <SelectItem value="in">In Stock ({inStockCount})</SelectItem>
                        </SelectContent>
                      </Select>
                      <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                        <SelectTrigger className="w-full sm:w-[160px]"><SelectValue placeholder="All categories" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All categories</SelectItem>
                          {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={unitFilter} onValueChange={setUnitFilter}>
                        <SelectTrigger className="w-full sm:w-[140px]"><SelectValue placeholder="All units" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All units</SelectItem>
                          {unitOptions.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={recognitionFilter} onValueChange={(v) => setRecognitionFilter(v as typeof recognitionFilter)}>
                        <SelectTrigger className="w-full sm:w-[180px]"><SelectValue placeholder="All recognition" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All recognition</SelectItem>
                          <SelectItem value="EXPENSE_AT_PURCHASE">Expense at purchase</SelectItem>
                          <SelectItem value="DEFERRED">Deferred</SelectItem>
                          <SelectItem value="default">Company default</SelectItem>
                        </SelectContent>
                      </Select>
                      <ProjectFilter value={projectFilter} onChange={setProjectFilter} />
                      {variantMap.size > 0 && (
                        <label className="flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700">
                          <input type="checkbox" checked={groupFamilies} onChange={(e) => setGroupFamilies(e.target.checked)} />
                          Group by product family
                        </label>
                      )}
                    </>} />

                    {scoped && (
                      <p className="rounded-md border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs text-indigo-800">
                        In stock, stock value and status show what the selected project / contract holds now (after sales, use,
                        losses and transfers). Low-stock alerts use each item&apos;s company-wide minimum. Click a quantity for the full breakdown.
                      </p>
                    )}

                    {groupFamilies && variantMap.size > 0 ? (
                      <InventoryFamilyView items={filteredItems} map={variantMap} money={(n) => gh(n ?? 0)}
                        onDetails={(id) => setDetailsFor(id)} actions={(p) => itemActions(p)} />
                    ) : (<>
                    {/* Desktop table */}
                    <div className="hidden md:block overflow-x-auto"><Table>
                      <TableHeader><TableRow>
                        {(() => { const onSort = (k: string) => setItemsSort((s) => toggleSort(k, s.key, s.direction)); const cs = itemsSort.key, cd = itemsSort.direction; return (<>
                        <SortableHeader label="Product" sortKey="productName" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <TableHead>Cost Recognition</TableHead>
                        <TableHead>Units</TableHead>
                        <SortableHeader label="In stock" sortKey="currentStock" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <SortableHeader label="Status" sortKey="currentStock" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <TableHead className="text-right">Stock value</TableHead>
                        <TableHead className="w-[1%] text-right">Actions</TableHead>
                        </>) })()}
                      </TableRow></TableHeader>
                      <TableBody>
                        {filteredItems.length === 0 ? (
                          <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-8">
                            {products.length === 0
                              ? <>No products yet. <Link href="/generic-products" className="text-indigo-600 hover:underline">Add your first product</Link>.</>
                              : "No products match these filters."}
                          </TableCell></TableRow>
                        ) : pgItems.pageItems.map((p) => (
                          <TableRow key={p.genericProductId} className={cn(!p.isActive && "text-slate-500")}>
                            <TableCell>
                              <div className="font-medium text-slate-900">{p.productName}</div>
                              <div className="text-xs text-slate-500">
                                {p.categoryName ?? "Uncategorized"}
                                {p.sku && <> · <span className="text-slate-400">{p.sku}</span></>}
                              </div>
                              {/* 709: batch / individually tracked items */}
                              {(p.trackingMethod === "Batch" || p.trackingMethod === "Serial") && (
                                <Link href={`/generic-inventory-units?productId=${p.genericProductId}&tab=${p.trackingMethod === "Batch" ? "batches" : "items"}`}
                                  className="mt-0.5 inline-block text-xs text-indigo-600 hover:underline">
                                  {p.trackingMethod === "Batch" ? "Tracked by batch · View batches" : "Tracked item by item · View items"}
                                </Link>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className={p.recognitionPolicy === "DEFERRED" ? "border-amber-300 text-amber-700 bg-amber-50" : p.recognitionPolicy === "EXPENSE_AT_PURCHASE" ? "border-blue-200 text-blue-700 bg-blue-50" : "border-slate-200 text-slate-500"}>
                                {p.recognitionPolicy === "DEFERRED" ? "Deferred" : p.recognitionPolicy === "EXPENSE_AT_PURCHASE" ? "Expense at purchase" : "Company default"}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-sm text-slate-600 whitespace-nowrap">{p.unitOfMeasure ?? "—"}</TableCell>
                            <TableCell>
                              {p.trackInventory ? (
                                <button type="button" className="rounded text-left hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                  onClick={() => setDetailsFor(p.genericProductId)} title="Inventory details">
                                  <StockLevel product={p} />
                                </button>
                              ) : <StockLevel product={p} />}
                              <ReservedStockNote productId={p.genericProductId} reserved={reservedStock} />
                              {scoped && p.trackInventory && (
                                <div className="text-[11px] text-slate-500">of {p.companyStock.toLocaleString()} company-wide</div>
                              )}
                            </TableCell>
                            <TableCell><ItemStatus product={p} /><ExpiryBadge product={p} /></TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              {p.trackInventory
                                ? <div className="font-medium">{gh(p.stockValue)}</div>
                                : <span className="text-slate-400">—</span>}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right">{itemActions(p)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table></div>

                    {/* Mobile cards */}
                    <div className="md:hidden space-y-2">
                      {filteredItems.length === 0
                        ? <div className="text-center text-slate-500 py-6">{products.length === 0 ? "No products yet." : "No products match these filters."}</div>
                        : pgItems.pageItems.map((p) => (
                          <FieldCard key={p.genericProductId} title={p.productName}
                            badge={<ItemStatus product={p} />}
                            fields={[
                              ["Category", p.categoryName ?? "Uncategorized"],
                              ["Cost Recognition", p.recognitionPolicy === "DEFERRED" ? "Deferred" : p.recognitionPolicy === "EXPENSE_AT_PURCHASE" ? "Expense at purchase" : "Company default"],
                              ["Units", p.unitOfMeasure ?? "—"],
                              ["In stock", p.trackInventory ? (
                                <button key="stock" type="button" className="font-medium text-blue-700 underline-offset-2 hover:underline" onClick={() => setDetailsFor(p.genericProductId)}>
                                  {`${(p.currentStock ?? 0).toLocaleString()} ${p.unitOfMeasure ?? ""}`.trim()}{scoped ? ` of ${p.companyStock.toLocaleString()}` : ""}
                                </button>) : "n/a"],
                              ["Min alert", p.trackInventory ? (p.minimumStockAlert ?? 0).toLocaleString() : "—"],
                              ["Cost", gh(p.costPrice)],
                              ["Stock value", p.trackInventory ? gh(p.stockValue) : "—"],
                            ]}
                            actions={itemActions(p)} />
                        ))}
                    </div>
                    <DataPagination {...pgItems.paginationProps} />
                    </>)}
                  </CardContent></Card>
                </TabsContent>

                {/* ===== PURCHASES TAB ===== */}
                <TabsContent value="purchases">
                  <Card><CardContent className="space-y-3 p-3 sm:p-4">
                    <ListFilters search={search} setSearch={setSearch} dateFrom={dateFrom} setDateFrom={setDateFrom} dateTo={dateTo} setDateTo={setDateTo}
                      searchPlaceholder="Search supplier, invoice or notes" searchWidthClassName="sm:w-[220px]"
                      leading={<>
                        <Select value={payFilter} onValueChange={(v) => setPayFilter(v as typeof payFilter)}>
                          <SelectTrigger className="w-full sm:w-[150px]" aria-label="Payment state"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All ({purchases.length})</SelectItem>
                            <SelectItem value="unpaid">Unpaid ({unpaidCount})</SelectItem>
                            <SelectItem value="paid">Paid ({purchases.length - unpaidCount})</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select value={purchaseStatusFilter} onValueChange={(v) => setPurchaseStatusFilter(v as typeof purchaseStatusFilter)}>
                          <SelectTrigger className="w-full sm:w-[150px]" aria-label="Record status"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All status</SelectItem>
                            <SelectItem value="Draft">Draft</SelectItem>
                            <SelectItem value="Approved">Approved</SelectItem>
                            <SelectItem value="Cancelled">Cancelled</SelectItem>
                          </SelectContent>
                        </Select>
                      </>}
                      extras={<>
                        <Select value={purchaseProductFilter} onValueChange={setPurchaseProductFilter}>
                          <SelectTrigger className="w-full sm:w-[180px]" aria-label="Product"><SelectValue placeholder="All products" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All products</SelectItem>
                            {purchaseProductOptions.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <ProjectFilter value={projectFilter} onChange={setProjectFilter} showWhenDisabled />
                      </>}
                    />

                    {/* Desktop table */}
                    <div className="hidden md:block overflow-x-auto"><Table>
                      <TableHeader><TableRow>
                        {(() => { const onSort = (k: string) => setPurchasesSort((s) => toggleSort(k, s.key, s.direction)); const cs = purchasesSort.key, cd = purchasesSort.direction; return (<>
                        <SortableHeader label="Date" sortKey="purchaseDate" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <SortableHeader label="Supplier" sortKey="supplierName" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        {purchaseProjects.enabled && <ProjectHead />}
                        <TableHead>Product</TableHead>
                        <TableHead>Invoice</TableHead>
                        <TableHead>Cost Recognition</TableHead>
                        <SortableHeader label="Total" sortKey="totalAmount" currentSort={cs} currentDirection={cd} onSort={onSort} className="text-right" />
                        <SortableHeader label="Paid" sortKey="amountPaid" currentSort={cs} currentDirection={cd} onSort={onSort} className="text-right" />
                        <SortableHeader label="Balance" sortKey="balance" currentSort={cs} currentDirection={cd} onSort={onSort} className="text-right" />
                        <TableHead>Payment</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="w-[1%] text-right">Actions</TableHead>
                        </>) })()}
                      </TableRow></TableHeader>
                      <TableBody>
                        {filteredPurchases.length === 0 ? (
                          <TableRow><TableCell colSpan={purchaseProjects.enabled ? 12 : 11} className="text-center text-slate-500 py-8">
                            {purchases.length === 0 ? "No purchases yet — record one with Record Purchase." : "No purchases match these filters."}
                          </TableCell></TableRow>
                        ) : pgPurchases.pageItems.map((p) => (
                          <TableRow key={p.genericPurchaseId}>
                            <TableCell className="whitespace-nowrap text-sm">{fmtDateTime(p.purchaseDate, p)}</TableCell>
                            <TableCell>
                              <div className="font-medium text-slate-900">{displaySupplier(p)}</div>
                            </TableCell>
                            {purchaseProjects.enabled && <ProjectCell labels={purchaseProjects.labelsOf(p.genericPurchaseId)} />}
                            <TableCell className="text-sm text-slate-700 max-w-[180px] truncate" title={p.productNames ?? undefined}>{p.productNames ?? "—"}</TableCell>
                            <TableCell className="text-sm text-slate-600">{p.invoiceNumber ?? "—"}</TableCell>
                            <TableCell><RecognitionBadge policy={p.recognitionPolicy} /></TableCell>
                            <TableCell className="text-right font-medium whitespace-nowrap">{gh(p.totalAmount)}</TableCell>
                            <TableCell className="text-right whitespace-nowrap">{gh(p.amountPaid)}</TableCell>
                            <TableCell className={cn("text-right whitespace-nowrap", p.balance > 0 && "text-red-600 font-semibold")}>{gh(p.balance)}</TableCell>
                            <TableCell><PaymentStatusBadge status={p.paymentStatus} /></TableCell>
                            <TableCell><PurchaseStatusBadge status={p.status} reversed={!!p.purchaseReversalId} /></TableCell>
                            <TableCell className="whitespace-nowrap text-right">
                              <IconAction label="View purchase details" href={`/generic-purchases/${p.genericPurchaseId}`}>
                                <Eye className="h-4 w-4" />
                              </IconAction>
                              <ViewImpactButton type="purchase" id={p.genericPurchaseId} />
                              {p.status === "Draft" && (
                                <>
                                  <IconAction label="Edit draft purchase" href={`/generic-purchases/new?edit=${p.genericPurchaseId}`}>
                                    <Pencil className="h-4 w-4" />
                                  </IconAction>
                                  <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                      <Button size="sm" variant="ghost" className="text-emerald-700">
                                        <Check className="h-4 w-4" />
                                      </Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                      <AlertDialogHeader>
                                        <AlertDialogTitle>Approve purchase #{p.genericPurchaseId}?</AlertDialogTitle>
                                        <AlertDialogDescription>This will update inventory, cash, and supplier balances.</AlertDialogDescription>
                                      </AlertDialogHeader>
                                      <AlertDialogFooter>
                                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                                        <AlertDialogAction onClick={() => onApprove(p.genericPurchaseId)}>Approve</AlertDialogAction>
                                      </AlertDialogFooter>
                                    </AlertDialogContent>
                                  </AlertDialog>
                                  <IconAction label="Cancel purchase" onClick={() => onCancel(p.genericPurchaseId)}>
                                    <Trash2 className="w-4 h-4 text-red-500" />
                                  </IconAction>
                                </>
                              )}
                              {purchaseProjects.enabled && p.status === "Approved" && !p.purchaseReversalId && (
                                <IconAction label="Change project / contract (no reversal needed)"
                                  onClick={() => setProjectFor({ kind: "Purchase", id: p.genericPurchaseId, label: `Purchase #${p.genericPurchaseId}` })}>
                                  <Briefcase className="w-4 h-4 text-indigo-700" />
                                </IconAction>
                              )}
                              {recAccess.view && p.status === "Approved" && !p.purchaseReversalId && (
                                <IconAction label="Change cost recognition (no reversal needed)" onClick={() => setRecognitionFor(p)}>
                                  <ArrowRightLeft className="w-4 h-4 text-teal-700" />
                                </IconAction>
                              )}
                              {p.status === "Approved" && (
                                <IconAction label="Reverse purchase" onClick={() => setReverseTarget(p)}>
                                  <Undo2 className="w-4 h-4 text-red-500" />
                                </IconAction>
                              )}
                              {/* 520: Edit & repost a reversed purchase, until a live repost exists */}
                              {!!p.purchaseReversalId && !p.correctedByPurchaseId && (
                                <Button asChild size="sm" variant="outline" className="h-8 ml-1" title="Enter this purchase again, corrected">
                                  <Link href={`/generic-purchases/new?corrects=${p.genericPurchaseId}`}><RotateCcw className="h-4 w-4 mr-1" />Edit &amp; repost</Link>
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table></div>

                    {/* Mobile cards */}
                    <div className="md:hidden space-y-2">
                      {filteredPurchases.length === 0
                        ? <div className="text-center text-slate-500 py-6">{purchases.length === 0 ? "No purchases yet." : "No purchases match."}</div>
                        : pgPurchases.pageItems.map((p) => (
                          <FieldCard key={p.genericPurchaseId}
                            title={`#${p.genericPurchaseId} · ${displaySupplier(p)}`}
                            badge={<PurchaseStatusBadge status={p.status} reversed={!!p.purchaseReversalId} />}
                            fields={[
                              ["Date", fmtDateTime(p.purchaseDate, p)],
                              ["Product", p.productNames ?? "—"],
                              ["Invoice", p.invoiceNumber ?? "—"],
                              ["Cost Recognition", <RecognitionBadge key="rec" policy={p.recognitionPolicy} />],
                              ...(purchaseProjects.enabled ? [[PROJECT_COLUMN_TITLE, <ProjectLabels key="project" labels={purchaseProjects.labelsOf(p.genericPurchaseId)} />] as [string, React.ReactNode]] : []),
                              ["Total", gh(p.totalAmount)],
                              ["Paid", gh(p.amountPaid)],
                              ["Balance", p.balance > 0 ? gh(p.balance) : "—"],
                              ["Payment", p.paymentStatus],
                            ]}
                            actions={<>
                              <Button asChild size="sm" variant="outline">
                                <Link href={`/generic-purchases/${p.genericPurchaseId}`}><Eye className="h-4 w-4 mr-1" /> View</Link>
                              </Button>
                              {p.status === "Draft" && (
                                <>
                                  <Button asChild size="sm" variant="outline">
                                    <Link href={`/generic-purchases/new?edit=${p.genericPurchaseId}`}><Pencil className="h-4 w-4 mr-1" /> Edit</Link>
                                  </Button>
                                  <Button size="sm" variant="outline" className="text-emerald-700" onClick={() => onApprove(p.genericPurchaseId)}>
                                    <Check className="h-4 w-4 mr-1" /> Approve
                                  </Button>
                                  <Button size="sm" variant="outline" className="text-red-600" onClick={() => onCancel(p.genericPurchaseId)}>
                                    Cancel
                                  </Button>
                                </>
                              )}
                              {purchaseProjects.enabled && p.status === "Approved" && !p.purchaseReversalId && (
                                <Button size="sm" variant="outline" className="text-indigo-700"
                                  onClick={() => setProjectFor({ kind: "Purchase", id: p.genericPurchaseId, label: `Purchase #${p.genericPurchaseId}` })}>
                                  <Briefcase className="h-4 w-4 mr-1" /> Project
                                </Button>
                              )}
                              {recAccess.view && p.status === "Approved" && !p.purchaseReversalId && (
                                <Button size="sm" variant="outline" onClick={() => setRecognitionFor(p)}>
                                  <ArrowRightLeft className="h-4 w-4 mr-1" /> Cost recognition
                                </Button>
                              )}
                              {p.status === "Approved" && (
                                <Button size="sm" variant="outline" className="text-red-600" onClick={() => setReverseTarget(p)}>
                                  <Undo2 className="h-4 w-4 mr-1" /> Reverse
                                </Button>
                              )}
                              {!!p.purchaseReversalId && !p.correctedByPurchaseId && (
                                <Button asChild size="sm" variant="outline">
                                  <Link href={`/generic-purchases/new?corrects=${p.genericPurchaseId}`}><RotateCcw className="h-4 w-4 mr-1" /> Edit &amp; repost</Link>
                                </Button>
                              )}
                            </>}
                          />
                        ))}
                    </div>
                    <DataPagination {...pgPurchases.paginationProps} />
                  </CardContent></Card>
                </TabsContent>

                {/* ===== ADJUSTMENTS TAB ===== */}
                {/* ===== RECOGNITION ADJUSTMENTS TAB (565: read-only history) ===== */}
                {recAccess.view && (
                  <TabsContent value="recognition">
                    <Card><CardContent className="space-y-3 p-3 sm:p-4">
                      <p className="text-xs text-slate-500">Changes of cost recognition on approved purchases. None of them moved cash, stock or supplier balances.</p>
                      <RecognitionAdjustmentHistory reloadKey={recReloadKey} />
                    </CardContent></Card>
                  </TabsContent>
                )}

                <TabsContent value="adjustments">
                  <Card><CardContent className="space-y-3 p-3 sm:p-4">
                    <p className="text-xs text-slate-500">Manual stock adjustments — increases, decreases, and corrections.</p>
                    <ListFilters search={search} setSearch={setSearch} dateFrom={dateFrom} setDateFrom={setDateFrom} dateTo={dateTo} setDateTo={setDateTo} searchPlaceholder="Search product or reason" />

                    {/* Desktop table */}
                    <div className="hidden md:block overflow-x-auto"><Table>
                      <TableHeader><TableRow>
                        {(() => { const onSort = (k: string) => setAdjSort((s) => toggleSort(k, s.key, s.direction)); const cs = adjSort.key, cd = adjSort.direction; return (<>
                        <SortableHeader label="Date" sortKey="adjustmentDate" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <SortableHeader label="Product" sortKey="productName" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <SortableHeader label="Type" sortKey="adjustmentType" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <SortableHeader label="Quantity" sortKey="quantity" currentSort={cs} currentDirection={cd} onSort={onSort} className="text-right" />
                        <SortableHeader label="Reason" sortKey="reason" currentSort={cs} currentDirection={cd} onSort={onSort} />
                        <TableHead>Status</TableHead>
                        <TableHead className="w-[1%] text-right">Actions</TableHead>
                        </>) })()}
                      </TableRow></TableHeader>
                      <TableBody>
                        {filteredAdjustments.length === 0 ? (
                          <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-8">
                            {adjustments.length === 0 ? "No adjustments recorded yet." : "No adjustments match these filters."}
                          </TableCell></TableRow>
                        ) : pgAdj.pageItems.map((a) => (
                          <TableRow key={a.genericStockAdjustmentId}>
                            <TableCell className="whitespace-nowrap text-sm">{fmtDateTime(a.adjustmentDate, a)}</TableCell>
                            <TableCell className="font-medium">{a.productName ?? "—"}</TableCell>
                            <TableCell>
                              <Badge variant="outline" className={a.adjustmentType === "Increase" ? "border-emerald-300 text-emerald-700" : "border-red-300 text-red-700"}>
                                {a.adjustmentType === "Increase" ? <ArrowUpCircle className="w-3 h-3 mr-1" /> : <ArrowDownCircle className="w-3 h-3 mr-1" />}
                                {a.adjustmentType}
                              </Badge>
                            </TableCell>
                            <TableCell className={cn("text-right tabular-nums font-medium", a.adjustmentType === "Increase" ? "text-emerald-700" : "text-red-600")}>
                              {a.adjustmentType === "Increase" ? "+" : "-"}{a.quantity.toLocaleString()}
                            </TableCell>
                            <TableCell className="text-sm">{a.reason}</TableCell>
                            <TableCell><AdjustmentBadge status={a.status} /></TableCell>
                            <TableCell className="whitespace-nowrap text-right">
                              {a.status === "Draft" && (
                                <IconAction label="Submit" onClick={() => onSubmitAdj(a.genericStockAdjustmentId)}>
                                  <Check className="w-4 h-4 text-sky-600" />
                                </IconAction>
                              )}
                              {a.status === "Submitted" && (
                                <>
                                  <IconAction label="Approve" onClick={() => onApproveAdj(a.genericStockAdjustmentId)}>
                                    <Check className="w-4 h-4 text-emerald-600" />
                                  </IconAction>
                                  <IconAction label="Reject" onClick={() => setRejectTarget(a.genericStockAdjustmentId)}>
                                    <Trash2 className="w-4 h-4 text-red-500" />
                                  </IconAction>
                                </>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table></div>

                    {/* Mobile cards */}
                    <div className="md:hidden space-y-2">
                      {filteredAdjustments.length === 0
                        ? <div className="text-center text-slate-500 py-6">No adjustments recorded yet.</div>
                        : pgAdj.pageItems.map((a) => (
                          <FieldCard key={a.genericStockAdjustmentId}
                            title={a.productName ?? "—"}
                            badge={<AdjustmentBadge status={a.status} />}
                            fields={[
                              ["Date", fmtDateTime(a.adjustmentDate, a)],
                              ["Type", a.adjustmentType],
                              ["Quantity", `${a.adjustmentType === "Increase" ? "+" : "-"}${a.quantity.toLocaleString()}`],
                              ["Reason", a.reason],
                            ]}
                            actions={
                              a.status === "Draft" ? (
                                <Button size="sm" variant="outline" className="text-sky-700" onClick={() => onSubmitAdj(a.genericStockAdjustmentId)}>
                                  <Check className="h-4 w-4 mr-1" /> Submit
                                </Button>
                              ) : a.status === "Submitted" ? (
                                <>
                                  <Button size="sm" variant="outline" className="text-emerald-700" onClick={() => onApproveAdj(a.genericStockAdjustmentId)}>
                                    <Check className="h-4 w-4 mr-1" /> Approve
                                  </Button>
                                  <Button size="sm" variant="outline" className="text-red-600" onClick={() => setRejectTarget(a.genericStockAdjustmentId)}>
                                    Reject
                                  </Button>
                                </>
                              ) : undefined
                            }
                          />
                        ))}
                    </div>
                    <DataPagination {...pgAdj.paginationProps} />
                  </CardContent></Card>
                </TabsContent>
              </>
            )}
          </Tabs>
        </main>
      </div>

      {/* Adjust stock dialog */}
      <Dialog open={adjOpen} onOpenChange={setAdjOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Adjust stock</DialogTitle></DialogHeader>
          <FormSection title="Adjustment details" color="blue">
            <FormField label="Product *">
              <Select value={adjForm.genericProductId} onValueChange={(v) => setAdjForm({ ...adjForm, genericProductId: v })}>
                <SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger>
                <SelectContent>
                  {products.filter((p) => p.trackInventory).map((p) => (
                    <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>
                      {p.productName} ({(p.currentStock ?? 0).toLocaleString()} {p.unitOfMeasure ?? ""})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Type *">
              <Select value={adjForm.adjustmentType} onValueChange={(v: "Increase" | "Decrease") => setAdjForm({ ...adjForm, adjustmentType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Increase">Increase</SelectItem>
                  <SelectItem value="Decrease">Decrease</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Quantity *">
              <NumberInput min={0} step="1" value={adjForm.quantity} onChange={(e) => setAdjForm({ ...adjForm, quantity: e.target.value })} />
            </FormField>
            <FormField label="Reason *">
              <ReasonSelect options={STOCK_ADJUSTMENT_REASONS} value={adjForm.reason} onChange={(v) => setAdjForm({ ...adjForm, reason: v })} placeholder="Select or type a reason" />
            </FormField>
            <FormField label="Date">
              <Input type="date" value={adjForm.adjustmentDate} onChange={(e) => setAdjForm({ ...adjForm, adjustmentDate: e.target.value })} />
            </FormField>
            <FormField label="Notes">
              <Textarea rows={2} value={adjForm.notes} onChange={(e) => setAdjForm({ ...adjForm, notes: e.target.value })} placeholder="Optional notes" />
            </FormField>
          </FormSection>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAdjOpen(false)}>Cancel</Button>
            <Button onClick={saveAdjustment} disabled={adjSaving}>{adjSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <InventoryDetailsDialog productId={detailsFor} projectFilter={projectFilter} onClose={() => setDetailsFor(null)} />
      <ChangeProjectDialog target={projectFor}
        productName={(id) => products.find((x) => x.genericProductId === id)?.productName}
        onOpenChange={(o) => { if (!o) { setProjectFor(null); void purchaseProjects.reload(); void loadScopeStock() } }} />

      {/* Reverse an approved purchase (500) */}
      <ChangeCostRecognitionDialog
        purchaseId={recognitionFor?.genericPurchaseId ?? null}
        open={!!recognitionFor}
        onOpenChange={(o) => { if (!o) { setRecognitionFor(null); setRecReloadKey((k) => k + 1) } }}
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
              ? [reversal.refunded > 0 ? `${gh(reversal.refunded)} refunded` : "",
                 reversal.creditCreated > 0 ? `${gh(reversal.creditCreated)} kept as supplier credit` : ""]
                  .filter(Boolean).join(" · ") || "Stock taken back out; nothing was paid."
              : undefined,
          })
          await load()
        }}
      />

      {/* Delete confirmation */}
      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete product"
        description={`Are you sure you want to delete "${deleteTarget?.productName}"? This cannot be undone.`}
        onConfirm={confirmDeleteProduct}
      />

      {/* Reject adjustment dialog */}
      <PromptDialog
        open={rejectTarget !== null}
        onOpenChange={(o) => !o && setRejectTarget(null)}
        title="Reject adjustment"
        description="Provide a reason for rejecting this stock adjustment."
        label="Reason"
        placeholder="Enter rejection reason"
        confirmLabel="Reject"
        onSubmit={(reason) => rejectTarget !== null && onRejectAdj(rejectTarget, reason)}
      />
    </div>
  )
}

export default function GenericInventoryPage() {
  return (
    <Suspense fallback={<div className="flex items-center gap-2 p-8 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>}>
      <GenericInventoryPageInner />
    </Suspense>
  )
}
