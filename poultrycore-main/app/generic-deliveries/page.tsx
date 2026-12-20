"use client"

import { REVERSAL_REASONS } from "@/lib/reversal-reasons"
import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { usePagination } from "@/hooks/use-pagination"
import { ListFilters, filterByDateAndSearch } from "@/components/ui/list-filters"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FormSection, FormField } from "@/components/ui/form-section"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Plus, Loader2, Truck, XCircle, Trash2, Info, ChevronDown, ChevronRight,
  Users2, MapPin, Undo2, RefreshCw, Eye, CheckCircle2, Pencil, History, BarChart3,
  Printer,
} from "lucide-react"
import { PrintRunDocumentsDialog } from "@/components/generic/deliveries/print-run-documents-dialog"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import {
  getVehicleLoadings, getVehicleLoadingItems, createVehicleLoading, approveVehicleLoading, voidVehicleLoading, reloadVehicleLoading,
  getDriverReturns, createDriverReturn, approveReconcileDriverReturn, cancelDriverReturn,
  reverseDriverReturn, uncancelDriverReturn, deleteDriverReturn,
  // Restore the saved items, customer breakdown + delivery expenses when editing a return.
  getDriverReturnItems, getDriverReturnCustomerSales, getDriverReturnExpenses, parseCustomerSaleItems,
  getVehicles, createVehicleLoadingWithOrders,
  type VehicleLoading, type DriverReturn, type GenericVehicle,
} from "@/lib/api/generic-vehicle-loadings"
import {
  getProducts, getCustomers, getDrivers, getRoutes, getStaff, getDeliveries,
  type GenericProduct, type GenericCustomer, type GenericDriver, type GenericRoute, type GenericStaff, type GenericDelivery,
} from "@/lib/api/generic"
import {
  getEligibleOrders, getCustomerOrderItems, getOrderDeliverySettings,
  type EligibleOrder, type CustomerOrderItem,
} from "@/lib/api/generic-customer-orders"
import { ProjectPicker } from "@/components/generic/projects/project-picker"
import {
  OrderOutcomeCard, loadOrderOutcomes, outcomeProblems, outcomeValue, toOutcomeInput, type OrderOutcomeRow,
} from "@/components/generic/deliveries/order-outcome-card"
import { resolveTax } from "@/lib/api/generic-tax"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { fmtMoney, useCurrency } from "@/lib/currency"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const gh = (n: number) => fmtMoney(n)
// Quantities and money are decimals here, so compare with a tolerance.
const near = (a: number, b: number, tol = 0.005) => Math.abs(a - b) < tol

const LOAD_STATUS: Record<string, string> = {
  Loaded: "bg-blue-100 text-blue-700",
  Returned: "bg-amber-100 text-amber-700",
  Reconciled: "bg-green-100 text-green-700",
  Cancelled: "bg-slate-100 text-slate-700",
}

// Generic runs can also carry confirmed customer orders (migrations 644/652):
// their products are loaded with the run and the orders are fulfilled when the
// return is approved.
const DELIVERY_TYPES = [
  { value: "DirectSales", label: "Direct sales", desc: "The driver sells along the route." },
  { value: "CustomerOrder", label: "Customer orders", desc: "Deliver confirmed orders; products come from the orders." },
  { value: "Mixed", label: "Mixed", desc: "Customer orders plus extra products to sell." },
] as const

const EXPENSE_CATEGORIES = ["Fuel", "ChopMoney", "LoadingBoys", "Toll", "Repair", "PhoneCredit", "Other"]
// Display label: split PascalCase so "ChopMoney" → "Chop Money" (value stays raw).
const prettyCategory = (c: string) => c.replace(/([a-z])([A-Z])/g, "$1 $2")

// In-memory shapes for the dialogs. Closer to the UI than the API types.
type LoadItem = {
  genericProductId: number
  quantityLoaded: number
  unitPrice: number
  notes: string
  /** 694: the project / contract whose stock this line takes (null = General) */
  genericProjectId: number | null
}

// 694: one line of a picked customer order, and how much of it goes on this run
// (in the order's units; the vehicle carries quantity × unit factor).
type OrderLinePick = {
  genericCustomerOrderItemId: number
  genericProductId: number
  name: string
  unassigned: number
  quantity: number
  unitFactor: number
  salesUnit: string | null
  unitPrice: number
  projectName: string | null
}

type ReturnItem = {
  genericProductId: number
  /** 694: direct-sale stock is reconciled per product AND project */
  genericProjectId: number | null
  productName: string
  quantityLoaded: number   // the run's DIRECT-sale stock (customer-order stock is counted on the orders)
  quantitySold: number
  quantityReturned: number
  quantityDamaged: number
  unitPrice: number
}

type BreakdownItem = {
  genericProductId: number
  quantity: number
  unitPrice: number
}

type BreakdownRow = {
  genericCustomerId: number | null
  customerLabel: string
  cashPaid: number
  moMoPaid: number
  bankPaid: number
  creditAmount: number
  notes: string
  items: BreakdownItem[]
}

type ExpenseRow = {
  expenseCategory: string
  amount: number
  description: string
  isApproved: boolean
}

export default function DriverReturnsPage() {
  const router = useRouter()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const logout = useLogout()
  // Gate admin-only actions (Delete on a Cancelled return — James 2026-05-30).
  // Staff users see no Delete button at all; the backend SP also rejects
  // delete on non-Cancelled rows, so this is defence-in-depth.
  const permissions = usePermissions()

  // Column-header / Stat-card unit suffix. Same store fmtMoney reads, so the
  // headers flip with the "Show currency symbol" setup toggle and reflect the
  // current symbol (GHC / $ / ₵ / …) instead of being hardcoded to GHC.
  const { symbol, showSymbol } = useCurrency()
  // James (2026-05-30): currency symbols belong on the *values* (driven by
  // fmtMoney + the showCurrencySymbol toggle), never duplicated into the
  // column header. Force empty so headers stay clean regardless of toggle.
  const cur = ""

  // Synchronous re-entry locks. State-based "disabled" relies on React
  // re-rendering before the next click registers, which isn't reliable on
  // rapid double-clicks — James reported one click producing two delivery
  // runs (~3s apart). Refs flip immediately so the second invocation aborts.
  const loadInflight = useRef(false)
  const returnInflight = useRef(false)

  // Confirmation dialog for the X (void) action on a Loaded delivery row.
  const [voidTarget, setVoidTarget] = useState<VehicleLoading | null>(null)
  // Migration 068 — Reverse Reconciliation. Captures the DriverReturn
  // about to be reversed so the PromptDialog can prompt for a reason.
  const [reverseTarget, setReverseTarget] = useState<DriverReturn | null>(null)
  // James (2026-05-30): "Edit" on a Reconciled row reuses the same Reverse SP
  // (no Update endpoint exists) — after reverse we re-open the Record Return
  // dialog pre-filled with the existing return, the operator changes what they
  // need, Save re-creates + re-approves. This flag tells the PromptDialog's
  // onSubmit which behavior to run after the reverse succeeds.
  const [editAfterReverse, setEditAfterReverse] = useState(false)

  // Prompt 2 Part 1 §1 — explicit Approve + Cancel for Draft returns. The
  // happy path creates+approves in one shot (createDriverReturn already
  // calls approve internally); these handlers cover Drafts that were left
  // behind by a partial save (e.g. approve failed after insert).
  // Open the styled confirmation; the dialog (below) runs the actual SP.
  function approveDraftReturn(r: DriverReturn) {
    setApproveTarget(r)
  }

  async function cancelDraftReturn(r: DriverReturn) {
    try { await cancelDriverReturn(farmId, r.genericDriverReturnId); toast({ title: "Return cancelled" }); await load() }
    catch (e: any) { toast({ title: "Cancel failed", description: e?.message, variant: "destructive" }) }
  }
  // James (2026-05-30): Uncancel a Cancelled return so it can be re-approved.
  // Migration 071 SP only flips Cancelled → Draft (RAISERROR otherwise).
  async function uncancelDraftReturn(r: DriverReturn) {
    try { await uncancelDriverReturn(farmId, r.genericDriverReturnId); toast({ title: "Return uncancelled — back to Draft. Approve to reconcile." }); await load() }
    catch (e: any) { toast({ title: "Uncancel failed", description: e?.message, variant: "destructive" }) }
  }
  // James (2026-05-30): admin-only hard delete of a Cancelled return. Two
  // belts: UI button only renders when permissions.isAdmin, and the SP
  // RAISERRORs if Status != 'Cancelled'.
  const [deleteTarget, setDeleteTarget] = useState<DriverReturn | null>(null)
  // Styled approve-&-reconcile confirmation (replaces the native window.confirm).
  const [approveTarget, setApproveTarget] = useState<DriverReturn | null>(null)
  async function performDeleteCancelledReturn(r: DriverReturn) {
    try { await deleteDriverReturn(farmId, r.genericDriverReturnId); toast({ title: `Cancelled return #${r.genericDriverReturnId} deleted` }); await load() }
    catch (e: any) { toast({ title: "Delete failed", description: e?.message, variant: "destructive" }) }
  }

  // James (2026-05-30): "on the return page, we need one more action called:
  // Edit". When the operator closes the Edit-on-Reconciled dialog without
  // saving, the row is now sitting in the Returns tab as Draft and there was
  // no way to pick the edit back up. This handler closes that loop — it
  // re-opens the Record Return dialog pre-filled with the existing return,
  // and on save it cancels the old Draft so the user keeps exactly one
  // active Draft per loading.
  const editReturnTargetRef = useRef<DriverReturn | null>(null)
  function openEditReturnDlg(r: DriverReturn) {
    const l = loadings.find(x => x.genericVehicleLoadingId === r.genericVehicleLoadingId)
    if (!l) {
      toast({ title: "Loading not found", description: "Can't find the delivery run this return belongs to.", variant: "destructive" })
      return
    }
    editReturnTargetRef.current = r
    void prefillFromExistingReturn(l, r)
  }
  // Migration 068 / Prompt 2 §4 — Reload / Edit Load. Opens an inline dialog
  // for editing the header fields on a Draft/Loaded run. Item edits are
  // deferred to the existing items list (kept as a separate task to avoid
  // accidentally clobbering line totals).
  const [reloadTarget, setReloadTarget] = useState<VehicleLoading | null>(null)
  const [reloadForm, setReloadForm] = useState<{
    genericDriverId: number | null
    genericVehicleId: number | null
    genericRouteId: number | null
    openingCashWithDriver: number
    notes: string
  }>({ genericDriverId: null, genericVehicleId: null, genericRouteId: null, openingCashWithDriver: 0, notes: "" })
  const [reloadBusy, setReloadBusy] = useState(false)

  function openReloadDlg(l: VehicleLoading) {
    setReloadTarget(l)
    setReloadForm({
      genericDriverId:  l.genericDriverId ?? null,
      genericVehicleId: l.genericVehicleId ?? null,
      genericRouteId:   l.genericRouteId  ?? null,
      openingCashWithDriver: l.openingCashWithDriver ?? 0,
      notes: l.notes ?? "",
    })
  }

  async function saveReload() {
    if (!reloadTarget) return
    setReloadBusy(true)
    try {
      await reloadVehicleLoading(farmId, reloadTarget.genericVehicleLoadingId, {
        genericDriverId:  reloadForm.genericDriverId,
        genericVehicleId: reloadForm.genericVehicleId,
        genericRouteId:   reloadForm.genericRouteId,
        openingCashWithDriver: reloadForm.openingCashWithDriver,
        notes: reloadForm.notes,
        // No items: header-only edit, the lines and their stock stay as they are.
      })
      toast({ title: "Delivery updated" })
      setReloadTarget(null); await load()
    } catch (e: any) {
      toast({ title: "Reload failed", description: e?.message, variant: "destructive" })
    } finally { setReloadBusy(false) }
  }

  const [loadings, setLoadings] = useState<VehicleLoading[]>([])
  const [returns, setReturns] = useState<DriverReturn[]>([])
  const [vehicles, setVehicles] = useState<GenericVehicle[]>([])
  const [routes, setRoutes] = useState<GenericRoute[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [drivers, setDrivers] = useState<GenericDriver[]>([])
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [legacy, setLegacy] = useState<GenericDelivery[]>([])
  const [loading, setLoading] = useState(true)

  // ===== Search/date filters (Active loads + Returns tabs) =====
  const [loadingsSearch, setLoadingsSearch] = useState("")
  const [loadingsDateFrom, setLoadingsDateFrom] = useState("")
  const [loadingsDateTo, setLoadingsDateTo] = useState("")
  const [returnsSearch, setReturnsSearch] = useState("")
  const [returnsDateFrom, setReturnsDateFrom] = useState("")
  const [returnsDateTo, setReturnsDateTo] = useState("")
  // Migration 068 / Prompt 2 §5 — precise dropdown filters that work in
  // combination with the free-text search. "ALL" disables the filter.
  const [filterDriver,  setFilterDriver]  = useState<string>("ALL")
  const [filterVehicle, setFilterVehicle] = useState<string>("ALL")
  const [filterRoute,   setFilterRoute]   = useState<string>("ALL")
  const [filterStatus,  setFilterStatus]  = useState<string>("ALL")

  const matchesDropdowns = (row: { genericDriverId?: number | null, genericVehicleId?: number | null, genericRouteId?: number | null, status?: string | null }) => {
    if (filterDriver  !== "ALL" && String(row.genericDriverId  ?? "") !== filterDriver)  return false
    if (filterVehicle !== "ALL" && String(row.genericVehicleId ?? "") !== filterVehicle) return false
    if (filterRoute   !== "ALL" && String(row.genericRouteId   ?? "") !== filterRoute)   return false
    if (filterStatus  !== "ALL" && (row.status ?? "") !== filterStatus)                 return false
    return true
  }

  const visibleLoadings = useMemo(
    () => filterByDateAndSearch(loadings, {
      search: loadingsSearch, dateFrom: loadingsDateFrom, dateTo: loadingsDateTo,
      searchKeys: ["driverName", "vehicleName", "routeName"],
      dateKey: "loadDate",
    }).filter(matchesDropdowns),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loadings, loadingsSearch, loadingsDateFrom, loadingsDateTo, filterDriver, filterVehicle, filterRoute, filterStatus],
  )

  const visibleReturns = useMemo(
    () => filterByDateAndSearch(returns, {
      search: returnsSearch, dateFrom: returnsDateFrom, dateTo: returnsDateTo,
      searchKeys: ["driverName", "vehicleName", "routeName"],
      dateKey: "returnDate",
    }).filter((r: any) => {
      // Returns rows don't carry driver/vehicle/route ids directly — resolve
      // via the parent loading.
      const parent = loadings.find(l => l.genericVehicleLoadingId === r.genericVehicleLoadingId)
      return matchesDropdowns({
        genericDriverId:  parent?.genericDriverId,
        genericVehicleId: parent?.genericVehicleId,
        genericRouteId:   parent?.genericRouteId,
        status:         r.status,
      })
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [returns, loadings, returnsSearch, returnsDateFrom, returnsDateTo, filterDriver, filterVehicle, filterRoute, filterStatus],
  )

  // Client-side paging: the whole list is already in memory, so this is a
  // slice. Feed the SAME slice to the cards and the desktop table.
  const pgReturns = usePagination(visibleReturns)

  // ===== Load Vehicle dialog state =====
  const [loadDlg, setLoadDlg] = useState(false)
  const [loadForm, setLoadForm] = useState({
    genericVehicleId: 0,
    genericDriverId: 0 as number | 0,
    assistantName: "",
    deliveryType: "DirectSales" as string,
    genericRouteId: 0,
    openingCashWithDriver: 0,
    notes: "",
    // #29 — operator can pick the load date (defaults to today).
    loadDate: new Date().toISOString().split("T")[0],
  })
  const [loadItems, setLoadItems] = useState<LoadItem[]>([])
  // Customer-order runs: confirmed orders ready to deliver, the ones picked,
  // and the products they still need (remaining = ordered − fulfilled − cancelled).
  const [eligibleOrders, setEligibleOrders] = useState<EligibleOrder[]>([])
  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([])
  // 694: per picked order, its lines and the quantity of each sent on this run.
  const [orderLines, setOrderLines] = useState<Record<number, OrderLinePick[]>>({})
  const { enabled: projectsOn } = useProjectsEnabled()
  const [savingLoad, setSavingLoad] = useState(false)
  // James (2026-05-30): "After loading a vehicle, when you click on edit, it
  // should open the same dialog we used when loading the vehicle." Reuse the
  // Load Vehicle dialog for editing too — when this is set, saveLoad calls
  // reloadVehicleLoading instead of createVehicleLoading.
  const [editLoadTarget, setEditLoadTarget] = useState<VehicleLoading | null>(null)

  // ===== Driver Return dialog state =====
  const [returnDlg, setReturnDlg] = useState<{ open: boolean; loading?: VehicleLoading }>({ open: false })
  const [returnItems, setReturnItems] = useState<ReturnItem[]>([])
  const [returnPayments, setReturnPayments] = useState({
    cashCollected: 0,
    moMoCollected: 0,
    bankCollected: 0,
    creditSalesAmount: 0,
    cashReturnedByDriver: 0,
  })
  const [returnNotes, setReturnNotes] = useState("")
  // 694: customer-order stops on the run, and the sales tax each product carries
  // (so the expected direct cash matches what the sale will charge).
  const [orderOutcomes, setOrderOutcomes] = useState<OrderOutcomeRow[]>([])
  // 696: the company's default delivery type for a new run
  const [defaultDeliveryType, setDefaultDeliveryType] = useState<string>("DirectSales")
  // Phase B: run whose delivery documents are being printed
  const [printRun, setPrintRun] = useState<VehicleLoading | null>(null)
  const [taxRates, setTaxRates] = useState<Record<number, { rate: number; inclusive: boolean }>>({})
  // Operator-pickable return date (defaults to today; editable, incl. on edit).
  const [returnDate, setReturnDate] = useState(new Date().toISOString().split("T")[0])
  const [breakdownOpen, setBreakdownOpen] = useState(false)
  const [breakdown, setBreakdown] = useState<BreakdownRow[]>([])
  const [expensesOpen, setExpensesOpen] = useState(false)
  const [expenses, setExpenses] = useState<ExpenseRow[]>([])
  const [savingReturn, setSavingReturn] = useState(false)
  const [overrideMismatch, setOverrideMismatch] = useState(false)
  // Migration 083 — sales posting mode + primary customer.
  //   Detailed     = use customer breakdown rows (legacy)
  //   OneCustomer  = post entire delivery sale to primaryCustomerId
  //   Summary      = post to GeneralDelivery default customer
  // #15: default to "Post all sales to one customer".
  const [postingMode, setPostingMode] = useState<"Detailed" | "OneCustomer" | "Summary">("OneCustomer")
  const [primaryCustomerId, setPrimaryCustomerId] = useState<number | null>(null)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    if (!farmId) return
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, farmId])

  // #15: "Summary only" is not allowed once there are credit sales — flip the
  // operator to the detailed/one-customer flow so the credit lands on a real customer.
  useEffect(() => {
    if (postingMode === "Summary" && returnPayments.creditSalesAmount > 0) setPostingMode("OneCustomer")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnPayments.creditSalesAmount, postingMode])

  async function load() {
    setLoading(true)
    getOrderDeliverySettings(farmId).then(s => setDefaultDeliveryType(s.defaultDeliveryType || "DirectSales")).catch(() => {})
    // Each lookup is independent — a single 5xx on getStaff shouldn't
    // hide the loadings the user just saved. We run them in parallel but
    // tolerate per-call failures, and only surface a banner when EVERY call
    // failed (i.e. the user is offline or the API is fully down). This was
    // James's "it worked but the red still comes" report: a successful save
    // followed by a partial reload failure was lighting up the banner.
    const results = await Promise.allSettled([
      getVehicleLoadings(farmId), getDriverReturns(farmId),
      getVehicles(farmId), getRoutes(), getProducts(),
      getDrivers(), getStaff(), getCustomers(),
    ])
    const [ls, rs, vs, rts, ps, ds, st, cs] = results
    // Single-product deliveries recorded before multi-product runs existed
    // (read-only "Earlier deliveries" tab). Never blocks the page.
    getDeliveries().then(setLegacy).catch(() => setLegacy([]))
    const failures: string[] = []
    if (ls.status === "fulfilled") setLoadings(ls.value)         ; else failures.push(`loadings: ${ls.reason?.message ?? ls.reason}`)
    if (rs.status === "fulfilled") setReturns(rs.value)          ; else failures.push(`returns: ${rs.reason?.message ?? rs.reason}`)
    if (vs.status === "fulfilled") setVehicles(vs.value)         ; else failures.push(`vehicles: ${vs.reason?.message ?? vs.reason}`)
    if (rts.status === "fulfilled") setRoutes(rts.value)         ; else failures.push(`routes: ${rts.reason?.message ?? rts.reason}`)
    if (ps.status === "fulfilled") {
      // Only active, sellable products can be loaded onto a delivery.
      setProducts(ps.value.filter(p => p.isActive && p.itemType !== "SupplyItem" && p.canSell !== false))
    } else failures.push(`products: ${ps.reason?.message ?? ps.reason}`)
    if (ds.status === "fulfilled") setDrivers(ds.value)          ; else failures.push(`drivers: ${ds.reason?.message ?? ds.reason}`)
    if (st.status === "fulfilled") setStaff(st.value)            ; else failures.push(`staff: ${st.reason?.message ?? st.reason}`)
    if (cs.status === "fulfilled") setCustomers(cs.value)        ; else failures.push(`customers: ${cs.reason?.message ?? cs.reason}`)

    if (failures.length === results.length) {
      toast({ title: "Couldn't load this page", description: failures[0], variant: "destructive" })
    } else if (failures.length > 0) {
      // Partial failure — log to console but don't block the UI. The save
      // toast (if any) is the right place for action feedback.
      console.warn("generic-deliveries partial reload failure:", failures)
    }
    setLoading(false)
  }

  // ===== Load Vehicle handlers =====
  function openLoadDlg(preselectOrderIds: number[] = []) {
    const v = vehicles.find(v => v.status === "Active")
    setLoadForm({
      genericVehicleId: v?.genericVehicleId ?? 0,
      genericDriverId: drivers.find(d => d.isActive)?.genericDriverId ?? 0,
      assistantName: "",
      deliveryType: preselectOrderIds.length > 0
        ? (defaultDeliveryType === "Mixed" ? "Mixed" : "CustomerOrder")
        : defaultDeliveryType,
      genericRouteId: routes.find(r => r.isActive)?.genericRouteId ?? 0,
      openingCashWithDriver: 0,
      notes: "",
      loadDate: new Date().toISOString().split("T")[0],
    })
    // Seed with a single product line — single-product companies see one row,
    // multi-product companies just click "Add product".
    setLoadItems(products.length > 0 && preselectOrderIds.length === 0
      ? [{ genericProductId: products[0].genericProductId, quantityLoaded: 0, unitPrice: products[0].sellingPrice ?? 0, notes: "", genericProjectId: null }]
      : [],
    )
    setSelectedOrderIds(preselectOrderIds)
    setOrderLines({})
    getEligibleOrders(farmId).then(setEligibleOrders).catch(() => setEligibleOrders([]))
    setLoadDlg(true)
  }

  // 694: "Assign to delivery run" on Customer Orders opens this page with ?orders=1,2
  const ordersParamDone = useRef(false)
  useEffect(() => {
    if (ordersParamDone.current || loading || typeof window === "undefined") return
    const raw = new URLSearchParams(window.location.search).get("orders")
    if (!raw) return
    ordersParamDone.current = true
    const ids = raw.split(",").map(Number).filter(n => Number.isFinite(n) && n > 0)
    if (ids.length > 0) openLoadDlg(ids)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading])

  // 694: the lines of each picked order (only what is not on a run yet), loaded
  // once per order; the quantity to send starts at everything still to send.
  useEffect(() => {
    if (!farmId) return
    const missing = selectedOrderIds.filter(id => !orderLines[id])
    if (missing.length === 0) return
    let cancelled = false
    ;(async () => {
      const next: Record<number, OrderLinePick[]> = {}
      for (const oid of missing) {
        try {
          const items: CustomerOrderItem[] = await getCustomerOrderItems(farmId, oid)
          next[oid] = items
            .filter(it => it.genericProductId && (it.itemType ?? "Product") === "Product")
            .map(it => {
              const left = it.unassignedQuantity ?? Math.max(it.orderedQuantity - it.fulfilledQuantity - it.cancelledQuantity - it.assignedQuantity, 0)
              return {
                genericCustomerOrderItemId: it.genericCustomerOrderItemId,
                genericProductId: it.genericProductId as number,
                name: it.productName ?? it.description ?? `Product #${it.genericProductId}`,
                unassigned: left, quantity: left,
                unitFactor: it.unitFactor || 1, salesUnit: it.salesUnit ?? null,
                unitPrice: it.agreedUnitPrice ?? 0, projectName: it.projectName ?? null,
              }
            })
            .filter(l => l.unassigned > 0)
        } catch { next[oid] = [] }
      }
      if (!cancelled) setOrderLines(prev => ({ ...prev, ...next }))
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrderIds, farmId])

  // What the picked orders put on the vehicle, per product (base units).
  const orderStock = useMemo(() => {
    const agg = new Map<number, { genericProductId: number; productName: string; qty: number; value: number; customers: number }>()
    for (const oid of selectedOrderIds) for (const l of orderLines[oid] ?? []) {
      if (l.quantity <= 0) continue
      const ex = agg.get(l.genericProductId)
      const q = l.quantity * l.unitFactor
      if (ex) { ex.qty += q; ex.value += l.quantity * l.unitPrice; ex.customers += 1 }
      else agg.set(l.genericProductId, { genericProductId: l.genericProductId, productName: l.name, qty: q, value: l.quantity * l.unitPrice, customers: 1 })
    }
    return Array.from(agg.values())
  }, [selectedOrderIds, orderLines])

  function setOrderLineQty(orderId: number, itemId: number, qty: number) {
    setOrderLines(prev => ({
      ...prev,
      [orderId]: (prev[orderId] ?? []).map(l => l.genericCustomerOrderItemId === itemId ? { ...l, quantity: Math.max(0, Math.min(qty, l.unassigned)) } : l),
    }))
  }

  // James (2026-05-30): Edit-an-existing-load reuses the Load Vehicle dialog
  // (not the stripped-down Reload dialog) so the operator can change products
  // and quantities too, not just driver/vehicle/route.
  async function openEditLoadDlg(l: VehicleLoading) {
    setEditLoadTarget(l)
    setLoadForm({
      genericVehicleId:        l.genericVehicleId ?? 0,
      genericDriverId:         l.genericDriverId         ?? 0,
      assistantName:         l.driverAssistantName   ?? "",
      deliveryType:          "DirectSales",
      genericRouteId:          l.genericRouteId          ?? 0,
      openingCashWithDriver: l.openingCashWithDriver ?? 0,
      notes:                 l.notes                 ?? "",
      loadDate:              (l.loadDate ?? new Date().toISOString()).split("T")[0],
    })
    // Pre-fill the items the same way openReturnDlg does so the operator sees
    // their previously-loaded products/quantities/prices, ready to edit.
    try {
      // Customer-order lines stay as they are; only the direct-sale stock is edited here.
      const items = (await getVehicleLoadingItems(farmId, l.genericVehicleLoadingId)).filter(it => (it.loadPurpose ?? "Direct") !== "Order")
      setLoadItems(items.length > 0
        ? items.map(it => ({
            genericProductId: it.genericProductId,
            quantityLoaded:     it.quantityLoaded,
            unitPrice:      it.unitPrice ?? 0,
            notes:          it.notes ?? "",
            genericProjectId: it.genericProjectId ?? null,
          }))
        : [])
    } catch (e) {
      console.warn("could not pre-fill load items for edit", e)
      setLoadItems([])
    }
    setLoadDlg(true)
  }

  function addLoadItem() {
    const taken = new Set(loadItems.map(i => i.genericProductId))
    const next = products.find(p => !taken.has(p.genericProductId)) ?? products[0]
    if (!next) return toast({ title: "No more products to add", variant: "destructive" })
    setLoadItems([
      ...loadItems,
      { genericProductId: next.genericProductId, quantityLoaded: 0, unitPrice: next.sellingPrice ?? 0, notes: "", genericProjectId: null },
    ])
  }

  function removeLoadItem(idx: number) {
    setLoadItems(loadItems.filter((_, i) => i !== idx))
  }

  function updateLoadItem(idx: number, patch: Partial<LoadItem>) {
    setLoadItems(loadItems.map((it, i) => i === idx ? { ...it, ...patch } : it))
  }

  async function saveLoad() {
    // First gate: synchronous re-entry block. Without this, a 100ms double-tap
    // creates two delivery runs because React state-based `disabled` waits a
    // render tick. We saw this in prod (loadings #10/#11, 3s apart).
    if (loadInflight.current) return
    if (!loadForm.genericVehicleId) return toast({ title: "Pick a vehicle", variant: "destructive" })
    if (!loadForm.genericDriverId) return toast({ title: "Driver is required", description: "Drivers carry the stock and the money — the system needs to know who.", variant: "destructive" })
    const orderRun = !editLoadTarget && loadForm.deliveryType !== "DirectSales"
    if (orderRun && selectedOrderIds.length === 0) return toast({ title: "Pick at least one customer order", variant: "destructive" })
    const orderPicks = orderRun
      ? selectedOrderIds.map(oid => ({
          genericCustomerOrderId: oid,
          items: (orderLines[oid] ?? []).filter(l => l.quantity > 0).map(l => ({ genericCustomerOrderItemId: l.genericCustomerOrderItemId, quantity: l.quantity })),
        }))
      : []
    if (orderRun && orderPicks.some(o => o.items.length === 0)) {
      return toast({ title: "Nothing to send on one of the orders", description: "Each picked order needs at least one line with a quantity, or untick it.", variant: "destructive" })
    }
    // Customer-order runs: the extra product lines are optional (and need a Mixed run).
    const manualLines = orderRun ? loadItems.filter(i => i.quantityLoaded > 0) : loadItems
    if (orderRun && loadForm.deliveryType === "CustomerOrder" && manualLines.length > 0) {
      return toast({ title: "Extra stock for direct sales needs a Mixed run", description: "Choose Mixed, or remove the extra product lines.", variant: "destructive" })
    }
    if (manualLines.length === 0 && !orderRun && !(editLoadTarget && editLoadTarget.status === "Loaded")) return toast({ title: "Add at least one product line", variant: "destructive" })
    if (manualLines.some(i => !i.genericProductId || i.quantityLoaded <= 0)) {
      return toast({ title: "Each line needs a product and a quantity > 0", variant: "destructive" })
    }
    const dupes = new Set<string>()
    for (const it of manualLines) {
      const key = `${it.genericProductId}:${it.genericProjectId ?? ""}`
      if (dupes.has(key)) return toast({ title: "Duplicate product line", description: "Each product (per project) can only appear once per load.", variant: "destructive" })
      dupes.add(key)
    }

    loadInflight.current = true
    setSavingLoad(true)
    try {
      const itemsPayload = manualLines.map(it => ({
        genericProductId: it.genericProductId,
        quantityLoaded:     it.quantityLoaded,
        unitPrice:      it.unitPrice,
        notes:          (it.notes || null) as string | null,
        genericProjectId: it.genericProjectId ?? null,
      }))

      if (editLoadTarget) {
        // Edit path: reuse the same dialog, but call the reload SP which
        // reverses old stock-out txns and applies new ones atomically.
        await reloadVehicleLoading(farmId, editLoadTarget.genericVehicleLoadingId, {
          genericDriverId:         loadForm.genericDriverId  || null,
          genericVehicleId:        loadForm.genericVehicleId || null,
          genericRouteId:          loadForm.genericRouteId   || null,
          openingCashWithDriver: loadForm.openingCashWithDriver,
          notes:                 loadForm.notes,
          driverAssistantName:   loadForm.assistantName,
          loadDate:              new Date(loadForm.loadDate).toISOString(),
          items:                 itemsPayload,
        })
        toast({ title: "Delivery run updated" })
      } else {
        // 694: header + direct lines + the orders + loading, in ONE transaction —
        // a failure anywhere leaves nothing behind.
        const created = await createVehicleLoadingWithOrders(farmId, {
          genericVehicleId:      loadForm.genericVehicleId,
          genericDriverId:       loadForm.genericDriverId || null,
          driverAssistantName:   loadForm.assistantName || null,
          genericRouteId:        loadForm.genericRouteId  || null,
          openingCashWithDriver: loadForm.openingCashWithDriver,
          notes:                 loadForm.notes,
          loadDate:              new Date(loadForm.loadDate).toISOString(),
          deliveryType:          orderRun ? loadForm.deliveryType : "DirectSales",
          items:                 itemsPayload,
          orders:                orderPicks,
          approve:               true,
        })
        if (!created?.id) throw new Error("The load was saved but the server did not return its id — refresh the page.")
        toast({ title: "Delivery run loaded — stock moved out" })
      }
      setLoadDlg(false); setEditLoadTarget(null); await load()
    } catch (e: any) { toast({ title: editLoadTarget ? "Update failed" : "Load failed", description: e?.message, variant: "destructive" }) }
    finally { setSavingLoad(false); loadInflight.current = false }
  }

  // James (2026-05-30): "Edit" on a Reconciled row. There's no Update SP for
  // returns — the supported way to change one is reverse-then-re-record. This
  // handler kicks off that flow: find the linked Approved return, fire the
  // PromptDialog with editAfterReverse=true; the dialog's onSubmit handles
  // the reverse + pre-fill + reopen-Record-Return sequence.
  function openEditReconciledDlg(l: VehicleLoading) {
    const r = returns.find(x => x.genericVehicleLoadingId === l.genericVehicleLoadingId && x.status === "Approved")
    if (!r) {
      toast({
        title: "No approved return found",
        description: "This loading is reconciled but has no Approved return row to edit.",
        variant: "destructive",
      })
      return
    }
    setEditAfterReverse(true)
    setReverseTarget(r)
  }

  // Pre-fill state from an existing return + its items. Called after a
  // successful reverse so the Record Return dialog opens with what the
  // operator previously recorded (instead of the "all sold, no money" default).
  async function prefillFromExistingReturn(l: VehicleLoading, r: DriverReturn) {
    // Mark the existing return as the one being replaced so saveReturn excludes
    // it from the duplicate guard and deletes it after the new one is inserted.
    // (Covers the reverse-and-edit path, not just the Draft-edit button.)
    editReturnTargetRef.current = r
    setOrderOutcomes([])
    setReturnNotes(r.notes ?? "")
    setReturnDate((r.returnDate ?? new Date().toISOString()).split("T")[0])
    setBreakdownOpen(false)
    setExpensesOpen(false)
    setBreakdown([])
    setExpenses([])
    setOverrideMismatch(false)
    // Restore how the sale was posted + which customer it was posted to, so the
    // dialog reopens on the same option the operator originally chose (instead
    // of resetting to the OneCustomer default with no customer selected).
    const mode = (r.salesPostingMode === "Detailed" || r.salesPostingMode === "OneCustomer" || r.salesPostingMode === "Summary")
      ? r.salesPostingMode
      : "OneCustomer"
    setPostingMode(mode)
    setPrimaryCustomerId(r.primaryCustomerId ?? null)
    setReturnPayments({
      cashCollected:      r.cashCollected      ?? 0,
      moMoCollected:      r.moMoCollected      ?? 0,
      bankCollected:      r.bankCollected      ?? 0,
      creditSalesAmount:  r.creditSalesAmount  ?? 0,
      cashReturnedByDriver: r.cashReturnedByDriver ?? (l.openingCashWithDriver ?? 0),
    })
    setReturnDlg({ open: true, loading: l })
    try {
      // Items, saved per-customer breakdown, and delivery expenses in parallel.
      const [items, customerSales, savedExpenses] = await Promise.all([
        getDriverReturnItems(farmId, r.genericDriverReturnId),
        getDriverReturnCustomerSales(farmId, r.genericDriverReturnId).catch(() => []),
        getDriverReturnExpenses(farmId, r.genericDriverReturnId).catch(() => []),
      ])

      if (items.length > 0) {
        const direct = items.filter(it => (it.directLoaded ?? it.quantityLoaded ?? 0) > 0)
        setReturnItems(direct.map(it => {
          const name = it.productName ?? products.find(p => p.genericProductId === it.genericProductId)?.productName ?? `Product #${it.genericProductId}`
          return {
            genericProductId: it.genericProductId,
            genericProjectId: it.genericProjectId ?? null,
            productName: it.projectName ? `${name} · ${it.projectName}` : name,
            quantityLoaded: it.directLoaded ?? it.quantityLoaded ?? 0,
            quantitySold: it.quantitySold,
            quantityReturned: it.quantityReturned,
            quantityDamaged: it.quantityDamaged,
            unitPrice: it.unitPrice ?? 0,
          }
        }))
        void loadReturnExtras(l, items.map(i => i.genericProductId))
      } else {
        // Fallback: treat as fresh return-from-loading. Same behavior as
        // openReturnDlg in the no-items case.
        await openReturnDlg(l)
      }

      // Restore the detailed customer breakdown (Detailed mode).
      if (customerSales.length > 0) {
        setBreakdown(customerSales.map(cs => ({
          genericCustomerId: cs.genericCustomerId ?? null,
          customerLabel: cs.customerLabel ?? "",
          cashPaid: cs.cashPaid ?? 0,
          moMoPaid: cs.moMoPaid ?? 0,
          bankPaid: cs.bankPaid ?? 0,
          creditAmount: cs.creditAmount ?? 0,
          notes: cs.notes ?? "",
          items: parseCustomerSaleItems(cs.items).map(it => ({
            genericProductId: it.genericProductId,
            quantity: it.quantity,
            unitPrice: it.unitPrice ?? 0,
          })),
        })))
        if (mode === "Detailed") setBreakdownOpen(true)
      }

      // Restore the delivery expenses (fuel, toll, chop money, etc.).
      if (savedExpenses.length > 0) {
        setExpenses(savedExpenses.map(e => ({
          expenseCategory: e.expenseCategory,
          amount: e.amount ?? 0,
          description: e.description ?? "",
          isApproved: e.isApproved ?? true,
        })))
        setExpensesOpen(true)
      }
    } catch (e) {
      console.warn("prefill from existing return failed; falling back to fresh dialog", e)
      await openReturnDlg(l)
    }
  }

  // ===== Driver Return handlers =====
  async function openReturnDlg(l: VehicleLoading) {
    // A delivery can have only one open return. If a draft already exists for
    // this loading, continue/edit it instead of trying to record a new one
    // (which the backend rejects). An already-approved one must be reversed.
    const existing = returns.find(r => r.genericVehicleLoadingId === l.genericVehicleLoadingId && r.status !== "Cancelled")
    if (existing) {
      if (existing.status === "Draft") {
        toast({ title: "Continuing this delivery's draft return", description: "Edit the figures and Approve & Reconcile when ready." })
        await prefillFromExistingReturn(l, existing)
      } else {
        toast({ title: "This delivery is already reconciled", description: "Reverse it from the Reconciled tab to make changes.", variant: "destructive" })
      }
      return
    }
    editReturnTargetRef.current = null
    setOrderOutcomes([])
    setReturnNotes("")
    setReturnDate((l.loadDate ?? new Date().toISOString()).split("T")[0])
    setBreakdownOpen(false)
    setExpensesOpen(false)
    setBreakdown([])
    setExpenses([])
    setOverrideMismatch(false)
    setReturnPayments({
      cashCollected: 0, moMoCollected: 0, bankCollected: 0,
      creditSalesAmount: 0, cashReturnedByDriver: l.openingCashWithDriver ?? 0,
    })
    setReturnDlg({ open: true, loading: l })
    // Pull the multi-product items if the loading was created with them.
    try {
      const items = await getVehicleLoadingItems(farmId, l.genericVehicleLoadingId)
      if (items.length > 0) {
        setReturnItems(directItemsFrom(items))
        void loadReturnExtras(l, items.map(i => i.genericProductId))
      } else {
        setReturnItems([])
      }
    } catch (e) {
      console.warn("loading items fetch failed", e)
      setReturnItems([])
    }
  }

  // 694: the direct-sale part of the run per product + project (order lines excluded).
  function directItemsFrom(items: Awaited<ReturnType<typeof getVehicleLoadingItems>>): ReturnItem[] {
    const map = new Map<string, ReturnItem>()
    for (const it of items) {
      if ((it.loadPurpose ?? "Direct") === "Order") continue
      const key = `${it.genericProductId}:${it.genericProjectId ?? ""}`
      const ex = map.get(key)
      if (ex) { ex.quantityLoaded += it.quantityLoaded; ex.quantitySold += it.quantityLoaded; continue }
      const name = it.productName ?? products.find(p => p.genericProductId === it.genericProductId)?.productName ?? `Product #${it.genericProductId}`
      map.set(key, {
        genericProductId: it.genericProductId,
        genericProjectId: it.genericProjectId ?? null,
        productName: it.projectName ? `${name} · ${it.projectName}` : name,
        quantityLoaded: it.quantityLoaded,
        // Default actuals to "all sold" — the operator adjusts when stock came back.
        quantitySold: it.quantityLoaded, quantityReturned: 0, quantityDamaged: 0,
        unitPrice: it.unitPrice ?? 0,
      })
    }
    return Array.from(map.values())
  }

  // 694: customer-order stops + product tax rates for the dialog.
  async function loadReturnExtras(l: VehicleLoading, productIds: number[]) {
    loadOrderOutcomes(farmId, l.genericVehicleLoadingId)
      .then(rows => setOrderOutcomes(rows.filter(r => !r.posted)))
      .catch(() => setOrderOutcomes([]))
    const rates: Record<number, { rate: number; inclusive: boolean }> = {}
    await Promise.all(Array.from(new Set(productIds)).map(async pid => {
      try {
        const t = await resolveTax(farmId, { transactionType: "Sale", itemType: "Product", itemId: pid })
        rates[pid] = { rate: t.resolvedRate ?? 0, inclusive: !!t.taxInclusive }
      } catch { rates[pid] = { rate: 0, inclusive: false } }
    }))
    setTaxRates(rates)
  }

  function updateOrderOutcome(next: OrderOutcomeRow) {
    setOrderOutcomes(rows => rows.map(r => r.assignmentId === next.assignmentId ? next : r))
  }

  function updateReturnItem(idx: number, patch: Partial<ReturnItem>) {
    setReturnItems(returnItems.map((it, i) => i === idx ? { ...it, ...patch } : it))
  }

  // ===== Customer breakdown handlers =====
  function addBreakdownRow() {
    setBreakdown([
      ...breakdown,
      {
        genericCustomerId: null, customerLabel: "",
        cashPaid: 0, moMoPaid: 0, bankPaid: 0, creditAmount: 0,
        notes: "",
        items: [],
      },
    ])
  }
  function removeBreakdownRow(idx: number) {
    setBreakdown(breakdown.filter((_, i) => i !== idx))
  }
  function updateBreakdownRow(idx: number, patch: Partial<BreakdownRow>) {
    setBreakdown(breakdown.map((r, i) => i === idx ? { ...r, ...patch } : r))
  }
  function addBreakdownItem(rowIdx: number) {
    const first = products[0]
    if (!first) return
    setBreakdown(breakdown.map((r, i) => i === rowIdx
      ? { ...r, items: [...r.items, { genericProductId: first.genericProductId, quantity: 1, unitPrice: first.sellingPrice ?? 0 }] }
      : r,
    ))
  }
  function updateBreakdownItem(rowIdx: number, itemIdx: number, patch: Partial<BreakdownItem>) {
    setBreakdown(breakdown.map((r, i) => i === rowIdx
      ? { ...r, items: r.items.map((it, j) => j === itemIdx ? { ...it, ...patch } : it) }
      : r,
    ))
  }
  function removeBreakdownItem(rowIdx: number, itemIdx: number) {
    setBreakdown(breakdown.map((r, i) => i === rowIdx
      ? { ...r, items: r.items.filter((_, j) => j !== itemIdx) }
      : r,
    ))
  }

  // "Use summary only" — clears breakdown and credit-customer enforcement.
  function useSummaryOnly() {
    setBreakdown([])
    setBreakdownOpen(false)
  }

  // ===== Expenses handlers =====
  function addExpense() {
    setExpenses([...expenses, { expenseCategory: "Fuel", amount: 0, description: "", isApproved: true }])
  }
  function removeExpense(idx: number) {
    setExpenses(expenses.filter((_, i) => i !== idx))
  }
  function updateExpense(idx: number, patch: Partial<ExpenseRow>) {
    setExpenses(expenses.map((e, i) => i === idx ? { ...e, ...patch } : e))
  }

  // ===== Derived totals for the return modal =====
  const totalSold     = returnItems.reduce((s, it) => s + it.quantitySold, 0)
  const totalReturned = returnItems.reduce((s, it) => s + it.quantityReturned, 0)
  const totalDamaged  = returnItems.reduce((s, it) => s + it.quantityDamaged, 0)
  const totalLoadedItems = returnItems.reduce((s, it) => s + it.quantityLoaded, 0)
  const totalLoaded = totalLoadedItems
  const perItemBalanced = returnItems.every(it => near(it.quantitySold + it.quantityReturned + it.quantityDamaged, it.quantityLoaded, 0.0005))
  const overallBalanced = near(totalSold + totalReturned + totalDamaged, totalLoaded, 0.0005)

  // 694: what the direct sales will charge, sales tax included (like the sale itself).
  const expectedFromItems = returnItems.reduce((s, it) => {
    const net = it.quantitySold * it.unitPrice
    const t = taxRates[it.genericProductId]
    return s + (t && !t.inclusive && t.rate > 0 ? net + Math.round(net * t.rate) / 100 : net)
  }, 0)
  const expectedCash = expectedFromItems
  // Customer orders: settled on each order (deposit, payments, account), never a driver shortage.
  const orderProblem = orderOutcomes.map(outcomeProblems).find(Boolean) ?? null
  const orderCashToDriver = orderOutcomes.reduce((s, r) => s + r.cashPaid, 0)
  const orderValueTotal = orderOutcomes.reduce((s, r) => s + outcomeValue(r), 0)
  // A run with no extra stock for walk-in sales: only the orders matter, so the
  // direct-sale steps (quantities, money collected, posting, breakdown) are hidden.
  const hasDirectStock = returnItems.length > 0 || orderOutcomes.length === 0
  const ordersOnly = orderOutcomes.length > 0 && !hasDirectStock
  const orderDepositUsed = orderOutcomes.reduce((s, r) => s + Math.min(r.depositAvailable, outcomeValue(r)), 0)
  const orderPaidNow = orderOutcomes.reduce((s, r) => s + r.cashPaid + r.moMoPaid + r.bankPaid, 0)
  const orderOnAccount = orderOutcomes.reduce((s, r) =>
    s + Math.max(outcomeValue(r) - Math.min(r.depositAvailable, outcomeValue(r)) - (r.cashPaid + r.moMoPaid + r.bankPaid), 0), 0)
  const needsPrimaryCustomer = postingMode === "OneCustomer" && !primaryCustomerId && returnItems.some(it => it.quantitySold > 0)

  const collected = returnPayments.cashCollected + returnPayments.moMoCollected
                  + returnPayments.bankCollected + returnPayments.creditSalesAmount
  const shortage = Math.max(expectedCash - collected, 0)
  const overage  = Math.max(collected - expectedCash, 0)

  // Breakdown totals — compared against summary for the balance check.
  const breakdownTotals = useMemo(() => {
    let cash = 0, momo = 0, bank = 0, credit = 0
    const productQty = new Map<number, number>()
    for (const r of breakdown) {
      cash += r.cashPaid; momo += r.moMoPaid; bank += r.bankPaid; credit += r.creditAmount
      for (const it of r.items) {
        productQty.set(it.genericProductId, (productQty.get(it.genericProductId) ?? 0) + it.quantity)
      }
    }
    return { cash, momo, bank, credit, productQty }
  }, [breakdown])

  // True only when the breakdown is at least one row and the summary matches.
  const breakdownProvided = breakdown.length > 0
  const breakdownPaymentsBalance =
    near(breakdownTotals.cash,   returnPayments.cashCollected) &&
    near(breakdownTotals.momo,   returnPayments.moMoCollected) &&
    near(breakdownTotals.bank,   returnPayments.bankCollected) &&
    near(breakdownTotals.credit, returnPayments.creditSalesAmount)
  const soldByProduct = new Map<number, number>()
  for (const ri of returnItems) soldByProduct.set(ri.genericProductId, (soldByProduct.get(ri.genericProductId) ?? 0) + ri.quantitySold)
  const breakdownQtyBalance = Array.from(soldByProduct.entries()).every(([pid, q]) =>
    near(breakdownTotals.productQty.get(pid) ?? 0, q, 0.0005),
  )
  const breakdownBalanced = breakdownPaymentsBalance && breakdownQtyBalance

  // Validate credit-to-customer: in summary mode, warn if credit > 0; in
  // detailed mode, require every credit amount to land on a customer (label
  // not enough for a real customer ledger, but allowed as override).
  // Both checks are scoped to postingMode === "Detailed" — under
  // OneCustomer/Summary modes the Step 3 UI is hidden, so we mustn't let stale
  // breakdown state block save or surface a warning the user can't act on.
  const isDetailed = postingMode === "Detailed"
  const creditWithoutCustomer = isDetailed
    && returnPayments.creditSalesAmount > 0
    && !breakdownProvided
  const detailedCreditUnassigned = isDetailed
    && breakdownProvided
    && breakdown.some(r => r.creditAmount > 0 && !r.genericCustomerId)

  const expensesTotal = expenses.reduce((s, e) => s + (e.isApproved ? e.amount : 0), 0)

  // #32: the cash the driver returns must reconcile with the float they left with
  // (opening cash) less any approved expenses paid from that float. Flag a
  // mismatch and block Approve & Reconcile until it balances (Draft is allowed).
  const openingCashFloat = returnDlg.loading?.openingCashWithDriver ?? 0
  const expectedFloatBack = Math.max(openingCashFloat - expensesTotal, 0)
  const floatBalanced = Math.abs((returnPayments.cashReturnedByDriver ?? 0) - expectedFloatBack) < 0.01

  // Migration 083 — save Draft then immediately call Approve & Reconcile.
  // Convenience wrapper for the "Approve & Reconcile" button at the bottom of
  // the Record Return modal so the operator skips the Returns-tab round-trip.
  async function saveAndApproveReconcile() {
    await saveReturn({ approveAfter: true })
  }

  async function saveReturn(opts?: { approveAfter?: boolean }) {
    // Synchronous re-entry block (same reason as saveLoad — multiple Draft
    // returns appeared in the DB for the same loading).
    if (returnInflight.current) return
    if (!returnDlg.loading) return
    if (!perItemBalanced) {
      return toast({
        title: "Per-product quantities don't reconcile",
        description: "Each product line's Sold + Returned + Damaged must equal Loaded.",
        variant: "destructive",
      })
    }
    if (!overallBalanced) {
      return toast({
        title: "Totals don't reconcile",
        description: `Sold(${totalSold}) + Returned(${totalReturned}) + Damaged(${totalDamaged}) != Loaded(${totalLoaded})`,
        variant: "destructive",
      })
    }
    if (orderProblem) {
      return toast({ title: "Check the customer orders", description: orderProblem, variant: "destructive" })
    }
    if (isDetailed && breakdownProvided && !breakdownBalanced && !overrideMismatch) {
      return toast({
        title: "Customer breakdown doesn't match summary",
        description: "Match the totals, click \"Use Summary Only\", or tick the override.",
        variant: "destructive",
      })
    }
    if (detailedCreditUnassigned && !overrideMismatch) {
      return toast({
        title: "Credit not assigned to customers",
        description: "Tie each credit amount to a customer, or tick the admin override.",
        variant: "destructive",
      })
    }

    returnInflight.current = true
    setSavingReturn(true)
    try {
      const created = await createDriverReturn(farmId, {
        genericVehicleLoadingId: returnDlg.loading.genericVehicleLoadingId,
        // When editing/reversing, this is the return being replaced — the
        // one-open-return guard ignores it so the corrected return can be
        // inserted (the old one is deleted right after).
        replaceReturnId: editReturnTargetRef.current?.genericDriverReturnId ?? null,
        returnDate: new Date(returnDate).toISOString(),
        cashCollected: returnPayments.cashCollected,
        moMoCollected: returnPayments.moMoCollected,
        bankCollected: returnPayments.bankCollected,
        creditSalesAmount: returnPayments.creditSalesAmount,
        cashReturnedByDriver: returnPayments.cashReturnedByDriver,
        // How approval posts the sale: Detailed = breakdown rows,
        // OneCustomer = the chosen customer, Summary = General Delivery Customer.
        salesPostingMode: postingMode,
        primaryCustomerId: postingMode === "OneCustomer" ? primaryCustomerId : null,
        notes: returnNotes || null,
        orders: orderOutcomes.filter(r => !r.posted).map(r => toOutcomeInput(r, new Date(returnDate).toISOString())),
        items: returnItems.map(it => ({
          genericProductId: it.genericProductId,
          genericProjectId: it.genericProjectId,
          productName: it.productName,
          quantityLoaded: it.quantityLoaded,
          quantitySold: it.quantitySold,
          quantityReturned: it.quantityReturned,
          quantityDamaged: it.quantityDamaged,
          unitPrice: it.unitPrice,
        })),
        customerSales: (isDetailed && breakdownProvided) ? breakdown.map(r => ({
          genericCustomerId: r.genericCustomerId ?? null,
          customerLabel: r.customerLabel || null,
          totalAmount: r.items.length > 0
            ? r.items.reduce((s, it) => s + it.quantity * it.unitPrice, 0)
            : r.cashPaid + r.moMoPaid + r.bankPaid + r.creditAmount,
          cashPaid: r.cashPaid, moMoPaid: r.moMoPaid, bankPaid: r.bankPaid,
          creditAmount: r.creditAmount,
          notes: r.notes || null,
          items: JSON.stringify(r.items.map(it => ({
            genericProductId: it.genericProductId,
            productName: products.find(p => p.genericProductId === it.genericProductId)?.productName ?? null,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
          }))),
        })) : undefined,
        expenses: expenses.length > 0 ? expenses.map(e => ({
          expenseCategory: e.expenseCategory,
          amount: e.amount,
          description: e.description || null,
          isApproved: e.isApproved,
        })) : undefined,
      })
      const newReturnId = created?.id

      // If the operator pressed "Approve & Reconcile" rather than "Record Draft",
      // run validation + materialisation immediately so the row jumps straight
      // to Reconciled and the user doesn't have to revisit the Returns tab.
      if (opts?.approveAfter && newReturnId) {
        try {
          await approveReconcileDriverReturn(farmId, newReturnId)
        } catch (e: any) {
          toast({ title: "Saved as Draft — approve failed", description: e?.message, variant: "destructive" })
        }
      }
      // James (2026-05-30): Record and Approve are now distinct steps. Save
      // creates a Draft; the operator clicks Approve in the Returns tab when
      // they're comfortable that the bag/money math is right. The Draft
      // row's existing Approve button already runs spgenericdriverreturn_approvereconcile,
      // so no other change is needed.

      // N12: editing a Draft return must leave EXACTLY ONE record. Previously we
      // cancelled the old Draft (leaving a stray Cancelled row that confused the
      // closing). Now we DELETE it outright after the new Insert succeeds, so
      // there is only the replacement return.
      const editedFrom = editReturnTargetRef.current
      if (editedFrom) {
        try { await deleteDriverReturn(farmId, editedFrom.genericDriverReturnId) }
        catch (e: any) {
          toast({
            title: "New return saved, but couldn't remove the old one",
            description: `Old return #${editedFrom.genericDriverReturnId}: ${e?.message ?? String(e)}`,
            variant: "destructive",
          })
        }
        editReturnTargetRef.current = null
      }

      toast({
        title: opts?.approveAfter
          ? "Return reconciled"
          : (editedFrom ? "Edited return saved as Draft" : "Return recorded as Draft"),
        description: opts?.approveAfter
          ? "Sales, payments, inventory and customer balances updated."
          : "Approve from the Returns tab when you're ready to reconcile.",
      })
      setReturnDlg({ open: false }); await load()
    } catch (e: any) { toast({ title: "Return failed", description: e?.message, variant: "destructive" }) }
    finally { setSavingReturn(false); returnInflight.current = false }
  }

  // ===== Stats =====
  const totals = useMemo(() => ({
    openLoadings: loadings.filter(l => l.status === "Loaded").length,
    totalShortage: returns.reduce((s, r) => s + (r.shortageAmount ?? 0), 0),
    todayReturns: returns.filter(r => r.returnDate?.slice(0, 10) === new Date().toISOString().slice(0, 10)).length,
    activeDrivers: drivers.filter(d => d.isActive).length,
  }), [loadings, returns, drivers])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <Truck className="h-6 w-6 text-sky-600" /> Deliveries
            </h1>
            <Button onClick={() => openLoadDlg()} className="w-full sm:w-auto h-11 sm:h-10"><Plus className="h-4 w-4 mr-1" /> Load vehicle</Button>
          </div>

          {/* Prompt 2 Part 2 §3 — page-level KPIs sit BELOW the filtered tab
              content so every tab fits the "filters → cards → table" rule.
              Score cards moved further down. */}

          {/* Tabs split the page so each operation has its own list — James
              didn't want one giant scrollable mess. Active / Returns /
              Reconciled show data; Drivers / Vehicles / Routes link out to
              the existing top-level sidebar pages. */}
          <Tabs defaultValue="active">
            {/* shadcn TabsList defaults to h-9 (36px). With flex-wrap, the second
                row of tabs got hidden behind the height boundary on mobile —
                "Setup" disappeared. h-auto + items-stretch lets wrapped rows
                render. flex-1 + min-w-fit lets each trigger size to its content. */}
            <TabsList className="flex flex-wrap h-auto items-stretch w-full gap-1">
              <TabsTrigger value="active" className="flex-1 min-w-fit">Active loads ({loadings.filter(l => l.status === "Loaded").length})</TabsTrigger>
              <TabsTrigger value="returns" className="flex-1 min-w-fit">Returns ({returns.length})</TabsTrigger>
              <TabsTrigger value="reconciled" className="flex-1 min-w-fit">Reconciled ({loadings.filter(l => l.status === "Reconciled").length})</TabsTrigger>
              <TabsTrigger value="setup" className="flex-1 min-w-fit">Setup</TabsTrigger>
              {legacy.length > 0 && (
                <TabsTrigger value="earlier" className="flex-1 min-w-fit">Earlier deliveries ({legacy.length})</TabsTrigger>
              )}
            </TabsList>

            <TabsContent value="active">
              <ListFilters
                search={loadingsSearch} setSearch={setLoadingsSearch}
                dateFrom={loadingsDateFrom} setDateFrom={setLoadingsDateFrom}
                dateTo={loadingsDateTo} setDateTo={setLoadingsDateTo}
                searchPlaceholder="Search driver, vehicle or route"
                extras={<DeliveryDropdowns
                  drivers={drivers} vehicles={vehicles} routes={routes}
                  driver={filterDriver} setDriver={setFilterDriver}
                  vehicle={filterVehicle} setVehicle={setFilterVehicle}
                  route={filterRoute} setRoute={setFilterRoute}
                  status={filterStatus} setStatus={setFilterStatus}
                  statusOptions={["Draft", "Loaded", "Returned", "Reconciled", "Cancelled"]}
                />}
              />
              <Card>
                <CardContent className="p-0">
                  {loading ? (
                    <div className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
                  ) : loadings.filter(l => l.status === "Loaded" || l.status === "Draft").length === 0 ? (
                    <div className="p-8 text-center text-slate-500">No active loads. Click <span className="font-medium">Load vehicle</span> above to dispatch a delivery.</div>
                  ) : (
                    <DeliveriesTable
                      rows={visibleLoadings.filter(l => l.status === "Loaded" || l.status === "Draft")}
                      onPrint={setPrintRun}
                      onRecordReturn={openReturnDlg}
                      onVoid={setVoidTarget}
                      onReload={openEditLoadDlg}
                      showActions
                    />
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="returns">
              <ListFilters
                search={returnsSearch} setSearch={setReturnsSearch}
                dateFrom={returnsDateFrom} setDateFrom={setReturnsDateFrom}
                dateTo={returnsDateTo} setDateTo={setReturnsDateTo}
                searchPlaceholder="Search driver, vehicle or route"
                extras={<DeliveryDropdowns
                  drivers={drivers} vehicles={vehicles} routes={routes}
                  driver={filterDriver} setDriver={setFilterDriver}
                  vehicle={filterVehicle} setVehicle={setFilterVehicle}
                  route={filterRoute} setRoute={setFilterRoute}
                  status={filterStatus} setStatus={setFilterStatus}
                  statusOptions={["Draft", "Approved", "Cancelled"]}
                />}
              />
              <Card>
                <CardContent className="p-4">
                  {returns.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">No driver returns recorded yet.</div>
                  ) : (
                    <MobileCardList
                      striped
                      defaultOpen
                      items={pgReturns.pageItems}
                      pagination={pgReturns.paginationProps}
                      getKey={(r) => r.genericDriverReturnId}
                      primary={(r) => `Delivery #${r.genericVehicleLoadingId} · ${r.vehicleName ?? "Vehicle —"} · ${r.totalQuantitySold} sold`}
                      secondary={(r) => (
                        <>
                          <span>{fmtDateTime(r.returnDate, r)}</span>
                          {r.driverName && <span>· {r.driverName}</span>}
                          {r.routeName && <span>· {r.routeName}</span>}
                          {(r.shortageAmount ?? 0) > 0 && <span className="text-rose-600">· Short {gh(r.shortageAmount ?? 0)}</span>}
                        </>
                      )}
                      highlights={(r) => [
                        { label: `Cash${cur}`, value: gh(r.cashCollected), accent: "emerald" },
                        { label: `Shortage${cur}`, value: gh(r.shortageAmount ?? 0), accent: (r.shortageAmount ?? 0) > 0 ? "rose" : "slate" },
                      ]}
                      details={(r) => [
                        { label: "Delivery #", value: r.genericVehicleLoadingId },
                        { label: "Date", value: fmtDateTime(r.returnDate, r) },
                        { label: "Vehicle", value: r.vehicleName ?? "—" },
                        { label: "Driver", value: r.driverName ?? "—" },
                        { label: "Route", value: r.routeName ?? "—" },
                        { label: "Status", value: r.status },
                        { label: "Sold (qty)", value: r.totalQuantitySold },
                        { label: "Returned (qty)", value: r.totalQuantityReturned },
                        { label: "Damaged (qty)", value: r.totalQuantityDamaged },
                        { label: `MoMo${cur}`, value: gh(r.moMoCollected) },
                        { label: `Credit${cur}`, value: gh(r.creditSalesAmount) },
                      ]}
                      actions={(r) => (
                        <>
                          <Button asChild size="sm" variant="outline" className="flex-1 h-10">
                            <Link href={`/generic-deliveries/${r.genericVehicleLoadingId}`}>View details</Link>
                          </Button>
                          <ViewImpactButton type="driver-return" id={r.genericDriverReturnId} label className="flex-1 h-10 border" />
                          {/* Draft → Edit + Approve + Cancel inline. Edit was added 2026-05-30
                              after operators reported needing to fix a Draft mid-flow. */}
                          {r.status === "Draft" && (
                            <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => openEditReturnDlg(r)}>
                              <Pencil className="h-4 w-4 mr-1" /> Edit
                            </Button>
                          )}
                          {r.status === "Draft" && (
                            <Button size="sm" variant="outline" className="flex-1 h-10 text-green-700 border-green-200" onClick={() => approveDraftReturn(r)}>
                              <CheckCircle2 className="h-4 w-4 mr-1" /> Approve &amp; Reconcile
                            </Button>
                          )}
                          {r.status === "Draft" && (
                            <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600 border-red-200" onClick={() => cancelDraftReturn(r)}>
                              <XCircle className="h-4 w-4 mr-1" /> Cancel
                            </Button>
                          )}
                          {/* Prompt 2 §3 — Reverse Reconciliation. Only valid
                              on Approved returns. */}
                          {r.status === "Approved" && (
                            <Button size="sm" variant="outline" className="flex-1 h-10 text-amber-700 border-amber-200" onClick={() => setReverseTarget(r)}>
                              <Undo2 className="h-4 w-4 mr-1" /> Reverse
                            </Button>
                          )}
                          {/* James (2026-05-30): Uncancel — only on Cancelled rows.
                              Flips Cancelled → Draft so the operator can re-approve. */}
                          {r.status === "Cancelled" && (
                            <Button size="sm" variant="outline" className="flex-1 h-10 text-emerald-700 border-emerald-200" onClick={() => uncancelDraftReturn(r)}>
                              <Undo2 className="h-4 w-4 mr-1" /> Uncancel
                            </Button>
                          )}
                          {/* Admin-only hard delete on Cancelled rows. */}
                          {r.status === "Cancelled" && permissions.isAdmin && (
                            <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600 border-red-200" onClick={() => setDeleteTarget(r)}>
                              <Trash2 className="h-4 w-4 mr-1" /> Delete
                            </Button>
                          )}
                        </>
                      )}
                      desktopTable={
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Delivery #</TableHead>
                                <TableHead>Date</TableHead>
                                <TableHead>Vehicle</TableHead>
                                <TableHead>Driver</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Sold (qty)</TableHead>
                                <TableHead className="text-right">Returned (qty)</TableHead>
                                <TableHead className="text-right">Damaged (qty)</TableHead>
                                <TableHead className="text-right">Cash{cur}</TableHead>
                                <TableHead className="text-right">MoMo{cur}</TableHead>
                                <TableHead className="text-right">Credit{cur}</TableHead>
                                <TableHead className="text-right">Shortage{cur}</TableHead>
                                <TableHead className="text-right">Actions</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {pgReturns.pageItems.map((r) => (
                            <TableRow key={r.genericDriverReturnId}>
                              <TableCell className="font-medium tabular-nums">#{r.genericVehicleLoadingId}</TableCell>
                              <TableCell>{fmtDateTime(r.returnDate, r)}</TableCell>
                              <TableCell className="font-medium">{r.vehicleName ?? "—"}</TableCell>
                              <TableCell>{r.driverName ?? "—"}</TableCell>
                              <TableCell><Badge className={r.status === "Approved" ? "bg-green-100 text-green-700" : r.status === "Cancelled" ? "bg-slate-100 text-slate-600" : "bg-amber-100 text-amber-700"}>{r.status}</Badge></TableCell>
                              <TableCell className="text-right tabular-nums">{r.totalQuantitySold}</TableCell>
                              <TableCell className="text-right tabular-nums">{r.totalQuantityReturned}</TableCell>
                              <TableCell className="text-right tabular-nums">{r.totalQuantityDamaged}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(r.cashCollected)}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(r.moMoCollected)}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(r.creditSalesAmount)}</TableCell>
                                <TableCell className={`text-right tabular-nums ${(r.shortageAmount ?? 0) > 0 ? "text-rose-600" : ""}`}>{gh(r.shortageAmount ?? 0)}</TableCell>
                              <TableCell className="text-right whitespace-nowrap">
                                <Button asChild size="sm" variant="ghost" title="View details">
                                  <Link href={`/generic-deliveries/${r.genericVehicleLoadingId}`}><Eye className="h-4 w-4" /></Link>
                                </Button>
                                <ViewImpactButton type="driver-return" id={r.genericDriverReturnId} />
                                {r.status === "Draft" && (
                                  <Button size="sm" variant="ghost" onClick={() => openEditReturnDlg(r)} title="Edit this Draft (pre-fills the Record Return dialog)">
                                    <Pencil className="h-4 w-4 text-sky-700" />
                                  </Button>
                                )}
                                {r.status === "Draft" && (
                                  <Button size="sm" variant="ghost" onClick={() => approveDraftReturn(r)} title="Approve & Reconcile">
                                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                                  </Button>
                                )}
                                {r.status === "Draft" && (
                                  <Button size="sm" variant="ghost" onClick={() => cancelDraftReturn(r)} title="Cancel return">
                                    <XCircle className="h-4 w-4 text-rose-500" />
                                  </Button>
                                )}
                                {r.status === "Approved" && (
                                  <Button size="sm" variant="ghost" onClick={() => setReverseTarget(r)} title="Reverse reconciliation">
                                    <Undo2 className="h-4 w-4 text-amber-600" />
                                  </Button>
                                )}
                                {r.status === "Cancelled" && (
                                  <Button size="sm" variant="ghost" onClick={() => uncancelDraftReturn(r)} title="Uncancel (back to Draft so it can be re-approved)">
                                    <Undo2 className="h-4 w-4 text-emerald-600" />
                                  </Button>
                                )}
                                {r.status === "Cancelled" && permissions.isAdmin && (
                                  <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(r)} title="Delete this cancelled return (admin only, hard delete)">
                                    <Trash2 className="h-4 w-4 text-red-500" />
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
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="reconciled">
              {/* Mirror the filter UI so users can narrow reconciled history
                  by driver/vehicle/route/date. */}
              <ListFilters
                search={loadingsSearch} setSearch={setLoadingsSearch}
                dateFrom={loadingsDateFrom} setDateFrom={setLoadingsDateFrom}
                dateTo={loadingsDateTo} setDateTo={setLoadingsDateTo}
                searchPlaceholder="Search driver, vehicle or route"
                extras={<DeliveryDropdowns
                  drivers={drivers} vehicles={vehicles} routes={routes}
                  driver={filterDriver} setDriver={setFilterDriver}
                  vehicle={filterVehicle} setVehicle={setFilterVehicle}
                  route={filterRoute} setRoute={setFilterRoute}
                  status={filterStatus} setStatus={setFilterStatus}
                  statusOptions={["Reconciled"]}
                />}
              />
              <Card>
                <CardContent className="p-0">
                  {loadings.filter(l => l.status === "Reconciled").length === 0 ? (
                    <div className="p-8 text-center text-slate-500">No reconciled loadings yet.</div>
                  ) : (
                    <DeliveriesTable
                      rows={visibleLoadings.filter(l => l.status === "Reconciled")}
                      onPrint={setPrintRun}
                      onRecordReturn={openReturnDlg}
                      onVoid={setVoidTarget}
                      onReverse={(l) => {
                        // Resolve the matching Approved driver-return so we
                        // can hand the right entity to the existing prompt.
                        const r = returns.find(x => x.genericVehicleLoadingId === l.genericVehicleLoadingId && x.status === "Approved")
                        if (!r) {
                          toast({ title: "No approved return found", description: "This loading is reconciled but has no Approved return row to reverse.", variant: "destructive" })
                          return
                        }
                        setReverseTarget(r)
                      }}
                      onEditReconciled={openEditReconciledDlg}
                      showActions={false}
                    />
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* Setup tab: deep-links to the existing sidebar pages so this
                hub doesn't duplicate their CRUD. James asked for the
                operations to be grouped — keeping setup separate keeps the
                main page focused on the daily flow. */}
            <TabsContent value="setup">
              <Card>
                <CardContent className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Link href="/generic-drivers" className="border rounded-md p-4 hover:bg-slate-50 transition">
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <Users2 className="h-4 w-4 text-sky-600" /> Drivers
                    </div>
                    <div className="text-xs text-slate-500 mt-1">{drivers.filter(d => d.isActive).length} active · manage drivers, base pay, commissions</div>
                  </Link>
                  <Link href="/generic-vehicles" className="border rounded-md p-4 hover:bg-slate-50 transition">
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <Truck className="h-4 w-4 text-sky-600" /> Vehicles
                    </div>
                    <div className="text-xs text-slate-500 mt-1">{vehicles.filter(v => v.status === "Active").length} active · manage vehicles and capacity</div>
                  </Link>
                  <Link href="/generic-routes" className="border rounded-md p-4 hover:bg-slate-50 transition">
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <MapPin className="h-4 w-4 text-sky-600" /> Routes
                    </div>
                    <div className="text-xs text-slate-500 mt-1">{routes.length} configured · manage delivery routes</div>
                  </Link>
                  <Link href="/generic-driver-report" className="border rounded-md p-4 hover:bg-slate-50 transition md:col-span-3">
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <BarChart3 className="h-4 w-4 text-sky-600" /> Driver collection report
                    </div>
                    <div className="text-xs text-slate-500 mt-1">Per-driver per-product loaded / sold / returned / damaged with cash + shortage roll-up</div>
                  </Link>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Single-product deliveries recorded on the old Deliveries page
                (before multi-product delivery runs). Read-only history: they
                keep their own stock and money postings. */}
            <TabsContent value="earlier">
              <EarlierDeliveries rows={legacy} />
            </TabsContent>
          </Tabs>

          {/* Page-level KPIs — relocated below the tabs per Prompt 2 Part 2 §3
              so the standard "filters → cards → table" sequence holds within
              each tab. These cards summarise across all tabs (not filtered
              by the per-tab ListFilters). */}
          <div className="mt-4 mb-3 grid grid-cols-2 md:grid-cols-5 gap-3">
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Vehicles out</div><div className="text-xl font-semibold">{totals.openLoadings}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Returns today</div><div className="text-xl font-semibold">{totals.todayReturns}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total shortages</div><div className="text-xl font-semibold tabular-nums">{gh(totals.totalShortage)}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Active vehicles</div><div className="text-xl font-semibold">{vehicles.filter(v => v.status === "Active").length}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Active drivers</div><div className="text-xl font-semibold">{totals.activeDrivers}</div></CardContent></Card>
          </div>
        </main>
      </div>

      {/* ===================================================================
          Load Vehicle / Create Delivery Run dialog
          =================================================================== */}
      <Dialog open={loadDlg} onOpenChange={(o) => { setLoadDlg(o); if (!o) setEditLoadTarget(null) }}>
        {/* Load Vehicle dialog — widened to match Record Return. max-w-3xl
            (768px) was clipping the products table on wide screens.
            Title/description swap when editing an existing load (James, 2026-05-30). */}
        <DialogContent className="w-[95vw] sm:max-w-[1600px] max-h-[90vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {editLoadTarget ? <Pencil className="w-5 h-5 text-blue-600" /> : <Truck className="w-5 h-5 text-blue-600" />}
              {editLoadTarget
                ? `Edit delivery run #${editLoadTarget.genericVehicleLoadingId}`
                : "Create delivery run — load driver"}
            </DialogTitle>
            <DialogDescription>
              {editLoadTarget
                ? "Change driver, vehicle, route, products or quantities. Saving reverses the old stock-out and applies the new amounts atomically."
                : "Assign a driver, pick the vehicle + route, and list the products being loaded. Stock moves out of the warehouse on save."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <FormSection title="Driver & route" color="indigo" columns={3}>
              <FormField label="Driver *">
                {/* Prompt 2 Part 1 §6 — picking a driver auto-fills vehicle
                    from the vehicle this driver is the default driver of. Manual override
                    stays available via the Vehicle picker below. */}
                <Select value={String(loadForm.genericDriverId)} onValueChange={(v) => {
                  const driverId = Number(v)
                                  setLoadForm({
                    ...loadForm,
                    genericDriverId: driverId,
                    genericVehicleId: vehicles.find(v => v.defaultDriverId === driverId && v.status === "Active")?.genericVehicleId ?? loadForm.genericVehicleId,
                  })
                }}>
                  <SelectTrigger><SelectValue placeholder="Pick driver" /></SelectTrigger>
                  <SelectContent>{drivers.filter(d => d.isActive).map(d => (
                    <SelectItem key={d.genericDriverId} value={String(d.genericDriverId)}>{d.driverName}</SelectItem>
                  ))}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Vehicle *">
                <Select value={String(loadForm.genericVehicleId)} onValueChange={(v) => setLoadForm({ ...loadForm, genericVehicleId: Number(v) })}>
                  <SelectTrigger><SelectValue placeholder="Pick vehicle" /></SelectTrigger>
                  <SelectContent>{vehicles.filter(v => v.status === "Active").map(v => (
                    <SelectItem key={v.genericVehicleId} value={String(v.genericVehicleId)}>{v.vehicleName} ({v.vehicleType})</SelectItem>
                  ))}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Route">
                                <Select value={String(loadForm.genericRouteId)} onValueChange={(v) => {
                  setLoadForm({ ...loadForm, genericRouteId: Number(v) })
                }}>
                  <SelectTrigger><SelectValue placeholder="Pick route" /></SelectTrigger>
                  <SelectContent>{routes.filter(r => r.isActive).map(r => (
                    <SelectItem key={r.genericRouteId} value={String(r.genericRouteId)}>{r.routeName}</SelectItem>
                  ))}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Assistant (optional)">
                {/* The assistant can be another DRIVER (a 2nd person on the
                    truck) OR an office staff member — list both, excluding
                    whoever is the selected driver. Generic runs keep the
                    assistant's name (DriverAssistantName). */}
                {(() => {
                  const driverName = drivers
                    .find(d => d.genericDriverId === loadForm.genericDriverId)
                    ?.driverName?.trim().toLowerCase()
                  const driverOpts = drivers.filter(d => d.isActive && d.genericDriverId !== loadForm.genericDriverId)
                  const staffOpts = staff.filter(s =>
                    s.isActive && !s.isDeleted &&
                    `${s.firstName} ${s.lastName}`.trim().toLowerCase() !== driverName,
                  )
                  const hasAny = driverOpts.length + staffOpts.length > 0
                  return (
                    <Select value={loadForm.assistantName || "__none"} onValueChange={(v) => setLoadForm({ ...loadForm, assistantName: v === "__none" ? "" : v })}>
                      <SelectTrigger><SelectValue placeholder="Pick assistant" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">— none —</SelectItem>
                        {!hasAny && <div className="px-2 py-1.5 text-sm text-slate-500">No other drivers or staff available.</div>}
                        {driverOpts.map(d => (
                          <SelectItem key={`d${d.genericDriverId}`} value={d.driverName}>
                            {d.driverName} · Driver
                          </SelectItem>
                        ))}
                        {staffOpts.map(s => (
                          <SelectItem key={`s${s.genericStaffId}`} value={`${s.firstName} ${s.lastName}`.trim()}>
                            {s.firstName} {s.lastName}{s.role ? ` · ${s.role}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )
                })()}
              </FormField>
              <FormField label={`Opening cash with driver${cur}`} hint="Cash float given to driver before departure (change, fuel, small expenses). Separate from sales cash.">
                <NumberInput min={0} step="0.01" value={loadForm.openingCashWithDriver}
                  onChange={(e) => setLoadForm({ ...loadForm, openingCashWithDriver: Number(e.target.value) || 0 })} />
              </FormField>
              {/* #29 — pick the load date (defaults to today). */}
              <FormField label="Load date">
                <Input type="date" value={loadForm.loadDate} onChange={(e) => setLoadForm({ ...loadForm, loadDate: e.target.value })} />
              </FormField>
            </FormSection>

            {/* Delivery type + customer orders (new runs only). */}
            {!editLoadTarget && (
              <FormSection title="What is this run for?" color="purple" columns={1}>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {DELIVERY_TYPES.map(t => (
                    <button key={t.value} type="button"
                      className={`p-3 rounded-lg border text-left text-sm transition-colors ${loadForm.deliveryType === t.value ? "border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500" : "border-slate-200 hover:border-slate-300"}`}
                      onClick={() => setLoadForm({ ...loadForm, deliveryType: t.value })}>
                      <div className="font-medium">{t.label}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{t.desc}</div>
                    </button>
                  ))}
                </div>
                {loadForm.deliveryType !== "DirectSales" && (
                  <div className="space-y-2">
                    <div className="text-sm font-medium">Customer orders ({selectedOrderIds.length} picked)</div>
                    {eligibleOrders.length === 0 ? (
                      <div className="text-sm text-slate-500">No confirmed orders are waiting for delivery.</div>
                    ) : (
                      <div className="border rounded-lg max-h-56 overflow-y-auto divide-y">
                        {eligibleOrders.map(o => {
                          const on = selectedOrderIds.includes(o.genericCustomerOrderId)
                          return (
                            <label key={o.genericCustomerOrderId} className={`flex items-center gap-3 px-3 py-2 text-sm cursor-pointer ${on ? "bg-emerald-50" : ""}`}>
                              <input type="checkbox" checked={on} onChange={() => setSelectedOrderIds(ids => on ? ids.filter(x => x !== o.genericCustomerOrderId) : [...ids, o.genericCustomerOrderId])} />
                              <span className="flex-1 min-w-0 truncate"><strong>{o.customerName ?? "—"}</strong>{o.orderReference ? ` · ${o.orderReference}` : ""}</span>
                              <span className="shrink-0 tabular-nums">{gh(o.totalAmount)}</span>
                            </label>
                          )
                        })}
                      </div>
                    )}
                    {/* 694: how much of each order line goes on this run (partial loads allowed;
                        the rest stays on the order for a later run). */}
                    {selectedOrderIds.map(oid => {
                      const o = eligibleOrders.find(x => x.genericCustomerOrderId === oid)
                      const lines = orderLines[oid]
                      return (
                        <div key={oid} className="rounded-md border border-slate-200 p-2 text-xs space-y-1">
                          <div className="flex justify-between gap-2 font-medium text-slate-800">
                            <span className="truncate">{o?.customerName ?? `Order #${oid}`}{o?.orderReference ? ` · ${o.orderReference}` : ""}</span>
                            {(o?.depositAvailable ?? 0) > 0 && <span className="shrink-0 text-emerald-700">Deposit {gh(o!.depositAvailable!)}</span>}
                          </div>
                          {!lines ? <div className="text-slate-500">Loading lines…</div>
                            : lines.length === 0 ? <div className="text-slate-500">Nothing left to send on this order.</div>
                            : lines.map(l => (
                              <div key={l.genericCustomerOrderItemId} className="flex items-center gap-2">
                                <span className="flex-1 min-w-0 truncate">{l.name}{l.projectName ? <span className="text-slate-500"> · {l.projectName}</span> : null}</span>
                                <span className="shrink-0 text-slate-500">of {l.unassigned}{l.salesUnit ? ` ${l.salesUnit}` : ""}</span>
                                <NumberInput min={0} max={l.unassigned} value={l.quantity} className="w-20 h-8 text-right"
                                  onChange={(e) => setOrderLineQty(oid, l.genericCustomerOrderItemId, Number(e.target.value) || 0)} />
                                <span className="w-20 shrink-0 text-right tabular-nums">{gh(l.quantity * l.unitPrice)}</span>
                              </div>
                            ))}
                        </div>
                      )
                    })}
                    {orderStock.length > 0 && (
                      <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2 text-xs space-y-1">
                        <div className="font-medium text-emerald-800">Products for customer orders (loaded with the run, sold only to those customers)</div>
                        {orderStock.map(a => (
                          <div key={a.genericProductId} className="flex justify-between gap-2">
                            <span className="truncate">{a.productName}</span>
                            <span className="tabular-nums shrink-0">{a.qty} for {a.customers} order line{a.customers === 1 ? "" : "s"}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="text-xs text-slate-500">
                      {loadForm.deliveryType === "Mixed"
                        ? "Products below are extra stock the driver may sell to anyone on the route."
                        : "Customer orders only: no extra stock. Choose Mixed to add stock for direct sales."}
                    </div>
                  </div>
                )}
              </FormSection>
            )}

            {/* Products section gets the colored band treatment too so it
                blends with FormSection siblings. */}
            {(editLoadTarget || loadForm.deliveryType !== "CustomerOrder") && (
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="bg-amber-600 px-4 py-2 text-sm font-semibold text-white flex items-center justify-between gap-2">
                <span>{editLoadTarget || loadForm.deliveryType === "Mixed" ? "Additional stock for direct sales" : "Products loaded"}</span>
                <Button type="button" variant="secondary" size="sm" onClick={addLoadItem}>
                  <Plus className="h-4 w-4 mr-1" /> Add product
                </Button>
              </div>
              <div className="p-4 bg-white">
                <div className="text-xs text-slate-500 mb-2">
                  One row per product{projectsOn ? " and project" : ""} on this run.
                  {editLoadTarget ? " Customer-order stock on this run is not changed here." : ""}
                </div>

            {loadItems.length === 0 ? (
              <div className="text-xs text-slate-500 px-2 py-3">No products. Click "Add product" to add one.</div>
            ) : (
              <>
                {/* Desktop table — same as before. */}
                <div className="hidden lg:block overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="min-w-[180px]">Product</TableHead>
                        {projectsOn && <TableHead className="min-w-[200px]">Project / contract</TableHead>}
                        <TableHead className="text-right">Quantity (qty)</TableHead>
                        <TableHead className="text-right">Unit price{cur}</TableHead>
                        <TableHead className="text-right">Expected{cur}</TableHead>
                        <TableHead></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {loadItems.map((it, idx) => {
                        const exp = it.quantityLoaded * it.unitPrice
                        return (
                          <TableRow key={idx}>
                            <TableCell>
                              <Select value={String(it.genericProductId)} onValueChange={(v) => {
                                const id = Number(v)
                                const p = products.find(x => x.genericProductId === id)
                                updateLoadItem(idx, { genericProductId: id, unitPrice: p?.sellingPrice ?? it.unitPrice })
                              }}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>{products.map(p => (
                                  <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>
                                ))}</SelectContent>
                              </Select>
                            </TableCell>
                            {projectsOn && (
                              <TableCell>
                                <ProjectPicker value={it.genericProjectId} onChange={(v) => updateLoadItem(idx, { genericProjectId: v })} />
                              </TableCell>
                            )}
                            <TableCell className="text-right">
                              <NumberInput min={0} value={it.quantityLoaded}
                                onChange={(e) => updateLoadItem(idx, { quantityLoaded: Number(e.target.value) || 0 })}
                                className="w-24 ml-auto text-right" />
                            </TableCell>
                            <TableCell className="text-right">
                              <NumberInput min={0} step="0.01" value={it.unitPrice}
                                onChange={(e) => updateLoadItem(idx, { unitPrice: Number(e.target.value) || 0 })}
                                className="w-24 ml-auto text-right" />
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{gh(exp)}</TableCell>
                            <TableCell>
                              <Button size="sm" variant="ghost" onClick={() => removeLoadItem(idx)}>
                                <Trash2 className="h-4 w-4 text-red-500" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>

                {/* Mobile card stack — each row becomes a self-contained card so
                    the product Select and the qty/price inputs stop colliding
                    inside a side-scrolling table cell. */}
                <div className="lg:hidden space-y-2">
                  {loadItems.map((it, idx) => {
                    const exp = it.quantityLoaded * it.unitPrice
                    return (
                      <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <Select value={String(it.genericProductId)} onValueChange={(v) => {
                              const id = Number(v)
                              const p = products.find(x => x.genericProductId === id)
                              updateLoadItem(idx, { genericProductId: id, unitPrice: p?.sellingPrice ?? it.unitPrice })
                            }}>
                              <SelectTrigger><SelectValue placeholder="Pick product" /></SelectTrigger>
                              <SelectContent>{products.map(p => (
                                <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>
                              ))}</SelectContent>
                            </Select>
                          </div>
                          <Button size="sm" variant="ghost" onClick={() => removeLoadItem(idx)} className="shrink-0">
                            <Trash2 className="h-4 w-4 text-red-500" />
                          </Button>
                        </div>
                        {projectsOn && (
                          <ProjectPicker value={it.genericProjectId} onChange={(v) => updateLoadItem(idx, { genericProjectId: v })} />
                        )}
                        <div className="grid grid-cols-3 gap-2 items-end">
                          <div>
                            <label className="text-xs text-slate-500">Qty</label>
                            <NumberInput min={0} value={it.quantityLoaded}
                              onChange={(e) => updateLoadItem(idx, { quantityLoaded: Number(e.target.value) || 0 })}
                              className="text-right w-full" />
                          </div>
                          <div>
                            <label className="text-xs text-slate-500">Unit price{cur}</label>
                            <NumberInput min={0} step="0.01" value={it.unitPrice}
                              onChange={(e) => updateLoadItem(idx, { unitPrice: Number(e.target.value) || 0 })}
                              className="text-right w-full" />
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-slate-500">Expected{cur}</div>
                            <div className="font-semibold tabular-nums text-sm">{gh(exp)}</div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
              </div>
            </div>
            )}

            <FormSection title="Notes" color="slate" columns={1}>
              <FormField label="Notes">
                <Textarea value={loadForm.notes} onChange={(e) => setLoadForm({ ...loadForm, notes: e.target.value })} />
              </FormField>
            </FormSection>

            {(() => {
              const orderOn = !editLoadTarget && loadForm.deliveryType !== "DirectSales"
              const directOn = editLoadTarget || loadForm.deliveryType !== "CustomerOrder"
              const dQty = directOn ? loadItems.reduce((s, it) => s + it.quantityLoaded, 0) : 0
              const dVal = directOn ? loadItems.reduce((s, it) => s + it.quantityLoaded * it.unitPrice, 0) : 0
              const oQty = orderOn ? orderStock.reduce((s, a) => s + a.qty, 0) : 0
              const oVal = orderOn ? orderStock.reduce((s, a) => s + a.value, 0) : 0
              return (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm space-y-1">
                  {orderOn && <div className="flex justify-between"><span className="text-slate-500">Customer orders ({oQty} units, before tax)</span><span className="tabular-nums">{gh(oVal)}</span></div>}
                  {directOn && <div className="flex justify-between"><span className="text-slate-500">Direct-sale stock ({dQty} units)</span><span className="tabular-nums">{gh(dVal)}</span></div>}
                  <div className="flex justify-between font-semibold"><span>Total on the vehicle ({oQty + dQty} units)</span><span className="tabular-nums">{gh(oVal + dVal)}</span></div>
                </div>
              )
            })()}

            <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 sm:justify-end pt-2">
              <Button type="button" onClick={() => setLoadDlg(false)} className="bg-red-600 hover:bg-red-700 text-white w-full sm:w-auto h-11 sm:h-10">Cancel</Button>
              <Button onClick={saveLoad} disabled={savingLoad} className="w-full sm:w-auto h-11 sm:h-10">
                {savingLoad ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>) : editLoadTarget ? "Save changes" : "Load & approve"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ===================================================================
          Record Driver Return dialog — multi-product + breakdown + expenses
          =================================================================== */}
      <Dialog open={returnDlg.open} onOpenChange={(v) => { if (!v) { setReturnDlg({ open: false }); editReturnTargetRef.current = null } }}>
        {/* Record Return dialog — wider on big screens (1800px cap, 98vw on
            mid laptops) so the per-product reconciliation table breathes when
            it appears on xl+. overflow-x-hidden because the base DialogContent
            uses `display: grid` whose children default to min-width: auto —
            any wider child would push a page-level horizontal scrollbar. The
            inner tables already wrap their own overflow-x-auto. p-3 on mobile
            to claw back edge padding. */}
        <DialogContent className="w-[98vw] sm:max-w-[1800px] max-h-[92vh] overflow-y-auto overflow-x-hidden p-3 sm:p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="w-5 h-5 text-blue-600" />
              Record driver return — {returnDlg.loading?.driverName ?? "—"} / {returnDlg.loading?.vehicleName} / {returnDlg.loading?.routeName ?? "—"}
            </DialogTitle>
            <DialogDescription>
              {ordersOnly
                ? "For each customer, enter what they received and what they paid. Anything not paid goes on their account. Then add the driver's expenses."
                : "Reconcile sold / returned / damaged per product, then enter the payment summary. Optionally add the per-customer breakdown and delivery expenses."}
            </DialogDescription>
          </DialogHeader>

          {returnDlg.loading && (
            // min-w-0 forces this child to shrink within the DialogContent
            // grid track (grid children default to min-width: auto, which is
            // the real reason inner tables/inputs were spilling out of the
            // dialog and triggering a page-level horizontal scrollbar).
            <div className="space-y-4 min-w-0 w-full">
              {/* Return date — defaults to the load date; editable (incl. on edit). */}
              <div className="flex items-center gap-2">
                <label className="text-sm text-slate-600 shrink-0">Return date</label>
                <Input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className="max-w-[200px]" />
              </div>
              {/* At-a-glance summary so the operator always sees the bag
                  balance and money totals without scrolling. Orders-only runs
                  show the order totals instead of the direct-sale ones. */}
              {ordersOnly ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Delivered value</div>
                    <div className="text-base font-semibold tabular-nums text-slate-900">{gh(orderValueTotal)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Deposits used</div>
                    <div className="text-base font-semibold tabular-nums text-slate-900">{gh(orderDepositUsed)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Paid on delivery</div>
                    <div className="text-base font-semibold tabular-nums text-slate-900">{gh(orderPaidNow)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Left on customers' accounts</div>
                    <div className={`text-base font-semibold tabular-nums ${orderOnAccount > 0 ? "text-amber-700" : "text-slate-900"}`}>{gh(orderOnAccount)}</div>
                  </div>
                </div>
              </div>
              ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Loaded</div>
                    <div className="text-base font-semibold tabular-nums text-slate-900">{totalLoaded}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Accounted</div>
                    <div className={`text-base font-semibold tabular-nums ${overallBalanced && perItemBalanced ? "text-emerald-700" : "text-amber-700"}`}>
                      {totalSold + totalReturned + totalDamaged} / {totalLoaded}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Expected cash</div>
                    <div className="text-base font-semibold tabular-nums text-slate-900">{gh(expectedCash)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Collected</div>
                    <div className={`text-base font-semibold tabular-nums ${shortage > 0 ? "text-rose-600" : overage > 0 ? "text-green-700" : "text-slate-900"}`}>
                      {gh(collected)}
                    </div>
                  </div>
                </div>
                {(shortage > 0 || overage > 0) && (
                  <div className="mt-2 text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                    {shortage > 0 && <span>Shortage: <strong className="text-rose-600 tabular-nums">{gh(shortage)}</strong></span>}
                    {overage > 0 && <span>Overage: <strong className="text-green-700 tabular-nums">{gh(overage)}</strong></span>}
                    {expensesTotal > 0 && <span>Approved expenses: <strong className="tabular-nums">{gh(expensesTotal)}</strong></span>}
                  </div>
                )}
              </div>
              )}

              {/* 694: Customer orders on this run — what each customer received and paid.
                  Their sales are posted when the return is approved. */}
              {orderOutcomes.length > 0 && (
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <div className="bg-purple-600 px-4 py-2 text-sm font-semibold text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <span>Step 1 · Customer orders ({orderOutcomes.length}) — what each customer received and paid</span>
                    <span className="text-xs font-normal text-purple-50">Didn't pay? Leave the payment at 0 — it goes on their account.</span>
                  </div>
                  <div className="bg-white p-4 space-y-5">
                    {orderOutcomes.map((r, i) => <OrderOutcomeCard key={r.assignmentId} index={i} row={r} onChange={updateOrderOutcome} />)}
                    <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                      <span>Delivered value: <strong className="tabular-nums">{gh(orderValueTotal)}</strong></span>
                      <span>Cash the driver took for orders: <strong className="tabular-nums">{gh(orderCashToDriver)}</strong></span>
                      <span>Left on customers' accounts: <strong className="tabular-nums">{gh(orderOnAccount)}</strong></span>
                    </div>
                  </div>
                </div>
              )}

              {hasDirectStock && (<>
              {/* Per-product reconciliation — colored band matching the
                  surrounding FormSection look. Above xl (1280px) renders the
                  full 7-column table; below that, each product is a stacked
                  card so the inputs stay tap-friendly and the operator never
                  has to side-scroll while entering data. */}
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                {/* Header wraps to a second line on narrow widths so the hint
                    text doesn't get truncated as "Sold + Returned + Damaged mu…". */}
                <div className="bg-amber-600 px-4 py-2 text-sm font-semibold text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2">
                  <span>{orderOutcomes.length > 0 ? "Direct sales · reconcile the extra stock per product" : "Step 1 · Reconcile quantities per product"}</span>
                  <span className="text-xs font-normal text-amber-50">Sold + Returned + Damaged must equal Loaded</span>
                </div>

                {/* James (2026-06-05): drop the desktop horizontal-scroll
                    8-column table and use a single card-per-product layout at
                    every breakpoint. Inside each card, fields render as
                    label-on-left / value-on-right rows in a 2-column grid on
                    sm+ (1 column on mobile) so the operator sees Loaded /
                    Sold / Returned / Damaged / Unit price / Expected without
                    horizontal scrolling, matching Step 2's pattern. */}
                <div className="bg-white p-4 space-y-4">
                  {returnItems.map((it, idx) => {
                    const total = it.quantitySold + it.quantityReturned + it.quantityDamaged
                    const balanced = near(total, it.quantityLoaded, 0.0005)
                    const expected = it.quantitySold * it.unitPrice
                    // One reconciliation row: label on left (truncate), input/value on right
                    // (fixed-width so columns align across rows). Defined inline (not as a
                    // local component) so React doesn't unmount/remount the inputs on each
                    // render — which would drop keystroke focus while typing.
                    const rowClass = "flex items-center justify-between gap-3 min-w-0"
                    const labelClass = "text-sm text-slate-700 truncate"
                    const valueWrapClass = "w-32 sm:w-36 shrink-0"
                    return (
                      <div
                        key={idx}
                        className={`rounded-lg border p-4 space-y-3 ${
                          balanced ? "border-slate-200 bg-white" : "border-amber-300 bg-amber-50"
                        }`}
                      >
                        {/* Card header: product name + balance status */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-semibold text-slate-900 break-words min-w-0">
                            {it.productName}
                          </div>
                          <div
                            className={`text-xs whitespace-nowrap font-semibold ${
                              balanced ? "text-emerald-600" : "text-amber-700"
                            }`}
                          >
                            {balanced
                              ? "✓ Balanced"
                              : total - it.quantityLoaded > 0
                                ? `+${total - it.quantityLoaded}`
                                : `${total - it.quantityLoaded}`}
                          </div>
                        </div>

                        {/* #13: 2 cols, row-major order →
                            Loaded | Expected
                            Sold   | Unit price
                            Returned | Damaged */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                          <div className={rowClass}>
                            <div className={labelClass}>Loaded (qty)</div>
                            <div className={valueWrapClass}>
                              <div className="text-right tabular-nums font-medium pr-3">{it.quantityLoaded}</div>
                            </div>
                          </div>
                          <div className={rowClass}>
                            <div className={labelClass}>Expected{cur}</div>
                            <div className={valueWrapClass}>
                              <div className="text-right tabular-nums font-semibold pr-3">{gh(expected)}</div>
                            </div>
                          </div>
                          <div className={rowClass}>
                            <div className={labelClass}>Sold (qty)</div>
                            <div className={valueWrapClass}>
                              <NumberInput
                                className="text-right tabular-nums"
                                min={0}
                                value={it.quantitySold}
                                onChange={(e) => updateReturnItem(idx, { quantitySold: Number(e.target.value) || 0 })}
                              />
                            </div>
                          </div>
                          <div className={rowClass}>
                            <div className={labelClass}>Unit price{cur}</div>
                            <div className={valueWrapClass}>
                              <NumberInput
                                className="text-right tabular-nums"
                                min={0}
                                step="0.01"
                                value={it.unitPrice}
                                onChange={(e) => updateReturnItem(idx, { unitPrice: Number(e.target.value) || 0 })}
                              />
                            </div>
                          </div>
                          <div className={rowClass}>
                            <div className={labelClass}>Returned (qty)</div>
                            <div className={valueWrapClass}>
                              <NumberInput
                                className="text-right tabular-nums"
                                min={0}
                                value={it.quantityReturned}
                                onChange={(e) => updateReturnItem(idx, { quantityReturned: Number(e.target.value) || 0 })}
                              />
                            </div>
                          </div>
                          <div className={rowClass}>
                            <div className={labelClass}>Damaged (qty)</div>
                            <div className={valueWrapClass}>
                              <NumberInput
                                className="text-right tabular-nums"
                                min={0}
                                value={it.quantityDamaged}
                                onChange={(e) => updateReturnItem(idx, { quantityDamaged: Number(e.target.value) || 0 })}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
              </>)}

              {/* Payment summary — all amounts in GHC. James (2026-06-05) asked
                  for a label-on-left / input-on-right layout so the section
                  reads like a table of "this is the field, this is the value"
                  rather than the FormField grid that put labels above inputs.
                  All four collection-method rows are always visible (no
                  dropdown / no "+ Add method" picker — operator fills the ones
                  they used and leaves the rest at 0). Cash returned sits below
                  a divider since it's a float reconciliation, not a sale. */}
              <FormSection title={ordersOnly ? `Step 2 · Driver's cash${cur}` : `Step 2 · Money collected${cur}`} color="green" columns={1}>
                {hasDirectStock && (<>
                {/* #14: two items per row; only "Cash returned by driver" (below)
                    keeps its own full-width row. */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                  {[
                    { key: "cashCollected",     label: "Cash",          hint: "Physical cash the driver collected on the run." },
                    { key: "moMoCollected",     label: "MoMo",          hint: "Mobile Money (MTN, Vodafone, AirtelTigo)." },
                    { key: "bankCollected",     label: "Bank",          hint: "Bank transfers / cheque deposits received today." },
                    { key: "creditSalesAmount", label: "Credit sales",  hint: "Goods given on credit — to be paid later." },
                  ].map((row) => (
                    <div key={row.key} className="flex items-center justify-between gap-3 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-700">{row.label}</div>
                        <div className="text-[11px] text-slate-500 truncate">{row.hint}</div>
                      </div>
                      <div className="w-28 sm:w-36 shrink-0">
                        <NumberInput
                          className="text-right tabular-nums"
                          min={0}
                          step="0.01"
                          value={returnPayments[row.key as keyof typeof returnPayments]}
                          onChange={(e) =>
                            setReturnPayments({
                              ...returnPayments,
                              [row.key]: Number(e.target.value) || 0,
                            })
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
                {/* #30: Unaccounted cash = expected sales not covered by cash/MoMo/
                    bank/credit. Read-only so the operator sees money gaps at a glance. */}
                <div className="flex items-center justify-between gap-3 min-w-0 rounded-md bg-slate-50 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-700">Unaccounted cash{cur}</div>
                    <div className="text-[11px] text-slate-500 truncate">Expected sales minus everything collected (cash + MoMo + bank + credit).</div>
                  </div>
                  <div className={`shrink-0 text-right font-semibold tabular-nums ${shortage > 0 ? "text-rose-600" : overage > 0 ? "text-amber-600" : "text-slate-700"}`}>
                    {shortage > 0 ? gh(shortage) : overage > 0 ? `+${gh(overage)} over` : gh(0)}
                  </div>
                </div>
                </>)}
                {!floatBalanced && (
                  <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    Cash returned ({gh(returnPayments.cashReturnedByDriver ?? 0)}) doesn't match the expected float of {gh(expectedFloatBack)}
                    {expensesTotal > 0 ? ` (opening ${gh(openingCashFloat)} − approved expenses ${gh(expensesTotal)})` : ` (opening cash ${gh(openingCashFloat)})`}.
                    You can still save as Draft, but Approve &amp; Reconcile is blocked until it balances.
                  </div>
                )}
                {(orderCashToDriver > 0 || ordersOnly) && (
                  <div className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    The driver should hand over {gh(expectedFloatBack + returnPayments.cashCollected + orderCashToDriver)} in cash:
                    float back {gh(expectedFloatBack)}{hasDirectStock ? ` + direct-sale cash ${gh(returnPayments.cashCollected)}` : ""} + customer-order cash {gh(orderCashToDriver)}.
                    {ordersOnly && " MoMo and bank payments go straight to the company, not the driver."}
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 min-w-0 border-t border-slate-200 pt-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-700">Cash returned by driver</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      The driver's float coming back (opening cash, minus any approved cash expenses). Not a sale.
                    </div>
                  </div>
                  <div className="w-40 sm:w-48 shrink-0">
                    <NumberInput
                      className="text-right tabular-nums"
                      min={0}
                      step="0.01"
                      value={returnPayments.cashReturnedByDriver}
                      onChange={(e) =>
                        setReturnPayments({
                          ...returnPayments,
                          cashReturnedByDriver: Number(e.target.value) || 0,
                        })
                      }
                    />
                  </div>
                </div>
              </FormSection>

              {hasDirectStock && (<>
              {/* Migration 083 — Sales Posting Mode (moved above Step 3 per James
                  2026-06-02 so the operator decides posting strategy first; Step
                  3 (per-customer breakdown) only appears when "Detailed" is
                  picked, since OneCustomer + Summary don't need it). The chosen
                  mode is persisted on the Draft via /posting-mode so
                  spgenericdriverreturn_approvereconcile knows how to materialise
                  the sale. */}
              <FormSection title="How should this delivery sale be posted?" color="purple" columns={1}>
                <div className="space-y-2 text-sm">
                  {/* #15: order = One customer (default) → Summary → Detailed. */}
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="radio" className="mt-1" checked={postingMode === "OneCustomer"} onChange={() => setPostingMode("OneCustomer")} />
                    <span><strong>Post all sales to one customer</strong><br/>
                      <span className="text-slate-500">Posts the entire delivery sale to the customer below.</span></span>
                  </label>
                  {/* OneCustomer dropdown sits directly under its radio. */}
                  {postingMode === "OneCustomer" && (
                    <div className="pl-6">
                      <Select value={primaryCustomerId ? String(primaryCustomerId) : ""} onValueChange={(v) => setPrimaryCustomerId(v ? Number(v) : null)}>
                        <SelectTrigger className="h-10"><SelectValue placeholder="Pick a customer" /></SelectTrigger>
                        <SelectContent>
                          {customers.filter(c => c.isActive).map((c) => (
                            <SelectItem key={c.genericCustomerId} value={String(c.genericCustomerId)}>{c.customerName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {/* #15: Summary only is disabled when there are credit sales —
                      credit must be tracked against a real customer (option 1 or 3). */}
                  <label className={`flex items-start gap-2 ${returnPayments.creditSalesAmount > 0 ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}>
                    <input
                      type="radio"
                      className="mt-1"
                      disabled={returnPayments.creditSalesAmount > 0}
                      checked={postingMode === "Summary"}
                      onChange={() => { if (returnPayments.creditSalesAmount <= 0) setPostingMode("Summary") }}
                    />
                    <span><strong>Summary only</strong><br/>
                      <span className="text-slate-500">Posts to the company's <em>General Delivery Customer</em>. No per-shop tracking.</span>
                      {returnPayments.creditSalesAmount > 0 && (
                        <span className="block text-amber-700">Unavailable while there are credit sales — pick option 1 or 3.</span>
                      )}</span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="radio" className="mt-1" checked={postingMode === "Detailed"}    onChange={() => setPostingMode("Detailed")} />
                    <span><strong>Detailed customer breakdown</strong><br/>
                      <span className="text-slate-500">Record real customer/shop sales one-by-one. The breakdown appears right below when selected.</span></span>
                  </label>
                </div>
              </FormSection>

              {/* Step 3 only renders when "Detailed customer breakdown" is the
                  posting mode — the other two modes don't use the per-customer
                  rows so showing the section would be misleading. */}
              {postingMode === "Detailed" && (
              <div className="mt-3 border rounded-md">
                <button
                  type="button"
                  onClick={() => setBreakdownOpen(!breakdownOpen)}
                  className="w-full px-3 py-2 flex items-center justify-between text-left bg-slate-50 hover:bg-slate-100 transition"
                >
                  <div className="flex items-center gap-2">
                    {breakdownOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    <span className="font-medium text-sm">Customer sales breakdown</span>
                    <span className="text-xs text-slate-500">— record each customer/shop sale; posts to Sales + Payments on approve</span>
                  </div>
                  <span className="text-xs text-slate-500">{breakdown.length} customer{breakdown.length === 1 ? "" : "s"}</span>
                </button>

                {breakdownOpen && (
                  <div className="p-3 space-y-3">
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={addBreakdownRow}>
                        <Plus className="h-4 w-4 mr-1" /> Add customer sale
                      </Button>
                      <Button size="sm" variant="ghost" onClick={useSummaryOnly}>Use summary only</Button>
                    </div>

                    {breakdown.map((row, rowIdx) => {
                      const lineTotal = row.items.reduce((s, it) => s + (it.quantity * it.unitPrice), 0)
                      const paid = row.cashPaid + row.moMoPaid + row.bankPaid
                      const total = paid + row.creditAmount
                      const mismatch = Math.abs(lineTotal - total) > 0.01
                      return (
                        <div key={rowIdx} className="border rounded-md p-3 space-y-2 bg-white">
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-medium text-sm">Customer {rowIdx + 1}</div>
                            <Button size="sm" variant="ghost" onClick={() => removeBreakdownRow(rowIdx)}>
                              <Trash2 className="h-4 w-4 text-red-500" />
                            </Button>
                          </div>
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                            <div className="md:col-span-2"><Label>Customer</Label>
                              <Select value={String(row.genericCustomerId ?? 0)} onValueChange={(v) => updateBreakdownRow(rowIdx, { genericCustomerId: Number(v) || null })}>
                                <SelectTrigger><SelectValue placeholder="Pick customer" /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="0">— walk-in / unnamed —</SelectItem>
                                  {customers.filter(c => c.isActive).map(c => (
                                    <SelectItem key={c.genericCustomerId} value={String(c.genericCustomerId)}>{c.customerName}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select></div>
                            <div><Label>Or label</Label>
                              <Input value={row.customerLabel} onChange={(e) => updateBreakdownRow(rowIdx, { customerLabel: e.target.value })} placeholder="Walk-in name" /></div>
                          </div>

                          {/* Items per row */}
                          <div className="border rounded-md">
                            <div className="flex items-center justify-between px-2 py-1 text-xs bg-slate-50">
                              <span>Items sold to this customer</span>
                              <Button size="sm" variant="ghost" onClick={() => addBreakdownItem(rowIdx)}>
                                <Plus className="h-3 w-3 mr-1" /> Add item
                              </Button>
                            </div>
                            {row.items.length === 0 ? (
                              <div className="px-3 py-2 text-xs text-slate-500">No items yet.</div>
                            ) : (
                              <>
                                {/* Desktop table — xl: cutover so the customer-
                                    breakdown line items don't squash the
                                    dialog at 1024-1280px laptop widths. */}
                                <div className="hidden xl:block overflow-x-auto">
                                  <Table>
                                    <TableHeader>
                                      <TableRow>
                                        <TableHead>Product</TableHead>
                                        <TableHead className="text-right">Qty</TableHead>
                                        <TableHead className="text-right">Price{cur}</TableHead>
                                        <TableHead className="text-right">Total{cur}</TableHead>
                                        <TableHead></TableHead>
                                      </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                      {row.items.map((it, itIdx) => (
                                        <TableRow key={itIdx}>
                                          <TableCell>
                                            <Select value={String(it.genericProductId)} onValueChange={(v) => {
                                              const id = Number(v)
                                              const p = products.find(x => x.genericProductId === id)
                                              updateBreakdownItem(rowIdx, itIdx, { genericProductId: id, unitPrice: p?.sellingPrice ?? it.unitPrice })
                                            }}>
                                              <SelectTrigger><SelectValue /></SelectTrigger>
                                              <SelectContent>{products.map(p => <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>)}</SelectContent>
                                            </Select>
                                          </TableCell>
                                          <TableCell className="text-right">
                                            <NumberInput min={1} value={it.quantity}
                                              onChange={(e) => updateBreakdownItem(rowIdx, itIdx, { quantity: Number(e.target.value) || 0 })}
                                              className="w-16 ml-auto text-right" />
                                          </TableCell>
                                          <TableCell className="text-right">
                                            <NumberInput min={0} step="0.01" value={it.unitPrice}
                                              onChange={(e) => updateBreakdownItem(rowIdx, itIdx, { unitPrice: Number(e.target.value) || 0 })}
                                              className="w-20 ml-auto text-right" />
                                          </TableCell>
                                          <TableCell className="text-right tabular-nums">{gh(it.quantity * it.unitPrice)}</TableCell>
                                          <TableCell>
                                            <Button size="sm" variant="ghost" onClick={() => removeBreakdownItem(rowIdx, itIdx)}>
                                              <Trash2 className="h-4 w-4 text-red-500" />
                                            </Button>
                                          </TableCell>
                                        </TableRow>
                                      ))}
                                    </TableBody>
                                  </Table>
                                </div>

                                {/* Card stack — carries all widths below xl: */}
                                <div className="xl:hidden p-2 space-y-2">
                                  {row.items.map((it, itIdx) => (
                                    <div key={itIdx} className="rounded-md border p-2 space-y-2 bg-white">
                                      <div className="flex items-center gap-2">
                                        <div className="flex-1 min-w-0">
                                          <Select value={String(it.genericProductId)} onValueChange={(v) => {
                                            const id = Number(v)
                                            const p = products.find(x => x.genericProductId === id)
                                            updateBreakdownItem(rowIdx, itIdx, { genericProductId: id, unitPrice: p?.sellingPrice ?? it.unitPrice })
                                          }}>
                                            <SelectTrigger><SelectValue /></SelectTrigger>
                                            <SelectContent>{products.map(p => <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>)}</SelectContent>
                                          </Select>
                                        </div>
                                        <Button size="sm" variant="ghost" onClick={() => removeBreakdownItem(rowIdx, itIdx)}>
                                          <Trash2 className="h-4 w-4 text-red-500" />
                                        </Button>
                                      </div>
                                      <div className="grid grid-cols-3 gap-2 items-end">
                                        <div>
                                          <label className="text-xs text-slate-500">Qty</label>
                                          <NumberInput min={1} value={it.quantity}
                                            onChange={(e) => updateBreakdownItem(rowIdx, itIdx, { quantity: Number(e.target.value) || 0 })}
                                            className="text-right" />
                                        </div>
                                        <div>
                                          <label className="text-xs text-slate-500">Price{cur}</label>
                                          <NumberInput min={0} step="0.01" value={it.unitPrice}
                                            onChange={(e) => updateBreakdownItem(rowIdx, itIdx, { unitPrice: Number(e.target.value) || 0 })}
                                            className="text-right" />
                                        </div>
                                        <div className="text-right">
                                          <div className="text-xs text-slate-500">Total</div>
                                          <div className="font-semibold tabular-nums text-sm">{gh(it.quantity * it.unitPrice)}</div>
                                        </div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </>
                            )}
                          </div>

                          {/* Payment split — all amounts in GHC. */}
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                            <div><Label className="text-xs">Cash paid{cur}</Label>
                              <NumberInput min={0} step="0.01" value={row.cashPaid}
                                onChange={(e) => updateBreakdownRow(rowIdx, { cashPaid: Number(e.target.value) || 0 })} /></div>
                            <div><Label className="text-xs">MoMo paid{cur}</Label>
                              <NumberInput min={0} step="0.01" value={row.moMoPaid}
                                onChange={(e) => updateBreakdownRow(rowIdx, { moMoPaid: Number(e.target.value) || 0 })} /></div>
                            <div><Label className="text-xs">Bank paid{cur}</Label>
                              <NumberInput min={0} step="0.01" value={row.bankPaid}
                                onChange={(e) => updateBreakdownRow(rowIdx, { bankPaid: Number(e.target.value) || 0 })} /></div>
                            <div><Label className="text-xs">Credit{cur}</Label>
                              <NumberInput min={0} step="0.01" value={row.creditAmount}
                                onChange={(e) => updateBreakdownRow(rowIdx, { creditAmount: Number(e.target.value) || 0 })} /></div>
                          </div>

                          <div className={`text-xs flex justify-between items-center pt-1 ${mismatch ? "text-amber-700" : "text-slate-500"}`}>
                            <span>Items total: <strong className="tabular-nums">{gh(lineTotal)}</strong></span>
                            <span>Payments + credit: <strong className="tabular-nums">{gh(total)}</strong></span>
                          </div>
                        </div>
                      )
                    })}

                    {/* Breakdown vs summary check */}
                    {breakdown.length > 0 && (
                      <div className={`text-xs rounded-md border px-3 py-2 ${breakdownBalanced ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-amber-50 border-amber-200 text-amber-800"}`}>
                        {breakdownBalanced ? "✓ Customer breakdown matches the return summary." : (
                          <div className="space-y-0.5">
                            <div>Customer breakdown does not match the return summary.</div>
                            {!breakdownPaymentsBalance && (
                              <div className="font-mono">
                                Cash {gh(breakdownTotals.cash)} vs {gh(returnPayments.cashCollected)} ·
                                MoMo {gh(breakdownTotals.momo)} vs {gh(returnPayments.moMoCollected)} ·
                                Bank {gh(breakdownTotals.bank)} vs {gh(returnPayments.bankCollected)} ·
                                Credit {gh(breakdownTotals.credit)} vs {gh(returnPayments.creditSalesAmount)}
                              </div>
                            )}
                            {!breakdownQtyBalance && <div>Per-product quantities don't match Sold totals.</div>}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}
              </>)}

              {/* Delivery expenses */}
              <div className="mt-3 border rounded-md">
                <button
                  type="button"
                  onClick={() => setExpensesOpen(!expensesOpen)}
                  className="w-full px-3 py-2 flex items-center justify-between text-left bg-slate-50 hover:bg-slate-100 transition"
                >
                  <div className="flex items-center gap-2">
                    {expensesOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    <span className="font-medium text-sm">{ordersOnly ? "Step 3" : "Step 4"} · Delivery expenses</span>
                    <span className="text-xs text-slate-500">— fuel, toll, loading boys, etc.</span>
                  </div>
                  <span className="text-xs text-slate-500">{gh(expensesTotal)}</span>
                </button>
                {expensesOpen && (
                  <div className="p-3 space-y-2">
                    <Button size="sm" variant="outline" onClick={addExpense}>
                      <Plus className="h-4 w-4 mr-1" /> Add expense
                    </Button>
                    {expenses.length === 0 ? (
                      <div className="text-xs text-slate-500">No expenses logged.</div>
                    ) : (
                      <>
                        {/* Desktop table — same xl: rule as the other tables
                            in this dialog so the expense list doesn't clip on
                            small/mid laptops. */}
                        <div className="hidden xl:block overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Category</TableHead>
                                <TableHead className="text-right">Amount{cur}</TableHead>
                                <TableHead>Description</TableHead>
                                <TableHead className="text-center">Approved</TableHead>
                                <TableHead></TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {expenses.map((e, idx) => (
                                <TableRow key={idx}>
                                  <TableCell>
                                    <Select value={e.expenseCategory} onValueChange={(v) => updateExpense(idx, { expenseCategory: v })}>
                                      <SelectTrigger><SelectValue /></SelectTrigger>
                                      <SelectContent>{EXPENSE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{prettyCategory(c)}</SelectItem>)}</SelectContent>
                                    </Select>
                                  </TableCell>
                                  <TableCell className="text-right">
                                    <NumberInput min={0} step="0.01" value={e.amount}
                                      onChange={(ev) => updateExpense(idx, { amount: Number(ev.target.value) || 0 })}
                                      className="w-24 ml-auto text-right" />
                                  </TableCell>
                                  <TableCell>
                                    <Input value={e.description} onChange={(ev) => updateExpense(idx, { description: ev.target.value })} />
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <input type="checkbox" checked={e.isApproved} onChange={(ev) => updateExpense(idx, { isApproved: ev.target.checked })} />
                                  </TableCell>
                                  <TableCell>
                                    <Button size="sm" variant="ghost" onClick={() => removeExpense(idx)}>
                                      <Trash2 className="h-4 w-4 text-red-500" />
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>

                        {/* Card stack — used everywhere below xl:. */}
                        <div className="xl:hidden space-y-2">
                          {expenses.map((e, idx) => (
                            <div key={idx} className="rounded-md border bg-white p-3 space-y-2">
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="text-xs text-slate-500">Category</label>
                                  <Select value={e.expenseCategory} onValueChange={(v) => updateExpense(idx, { expenseCategory: v })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>{EXPENSE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{prettyCategory(c)}</SelectItem>)}</SelectContent>
                                  </Select>
                                </div>
                                <div>
                                  <label className="text-xs text-slate-500">Amount{cur}</label>
                                  <NumberInput min={0} step="0.01" value={e.amount}
                                    onChange={(ev) => updateExpense(idx, { amount: Number(ev.target.value) || 0 })}
                                    className="text-right" />
                                </div>
                              </div>
                              <div>
                                <label className="text-xs text-slate-500">Description</label>
                                <Input value={e.description} onChange={(ev) => updateExpense(idx, { description: ev.target.value })} />
                              </div>
                              <div className="flex items-center justify-between gap-2 pt-1">
                                <label className="text-sm flex items-center gap-2 text-slate-700">
                                  <input type="checkbox" checked={e.isApproved} onChange={(ev) => updateExpense(idx, { isApproved: ev.target.checked })} />
                                  Approved
                                </label>
                                <Button size="sm" variant="outline" className="text-red-600 border-red-200 hover:bg-red-50" onClick={() => removeExpense(idx)}>
                                  <Trash2 className="h-4 w-4 mr-1" /> Remove
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <FormSection title="Notes" color="slate" columns={1}>
                <FormField label="Notes">
                  <Textarea value={returnNotes} onChange={(e) => setReturnNotes(e.target.value)} />
                </FormField>
              </FormSection>

              {/* Live overall reconciliation */}
              {hasDirectStock && (
              <div className={`rounded-xl border px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2 ${overallBalanced && perItemBalanced ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
                <span className="min-w-0">
                  Sold {totalSold} + Returned {totalReturned} + Damaged {totalDamaged} = <strong className="tabular-nums">{totalSold + totalReturned + totalDamaged}</strong> of Loaded <strong className="tabular-nums">{totalLoaded}</strong>
                </span>
                <span className="font-semibold whitespace-nowrap">{overallBalanced && perItemBalanced ? "✓ Quantities balanced" : "✗ Quantities don't balance"}</span>
              </div>
              )}

              {/* Warnings for credit-without-customer */}
              {creditWithoutCustomer && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  Credit sales are not assigned to customers. Customer balances will not be accurate unless credit is linked to customers via the breakdown.
                </div>
              )}
              {detailedCreditUnassigned && (
                <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
                  One or more customer rows have credit but no customer selected. Pick a customer or tick the admin override below.
                </div>
              )}
              {((isDetailed && breakdownProvided && !breakdownBalanced) || detailedCreditUnassigned) && (
                <label className="text-xs flex items-center gap-2 text-slate-700">
                  <input type="checkbox" checked={overrideMismatch} onChange={(e) => setOverrideMismatch(e.target.checked)} />
                  Admin override — approve anyway
                </label>
              )}

              {/* Money balance strip */}
              {hasDirectStock && (
              <div className={`rounded-xl border px-4 py-3 grid grid-cols-2 md:grid-cols-5 gap-2 text-sm ${shortage > 0 ? "border-rose-200 bg-rose-50" : overage > 0 ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-slate-50"}`}>
                <div><div className="text-xs text-slate-500">Expected cash</div><div className="font-semibold tabular-nums">{gh(expectedCash)}</div></div>
                <div><div className="text-xs text-slate-500">Collected</div><div className="font-semibold tabular-nums">{gh(collected)}</div></div>
                <div><div className="text-xs text-slate-500">Shortage</div><div className={`font-semibold tabular-nums ${shortage > 0 ? "text-rose-600" : "text-slate-400"}`}>{gh(shortage)}</div></div>
                <div><div className="text-xs text-slate-500">Overage</div><div className={`font-semibold tabular-nums ${overage > 0 ? "text-green-700" : "text-slate-400"}`}>{gh(overage)}</div></div>
                <div><div className="text-xs text-slate-500">Approved expenses</div><div className="font-semibold tabular-nums">{gh(expensesTotal)}</div></div>
              </div>
              )}

              {/* Explain why Approve & Reconcile may be disabled so it's not a mystery. */}
              {(!overallBalanced || !perItemBalanced || needsPrimaryCustomer) && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Approve &amp; Reconcile is disabled because{" "}
                  {(!overallBalanced || !perItemBalanced)
                    ? "the quantities don't reconcile yet (each product's Sold + Returned + Damaged must equal Loaded)."
                    : "you chose “Post all sales to one customer” but haven't selected the customer yet — pick one above, or switch the posting option."}
                </div>
              )}
              <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 sm:justify-end pt-2">
                <Button type="button" onClick={() => setReturnDlg({ open: false })} className="bg-red-600 hover:bg-red-700 text-white w-full sm:w-auto h-11 sm:h-10">Cancel</Button>
                <Button onClick={() => saveReturn()}
                  disabled={savingReturn || !overallBalanced || !perItemBalanced}
                  title={!overallBalanced || !perItemBalanced ? "Reconcile per-product quantities before saving" : "Saves as Draft; approve from the Returns tab"}
                  variant="outline"
                  className="w-full sm:w-auto h-11 sm:h-10"
                >
                  {savingReturn ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>) : "Record return (Draft)"}
                </Button>
                {/* Migration 083 §2 — single-shot Approve & Reconcile. Same validation
                    as Draft + immediate spgenericdriverreturn_approvereconcile call. */}
                <Button onClick={saveAndApproveReconcile}
                  disabled={savingReturn || !overallBalanced || !perItemBalanced || needsPrimaryCustomer || !!orderProblem}
                  title={
                    (!overallBalanced || !perItemBalanced) ? "Reconcile the quantities first (Sold + Returned + Damaged = Loaded)."
                    : orderProblem ? orderProblem
                    : needsPrimaryCustomer ? "Select the customer under “Post all sales to one customer” first."
                    : "Validate, save, and finalize reconciliation in one step."
                  }
                  className="w-full sm:w-auto h-11 sm:h-10 bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {savingReturn ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Working…</>) : "Approve & Reconcile"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* DeliveriesTable lives below the JSX; jsx hoisting doesn't apply but
          the function declaration is hoisted at the module level. */}

      {/* Admin-only hard delete of a Cancelled return. */}
      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title={`Delete cancelled return #${deleteTarget?.genericDriverReturnId ?? ""}?`}
        description="This permanently removes the return header, per-product items, customer-sale rows, and delivery expense rows. Only available for Cancelled returns. The action cannot be undone."
        confirmLabel="Delete return"
        successTitle="Cancelled return deleted"
        errorTitle="Delete failed"
        onConfirm={async () => {
          if (deleteTarget) await performDeleteCancelledReturn(deleteTarget)
        }}
      />

      {/* Styled Approve & Reconcile confirmation (replaces the native confirm). */}
      <ConfirmDeleteDialog
        open={!!approveTarget}
        onOpenChange={(o) => { if (!o) setApproveTarget(null) }}
        tone="default"
        title="Approve & reconcile this return?"
        description="This finalizes the return, updates inventory, posts sales/payments if applicable, and marks the delivery as reconciled."
        confirmLabel="Approve & Reconcile"
        busyLabel="Working…"
        successTitle="Return reconciled"
        errorTitle="Approve & Reconcile failed"
        onConfirm={async () => {
          if (approveTarget) {
            await approveReconcileDriverReturn(farmId, approveTarget.genericDriverReturnId)
            await load()
          }
        }}
      />

      {/* Void / "delete" confirmation. Reverses LoadOut stock when status is Loaded. */}
      <ConfirmDeleteDialog
        open={!!voidTarget}
        onOpenChange={(o) => { if (!o) setVoidTarget(null) }}
        title="Void this delivery?"
        description={voidTarget
          ? `Void delivery #${voidTarget.genericVehicleLoadingId} (${voidTarget.driverName ?? voidTarget.vehicleName ?? "—"}, ${voidTarget.totalQuantityLoaded ?? 0} loaded${voidTarget.totalExpectedSales ? `, expected ${gh(voidTarget.totalExpectedSales)}` : ""})? ${voidTarget.status === "Loaded"
              ? "The loaded stock goes back into the warehouse. Blocked if a driver return is already recorded."
              : "Draft loadings have no stock to reverse."}`
          : undefined}
        confirmLabel="Void delivery"
        successTitle="Delivery voided — stock returned to warehouse"
        errorTitle="Void failed"
        onConfirm={async () => {
          if (voidTarget) {
            await voidVehicleLoading(farmId, voidTarget.genericVehicleLoadingId)
            await load()
          }
        }}
      />

      {/* Prompt 2 §4 — Reload / Edit Load. Header-only edits for now
          (driver/vehicle/route/opening cash/notes). Items are kept as-is so
          the existing LoadOut stock txns stay valid. */}
      <Dialog open={!!reloadTarget} onOpenChange={(o) => { if (!o) setReloadTarget(null) }}>
        <DialogContent className="w-[95vw] sm:max-w-[1600px] max-h-[90vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>Reload / Edit Load</DialogTitle>
            <DialogDescription>
              Correct the driver/vehicle/route/notes for this delivery. Item lines stay as recorded.
            </DialogDescription>
          </DialogHeader>
          {reloadTarget && (
            <div className="space-y-4">
              <FormSection title="Delivery" color="indigo">
                <FormField label="Driver">
                  <Select
                    value={String(reloadForm.genericDriverId ?? "")}
                    onValueChange={(v) => setReloadForm({ ...reloadForm, genericDriverId: v ? Number(v) : null })}>
                    <SelectTrigger><SelectValue placeholder="Pick driver" /></SelectTrigger>
                    <SelectContent>
                      {drivers.filter(d => d.isActive).map((d) => (
                        <SelectItem key={d.genericDriverId} value={String(d.genericDriverId)}>{d.driverName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Vehicle">
                  <Select
                    value={String(reloadForm.genericVehicleId ?? "")}
                    onValueChange={(v) => setReloadForm({ ...reloadForm, genericVehicleId: v ? Number(v) : null })}>
                    <SelectTrigger><SelectValue placeholder="Pick vehicle" /></SelectTrigger>
                    <SelectContent>
                      {vehicles.filter(v => v.status === "Active").map((v) => (
                        <SelectItem key={v.genericVehicleId} value={String(v.genericVehicleId)}>{v.vehicleName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Route">
                  <Select
                    value={String(reloadForm.genericRouteId ?? "")}
                    onValueChange={(v) => setReloadForm({ ...reloadForm, genericRouteId: v ? Number(v) : null })}>
                    <SelectTrigger><SelectValue placeholder="Pick route" /></SelectTrigger>
                    <SelectContent>
                      {routes.map((r) => (
                        <SelectItem key={r.genericRouteId} value={String(r.genericRouteId)}>{r.routeName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Opening cash with driver">
                  <NumberInput min={0} step="0.01"
                    value={reloadForm.openingCashWithDriver}
                    onChange={(e) => setReloadForm({ ...reloadForm, openingCashWithDriver: Number(e.target.value) || 0 })} />
                </FormField>
              </FormSection>
              <FormSection title="Notes" color="slate" columns={1}>
                <FormField label="Notes">
                  <Input value={reloadForm.notes} onChange={(e) => setReloadForm({ ...reloadForm, notes: e.target.value })} />
                </FormField>
              </FormSection>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setReloadTarget(null)}>Cancel</Button>
                <Button onClick={saveReload} disabled={reloadBusy}>
                  {reloadBusy ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" /> Saving…</> : "Save changes"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Migration 068 / Prompt 2 §3 — Reverse Reconciliation dialog. The
          confirmation copy mirrors the prompt verbatim so users know exactly
          what will be undone. */}
      <PromptDialog
        open={!!reverseTarget}
        onOpenChange={(o) => { if (!o) { setReverseTarget(null); setEditAfterReverse(false) } }}
        title={editAfterReverse ? "Edit reconciled return?" : "Reverse this reconciliation?"}
        options={REVERSAL_REASONS}
        description={editAfterReverse ? (
          <>
            There's no direct "update return" endpoint — to change a reconciled
            return we first reverse the current reconciliation (undoing the
            linked sales, payments, inventory movements, customer balance
            updates, and shortage/overage records), then re-open the Record
            Return dialog pre-filled with your existing data so you can change
            what you need. Saving re-records and re-approves.
          </>
        ) : (
          <>
            This will undo the linked sales, payments, inventory movements,
            customer balance updates, and shortage/overage records created by
            this reconciliation. You can then edit and reconcile the delivery
            again.
          </>
        )}
        label={editAfterReverse ? "Reason for edit" : "Reason for reversal"}
        placeholder="e.g. wrong customer assigned / late MoMo correction"
        confirmLabel={editAfterReverse ? "Reverse & edit" : "Reverse"}
        confirmVariant="destructive"
        onSubmit={async (reason) => {
          if (!reverseTarget) return
          const target = reverseTarget
          const wantsEdit = editAfterReverse
          try {
            await reverseDriverReturn(farmId, target.genericDriverReturnId, reason)
            if (wantsEdit) {
              toast({ title: "Reverted — re-opening the return for edit" })
              setReverseTarget(null); setEditAfterReverse(false)
              await load()
              // After reload, find the updated loading row so the dialog has
              // the freshest state (status may have flipped back from
              // Reconciled to Loaded).
              const reloaded = await getVehicleLoadings(farmId)
              const l = reloaded.find(x => x.genericVehicleLoadingId === target.genericVehicleLoadingId)
                ?? loadings.find(x => x.genericVehicleLoadingId === target.genericVehicleLoadingId)
              if (l) await prefillFromExistingReturn(l, target)
            } else {
              toast({
                title: "Reconciliation reversed",
                description: "The load is back in Active loads — click Record return on it to re-record with the new values.",
              })
              setReverseTarget(null); setEditAfterReverse(false); await load()
            }
          } catch (e: any) {
            toast({ title: editAfterReverse ? "Edit failed" : "Reverse failed", description: e?.message, variant: "destructive" })
          }
        }}
      />
      <PrintRunDocumentsDialog loading={printRun} open={!!printRun} onOpenChange={(o) => { if (!o) setPrintRun(null) }} />
    </div>
  )
}

// Migration 068 / Prompt 2 §5 — dropdown filters for Driver / Vehicle / Route
// / Status. Rendered inside ListFilters' `extras` slot so the search/date
// row keeps its existing layout.
function DeliveryDropdowns({
  drivers, vehicles, routes,
  driver, setDriver, vehicle, setVehicle, route, setRoute, status, setStatus,
  statusOptions,
}: {
  drivers: GenericDriver[]
  vehicles: GenericVehicle[]
  routes: GenericRoute[]
  driver: string; setDriver: (v: string) => void
  vehicle: string; setVehicle: (v: string) => void
  route: string; setRoute: (v: string) => void
  status: string; setStatus: (v: string) => void
  statusOptions: string[]
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Select value={driver} onValueChange={setDriver}>
        <SelectTrigger className="w-36 h-9 text-xs"><SelectValue placeholder="All drivers" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All drivers</SelectItem>
          {drivers.filter(d => d.isActive).map((d) => (
            <SelectItem key={d.genericDriverId} value={String(d.genericDriverId)}>{d.driverName}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={vehicle} onValueChange={setVehicle}>
        <SelectTrigger className="w-36 h-9 text-xs"><SelectValue placeholder="All vehicles" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All vehicles</SelectItem>
          {vehicles.filter(v => v.status === "Active").map((v) => (
            <SelectItem key={v.genericVehicleId} value={String(v.genericVehicleId)}>{v.vehicleName}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={route} onValueChange={setRoute}>
        <SelectTrigger className="w-36 h-9 text-xs"><SelectValue placeholder="All routes" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All routes</SelectItem>
          {routes.map((r) => (
            <SelectItem key={r.genericRouteId} value={String(r.genericRouteId)}>{r.routeName}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={status} onValueChange={setStatus}>
        <SelectTrigger className="w-32 h-9 text-xs"><SelectValue placeholder="All statuses" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All statuses</SelectItem>
          {statusOptions.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

// Compact loadings table reused in both Active and Reconciled tabs. Keeping
// it local to this file because it depends on local types (VehicleLoading,
// LOAD_STATUS) and isn't useful elsewhere.
function DeliveriesTable({
  rows, onRecordReturn, onVoid, onReload, onReverse, onEditReconciled, showActions, onPrint,
}: {
  rows: VehicleLoading[]
  /** Phase B: open the "Print delivery documents" dialog for a run */
  onPrint?: (l: VehicleLoading) => void
  onRecordReturn: (l: VehicleLoading) => void
  onVoid: (l: VehicleLoading) => void
  onReload?: (l: VehicleLoading) => void
  // Prompt 2 §3 / Part 1 §1 — Reverse Reconciliation from the Reconciled tab.
  // The loading row → resolve the linked driver-return upstream and call the
  // existing reverse handler. Only invoked on rows with status Reconciled.
  onReverse?: (l: VehicleLoading) => void
  // James (2026-05-30) — Edit on a Reconciled row. Same SP as Reverse, but
  // the upstream handler reopens the Record Return dialog pre-filled after
  // the reverse succeeds. Only invoked on Reconciled rows.
  onEditReconciled?: (l: VehicleLoading) => void
  showActions: boolean
}) {
  // Local copy of the column-header currency suffix — DeliveriesTable is
  // declared outside the main component so it can't close over the parent's
  // `cur`. Reading from the same store keeps both in sync with the setup
  // toggle and active symbol.
  const { symbol, showSymbol } = useCurrency()
  // James (2026-05-30): currency symbols belong on the *values* (driven by
  // fmtMoney + the showCurrencySymbol toggle), never duplicated into the
  // column header. Force empty so headers stay clean regardless of toggle.
  const cur = ""
  // Client-side paging for the deliveries (vehicle loadings) list.
  const pg = usePagination(rows)
  return (
    <MobileCardList
      striped
      defaultOpen
      items={pg.pageItems}
      pagination={pg.paginationProps}
      getKey={(l) => l.genericVehicleLoadingId}
      primary={(l) => (
        <Link href={`/generic-deliveries/${l.genericVehicleLoadingId}`} className="text-sky-700 hover:underline">
          {l.driverName ?? "—"} · {fmtDateTime(l.loadDate, l)}
        </Link>
      )}
      secondary={(l) => (
        <>
          <span>{l.vehicleName ?? "—"}</span>
          <Badge className={LOAD_STATUS[l.status] ?? ""}>{l.status}</Badge>
        </>
      )}
      highlights={(l) => [
        { label: "Loaded (qty)", value: (l.totalQuantityLoaded ?? 0), accent: "blue" },
        { label: `Expected${cur}`, value: gh(l.totalExpectedSales ?? 0), accent: "emerald" },
      ]}
      details={(l) => [
        { label: "Date", value: fmtDateTime(l.loadDate, l) },
        { label: "Driver", value: l.driverName ?? "—" },
        { label: "Vehicle", value: l.vehicleName ?? "—" },
        { label: "Route", value: l.routeName ?? "—" },
        { label: "Status", value: l.status },
      ]}
      actions={(l) => (
        <>
          {/* View Details — present on every tab so users don't have to guess
              that the date is a link (Prompt 2 Part 1 §1). */}
          <Button asChild size="sm" variant="outline" className="flex-1 h-10">
            <Link href={`/generic-deliveries/${l.genericVehicleLoadingId}`}>View details</Link>
          </Button>
          {onPrint && (
            <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => onPrint(l)}>
              <Printer className="h-4 w-4 mr-1" />Documents
            </Button>
          )}
          {showActions && l.status === "Loaded" && (
            <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => onRecordReturn(l)}>
              Record return
            </Button>
          )}
          {/* Prompt 2 §4 — Reload/Edit Load (only on Draft+Loaded). */}
          {showActions && onReload && (l.status === "Loaded" || l.status === "Draft") && (
            <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => onReload(l)}>
              Reload / edit
            </Button>
          )}
          {showActions && (l.status === "Loaded" || l.status === "Draft") && (
            <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600 border-red-200" onClick={() => onVoid(l)}>
              <XCircle className="h-4 w-4 mr-1" /> Void
            </Button>
          )}
          {/* Reconciled tab — Edit (reverse + re-record + re-approve). */}
          {onEditReconciled && l.status === "Reconciled" && (
            <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => onEditReconciled(l)}>
              <Pencil className="h-4 w-4 mr-1" /> Edit
            </Button>
          )}
          {/* Reconciled tab — Reverse Reconciliation (Prompt 2 Part 1 §3). */}
          {onReverse && l.status === "Reconciled" && (
            <Button size="sm" variant="outline" className="flex-1 h-10 text-amber-700 border-amber-200" onClick={() => onReverse(l)}>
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
                <TableHead>Date</TableHead>
                <TableHead>Driver</TableHead>
                <TableHead>Vehicle</TableHead>
                <TableHead>Route</TableHead>
                <TableHead className="text-right">Loaded (qty)</TableHead>
                <TableHead className="text-right">Expected{cur}</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pg.pageItems.map((l) => (
                <TableRow key={l.genericVehicleLoadingId}>
                  <TableCell>
                    <Link href={`/generic-deliveries/${l.genericVehicleLoadingId}`} className="text-sky-700 hover:underline">
                      {fmtDateTime(l.loadDate, l)}
                    </Link>
                  </TableCell>
                  <TableCell>{l.driverName ?? "—"}</TableCell>
                  <TableCell>{l.vehicleName ?? "—"}</TableCell>
                  <TableCell>{l.routeName ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{(l.totalQuantityLoaded ?? 0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{gh(l.totalExpectedSales ?? 0)}</TableCell>
                  <TableCell><Badge className={LOAD_STATUS[l.status] ?? ""}>{l.status}</Badge></TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button asChild size="sm" variant="ghost" title="View details">
                      <Link href={`/generic-deliveries/${l.genericVehicleLoadingId}`}><Eye className="h-4 w-4" /></Link>
                    </Button>
                    {onPrint && (
                      <Button size="sm" variant="ghost" onClick={() => onPrint(l)} title="Print delivery documents">
                        <Printer className="h-4 w-4" />
                      </Button>
                    )}
                    {showActions && l.status === "Loaded" && <Button size="sm" onClick={() => onRecordReturn(l)}>Record return</Button>}
                    {showActions && onReload && (l.status === "Loaded" || l.status === "Draft") && (
                      <Button size="sm" variant="ghost" onClick={() => onReload(l)} title="Reload / edit load">
                        <RefreshCw className="h-4 w-4 text-sky-600" />
                      </Button>
                    )}
                    {showActions && (l.status === "Loaded" || l.status === "Draft") && (
                      <Button size="sm" variant="ghost" onClick={() => onVoid(l)} title="Void this delivery (reverses stock)">
                        <XCircle className="h-4 w-4 text-rose-500" />
                      </Button>
                    )}
                    {onEditReconciled && l.status === "Reconciled" && (
                      <Button size="sm" variant="ghost" onClick={() => onEditReconciled(l)} title="Edit this reconciled return (reverses + re-opens for edit)">
                        <Pencil className="h-4 w-4 text-sky-700" />
                      </Button>
                    )}
                    {onReverse && l.status === "Reconciled" && (
                      <Button size="sm" variant="ghost" onClick={() => onReverse(l)} title="Reverse reconciliation">
                        <Undo2 className="h-4 w-4 text-amber-600" />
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
  )
}

// Read-only list of the old single-product deliveries (GenericDeliveries).
function EarlierDeliveries({ rows }: { rows: GenericDelivery[] }) {
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const visible = useMemo(
    () => filterByDateAndSearch(rows, {
      search, dateFrom, dateTo,
      searchKeys: ["driverName", "vehicleName", "route", "customerName", "productName", "destination"],
      dateKey: "deliveryDate",
    }),
    [rows, search, dateFrom, dateTo],
  )
  const pg = usePagination(visible)
  return (
    <>
      <ListFilters
        search={search} setSearch={setSearch}
        dateFrom={dateFrom} setDateFrom={setDateFrom}
        dateTo={dateTo} setDateTo={setDateTo}
        searchPlaceholder="Search driver, product, customer or route"
      />
      <div className="mb-3 flex items-start gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
        <History className="h-4 w-4 shrink-0 text-slate-500" />
        <span>Single-product deliveries recorded before delivery runs. They are kept for history and can't be changed here.</span>
      </div>
      <Card>
        <CardContent className="p-4">
          {visible.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No earlier deliveries match.</div>
          ) : (
            <MobileCardList
              striped
              defaultOpen
              items={pg.pageItems}
              pagination={pg.paginationProps}
              getKey={(d) => d.genericDeliveryId}
              primary={(d) => `${d.productName ?? "Product"} · ${d.driverName ?? "No driver"}`}
              secondary={(d) => (
                <>
                  <span>{fmtDateTime(d.deliveryDate, d)}</span>
                  {d.route && <span>· {d.route}</span>}
                  <Badge className={LOAD_STATUS[d.status] ?? "bg-slate-100 text-slate-700"}>{d.status}</Badge>
                </>
              )}
              highlights={(d) => [
                { label: "Loaded", value: d.quantityLoaded, accent: "blue" },
                { label: "Sales", value: gh(d.totalSales ?? 0), accent: "emerald" },
              ]}
              details={(d) => [
                { label: "Delivery #", value: d.genericDeliveryId },
                { label: "Vehicle", value: d.vehicleName ?? "—" },
                { label: "Customer", value: d.customerName ?? "—" },
                { label: "Sold", value: d.quantitySold },
                { label: "Returned", value: d.quantityReturned },
                { label: "Damaged", value: d.quantityDamaged },
                { label: "Cash", value: gh(d.cashCollected ?? 0) },
                { label: "Credit", value: gh(d.creditSales ?? 0) },
                { label: "Expenses", value: gh(d.deliveryExpenses ?? 0) },
              ]}
              desktopTable={
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Product</TableHead>
                        <TableHead>Driver</TableHead>
                        <TableHead>Route</TableHead>
                        <TableHead>Customer</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Loaded</TableHead>
                        <TableHead className="text-right">Sold</TableHead>
                        <TableHead className="text-right">Returned</TableHead>
                        <TableHead className="text-right">Damaged</TableHead>
                        <TableHead className="text-right">Cash</TableHead>
                        <TableHead className="text-right">Credit</TableHead>
                        <TableHead className="text-right">Sales</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pg.pageItems.map((d) => (
                        <TableRow key={d.genericDeliveryId}>
                          <TableCell className="tabular-nums">#{d.genericDeliveryId}</TableCell>
                          <TableCell>{fmtDateTime(d.deliveryDate, d)}</TableCell>
                          <TableCell className="font-medium">{d.productName ?? "—"}</TableCell>
                          <TableCell>{d.driverName ?? "—"}</TableCell>
                          <TableCell>{d.route ?? "—"}</TableCell>
                          <TableCell>{d.customerName ?? "—"}</TableCell>
                          <TableCell><Badge className={LOAD_STATUS[d.status] ?? "bg-slate-100 text-slate-700"}>{d.status}</Badge></TableCell>
                          <TableCell className="text-right tabular-nums">{d.quantityLoaded}</TableCell>
                          <TableCell className="text-right tabular-nums">{d.quantitySold}</TableCell>
                          <TableCell className="text-right tabular-nums">{d.quantityReturned}</TableCell>
                          <TableCell className="text-right tabular-nums">{d.quantityDamaged}</TableCell>
                          <TableCell className="text-right tabular-nums">{gh(d.cashCollected ?? 0)}</TableCell>
                          <TableCell className="text-right tabular-nums">{gh(d.creditSales ?? 0)}</TableCell>
                          <TableCell className="text-right tabular-nums">{gh(d.totalSales ?? 0)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              }
            />
          )}
        </CardContent>
      </Card>
    </>
  )
}
