"use client"

import { printWhenReady } from "@/lib/company/logo"
import { isBroilerBatch, isBroilerFlock, shouldSwitchToChicken, BROILER_SALE_PRODUCT } from "@/lib/poultry/flock-type"
import { useState, useEffect, useRef, useMemo, useCallback } from "react"
import { parseDateParam } from "@/lib/utils/date-param"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious, PaginationEllipsis } from "@/components/ui/pagination"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Plus, Eye, Undo2, RotateCcw, ShoppingCart, DollarSign, TrendingUp, Package, FileText, Printer, Loader2, Info, Search, Filter, ChevronDown, ChevronUp, Mail, Wallet, History, AlertTriangle } from "lucide-react"
import { getSales, createSale, updateSale, getFlocks, getCustomers, createCustomer, type Sale, type SaleInput, type SaleLine } from "@/lib/api"
import { getFlockBatches, type FlockBatch } from "@/lib/api/flock-batch"
import { isFlockClosed } from "@/lib/utils/flock-eligibility"
import { listPoultryCashAccounts, recordPoultryPayment, type PoultryCashAccount } from "@/lib/api/poultry-finance"
import { listPoultryProducts, getPoultryByproductSettings, type PoultryProduct, type PoultryByproductSettings } from "@/lib/api/poultry-inventory"
import { listEggWithdrawal } from "@/lib/api/medications"
import { createSaleGroup, getMeatWithdrawal, getSaleReversal, getSaleApproval, listPendingSales, type MeatWithdrawal, type PendingSale, type SaleApprovalInfo } from "@/lib/api/sale"
import { PendingSaleActions, PendingStatusBadge, SaleApprovalSwitch, pendingField } from "@/components/sales/pending-sales-panel"
import { ReverseSaleDialog, type ReverseSaleResult } from "@/components/sales/reverse-sale-dialog"
import { SaleDetailsDialog } from "@/components/sales/sale-details-dialog"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { HistoricalSalesPanel } from "@/components/sales/historical-sales-panel"
import { listHistoricalSales } from "@/lib/api/bird-reconciliation"
import { ApplyCreditDialog, type ApplyCreditTarget } from "@/components/sales/apply-credit-dialog"
import { customerCreditTotal } from "@/lib/api/customer-credit"
import { matchesStatusFilter, SALE_STATUS_FILTERS, type SaleStatusFilter } from "@/lib/sales/reversal"
import { EGGS_PER_CRATE } from "@/lib/production/production-record-calc"
import { useEggsPerCrate } from "@/hooks/use-eggs-per-crate"
import { useEggPackaging } from "@/hooks/use-egg-packaging"
import { boxSize, packagedLineAmount, postedLineConversion, postedLineQuantity, toBoxesCratesPieces, toEggPieces } from "@/lib/poultry/egg-packaging"
import { getEggClasses, type EggClass } from "@/lib/api/egg-sorting"
import {
  classFor,
  classValue,
  extraLineEggs,
  extraLineIsEggs,
  extraLineQuantity,
  extraLineTotal,
  extraLinesShort,
  type ExtraEggLine,
  type ReturnedEggs,
} from "@/components/sales/egg-class-fields"
import { SALE_PRODUCT_OPTIONS, SaleItemRow, SaleItemsHeader, isEggProduct, saleProductOptions } from "@/components/sales/sale-item-row"
import { byproductRole } from "@/lib/poultry/byproducts"
import {
  EMPTY_BIRD_PRICING, birdLineAmount, birdLineNote, birdPricingFromLine, birdPricingPayload, birdPricingProblem,
  hasBirdPricing, isLiveBirdProduct, perBirdPrice, type BirdPricing,
} from "@/lib/poultry/bird-pricing"
import { useToast } from "@/hooks/use-toast"
import { getUserContext } from "@/lib/utils/user-context"
import Link from "next/link"
import { formatCurrency, getSelectedCurrency } from "@/lib/utils/currency"
import { useCurrency } from "@/lib/currency"
import { SortableHeader, type SortDirection, toggleSort, sortData } from "@/components/ui/sortable-header"
import { useIsMobile } from "@/hooks/use-mobile"
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet"
import {
  MOBILE_FILTER_SHEET_CONTENT_CLASS,
  MOBILE_FILTER_SELECT_CONTENT_CLASS,
  MOBILE_FILTERS_TOOLBAR_ROW_CLASS,
  MOBILE_FILTERS_TRIGGER_BUTTON_CLASS,
  MobileFilterSheetBody,
  MobileFilterSheetFooter,
  MobileFilterSheetHeader,
} from "@/components/dashboard/mobile-filters"
import { toLocalDateKey } from "@/lib/utils/date-key"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { formatDateShort, cn } from "@/lib/utils"
import { toastFormGuide } from "@/lib/utils/validation-toast"
import {
  SaleInvoiceDocument,
  saleInvoiceNumber,
  SALE_INVOICE_PRINT_STYLES,
} from "@/components/sales/sale-invoice-document"
import { exportTableToPdf, emailTableAsPdf, type PdfExportOptions } from "@/lib/utils/pdf-export"
import { PaymentHistoryDialog } from "@/components/balances/payment-history-dialog"
import { usePermissions } from "@/hooks/use-permissions"
import { Download } from "lucide-react"
import { fmtDateTime } from "@/lib/utils/company-datetime"

/**
 * Egg quantity as crates and loose pieces, e.g. "2cr + 15pcs".
 *
 * A zero part is dropped rather than printed: "2cr + 0pcs" and "0cr + 15pcs"
 * both spend space saying nothing. An exact 60 reads "2cr", a loose 15 reads
 * "15pcs". Returns null when there is nothing to break down, so the caller can
 * omit the whole label instead of rendering an empty one.
 */
function eggCrateBreakdown(
  quantity: number,
  { long = false, eggsPerCrate = EGGS_PER_CRATE }: { long?: boolean; eggsPerCrate?: number } = {},
): string | null {
  if (!Number.isFinite(quantity) || quantity <= 0 || eggsPerCrate <= 0) return null
  const crates = Math.floor(quantity / eggsPerCrate)
  const pieces = quantity % eggsPerCrate
  const parts: string[] = []
  // `long` is for the summary card, which has room for real words; the table
  // cell sits next to the number it describes and uses the short form.
  if (crates > 0) parts.push(long ? `${crates.toLocaleString()} crate${crates === 1 ? "" : "s"}` : `${crates}c`)
  if (pieces > 0) parts.push(long ? `${pieces} piece${pieces === 1 ? "" : "s"}` : `${pieces}p`)
  return parts.length ? parts.join(" + ") : null
}

/**
 * Line amounts that add up to an overridden sale total.
 *
 * The override replaces the TOTAL; each line keeps its share of the calculated
 * total, rounded to the minor unit, and the last line takes the rounding so
 * the lines sum to the override exactly. No override: the amounts as they are.
 * All-zero lines share it equally.
 */
function scaleLineTotals(calculated: number[], override: number | null): number[] {
  if (override == null || !(override > 0) || calculated.length === 0) return calculated
  const target = Math.round(override * 100)
  const sum = calculated.reduce((a, b) => a + b, 0)
  const shares = calculated.map((c) => (sum > 0 ? c / sum : 1 / calculated.length))
  const cents = shares.map((sh) => Math.round(target * sh))
  cents[cents.length - 1] += target - cents.reduce((a, b) => a + b, 0)
  return cents.map((c) => c / 100)
}

/**
 * What a sale line comes to.
 *
 * Egg prices are quoted per crate, but a sale is rarely a whole number of
 * crates. Charging `crates x price` billed "2 crates + 15 loose" as two crates
 * and the 15 loose eggs left the farm free, so loose eggs are charged pro rata
 * at one-thirtieth of the crate price. Rounded to the minor unit, so an odd
 * price on a part crate cannot carry float noise into the ledger.
 */
function saleLineTotal(
  quantity: number,
  unitPrice: number,
  isEggs: boolean,
  eggsPerCrate = EGGS_PER_CRATE,
): number {
  const qty = Number(quantity) || 0
  const price = Number(unitPrice) || 0
  const amount = isEggs && eggsPerCrate > 0 ? (qty / eggsPerCrate) * price : qty * price
  return Math.round(amount * 100) / 100
}

/**
 * One entry in the sales list: ONE sale (migration 358).
 *
 * A sale entered with several egg classes is one sale with several lines; the
 * server returns them on the sale. `lines` is set only when there are two or
 * more, so `row.lines` reads as "this is a multi-line sale". Lines are display
 * data -- paying, crediting, reversing and the payment history all act on the
 * sale itself.
 */
type SaleRow = Sale & { lines?: SaleLine[] }

function toSaleRows(sales: Sale[]): SaleRow[] {
  return sales.map((s) => ({ ...s, lines: (s.lines?.length ?? 0) > 1 ? s.lines : undefined }))
}

/**
 * The finished product a sale comes out of, or null when nothing tracks it.
 *
 * These are the SAME rules the server sorts sales by (spSale_Insert /
 * sppoultryeggstock_syncforsale, migrations 134 and 139): a product mentioning
 * "egg" draws on the egg stock, a bird-like one that is not eggs draws on the
 * birds. Matching differently here would warn about one product's stock while
 * the save moved another's. Manure and most "Other" sales track no stock at
 * all, so they match nothing and are never checked — unless the farm happens to
 * carry a product of that exact name.
 *
 * Where the two figures come from (sppoultryproduct_getall): eggs are the stock
 * ledger's balance, complete since migration 204; birds are the birds left
 * across active flocks, which is why a bird sale does not move that number.
 */
function saleStockProduct(products: PoultryProduct[], product: string | null | undefined): PoultryProduct | null {
  const name = (product ?? "").trim().toLowerCase()
  if (!name) return null
  // 374: Broken Eggs / Dead Birds sell out of their own stock.
  const role = byproductRole(product)
  if (role) {
    return products.find((p) => byproductRole(p.name) === role) ?? null
  }
  if (name.includes("egg")) {
    return products.find((p) => p.isRawEggProduct) ?? products.find((p) => p.name.toLowerCase().includes("egg")) ?? null
  }
  if (/bird|chick|cockerel/.test(name)) {
    return products.find((p) => p.isBirdProduct) ?? products.find((p) => p.name.toLowerCase().includes("bird")) ?? null
  }
  return products.find((p) => p.name.trim().toLowerCase() === name) ?? null
}

/** What to call the units of a stock figure: "eggs", "birds", or the product's own unit. */
function stockUnitLabel(product: PoultryProduct | null): string {
  if (!product) return "units"
  if (product.isRawEggProduct) return "eggs"
  if (product.isBirdProduct) return "birds"
  const unit = (product.unit || "units").toLowerCase()
  return unit === "egg" ? "eggs" : unit === "bird" ? "birds" : unit
}

/**
 * The stock line under Quantity, and — when the sale is bigger than the stock —
 * the block that refuses it until the seller says to sell it anyway.
 *
 * Deliberately a checkbox and not a confirm dialog: the shortfall is visible
 * while the quantity is still being typed, so lowering it is one edit away, and
 * overriding is a decision recorded on the form rather than a habit of clicking
 * through a prompt.
 */
function StockCheckNotice({
  available, unitLabel, shortfall, override, onOverrideChange, idPrefix,
}: {
  available: number | null
  unitLabel: string
  shortfall: number
  override: boolean
  onOverrideChange: (v: boolean) => void
  idPrefix: string
}) {
  if (available == null) return null
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-slate-500">
        In stock: <b className="tabular-nums text-slate-700">{available.toLocaleString()}</b> {unitLabel}
      </p>
      {shortfall > 0 && (
        <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
          <p className="font-medium">
            Only {available.toLocaleString()} {unitLabel} in stock — this sale is{" "}
            {shortfall.toLocaleString()} more than you have.
          </p>
          <label htmlFor={`${idPrefix}-override-stock`} className="mt-2 flex items-start gap-2 font-normal">
            <input
              id={`${idPrefix}-override-stock`}
              type="checkbox"
              checked={override}
              onChange={(e) => onOverrideChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-red-400"
            />
            <span>
              Sell it anyway. Stock goes negative until the missing production, or a stock
              correction, is recorded.
            </span>
          </label>
        </div>
      )}
    </div>
  )
}

export default function SalesPage() {
  const router = useRouter()
  const [sales, setSales] = useState<Sale[]>([])
  const [loading, setLoading] = useState(true)
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDirection>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [itemsPerPage, setItemsPerPage] = useState(10)
  const handleSort = (key: string) => { const r = toggleSort(key, sortKey, sortDir); setSortKey(r.key); setSortDir(r.direction) }
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false)
  // One save at a time: every extra click while a save is in flight used to
  // post another, identical sale (six of them in one test).
  const [savingSale, setSavingSale] = useState(false)
  const savingSaleRef = useRef(false)
  // 358: one key per Add Sale form, so a retry of the same form cannot post twice.
  const saleRequestKeyRef = useRef<string>(crypto.randomUUID())
  const [isInvoiceDialogOpen, setIsInvoiceDialogOpen] = useState(false)
  const [editingSale, setEditingSale] = useState<Sale | null>(null)
  // Editing a multi-size sale: every line as it was saved (editingSale is the first).
  const [editingLines, setEditingLines] = useState<Sale[]>([])
  const [selectedSale, setSelectedSale] = useState<SaleRow | null>(null)
  // Record-payment dialog (partial payments against a credit sale).
  const [payDialog, setPayDialog] = useState<{ open: boolean; sale: SaleRow | null }>({ open: false, sale: null })
  // Which sale we are showing the payment ledger for. The dialog is the one
  // the Customer Balances page uses, scoped to a single sale, so a payment
  // reads the same wherever it is opened from.
  const [historySale, setHistorySale] = useState<SaleRow | null>(null)
  const { can } = usePermissions()
  const canReversePayments = can("poultry.customer-payments.reverse")
  const [payAmount, setPayAmount] = useState("")
  const [payMethod, setPayMethod] = useState("Cash")
  const [payNote, setPayNote] = useState("")
  const [paySaving, setPaySaving] = useState(false)
  const [flocks, setFlocks] = useState<any[]>([])
  // 366: Batch comes before Flock. Both optional -- eggs are often pooled.
  const [batches, setBatches] = useState<FlockBatch[]>([])
  const [saleBatchId, setSaleBatchId] = useState(0)
  const [customers, setCustomers] = useState<any[]>([])
  const [cashAccounts, setCashAccounts] = useState<PoultryCashAccount[]>([])
  const [showNewCustomerInput, setShowNewCustomerInput] = useState(false)
  const [otherCustomerName, setOtherCustomerName] = useState("")
  const [farmInfo, setFarmInfo] = useState({
    name: "Farm Name",
    address: "",
    phone: "",
    email: "",
  })
  const { toast } = useToast()
  // 351: a posted sale is viewed, reversed or corrected -- never edited or deleted.
  const [viewSale, setViewSale] = useState<SaleRow | null>(null)
  const [reverseTarget, setReverseTarget] = useState<{ row: SaleRow; mode: "reverse" | "correct" } | null>(null)
  /** Set while the create form is a Correct Sale re-entry of this reversed sale. */
  const [correcting, setCorrecting] = useState<{ saleId: number; label: string; creditKept: number } | null>(null)
  const [applyCredit, setApplyCredit] = useState<ApplyCreditTarget | null>(null)
  // "All": a reversed sale stays in the list (struck through, never totalled)
  // so it never looks deleted.
  const [statusFilter, setStatusFilter] = useState<SaleStatusFilter>("All")
  // A multi-size sale is deleted as a whole: every line.
  const invoicePrintRef = useRef<HTMLDivElement | null>(null)

  // Form state
  const [formData, setFormData] = useState<Partial<SaleInput>>({
    saleDate: new Date().toISOString().split('T')[0],
    product: "Fresh Eggs",   // most sales are eggs; still changeable
    quantity: 0,
    unitPrice: 0,
    totalAmount: 0,
    paymentMethod: "",
    customerName: "",
    flockId: 0,
    saleDescription: "",
    paid: true,
    size: null,
    poultryCashAccountId: null,
  })

  // 374: Broken Eggs (on) / Dead Birds (off) are offered per company.
  const [byproductSettings, setByproductSettings] = useState<PoultryByproductSettings | null>(null)
  const productOptions = useMemo(() => saleProductOptions(byproductSettings), [byproductSettings])
  const paymentMethodOptions = ["Cash", "Credit Card", "Bank Transfer", "Check", "Mobile Money"]

  const [productSelection, setProductSelection] = useState<string | undefined>(undefined)
  const [productOther, setProductOther] = useState("")
  // Currency is a company-level setting (Setup > Company). Subscribing to the
  // store means this page re-renders when it changes there, and can never
  // disagree with the reports.
  const { code: farmCurrencyCode } = useCurrency()
  const currencyCode = farmCurrencyCode || getSelectedCurrency()
  const [searchCustomer, setSearchCustomer] = useState("")
  // ?saleId= from the Customer Balances page. Held in state rather than read
  // from the URL on every render so clearing it does not need a navigation.
  const [focusSaleId, setFocusSaleId] = useState<number | null>(null)
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [draftDateFrom, setDraftDateFrom] = useState("")
  const [draftDateTo, setDraftDateTo] = useState("")

  // ?date=yyyy-MM-dd (Daily Closing's "Review" links): open on that one day.
  useEffect(() => {
    const d = parseDateParam(window.location.search)
    if (!d) return
    setDateFrom(d); setDateTo(d); setDraftDateFrom(d); setDraftDateTo(d)
  }, [])
  const hasDraftChanges = draftDateFrom !== dateFrom || draftDateTo !== dateTo
  const [showAllColumnsMobile, setShowAllColumnsMobile] = useState(false)
  const isMobile = useIsMobile()
  // 436: "Sales" or "Before tracking" (historical sales).
  const [salesView, setSalesView] = useState<"sales" | "history">("sales")
  // 527: sales waiting for approval. `editingPending` = the form is open on one.
  const [approvalInfo, setApprovalInfo] = useState<SaleApprovalInfo | null>(null)
  const [editingPending, setEditingPending] = useState<PendingSale | null>(null)
  const [pendingRefresh, setPendingRefresh] = useState(0)
  const loadApprovalInfo = useCallback(() => {
    const { farmId } = getUserContext()
    if (!farmId) return
    getSaleApproval(farmId).then(setApprovalInfo).catch(() => setApprovalInfo(null))
  }, [])
  useEffect(() => { loadApprovalInfo() }, [loadApprovalInfo, pendingRefresh])
  // Sales sent for approval and not decided yet (Waiting) or sent back
  // (Rejected). Approved ones are ordinary sales; withdrawn ones are gone.
  const [pendingRows, setPendingRows] = useState<PendingSale[]>([])
  // The approval tabs above the filters. "All" is the Sales list as always,
  // with waiting and rejected sales on top.
  const [approvalTab, setApprovalTab] = useState<"All" | "Waiting" | "Rejected" | "Approved" | "Withdrawn">("All")
  useEffect(() => {
    const { farmId } = getUserContext()
    if (!farmId) return
    let live = true
    listPendingSales(farmId)
      .then((rows) => { if (live) setPendingRows(rows) })
      .catch(() => { if (live) setPendingRows([]) })
    return () => { live = false }
  }, [pendingRefresh])
  const onPendingChanged = (posted: boolean) => {
    setPendingRefresh((n) => n + 1)
    if (posted) { loadSales(); loadPoultryProducts() }
  }
  /** The sale was kept for approval, not posted: say so and leave the form. */
  const afterSentForApproval = (message?: string) => {
    toast({
      title: editingPending ? "Waiting sale updated" : "Sent for approval",
      description: message || "It will be posted once someone who can approve sales approves it.",
    })
    setIsCreateDialogOpen(false)
    setEditingPending(null)
    setCorrecting(null)
    resetForm()
    setPendingRefresh((n) => n + 1)
  }
  const [historyCount, setHistoryCount] = useState(0)
  // The tab shows its count before it is opened, so a farm whose only sales
  // are historical sees there is something there.
  useEffect(() => {
    let live = true
    listHistoricalSales()
      .then((r) => { if (live) setHistoryCount((r ?? []).filter((x) => x.status === "Posted").length) })
      .catch(() => { /* the tab still opens and shows the error itself */ })
    return () => { live = false }
  }, [])
  const [crates, setCrates] = useState(0)
  const [looseEggs, setLooseEggs] = useState(0)
  // 394: Boxes on the first line, and its optional box / egg prices (null =
  // derived from the crate price). Only used when the farm has Boxes on.
  const [boxes, setBoxes] = useState(0)
  const [boxPrice, setBoxPrice] = useState<number | null>(null)
  const [piecePrice, setPiecePrice] = useState<number | null>(null)
  const packaging = useEggPackaging()
  const boxesOn = boxSize(packaging) != null
  /** Eggs in boxes + crates + pieces, with the farm's packaging (boxes only when on). */
  const eggsOf = (b: number, c: number, l: number) =>
    boxesOn ? toEggPieces({ boxes: b, crates: c, pieces: l }, packaging) : c * EGGS_PER_CRATE + l
  const [overrideAmount, setOverrideAmount] = useState<number | undefined>(undefined)
  // Part payment: saved as owed (paid = false) plus ONE payment for what the
  // customer handed over now, in the same transaction as the sale.
  const [partPayment, setPartPayment] = useState(false)
  const [partPaidAmount, setPartPaidAmount] = useState<number | undefined>(undefined)
  // Finished products carry the stock a sale draws on (eggs, birds).
  const [poultryProducts, setPoultryProducts] = useState<PoultryProduct[]>([])
  // Ticked to record a sale bigger than the stock. Per-dialog-session: cleared
  // whenever the form is reset or an edit is opened, so an override is always a
  // deliberate answer to the shortfall on screen and never a leftover from the
  // last sale.
  const [overrideStock, setOverrideStock] = useState(false)
  // Egg classes (341): Unsorted / General plus the farm's sizes. A farm with no
  // sizes sees none of this; its egg sales stay Unsorted as before.
  useEggsPerCrate()
  const [eggClasses, setEggClasses] = useState<EggClass[]>([])
  const hasEggSizes = eggClasses.some((c) => c.classKind === "Size")
  // More egg classes on the same sale (343): saved as one sale number.
  const [extraEggLines, setExtraEggLines] = useState<ExtraEggLine[]>([])
  // 401: the first line's bird pricing (per bird / per kg, and live weight),
  // and the meat withdrawal warning for the flocks being sold from.
  const [birdPricing, setBirdPricing] = useState<BirdPricing>({ ...EMPTY_BIRD_PRICING })
  const [withdrawals, setWithdrawals] = useState<MeatWithdrawal[]>([])
  const [ackWithdrawal, setAckWithdrawal] = useState(false)

  // Check if current product is eggs (for crates input)
  const isEggsProduct = isEggProduct(formData.product)
  const isBirdProduct = isLiveBirdProduct(formData.product)
  const anyBirdLine = isBirdProduct || extraEggLines.some((l) => isLiveBirdProduct(l.product))
  // A new bird sale must name its flock (439). Editing an old sale is not
  // held to it: a posted sale's flock cannot change anyway.
  const birdSaleNeedsFlock = anyBirdLine && !editingSale

  // 401: birds still inside a meat withdrawal period on the sale date. A
  // warning the seller must acknowledge, never a refusal: the farm decides.
  useEffect(() => {
    if (!anyBirdLine || !formData.saleDate || editingSale) { setWithdrawals([]); return }
    let live = true
    getMeatWithdrawal(String(formData.saleDate)).then((w) => { if (live) setWithdrawals(w) }).catch(() => {})
    return () => { live = false }
  }, [anyBirdLine, formData.saleDate, editingSale])
  const shownWithdrawals = anyBirdLine
    ? (formData.flockId ? withdrawals.filter((w) => w.flockId === formData.flockId) : withdrawals)
    : []
  useEffect(() => { setAckWithdrawal(false) }, [shownWithdrawals.length, formData.flockId])

  // 539: egg withdrawal -- eggs from flocks still inside a RECORDED egg
  // withdrawal period on the sale date. Same rule as meat: a warning the
  // seller acknowledges, never a refusal, and only from verified figures.
  const anyEggLine = isEggsProduct || extraEggLines.some(extraLineIsEggs)
  const [eggWithdrawals, setEggWithdrawals] = useState<{ flockid: number; flockname: string; itemname: string; lastdosedate: string; withdrawaluntil: string }[]>([])
  const [ackEggWithdrawal, setAckEggWithdrawal] = useState(false)
  useEffect(() => {
    if (!anyEggLine || !formData.saleDate || editingSale) { setEggWithdrawals([]); return }
    let live = true
    listEggWithdrawal(String(formData.saleDate).slice(0, 10)).then((w) => { if (live) setEggWithdrawals(w) }).catch(() => {})
    return () => { live = false }
  }, [anyEggLine, formData.saleDate, editingSale])
  const shownEggWithdrawals = anyEggLine
    ? (formData.flockId ? eggWithdrawals.filter((w) => w.flockid === formData.flockId) : eggWithdrawals)
    : []
  useEffect(() => { setAckEggWithdrawal(false) }, [shownEggWithdrawals.length, formData.flockId])

  // The class's default price per crate (344), offered when a class is chosen.
  const classPrice = (eggProductId: number | null | undefined): number | undefined => {
    const c = classFor(eggClasses, eggProductId)
    return c?.pricePerCrate != null && c.pricePerCrate > 0 ? Number(c.pricePerCrate) : undefined
  }
  // A new egg sale with no price yet starts at its class's price.
  useEffect(() => {
    if (!isEggsProduct || editingSale) return
    const p = classPrice(formData.eggProductId)
    if (p !== undefined && !(Number(formData.unitPrice) > 0)) {
      setFormData((prev) => ({ ...prev, unitPrice: p }))
      setBoxPrice(classFor(eggClasses, formData.eggProductId)?.pricePerBox ?? null)
      setPiecePrice(classFor(eggClasses, formData.eggProductId)?.pricePerPiece ?? null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEggsProduct, eggClasses])

  // Mixed classes on one sale (e.g. Unsorted + Large): the Pricing box shows
  // the whole sale, not just the first line. `formData` stays the first line,
  // which is what the save sends as line one.
  // Lines added in the Items table may be any product (eggs, chicken, ...).
  const hasExtraEggLines = extraEggLines.length > 0
  // Calculated line amounts; the override (if any) replaces the sale's TOTAL
  // and is shared across the lines in proportion (see scaleLineTotals).
  const hasOverride = overrideAmount !== undefined && overrideAmount > 0
  // 360: a sale is one product, so different products are saved as one sale each.
  const saleProductCount = new Set(
    [(formData.product ?? "").toString(), ...extraEggLines.map((l) => l.product ?? "Fresh Eggs")]
      .map((p) => p.trim().toLowerCase()).filter(Boolean)).size
  const firstLineAmount = Number(formData.totalAmount) || 0
  const allLinesEggs = (isEggsProduct ? Number(formData.quantity) || 0 : 0)
    + extraEggLines.filter(extraLineIsEggs).reduce((s, l) => s + extraLineEggs(l), 0)
  const calculatedSaleTotal = Math.round((firstLineAmount + extraEggLines.reduce((s, l) => s + extraLineTotal(l), 0)) * 100) / 100
  const allLinesAmount = hasOverride ? Math.round(overrideAmount! * 100) / 100 : calculatedSaleTotal
  const isEditingGroup = editingLines.length > 1

  // Pay with customer credit: money the customer already paid and the business
  // still holds (e.g. kept when a sale was reversed). Allocated to the new sale
  // in the same transaction -- no new payment, no cash. The rest is paid now,
  // part paid or owed as usual.
  const [useCredit, setUseCredit] = useState(false)
  const [creditAmount, setCreditAmount] = useState<number | undefined>(undefined)
  const [customerCredit, setCustomerCredit] = useState<{ customerId: number; available: number } | null>(null)
  const saleCustomerId = useMemo(() => {
    const name = (formData.customerName ?? "").toString().trim().toLowerCase()
    if (!name) return null
    const c = customers.find((x: any) => (x.name ?? x.customerName ?? "").trim().toLowerCase() === name)
    const id = Number(c?.customerId ?? c?.id)
    return id > 0 ? id : null
  }, [customers, formData.customerName])
  useEffect(() => {
    if (!isCreateDialogOpen || !saleCustomerId) { setCustomerCredit(null); return }
    let live = true
    customerCreditTotal(saleCustomerId)
      .then((available) => { if (live) setCustomerCredit({ customerId: saleCustomerId, available }) })
      .catch(() => { if (live) setCustomerCredit(null) })
    return () => { live = false }
  }, [isCreateDialogOpen, saleCustomerId])
  const creditAvailable = customerCredit && customerCredit.customerId === saleCustomerId ? customerCredit.available : 0
  const creditUsed = useCredit && creditAvailable > 0
    ? Math.round(Math.max(0, Math.min(Number(creditAmount) || 0, creditAvailable, allLinesAmount)) * 100) / 100
    : 0
  /** What is left to pay after the credit: paid now, part paid or owed. */
  const restAfterCredit = Math.round((allLinesAmount - creditUsed) * 100) / 100
  const creditCoversAll = creditUsed > 0 && restAfterCredit <= 0.005
  // Pay later: nothing is received now, so there is no payment method or cash
  // account to ask for. The sale still keeps the default account behind the
  // scenes -- a later Pay on the sale is received into the sale's account.
  const payLater = formData.paid === false && !partPayment
  const noMoneyNow = creditCoversAll || payLater
  // What the sale stores as its method: never a cash method for money not received.
  const saleMethodToStore = creditCoversAll ? "Customer Credit"
    : payLater ? "Pay later"
    : (formData.paymentMethod ?? "").toString() || null
  // Editing: the eggs the sale (every line of it) already took are back on
  // the shelf while it is changed, per class.
  const editReturned = useMemo<ReturnedEggs | undefined>(() => {
    const saved = editingLines.length ? editingLines : editingSale ? [editingSale] : []
    if (!saved.length) return undefined
    const r: ReturnedEggs = {}
    for (const l of saved) {
      const k = classValue(l.eggProductId)
      r[k] = (r[k] ?? 0) + (Number(l.quantity) || 0)
    }
    return r
  }, [editingLines, editingSale])
  const eggClassLabel = (eggProductId: number | null | undefined) => {
    const c = classFor(eggClasses, eggProductId)
    return !c || c.classKind === "Unsorted" ? "Unsorted" : c.name
  }

  // ------------------------------------------------------------ stock check
  // An egg sale draws on its own class: a sized product, or Unsorted.
  const stockProduct = useMemo(
    () => (isEggsProduct && formData.eggProductId
      ? poultryProducts.find((p) => p.poultryProductId === formData.eggProductId) ?? null
      : saleStockProduct(poultryProducts, formData.product)),
    [poultryProducts, formData.product, formData.eggProductId, isEggsProduct],
  )

  /**
   * A closed flock (338) has no birds left, and the database refuses a bird sale
   * against one -- so it is disabled in the picker while the product is birds.
   * Its remaining eggs can still be sold. The flock a sale being edited already
   * belongs to stays pickable so the form can show it.
   */
  const closedFlockBlocksSale = (flock: { flockId: number; closedDate?: string | null }) => {
    if (!isFlockClosed(flock)) return false
    if (editingSale?.flockId === flock.flockId) return false
    const sellsBirds = (p: string | null | undefined) => {
      const name = (p ?? "").toString().trim().toLowerCase()
      return /bird|chick|cockerel/.test(name) && !name.includes("egg") && byproductRole(name) == null
    }
    return sellsBirds(formData.product) || extraEggLines.some((l) => !extraLineIsEggs(l) && sellsBirds(l.product))
  }

  /**
   * Stock available to THIS sale.
   *
   * An egg sale already sits in the egg ledger as a negative row, so editing one
   * has to add its own quantity back or a sale of everything on hand could never
   * be re-saved. Bird stock is derived from the flocks and never carried the
   * sale in the first place, so it is taken as it stands.
   */
  const availableStock = useMemo(() => {
    if (!stockProduct) return null
    // Only when the edit keeps the sale in the class it already came out of.
    const editedIsSameEggStock =
      editingSale != null &&
      isEggsProduct &&
      isEggProduct(editingSale.product) &&
      (editingSale.eggProductId ?? null) === (formData.eggProductId ?? null)
    const addBack = editedIsSameEggStock ? Number(editingSale?.quantity) || 0 : 0
    return (Number(stockProduct.stockOnHand) || 0) + addBack
  }, [stockProduct, editingSale, isEggsProduct, formData.eggProductId])

  const stockShortfall = useMemo(() => {
    if (availableStock == null) return 0
    const wanted = Number(formData.quantity) || 0
    return wanted > availableStock ? wanted - availableStock : 0
  }, [availableStock, formData.quantity])

  const stockUnits = stockUnitLabel(stockProduct)

  // Stock left for each added line, after the lines above it took theirs.
  // Eggs draw on their class; anything else on its stock product (birds ...).
  const extraLineStock = useMemo(() => {
    const firstEggs = isEggsProduct ? Number(formData.quantity) || 0 : 0
    return extraEggLines.map((l, idx) => {
      const above = extraEggLines.slice(0, idx)
      if (extraLineIsEggs(l)) {
        const cls = classFor(eggClasses, l.eggProductId)
        if (!cls) return null
        const used = (isEggsProduct && (formData.eggProductId ?? null) === l.eggProductId ? firstEggs : 0)
          + above.filter((x) => extraLineIsEggs(x) && x.eggProductId === l.eggProductId).reduce((t, x) => t + extraLineEggs(x), 0)
        const available = Math.max(0, Math.trunc(cls.onHand - used))
        return { available, units: "eggs", short: extraLineEggs(l) > available }
      }
      const sp = saleStockProduct(poultryProducts, l.product)
      if (!sp) return null
      const same = (name: string | null | undefined) =>
        !isEggProduct(name) && saleStockProduct(poultryProducts, name)?.poultryProductId === sp.poultryProductId
      const used = (same(formData.product) ? Number(formData.quantity) || 0 : 0)
        + above.filter((x) => !extraLineIsEggs(x) && same(x.product)).reduce((t, x) => t + (Number(x.quantity) || 0), 0)
      const available = Math.max(0, (Number(sp.stockOnHand) || 0) - used)
      return { available, units: stockUnitLabel(sp), short: (Number(l.quantity) || 0) > available }
    })
  }, [extraEggLines, eggClasses, poultryProducts, isEggsProduct, formData.quantity, formData.eggProductId, formData.product])
  const extraLinesAnyShort = extraLineStock.some((x) => x?.short)

  useEffect(() => {
    loadSales()
    loadFlocks()
    loadCustomers()
    loadPoultryProducts()

    // Deep link from Customer Balances -> Open sale.
    if (typeof window !== 'undefined') {
      const sid = Number(new URLSearchParams(window.location.search).get('saleId'))
      if (Number.isFinite(sid) && sid > 0) setFocusSaleId(sid)
    }

    // Check for global search query from header
    if (typeof window !== 'undefined') {
      const globalSearch = sessionStorage.getItem('globalSearchQuery')
      if (globalSearch) {
        setSearchCustomer(globalSearch)
        sessionStorage.removeItem('globalSearchQuery')
      }
      
      // Listen for global search events from header
      const handleGlobalSearch = (e: CustomEvent) => {
        setSearchCustomer(e.detail.query)
      }
      
      window.addEventListener('globalSearch', handleGlobalSearch as EventListener)
      return () => {
        window.removeEventListener('globalSearch', handleGlobalSearch as EventListener)
      }
    }
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") return
    const storedFarmName = localStorage.getItem("farmName")
    const storedFarmAddress = localStorage.getItem("farmAddress")
    const storedFarmPhone = localStorage.getItem("farmPhone")
    const storedFarmEmail = localStorage.getItem("farmEmail")

    setFarmInfo({
      name: storedFarmName || "Farm Name",
      address: storedFarmAddress || "",
      phone: storedFarmPhone || "",
      email: storedFarmEmail || "",
    })
  }, [])
  
  const loadFlocks = async () => {
    const { userId, farmId } = getUserContext()
    if (userId && farmId) {
      const result = await getFlocks(userId, farmId)
      if (result.success && result.data) {
        setFlocks(result.data)
      }
      const b = await getFlockBatches(userId, farmId).catch(() => null)
      if (b?.success && b.data) setBatches(b.data)
    }
  }
  
  // Finished products, for the stock a sale is checked against. A failure here
  // leaves the list empty, which reads as "nothing tracks this product" and lets
  // sales through — the check must never be what stops the day's trading.
  // Reloaded after every save and delete, since each one moves the stock it
  // just checked against.
  const loadPoultryProducts = async () => {
    try {
      const list = await listPoultryProducts()
      setPoultryProducts(Array.isArray(list) ? list : [])
    } catch {
      setPoultryProducts([])
    }
    // 374: which byproducts this company sells. Unreadable = the defaults.
    getPoultryByproductSettings().then(setByproductSettings).catch(() => setByproductSettings(null))
    try {
      // ensure: seed the farm's default egg sizes if it has none, so the egg
      // SIZE dropdown is active by default on New Sale for every poultry farm.
      setEggClasses(await getEggClasses({ ensure: true }))
    } catch {
      setEggClasses([])        // before migration 341: no classes, sales stay Unsorted
    }
  }

  const loadCustomers = async () => {
    const { userId, farmId } = getUserContext()
    if (userId && farmId) {
      const result = await getCustomers(userId, farmId)
      if (result.success && result.data) {
        setCustomers(result.data)
      }
    }
  }

  const loadSales = async () => {
    try {
      setLoading(true)
      // Cash accounts so a sale can be received into one (posts a cash-in when
      // paid). Read with the sales, so balances are current after every save.
      listPoultryCashAccounts().then((a) => setCashAccounts(a.filter((x) => x.isActive))).catch(() => {})
      const { userId, farmId } = getUserContext()
      
      if (!userId || !farmId) {
        toast({
          title: "Session issue",
          description: "We could not confirm your farm or user. Please sign in again.",
          variant: "destructive",
        })
        return
      }
      
      const response = await getSales(userId, farmId, { includeReversed: true })
      if (response.success && response.data) {
        setSales(response.data)
      } else {
        toast({
          title: "Error",
          description: response.message || "Failed to load sales",
          variant: "destructive",
        })
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to load sales",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  const handleCreateSale = async () => {
    if (savingSaleRef.current) return
    savingSaleRef.current = true
    setSavingSale(true)
    try {
      await createSaleNow()
    } finally {
      savingSaleRef.current = false
      setSavingSale(false)
    }
  }

  const createSaleNow = async () => {
    try {
      const { userId, farmId } = getUserContext()
      
      if (!userId || !farmId) {
        toast({
          title: "Session issue",
          description: "We could not confirm your farm or user. Please sign in again.",
          variant: "destructive",
        })
        return
      }
      
      if (!validateSaleForm()) return

      if (!noMoneyNow && !formData.poultryCashAccountId) {
        toast({
          title: "Cash account required",
          description: "Choose which cash account this sale is received into.",
          variant: "destructive",
        })
        return
      }

      const quantity = Number(formData.quantity ?? 0)
      const unitPrice = Number(formData.unitPrice ?? 0)
      const calculatedAmount = firstLineCalculated(quantity, unitPrice)
      const totalAmount = (overrideAmount !== undefined && overrideAmount > 0) ? overrideAmount : calculatedAmount

      if (partPayment) {
        const paidNow = Number(partPaidAmount) || 0
        if (!(formData.customerName ?? "").toString().trim()) {
          toastFormGuide(toast, "A part payment needs a customer, so the rest can be owed by someone.")
          return
        }
        if (paidNow <= 0) {
          toastFormGuide(toast, "Enter the amount the customer paid now.")
          return
        }
        if (paidNow >= restAfterCredit) {
          toastFormGuide(toast, creditUsed > 0
            ? "With the credit, that covers the whole sale. Choose Paid now instead."
            : "That covers the whole sale. Choose Paid now instead.")
          return
        }
      }

      if (useCredit && creditAvailable > 0 && creditUsed <= 0) {
        toastFormGuide(toast, "Enter how much of the customer's credit to use, or untick Use customer credit.")
        return
      }
      if (useCredit && (Number(creditAmount) || 0) > Math.min(creditAvailable, allLinesAmount) + 0.005) {
        toastFormGuide(toast, `Use at most ${formatCurrency(Math.min(creditAvailable, allLinesAmount), currencyCode)} of credit.`)
        return
      }
      // Credit pays some of it: the sale is saved owed, the credit is allocated
      // to it, and "Paid now" pays the rest in cash -- one transaction.
      const restPaidNow = creditUsed > 0 && !partPayment && formData.paid !== false && restAfterCredit > 0
        ? restAfterCredit : 0

      // Several lines (egg sizes and/or other products), or a part payment:
      // one sale number, one payment, all or nothing.
      // 394: a box farm's egg sale goes this way too -- it is the path that
      // keeps the boxes / crates / pieces and prices on the line.
      // 401: and a bird sale priced per kg or carrying its live weight -- the
      // single-sale path has nowhere to keep either.
      if (extraEggLines.length > 0 || partPayment || creditUsed > 0 || (boxesOn && isEggsProduct)
          || (isBirdProduct && hasBirdPricing(birdPricing))) {
        const extraPerKg = (l: ExtraEggLine) => isLiveBirdProduct(l.product) && l.birdPricing?.basis === "PerKg"
        if (extraEggLines.some((l) => !(l.product ?? "eggs").trim() || extraLineQuantity(l) <= 0 || (!extraPerKg(l) && l.unitPrice <= 0))) {
          toastFormGuide(toast, "Every added line needs a product, a quantity and a price, or remove it.")
          return
        }
        const birdProblem = extraEggLines
          .map((l) => (isLiveBirdProduct(l.product) && l.birdPricing ? birdPricingProblem(extraLineQuantity(l), l.birdPricing) : null))
          .find(Boolean)
        if (birdProblem) {
          toastFormGuide(toast, birdProblem)
          return
        }
        if ((extraLinesAnyShort || extraLinesShort(eggClasses, extraEggLines, isEggsProduct ? quantity : 0, isEggsProduct ? formData.eggProductId ?? null : null)) && !overrideStock) {
          toastFormGuide(toast, 'One of the added lines asks for more than is in stock. Lower it, or tick "Sell it anyway".')
          return
        }
        const product = (formData.product ?? "").toString().trim()
        const res = await createSaleGroup({
          farmId,
          userId,
          saleDate: formData.saleDate!,
          customerName: (formData.customerName ?? "").toString() || null,
          paymentMethod: saleMethodToStore,
          poultryCashAccountId: formData.poultryCashAccountId ?? null,
          paid: partPayment || creditUsed > 0 ? false : (formData.paid ?? true),
          amountPaidNow: partPayment
            ? Math.round((Number(partPaidAmount) || 0) * 100) / 100
            : restPaidNow > 0 ? restPaidNow : null,
          customerCreditAmount: creditUsed > 0 ? creditUsed : null,
          saleDescription: formData.saleDescription || null,
          flockId: formData.flockId || null,
          batchId: saleBatchId || null,
          correctsSaleId: correcting?.saleId ?? null,
          requestKey: saleRequestKeyRef.current,
          lines: (() => {
            // 394: on a box farm every egg line carries its boxes / crates /
            // pieces and prices; the server converts them with the company's
            // packaging and refuses a disagreement. Other lines as before.
            const packaged = (b: number, c: number, l: number, perBox: number | null | undefined, perPiece: number | null | undefined) =>
              boxesOn
                ? { boxes: b, crates: c, pieces: l, pricePerBox: b > 0 ? perBox ?? null : null, pricePerPiece: l > 0 ? perPiece ?? null : null, amountOverridden: hasOverride }
                : {}
            const lines = [
              { product, eggProductId: isEggsProduct ? formData.eggProductId ?? null : null, quantity, unitPrice, totalAmount: calculatedAmount,
                ...(isEggsProduct ? packaged(boxes, crates, looseEggs, boxPrice, piecePrice) : {}),
                ...(isBirdProduct ? birdPricingPayload(birdPricing, hasOverride) : {}) },
              ...extraEggLines.map((l) => ({
                product: (l.product ?? product).trim(),
                eggProductId: extraLineIsEggs(l) ? l.eggProductId : null,
                quantity: extraLineQuantity(l),
                unitPrice: extraPerKg(l) ? perBirdPrice(extraLineTotal(l), extraLineQuantity(l)) : l.unitPrice,
                totalAmount: extraLineTotal(l),
                ...(isLiveBirdProduct(l.product) ? birdPricingPayload(l.birdPricing, hasOverride) : {}),
                ...(extraLineIsEggs(l) ? packaged(l.boxes ?? 0, l.crates, l.loose, l.pricePerBox, l.pricePerPiece) : {}),
              })),
            ]
            const totals = scaleLineTotals(lines.map((l) => l.totalAmount), hasOverride ? overrideAmount! : null)
            return lines.map((l, i) => ({ ...l, totalAmount: totals[i] }))
          })(),
        }, { pendingSaleId: editingPending?.pendingSaleId })
        if (!res.success) {
          toast({ title: "Sale not saved", description: res.message || "Failed to create sale", variant: "destructive" })
          return
        }
        if (res.data?.pending) { afterSentForApproval(res.data.message); return }
        const saleCount = res.data?.saleCount ?? 1
        const groupTotal = Number(res.data?.totalAmount ?? 0)
        const cashNow = partPayment ? Number(partPaidAmount) || 0 : restPaidNow
        const partNote = [
          creditUsed > 0 ? ` ${formatCurrency(creditUsed, currencyCode)} paid from customer credit.` : "",
          partPayment ? ` Paid ${formatCurrency(cashNow, currencyCode)}.` : "",
          partPayment || (creditUsed > 0 && formData.paid === false && restAfterCredit > 0)
            ? ` Owed ${formatCurrency(Math.max(0, groupTotal - creditUsed - cashNow), currencyCode)}.` : "",
        ].join("")
        toast(saleCount > 1
          ? { title: `${saleCount} sales created: ${res.data?.saleGroupNo ?? ""}`, description: `One sale per product, as each product is its own sale.${partNote}` }
          : { title: `Sale ${res.data?.saleGroupNo ?? ""} created`, description: `${extraEggLines.length + 1} line${extraEggLines.length ? "s" : ""}, one sale.${partNote}` })
        const firstId = res.data?.saleId ?? res.data?.saleIds?.[0]
        // Credit already used in the form: nothing more to offer afterwards.
        await afterCorrectionSaved(firstId, res.data?.saleGroupNo || (firstId ? `#${firstId}` : ""), groupTotal,
          creditUsed > 0 || (!partPayment && !!(formData.paid ?? true)))
        setIsCreateDialogOpen(false)
        resetForm()
        loadSales()
        loadPoultryProducts()
        return
      }

      const saleData: SaleInput = {
        farmId,
        userId,
        saleId: 0,
        saleDate: formData.saleDate!,
        product: (formData.product ?? "").toString().trim(),
        quantity,
        unitPrice,
        totalAmount,
        paymentMethod: saleMethodToStore ?? "",
        customerName: (formData.customerName ?? "").toString(),
        flockId: formData.flockId ?? 0,
        batchId: saleBatchId || null,
        saleDescription: formData.saleDescription ?? "",
        paid: formData.paid ?? true,
        size: formData.size?.trim() ? formData.size.trim() : null,
        poultryCashAccountId: formData.poultryCashAccountId ?? null,
        // 0 = Unsorted / General
        eggProductId: isEggsProduct ? (formData.eggProductId ?? 0) : 0,
        correctsSaleId: correcting?.saleId ?? null,
      }

      const response = await createSale(saleData, { pendingSaleId: editingPending?.pendingSaleId })
      if (response.success && (response.data as any)?.pending) { afterSentForApproval((response.data as any).message); return }
      if (response.success) {
        // "Paid now" → actually settle the sale, matching the Water flow.
        // The create already posted the cash-in, but the backend leaves
        // AmountPaid at 0, so without this the sale would still read as owed and
        // demand a manual "Record payment". Recording the full payment makes
        // AmountPaid catch up; spPoultrySaleCash_Sync reverses+reposts, so the
        // cash is never double-counted.
        const newSaleId = response.data?.saleId
        // The API already records "paid at point of sale" as a payment; only
        // record one here if that did not happen (an older API), or the second
        // attempt fails with "already fully paid" and shows a false error.
        const alreadyPaid = Number(response.data?.amountPaid ?? 0) >= totalAmount
        if (saleData.paid && totalAmount > 0 && newSaleId && !alreadyPaid) {
          try {
            await recordPoultryPayment({
              saleId: newSaleId,
              amount: totalAmount,
              paymentMethod: saleData.paymentMethod || "Cash",
            })
          } catch (e: any) {
            toast({
              title: "Sale created — payment not recorded",
              description: e?.message ?? "Use the sale's Pay action to record it manually.",
              variant: "destructive",
            })
          }
        }
        toast({
          title: "Success",
          description: correcting ? `Corrected sale saved (replaces #${correcting.saleId}).` : "Sale created successfully",
        })
        await afterCorrectionSaved(newSaleId, newSaleId ? `#${newSaleId}` : "", totalAmount, !!saleData.paid)
        setIsCreateDialogOpen(false)
        resetForm()
        loadSales()
        loadPoultryProducts()
      } else {
        toast({
          title: "Error",
          description: response.message || "Failed to create sale",
          variant: "destructive",
        })
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to create sale",
        variant: "destructive",
      })
    }
  }

  // ------------------------------------------------------------------ 351
  // A posted sale is immutable. Only its note may change; anything else is
  // Reverse Sale, or Correct Sale (reverse, then re-enter it pre-filled).

  const saveSaleNote = async (row: SaleRow, note: string): Promise<boolean> => {
    const { userId, farmId } = getUserContext()
    const { lines: _lines, ...sale } = row
    const res = await updateSale(sale.saleId, {
      ...sale,
      farmId, userId,
      saleDescription: note,
      // Sent exactly as stored: the server refuses any change but the note.
      eggProductId: undefined,
      saleGroupNo: undefined,
    } as SaleInput)
    if (!res.success) {
      toast({ title: "Note not saved", description: res.message || "The sale was not changed.", variant: "destructive" })
      return false
    }
    toast({ title: "Note saved" })
    setViewSale((v) => (v ? { ...v, saleDescription: note } : v))
    loadSales()
    return true
  }

  const openReverse = (row: SaleRow, mode: "reverse" | "correct") => {
    setViewSale(null)
    setReverseTarget({ row, mode })
  }

  // Edit & repost: a reversed sale that was not corrected yet can be entered
  // again, pre-filled and linked to it, at any time after the reversal. The
  // reversed sale itself is never changed -- it is the record of what was
  // undone -- so the repost is a new sale with a new number.
  const canRepost = (row: SaleRow) =>
    row.status === "Reversed" && !row.correctedBySaleId && can("poultry.sales.create")

  const repostReversed = async (row: SaleRow) => {
    const { farmId } = getUserContext()
    let credit = 0
    try {
      const r = await getSaleReversal(row.saleId, farmId)
      if (r.success && r.data) {
        if (r.data.correctionSaleId) {
          toast({ title: "Already reposted", description: `This sale was already corrected by #${r.data.correctionSaleId}.` })
          loadSales()
          return
        }
        credit = Number(r.data.creditCreated) || 0
      }
      // Credit kept at the reversal may have been used or refunded since.
      if (credit > 0 && row.customerId) credit = Math.min(credit, await customerCreditTotal(Number(row.customerId)))
    } catch { /* open the form anyway; the credit offer re-checks after saving */ }
    setViewSale(null)
    openCorrectionForm(row, credit)
  }

  const onSaleReversed = (result: ReverseSaleResult) => {
    const target = reverseTarget
    setReverseTarget(null)
    const credit = result.reversal?.creditCreated ?? 0
    const cashOut = result.reversal?.cashReversed ?? 0
    const label = target?.row.lines ? target.row.saleGroupNo : `#${target?.row.saleId}`
    toast({
      title: `Sale ${label} reversed`,
      description: [
        "Revenue and stock undone.",
        credit > 0 ? `${formatCurrency(credit, currencyCode)} kept as customer credit.` : null,
        cashOut > 0 ? `${formatCurrency(cashOut, currencyCode)} paid back out of cash.` : null,
      ].filter(Boolean).join(" "),
    })
    loadSales()
    loadPoultryProducts()
    if (target?.mode === "correct") openCorrectionForm(target.row, credit)
  }

  // Correct Sale: a NEW sale, pre-filled from the reversed one and linked to it.
  // Nothing transactional is copied -- no payment, cash or stock rows, no number.
  const openCorrectionForm = (row: SaleRow, creditKept: number) => {
    const sale: SaleRow = row
    // A multi-line sale: its first line fills the form, the others the extra lines.
    const first = row.lines?.[0]
    const firstQty = Number(first?.quantity ?? sale.quantity) || 0
    resetForm()
    setSaleBatchId(Number(sale.batchId) || batchOfFlock(sale.flockId))
    setFormData({
      saleDate: sale.saleDate.split('T')[0],
      product: sale.product,
      quantity: firstQty,
      unitPrice: first?.unitPrice ?? sale.unitPrice,
      totalAmount: first?.totalAmount ?? sale.totalAmount,
      paymentMethod: sale.paymentMethod,
      customerName: sale.customerName,
      flockId: sale.flockId,
      saleDescription: sale.saleDescription ?? "",
      // Money kept as credit is applied after saving, so the corrected sale
      // goes in as Pay later -- recording it as paid again would count the
      // same money twice.
      paid: creditKept > 0 ? false : (sale.paid ?? true),
      size: (first ? first.size : sale.size) ?? null,
      poultryCashAccountId: sale.poultryCashAccountId ?? defaultCashAccountId,
      eggProductId: (first ? first.eggProductId : sale.eggProductId) ?? null,
    })
    // 394: the corrected sale keeps the EXACT eggs. A line posted with today's
    // conversion comes back as it was entered; one posted with another box or
    // crate size is rewritten in today's packaging (same eggs) and said so.
    const split = (l: { quantity?: number | null; boxes?: number | null; crates?: number | null; pieces?: number | null; eggsPerCrate?: number | null; cratesPerBox?: number | null } | undefined, q: number) => {
      const sameConversion = l?.crates != null && (l.eggsPerCrate ?? 0) === packaging.eggsPerCrate
        && ((l.boxes ?? 0) === 0 || (boxesOn && l.cratesPerBox === packaging.cratesPerBox))
      if (sameConversion) return { boxes: l!.boxes ?? 0, crates: l!.crates ?? 0, pieces: l!.pieces ?? 0, rewritten: false }
      const n = boxesOn ? toBoxesCratesPieces(q, packaging) : { boxes: 0, crates: Math.floor(q / EGGS_PER_CRATE), pieces: q % EGGS_PER_CRATE }
      return { ...n, rewritten: l?.crates != null }
    }
    let rewritten = false
    setExtraEggLines((row.lines ?? []).slice(1).map((l) => {
      const egg = isEggProduct(l.product)
      const q = Number(l.quantity) || 0
      const sp = split(l, q)
      if (egg && sp.rewritten) rewritten = true
      return {
        key: `fix-${l.saleLineId}`,
        product: l.product,
        eggProductId: egg ? l.eggProductId ?? null : null,
        crates: egg ? sp.crates : 0,
        loose: egg ? sp.pieces : 0,
        boxes: egg ? sp.boxes : 0,
        pricePerBox: egg ? l.pricePerBox ?? null : null,
        pricePerPiece: egg ? l.pricePerPiece ?? null : null,
        quantity: egg ? undefined : q,
        unitPrice: Number(l.unitPrice) || 0,
        birdPricing: birdPricingFromLine(l),
      }
    }))
    const selection = productOptions.includes(sale.product) ? sale.product : "Other"
    setProductSelection(selection)
    setProductOther(selection === "Other" ? sale.product : "")
    const isEgg = isEggProduct(sale.product)
    const firstSplit = split(first, firstQty)
    if (isEgg && firstSplit.rewritten) rewritten = true
    setCrates(isEgg ? firstSplit.crates : 0)
    setLooseEggs(isEgg ? firstSplit.pieces : 0)
    setBoxes(isEgg ? firstSplit.boxes : 0)
    setBoxPrice(isEgg ? first?.pricePerBox ?? null : null)
    setPiecePrice(isEgg ? first?.pricePerPiece ?? null : null)
    setBirdPricing(birdPricingFromLine(first))
    if (rewritten) {
      toast({
        title: "Packaging has changed since this sale",
        description: "The corrected sale keeps exactly the same number of eggs, written in today's boxes and crates. Check the quantities and prices before saving.",
      })
    }
    setCorrecting({ saleId: sale.saleId, label: row.lines ? (row.saleGroupNo ?? `#${sale.saleId}`) : `#${sale.saleId}`, creditKept })
    // The money kept at the reversal pays the corrected sale, from the form.
    if (creditKept > 0) { setUseCredit(true); setCreditAmount(creditKept) }
    setIsCreateDialogOpen(true)
  }

  // 527: open the form on a sale waiting for approval, filled in from the
  // request exactly as it was sent. Saving sends the changes back to it.
  const openPendingForm = (p: PendingSale) => {
    const body = p.payload ?? {}
    const pick = (k: string) => body[k] ?? body[k.charAt(0).toUpperCase() + k.slice(1)]
    const rawLines: any[] = p.kind === "group" ? (pick("lines") ?? []) : []
    const L = (l: any, k: string) => l?.[k] ?? l?.[k.charAt(0).toUpperCase() + k.slice(1)]
    const lines = rawLines.map((l, i) => ({
      saleLineId: -(i + 1),
      lineNo: i + 1,
      product: L(l, "product") ?? "",
      eggProductId: L(l, "eggProductId") ?? null,
      size: null,
      quantity: Number(L(l, "quantity")) || 0,
      unitPrice: Number(L(l, "unitPrice")) || 0,
      totalAmount: Number(L(l, "totalAmount")) || 0,
      boxes: L(l, "boxes") ?? null,
      crates: L(l, "crates") ?? null,
      pieces: L(l, "pieces") ?? null,
      pricePerBox: L(l, "pricePerBox") ?? null,
      pricePerPiece: L(l, "pricePerPiece") ?? null,
      // Entered with today's packaging, so the boxes / crates come back as typed.
      eggsPerCrate: L(l, "crates") != null ? packaging.eggsPerCrate : null,
      cratesPerBox: L(l, "boxes") ? packaging.cratesPerBox : null,
      pricingBasis: L(l, "pricingBasis") ?? null,
      liveWeightKg: L(l, "liveWeightKg") ?? null,
      pricePerKg: L(l, "pricePerKg") ?? null,
    })) as unknown as SaleLine[]
    const first: any = lines[0]
    const row = {
      saleId: 0,
      saleDate: String(pick("saleDate") ?? new Date().toISOString()),
      product: first?.product ?? pick("product") ?? "",
      quantity: first?.quantity ?? Number(pick("quantity")) ?? 0,
      unitPrice: first?.unitPrice ?? Number(pick("unitPrice")) ?? 0,
      totalAmount: first?.totalAmount ?? Number(pick("totalAmount")) ?? 0,
      paymentMethod: pick("paymentMethod") ?? "",
      customerName: pick("customerName") ?? "",
      flockId: pick("flockId") ?? 0,
      batchId: pick("batchId") ?? null,
      saleDescription: pick("saleDescription") ?? "",
      paid: pick("paid") ?? true,
      size: pick("size") ?? null,
      poultryCashAccountId: pick("poultryCashAccountId") ?? null,
      eggProductId: first ? first.eggProductId : pick("eggProductId") ?? null,
      lines: lines.length ? lines : undefined,
    } as unknown as SaleRow
    const correctsSaleId = Number(pick("correctsSaleId")) || 0
    // Reuses the Correct Sale fill, then puts back what only a request carries.
    openCorrectionForm(row, 0)
    setCorrecting(correctsSaleId ? { saleId: correctsSaleId, label: `#${correctsSaleId}`, creditKept: 0 } : null)
    const credit = Number(pick("customerCreditAmount")) || 0
    const paidNow = Number(pick("amountPaidNow")) || 0
    if (credit > 0) {
      setUseCredit(true); setCreditAmount(credit)
      setFormData((f) => ({ ...f, paid: paidNow > 0 }))
    } else if (p.kind === "group" && pick("paid") === false && paidNow > 0) {
      setPartPayment(true); setPartPaidAmount(paidNow)
    }
    // A total typed over the calculated one comes back as the override.
    if (lines.length) {
      const typed = lines.reduce((a, l: any) => a + (Number(l.totalAmount) || 0), 0)
      const natural = lines.reduce((a, l: any) => a + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0)
      if (Math.abs(typed - natural) > Math.max(0.5, natural * 0.01)) setOverrideAmount(Math.round(typed * 100) / 100)
    }
    const key = pick("requestKey")
    if (key) saleRequestKeyRef.current = String(key)
    setEditingPending(p)
    setIsCreateDialogOpen(true)
  }

  // After a corrected sale is saved on credit: offer the customer's credit.
  const afterCorrectionSaved = async (newSaleId: number | undefined, label: string, total: number, paidNow: boolean) => {
    const fix = correcting
    setCorrecting(null)
    if (!fix || !newSaleId || paidNow) return
    const customer = customers.find((c: any) =>
      (c.name ?? c.customerName ?? "").trim().toLowerCase() === (formData.customerName ?? "").toString().trim().toLowerCase())
    const customerId = customer?.customerId ?? customer?.id
    if (!customerId) return
    try {
      const credit = await customerCreditTotal(Number(customerId))
      if (credit > 0) {
        setApplyCredit({
          customerId: Number(customerId),
          customerName: (formData.customerName ?? "").toString(),
          saleId: newSaleId,
          saleLabel: label,
          outstanding: total,
        })
      }
    } catch { /* the credit can still be applied from Customer Balances */ }
  }

  // Default new sales to the "Main Cash Account" (falls back to the first active
  // account) so every sale posts cash automatically.
  const defaultCashAccountId = useMemo(() => {
    const main = cashAccounts.find((a) => a.accountName.trim().toLowerCase() === "main cash account")
    return (main ?? cashAccounts[0])?.poultryCashAccountId ?? null
  }, [cashAccounts])

  // When the add dialog is open (or accounts finish loading while it's open),
  // preselect the default cash account if none is chosen yet.
  useEffect(() => {
    if (isCreateDialogOpen && defaultCashAccountId != null) {
      setFormData((prev) => (prev.poultryCashAccountId ? prev : { ...prev, poultryCashAccountId: defaultCashAccountId }))
    }
  }, [isCreateDialogOpen, defaultCashAccountId])

  const resetForm = () => {
    saleRequestKeyRef.current = crypto.randomUUID()
    setSaleBatchId(0)
    setFormData({
      saleDate: new Date().toISOString().split('T')[0],
      product: "Fresh Eggs",
      quantity: 0,
      unitPrice: 0,
      totalAmount: 0,
      paymentMethod: "",
      customerName: "",
      flockId: 0,
      saleDescription: "",
      paid: true,
      size: null,
      poultryCashAccountId: defaultCashAccountId,
      eggProductId: null,
    })
    setExtraEggLines([])
    setEditingLines([])
    setBoxes(0)
    setBoxPrice(null)
    setBirdPricing({ ...EMPTY_BIRD_PRICING })
    setAckWithdrawal(false)
    setPiecePrice(null)
    setProductSelection(undefined)
    setProductOther("")
    setShowNewCustomerInput(false)
    setOtherCustomerName("")
    setOverrideAmount(undefined)
    setOverrideStock(false)
    setPartPayment(false)
    setPartPaidAmount(undefined)
    setUseCredit(false)
    setCreditAmount(undefined)
    setCrates(0)
    setLooseEggs(0)
  }
  
  const handleCreateNewCustomer = async (customerName: string) => {
    const { userId, farmId } = getUserContext()
    if (!userId || !farmId) return
    
    try {
      const newCustomer = {
        farmId,
        userId,
        name: customerName,
        contactEmail: "",
        contactPhone: "",
        address: "",
        city: "",
      }
      
      const result = await createCustomer(newCustomer)
      if (result.success) {
        toast({
          title: "Success",
          description: "Customer created successfully",
        })
        loadCustomers()
        setShowNewCustomerInput(false)
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to create customer",
        variant: "destructive",
      })
    }
  }

  // ---------------------------------------------------- New sale Items table
  // Line 1 is the form itself; added lines live in extraEggLines.
  const setFirstLineProduct = (value: string) => {
    const egg = isEggProduct(value)
    setProductSelection(undefined)
    setProductOther(SALE_PRODUCT_OPTIONS.includes(value) ? "" : value)
    setFormData(prev => {
      const wasEgg = isEggProduct(prev.product)
      return {
        ...prev,
        product: value,
        eggProductId: egg ? prev.eggProductId : null,
        // The quantity is eggs on an egg line and units otherwise, so it does
        // not carry across a switch between the two.
        quantity: egg ? eggsOf(boxes, crates, looseEggs) : wasEgg ? 0 : prev.quantity,
        // 374: a byproduct starts at the price set on its product.
        unitPrice: byproductPrice(value) ?? prev.unitPrice,
      }
    })
    if (!egg) {
      setCrates(0)
      setLooseEggs(0)
      setBoxes(0)
    }
  }

  /** The Broken Eggs / Dead Birds price set under Products, if any. */
  const byproductPrice = (product: string): number | null => {
    const role = byproductRole(product)
    const p = role ? poultryProducts.find((x) => byproductRole(x.name) === role) : null
    return p && Number(p.unitPrice) > 0 ? Number(p.unitPrice) : null
  }

  const updateSaleLine = (key: string, patch: Partial<ExtraEggLine>) =>
    setExtraEggLines(prev => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const addSaleLine = () => {
    // A second egg line most often sells another size: offer the next one.
    const used = new Set([formData.eggProductId ?? null, ...extraEggLines.map((l) => l.eggProductId)])
    const cls = eggClasses.find((c) => c.classKind === "Size" && c.isActive && !used.has(c.poultryProductId))?.poultryProductId ?? null
    setExtraEggLines(prev => [...prev, {
      key: `${Date.now()}-${prev.length}`,
      product: "Fresh Eggs",
      eggProductId: cls,
      crates: 0,
      loose: 0,
      unitPrice: classPrice(cls) ?? 0,
      boxes: 0,
      pricePerBox: classFor(eggClasses, cls)?.pricePerBox ?? null,
      pricePerPiece: classFor(eggClasses, cls)?.pricePerPiece ?? null,
    }])
  }

  // Removing line 1 moves the next line up into the form.
  const removeFirstSaleLine = () => {
    const [next, ...rest] = extraEggLines
    if (!next) return
    const product = next.product ?? "Fresh Eggs"
    const egg = isEggProduct(product)
    setProductSelection(undefined)
    setProductOther(SALE_PRODUCT_OPTIONS.includes(product) ? "" : product)
    setCrates(egg ? next.crates : 0)
    setLooseEggs(egg ? next.loose : 0)
    setBoxes(egg ? next.boxes ?? 0 : 0)
    setBoxPrice(egg ? next.pricePerBox ?? null : null)
    setPiecePrice(egg ? next.pricePerPiece ?? null : null)
    setBirdPricing(next.birdPricing ?? { ...EMPTY_BIRD_PRICING })
    setFormData(prev => ({
      ...prev,
      product,
      eggProductId: egg ? next.eggProductId : null,
      quantity: extraLineQuantity(next),
      unitPrice: next.unitPrice,
      size: null,
    }))
    setExtraEggLines(rest)
  }

  const clearFilters = () => {
    setStatusFilter("Active")
    setSearchCustomer("")
    setDateFrom("")
    setDateTo("")
    setDraftDateFrom("")
    setDraftDateTo("")
  }

  const syncDraftFromCommitted = () => {
    setDraftDateFrom(dateFrom)
    setDraftDateTo(dateTo)
  }

  const applyMobileFilters = () => {
    setDateFrom(draftDateFrom)
    setDateTo(draftDateTo)
    setCurrentPage(1)
    setFiltersOpen(false)
    toast({ title: "Filters applied", description: "Sales list updated." })
  }

  const validateSaleForm = () => {
    const product = (formData.product ?? "").toString().trim()
    const quantity = Number(formData.quantity ?? 0)
    const unitPrice = Number(formData.unitPrice ?? 0)
    const paymentMethod = (formData.paymentMethod ?? "").toString().trim()
    const customerName = (formData.customerName ?? "").toString().trim()

    let message = ""

    if (!formData.saleDate) message = "Pick the date this sale happened."
    else if (!product) message = "Choose what was sold (eggs, chicken, manure, or other)."
    else if (!customerName) message = "Enter or select who bought from you."
    // 439: a bird sale must come out of a flock -- with "All flocks" the birds
    // left the stock but no flock, so Stock Movements fell below birds alive.
    else if (birdSaleNeedsFlock && !formData.flockId) message = "Choose the flock the birds came from."
    else if (!Number.isFinite(quantity) || quantity <= 0) message = "Enter how many units were sold — use a number greater than zero."
    else if (isBirdProduct && birdPricingProblem(quantity, birdPricing)) message = birdPricingProblem(quantity, birdPricing)!
    else if (!Number.isFinite(unitPrice) || unitPrice <= 0) message = "Enter the price per unit — it must be greater than zero."
    else if (shownWithdrawals.length > 0 && !ackWithdrawal) message = "These birds may still be inside a meat withdrawal period. Check them, then tick the box to record the sale anyway."
    else if (shownEggWithdrawals.length > 0 && !ackEggWithdrawal) message = "Eggs from these flocks may still be inside an egg withdrawal period. Check them, then tick the box to record the sale anyway."
    else if (!paymentMethod && !noMoneyNow) message = "Select how the customer paid (cash, mobile money, bank, etc.)."
    // Selling more than the farm has is refused, not warned about — but the
    // override on the form lifts it, because a real sale that the records have
    // not caught up with still has to be recordable.
    else if (stockShortfall > 0 && !overrideStock) {
      message =
        `Only ${(availableStock ?? 0).toLocaleString()} ${stockUnits} in stock — this sale is ` +
        `${stockShortfall.toLocaleString()} more. Lower the quantity, or tick "Sell it anyway" to record it regardless.`
    }

    if (message) {
      toastFormGuide(toast, message)
      return false
    }

    return true
  }

  const getFlockLabel = (flockId?: number | null) => {
    if (flockId === 0 || flockId === null || typeof flockId === "undefined") return "All flocks"
    const match = flocks.find((flock) => flock.flockId === flockId)
    return match ? `${match.name}` : `#${flockId}`
  }

  // Amount still owed on a sale (falls back to paid/unpaid when amountPaid is
  // absent, e.g. an older backend).
  const salePaid = (s: Sale) => {
    const total = Number(s.totalAmount) || 0
    return s.amountPaid != null ? Number(s.amountPaid) : (s.paid === false ? 0 : total)
  }

  const saleOwed = (s: Sale) => Math.max(0, (Number(s.totalAmount) || 0) - salePaid(s))

  const openPaymentDialog = (sale: SaleRow) => {
    const owed = saleOwed(sale)
    setPayDialog({ open: true, sale })
    setPayAmount(owed > 0 ? owed.toFixed(2) : "")
    setPayMethod("Cash")
    setPayNote("")
  }

  const recordPayment = async () => {
    const sale = payDialog.sale
    if (!sale) return
    const amount = parseFloat(payAmount)
    if (!amount || amount <= 0) { toast({ title: "Enter a valid amount", variant: "destructive" }); return }
    setPaySaving(true)
    try {
      // 358: a multi-line sale is ONE sale -- one payment, one allocation.
      await recordPoultryPayment({ saleId: sale.saleId, amount, paymentMethod: payMethod || null, note: payNote || null })
      toast({ title: "Payment recorded", description: `${amount.toFixed(2)} received for sale ${sale.lines ? sale.saleGroupNo : `#${sale.saleId}`}.` })
      setPayDialog({ open: false, sale: null })
      loadSales()
    } catch (e: any) {
      toast({ title: "Payment failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setPaySaving(false) }
  }

  /** The first line's calculated amount (before any total override). */
  const firstLineCalculated = (quantity: number, unitPrice: number) =>
    // 401: birds priced per kg are the weight times the price per kg.
    isBirdProduct && birdPricing.basis === "PerKg" ? birdLineAmount(quantity, unitPrice, birdPricing) :
    // 394: a box farm prices boxes, crates and pieces each at their own price.
    isEggsProduct && boxesOn
      ? packagedLineAmount({ boxes, crates, pieces: looseEggs }, { pricePerCrate: unitPrice, pricePerBox: boxPrice, pricePerPiece: piecePrice }, packaging)
      : saleLineTotal(quantity, unitPrice, isEggsProduct)

  const calculateTotal = () => {
    const unitPrice = Number(formData.unitPrice) || 0
    const total = firstLineCalculated(Number(formData.quantity) || 0, unitPrice)
    // 401: per kg, the per-bird price follows from the amount -- it is what
    // the sale stores, so the quantity x price readers still agree.
    const perKg = isBirdProduct && birdPricing.basis === "PerKg"
    setFormData(prev => ({ ...prev, totalAmount: total, ...(perKg ? { unitPrice: perBirdPrice(total, Number(prev.quantity) || 0) } : {}) }))
  }

  useEffect(() => {
    calculateTotal()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.quantity, formData.unitPrice, isEggsProduct, boxes, crates, looseEggs, boxPrice, piecePrice, boxesOn, packaging.version, isBirdProduct, birdPricing])

  const openInvoiceDialog = (sale: SaleRow) => {
    setSelectedSale(sale)
    setIsInvoiceDialogOpen(true)
  }

  const closeInvoiceDialog = (open: boolean) => {
    setIsInvoiceDialogOpen(open)
    if (!open) {
      setSelectedSale(null)
    }
  }

  const buildSalesPdfOpts = (): PdfExportOptions => {
    const periodLabel = dateFrom || dateTo
      ? `Period: ${dateFrom || "—"} to ${dateTo || "—"}`
      : "Period: All time"
    return {
      title: "Sales Report",
      filename: "sales",
      farmName: farmInfo.name,
      columns: [
        { header: "Sale ID" },
        { header: "Date" },
        { header: "Customer" },
        { header: "Product" },
        { header: "Qty", align: "right" },
        { header: "Unit price", align: "right" },
        { header: "Total", align: "right" },
        { header: "Paid", align: "right" },
        { header: "Balance", align: "right" },
        { header: "Method" },
        { header: "Status" },
        { header: "Flock" },
      ],
      rows: filteredSales.map((s) => [
        `#${s.saleId}`,
        formatDateShort(s.saleDate),
        s.customerName ?? "",
        s.product ?? "",
        s.quantity ?? 0,
        formatCurrency(s.unitPrice ?? 0, currencyCode),
        formatCurrency(s.totalAmount ?? 0, currencyCode),
        formatCurrency(salePaid(s), currencyCode),
        formatCurrency(saleOwed(s), currencyCode),
        s.paymentMethod ?? "",
        paymentStatusOf(s),
        getFlockLabel(s.flockId),
      ]),
      totalsRow: [
        "",
        "",
        "",
        "TOTALS",
        totalQuantity.toLocaleString(),
        "",
        formatCurrency(totalSales, currencyCode),
        formatCurrency(filteredSales.reduce((sum, s) => sum + salePaid(s), 0), currencyCode),
        formatCurrency(filteredSales.reduce((sum, s) => sum + saleOwed(s), 0), currencyCode),
        "",
        "",
        "",
      ],
      summaryLines: [
        periodLabel,
        `Total sales: ${formatCurrency(totalSales, currencyCode)}  |  Total quantity: ${totalQuantity.toLocaleString()}  |  Transactions: ${filteredSales.length}`,
      ],
      headFillColor: [22, 163, 74],
    }
  }

  const handleExportSalesPdf = async () => {
    if (filteredSales.length === 0) {
      toast({ title: "Nothing to export", description: "No sales match the current filters.", variant: "destructive" })
      return
    }
    try {
      await exportTableToPdf(buildSalesPdfOpts())
    } catch (err) {
      toast({ title: "PDF export failed", description: "Could not generate PDF. Please try again.", variant: "destructive" })
    }
  }

  const [emailingReport, setEmailingReport] = useState(false)
  const handleEmailSalesReport = async () => {
    if (filteredSales.length === 0) {
      toast({ title: "Nothing to email", description: "No sales match the current filters.", variant: "destructive" })
      return
    }
    setEmailingReport(true)
    try {
      const res = await emailTableAsPdf(buildSalesPdfOpts())
      if (res.success) toast({ title: "Report emailed", description: `Sent to ${res.recipient}.` })
      else toast({ title: "Email failed", description: res.message || "Could not send report.", variant: "destructive" })
    } finally {
      setEmailingReport(false)
    }
  }

  const handlePrintInvoice = () => {
    if (!selectedSale || typeof window === "undefined") return
    const invoiceContent = invoicePrintRef.current?.innerHTML

    if (!invoiceContent) {
      toast({
        title: "Print error",
        description: "Unable to prepare invoice for printing.",
        variant: "destructive",
      })
      return
    }

    const printWindow = window.open("", "_blank", "width=900,height=650")
    if (!printWindow) {
      toast({
        title: "Popup blocked",
        description: "Please allow pop-ups to print the invoice.",
        variant: "destructive",
      })
      return
    }

    printWindow.document.write(`
      <html>
        <head>
          <title>Invoice ${(selectedSale.lines && selectedSale.saleGroupNo) || saleInvoiceNumber(selectedSale.saleId)}</title>
          <style>${SALE_INVOICE_PRINT_STYLES}</style>
        </head>
        <body>
          ${invoiceContent}
        </body>
      </html>
    `)
    printWindow.document.close()
    void printWhenReady(printWindow, { close: true })
  }

  const handleLogout = () => {
    localStorage.removeItem("auth_token")
    localStorage.removeItem("refresh_token")
    localStorage.removeItem("username")
    localStorage.removeItem("userId")
    localStorage.removeItem("farmId")
    localStorage.removeItem("farmName")
    localStorage.removeItem("isStaff")
    localStorage.removeItem("isSubscriber")
    router.push("/login")
  }

  const groupedSales = useMemo(() => toSaleRows(sales), [sales])

  // Approved tab: the sales that came through approval.
  const approvedSaleIds = useMemo(
    () => new Set(pendingRows.filter((r) => r.status === "Approved" && r.postedSaleId).map((r) => r.postedSaleId as number)),
    [pendingRows])

  const filteredSales = useMemo(() => {
    const query = searchCustomer.trim().toLowerCase()
    // Waiting / Rejected / Withdrawn are not sales: those tabs list no sales.
    if (approvalTab === "Waiting" || approvalTab === "Rejected" || approvalTab === "Withdrawn") return []
    return groupedSales.filter((sale) => {
      if (approvalTab === "Approved" && !approvedSaleIds.has(sale.saleId)) return false
      // Deep link from Customer Balances -> Open sale. Narrowing to the single
      // sale is the point of the link, so it wins over the other filters (the
      // banner below offers the way back out).
      if (focusSaleId !== null) return sale.saleId === focusSaleId
      if (query) {
        const matchesCustomer = sale.customerName?.toLowerCase().includes(query)
        const matchesProduct = sale.product?.toLowerCase().includes(query)
        if (!matchesCustomer && !matchesProduct) return false
      }
      if (dateFrom && toLocalDateKey(sale.saleDate) < dateFrom) return false
      if (dateTo && toLocalDateKey(sale.saleDate) > dateTo) return false
      if (!matchesStatusFilter(sale, paymentStatusOf(sale), statusFilter)) return false
      return true
    })
  }, [groupedSales, searchCustomer, dateFrom, dateTo, focusSaleId, statusFilter, approvalTab, approvedSaleIds])

  const sortedSales = useMemo(() => sortData(filteredSales, sortKey, sortDir, (item: any, key: string) => {
    switch (key) {
      case "saleDate": return new Date(item.saleDate)
      case "quantity": return Number(item.quantity) || 0
      case "unitPrice": return Number(item.unitPrice) || 0
      case "totalAmount": return Number(item.totalAmount) || 0
      case "amountPaid": return salePaid(item as Sale)
      case "balance": return saleOwed(item as Sale)
      case "paymentStatus": return paymentStatusOf(item as Sale)
      default: return (item as any)[key]
    }
  }), [filteredSales, sortKey, sortDir])
  // Pagination logic
  const totalPages = Math.max(1, Math.ceil(sortedSales.length / itemsPerPage))
  const safePage = Math.min(currentPage, totalPages)
  const startIndex = (safePage - 1) * itemsPerPage
  const endIndex = startIndex + itemsPerPage
  const paginatedSales = useMemo(
    () => sortedSales.slice(startIndex, endIndex),
    [sortedSales, startIndex, endIndex]
  )

  // 527: sales sent for approval, filtered like the sales. They sit above the
  // sales on the first page and are never part of the totals or the export.
  const visiblePending = useMemo(() => {
    if (focusSaleId !== null || approvalTab === "Approved") return []
    // On "All" they ride along with the sales, so a payment-status filter hides them.
    if (approvalTab === "All" && statusFilter !== "All" && statusFilter !== "Active") return []
    const query = searchCustomer.trim().toLowerCase()
    return pendingRows.filter((r) => {
      const waiting = r.status === "Waiting" || r.status === "Approving"
      if (approvalTab === "All" && !(waiting || r.status === "Rejected")) return false
      if (approvalTab === "Waiting" && !waiting) return false
      if (approvalTab === "Rejected" && r.status !== "Rejected") return false
      if (approvalTab === "Withdrawn" && r.status !== "Withdrawn") return false
      if (query && !(r.customerName ?? "").toLowerCase().includes(query) && !(r.summary ?? "").toLowerCase().includes(query)) return false
      const d = r.saleDate ? toLocalDateKey(r.saleDate) : null
      if (d && dateFrom && d < dateFrom) return false
      if (d && dateTo && d > dateTo) return false
      return true
    })
  }, [pendingRows, focusSaleId, statusFilter, searchCustomer, dateFrom, dateTo, approvalTab])
  useEffect(() => { setCurrentPage(1) }, [approvalTab])
  const approvalCounts = useMemo(() => ({
    Waiting: pendingRows.filter((r) => r.status === "Waiting" || r.status === "Approving").length,
    Rejected: pendingRows.filter((r) => r.status === "Rejected").length,
  }), [pendingRows])
  const showApprovalTabs = !!(approvalInfo?.active || approvalInfo?.isOwner || pendingRows.length > 0)

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1)
  }, [searchCustomer, dateFrom, dateTo])

  const handlePageChange = (page: number) => setCurrentPage(page)
  const handlePreviousPage = () => { if (safePage > 1) setCurrentPage(safePage - 1) }
  const handleNextPage = () => { if (safePage < totalPages) setCurrentPage(safePage + 1) }

  const getPageNumbers = () => {
    const pages: (number | string)[] = []
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i)
    } else {
      if (safePage <= 3) {
        for (let i = 1; i <= 4; i++) pages.push(i)
        pages.push("ellipsis")
        pages.push(totalPages)
      } else if (safePage >= totalPages - 2) {
        pages.push(1)
        pages.push("ellipsis")
        for (let i = totalPages - 3; i <= totalPages; i++) pages.push(i)
      } else {
        pages.push(1)
        pages.push("ellipsis")
        for (let i = safePage - 1; i <= safePage + 1; i++) pages.push(i)
        pages.push("ellipsis")
        pages.push(totalPages)
      }
    }
    return pages
  }
  // A reversed sale is not a sale: it is listed (Reversed / All filters) but never totalled.
  const totalSales = useMemo(() => filteredSales.filter((s) => s.status !== "Reversed").reduce((sum, sale) => sum + (sale.totalAmount || 0), 0), [filteredSales])
  const totalQuantity = useMemo(() => filteredSales.filter((s) => s.status !== "Reversed").reduce((sum, sale) => sum + (sale.quantity || 0), 0), [filteredSales])
  const selectedFlockId = formData.flockId ?? null
  const selectedFlockIdString = selectedFlockId !== null ? selectedFlockId.toString() : ""
  /** The batch a flock came from (flock.batchid), or 0. */
  const batchOfFlock = (flockId: number | null | undefined) =>
    Number(flocks.find((f) => f.flockId === flockId)?.batchId) || 0

  // Broiler birds are sold as Chicken. Picking a broiler flock or batch on a NEW
  // sale switches the product -- only away from eggs or a blank product (see
  // shouldSwitchToChicken); an edited sale keeps what it was saved as.
  const chickenForBroiler = (broiler: boolean) => {
    if (!broiler || editingSale) return
    if (!shouldSwitchToChicken(formData.product)) return
    setFirstLineProduct(BROILER_SALE_PRODUCT)
  }
  // A chosen batch narrows the flocks to its own; the flock already on the
  // form stays listed so an edit can still show it.
  const shownFlocks = saleBatchId
    ? flocks.filter((f) => Number(f.batchId) === saleBatchId || f.flockId === selectedFlockId)
    : flocks

  useEffect(() => {
    setCurrentPage(1)
  }, [searchCustomer, dateFrom, dateTo])

  return (
    <div className="flex h-screen bg-slate-50">
      {/* Sidebar */}
      <DashboardSidebar onLogout={handleLogout} />
      
      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <DashboardHeader />
        
        {/* Main Content Area */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 pb-16 lg:pb-4 min-w-0">
          <div className="space-y-6">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 bg-green-100 rounded-lg flex items-center justify-center">
                  <ShoppingCart className="w-5 h-5 text-green-600" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">Sales</h1>
                  <p className="text-sm text-slate-600">Manage your farm sales and transactions</p>
                </div>
              </div>
              <Dialog
                open={isCreateDialogOpen}
                onOpenChange={(open) => {
                  setIsCreateDialogOpen(open)
                  resetForm()
                  // Closing a Correct Sale form without saving leaves the original
                  // reversed; it can be re-entered with Add Sale.
                  if (!open) { setCorrecting(null); setEditingPending(null) }
                }}
              >
                <DialogTrigger asChild>
                  <Button className="gap-2 w-full sm:w-auto h-11 sm:h-10 bg-blue-600 hover:bg-blue-700 shrink-0">
                    <Plus className="w-4 h-4" />
                    Add Sale
                  </Button>
                </DialogTrigger>
          <DialogContent className="w-[95vw] sm:max-w-6xl max-h-[92vh] gap-4 p-4 pb-0 sm:p-6 sm:pb-0">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white">
                  <ShoppingCart className="h-5 w-5" />
                </span>
                {editingPending
                  ? `Waiting sale #${editingPending.pendingSaleId}`
                  : correcting ? `Corrected sale (replaces ${correcting.label})` : "New sale"}
              </DialogTitle>
              <DialogDescription>
                {editingPending
                  ? "Not posted yet. Change what is wrong and save: it stays waiting for approval until someone approves it."
                  : correcting
                  ? "Filled in from the reversed sale. Fix what was wrong and save: this becomes a new sale linked to it."
                  : "Add a line for each product or egg size sold. Several lines are saved as one sale."}
              </DialogDescription>
              {!editingPending && approvalInfo?.mySalesWait && (
                <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">
                  Your sales need approval. This sale will wait until someone who can approve sales approves it; nothing is posted until then.
                </p>
              )}
              {correcting && correcting.creditKept > 0 && (
                <p className="rounded-md bg-blue-50 p-2 text-sm text-blue-800">
                  {formatCurrency(correcting.creditKept, currencyCode)} from the reversed sale is held as customer credit.
                  Save this as Pay later and you will be offered to apply it -- no new money is recorded.
                </p>
              )}
            </DialogHeader>
            {/* The dialog is the only scroll area. A second, inner one let the
                browser scroll both when a field took focus, sliding the whole
                form up and leaving a blank gap under the buttons. */}
            <div className="min-w-0 space-y-4">
              {/* Who bought, when, and from which flock. */}
              <div className="overflow-hidden rounded-xl border border-blue-200">
                <div className="bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Customer &amp; Date</div>
              <div className="grid grid-cols-1 gap-3 bg-blue-50/40 p-4 sm:grid-cols-2 lg:grid-cols-[3fr_2fr_2.5fr_2.5fr]">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="customerName">Customer *</Label>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-slate-400 cursor-help" />
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-[260px]">
                        <p>If you cannot find the customer, please go to the customer page and create the Customer first</p>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <Select
                    value={showNewCustomerInput ? "__OTHER__" : formData.customerName || undefined}
                    onValueChange={(value) => {
                      if (value === "__OTHER__") {
                        setShowNewCustomerInput(true)
                        setOtherCustomerName("")
                        setFormData(prev => ({ ...prev, customerName: "" }))
                      } else {
                        setShowNewCustomerInput(false)
                        setOtherCustomerName("")
                        setFormData(prev => ({ ...prev, customerName: value }))
                      }
                    }}
                  >
                    <SelectTrigger id="customerName" className="w-full">
                      <SelectValue placeholder="Select a customer" />
                    </SelectTrigger>
                    <SelectContent>
                      {customers.map((customer) => (
                        <SelectItem key={customer.customerId || customer.name} value={customer.name}>
                          {customer.name}
                        </SelectItem>
                      ))}
                      <SelectItem value="__OTHER__">Other Customer</SelectItem>
                    </SelectContent>
                  </Select>
                  {showNewCustomerInput && (
                    <Input
                      placeholder="Enter other customer name"
                      value={otherCustomerName}
                      onChange={(e) => {
                        setOtherCustomerName(e.target.value)
                        setFormData(prev => ({ ...prev, customerName: e.target.value }))
                      }}
                    />
                  )}
                  {saleCustomerId && creditAvailable > 0 && (
                    <p className="text-xs font-medium text-emerald-700">
                      Available customer credit: {formatCurrency(creditAvailable, currencyCode)}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="saleDate">Sale date *</Label>
                  <Input
                    id="saleDate"
                    type="date"
                    value={formData.saleDate}
                    onChange={(e) => setFormData(prev => ({ ...prev, saleDate: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="batchId">Batch</Label>
                  <Select
                    value={String(saleBatchId)}
                    onValueChange={(value) => {
                      const b = Number(value) || 0
                      setSaleBatchId(b)
                      // A flock from another batch no longer fits: back to All flocks.
                      if (b && formData.flockId && batchOfFlock(formData.flockId) !== b) {
                        setFormData(prev => ({ ...prev, flockId: 0 }))
                      }
                      chickenForBroiler(isBroilerBatch(b, flocks, batches.find((x) => x.batchId === b)?.breed))
                    }}
                  >
                    <SelectTrigger id="batchId">
                      <SelectValue placeholder="All batches" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">All batches</SelectItem>
                      {batches.map((b) => (
                        <SelectItem key={b.batchId} value={String(b.batchId)}>
                          {b.batchName || b.batchCode || `Batch #${b.batchId}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="flockId">Flock{birdSaleNeedsFlock && <span className="text-red-500"> *</span>}</Label>
                  <Select
                    value={birdSaleNeedsFlock && !selectedFlockId ? "" : selectedFlockIdString}
                    onValueChange={(value) => {
                      const f = value ? Number(value) : 0
                      setFormData(prev => ({ ...prev, flockId: f }))
                      // Picking a flock picks its batch too.
                      const b = batchOfFlock(f)
                      if (f && b) setSaleBatchId(b)
                      chickenForBroiler(!!f && isBroilerFlock(flocks.find((x) => x.flockId === f)))
                    }}
                  >
                    <SelectTrigger id="flockId">
                      <SelectValue placeholder={birdSaleNeedsFlock ? "Choose the flock" : "All flocks"} />
                    </SelectTrigger>
                    <SelectContent>
                      {!birdSaleNeedsFlock && <SelectItem value="0">All flocks</SelectItem>}
                      {shownFlocks.map((flock) => (
                        <SelectItem
                          key={flock.flockId}
                          value={flock.flockId.toString()}
                          disabled={closedFlockBlocksSale(flock)}
                        >
                          {flock.name} ({flock.quantity} birds){isFlockClosed(flock) ? " · Closed" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              </div>

              {/* Items: one line per product / egg size, like the Water sale. */}
              <div className="overflow-hidden rounded-xl border border-amber-200">
                <div className="flex items-center justify-between gap-2 bg-amber-500 px-4 py-1.5 text-white">
                  <span className="text-sm font-semibold">
                    Items <span className="ml-1 rounded-full bg-white/25 px-2 py-0.5 text-xs">{extraEggLines.length + 1}</span>
                  </span>
                  <Button type="button" size="sm" onClick={addSaleLine}
                    className="h-8 bg-white text-amber-700 shadow-sm hover:bg-amber-50">
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add line
                  </Button>
                </div>
                <div className="space-y-3 bg-amber-50/40 p-3 sm:p-4">
                <div className="space-y-2">
                  {shownWithdrawals.length > 0 && (
                    // 401: meat withdrawal. The farm's own figures, a warning only.
                    <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="min-w-0 space-y-1.5">
                          <p className="font-semibold">
                            {formData.flockId ? "This flock is" : "Some flocks are"} still inside a meat withdrawal period
                          </p>
                          <ul className="list-disc space-y-0.5 pl-4 text-xs">
                            {shownWithdrawals.map((w) => (
                              <li key={`${w.flockId}-${w.itemName}`}>
                                <b>{w.flockName}</b>: {w.itemName}, last given {new Date(`${w.lastDoseDate.slice(0, 10)}T00:00:00`).toLocaleDateString()},
                                meat withdrawal until {new Date(`${w.withdrawalUntil.slice(0, 10)}T00:00:00`).toLocaleDateString()}
                              </li>
                            ))}
                          </ul>
                          <label className="flex items-center gap-2 text-xs font-medium">
                            <Checkbox checked={ackWithdrawal} onCheckedChange={(v) => setAckWithdrawal(v === true)} />
                            I have checked these birds can be sold. Record the sale anyway.
                          </label>
                        </div>
                      </div>
                    </div>
                  )}
                  {shownEggWithdrawals.length > 0 && (
                    // 539: egg withdrawal. Recorded figures only, a warning only.
                    <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="min-w-0 space-y-1.5">
                          <p className="font-semibold">
                            {formData.flockId ? "This flock is" : "Some flocks are"} still inside an egg withdrawal period
                          </p>
                          <ul className="list-disc space-y-0.5 pl-4 text-xs">
                            {shownEggWithdrawals.map((w) => (
                              <li key={`${w.flockid}-${w.itemname}`}>
                                <b>{w.flockname}</b>: {w.itemname}, last given {new Date(`${w.lastdosedate.slice(0, 10)}T00:00:00`).toLocaleDateString()},
                                eggs withheld until {new Date(`${w.withdrawaluntil.slice(0, 10)}T00:00:00`).toLocaleDateString()}
                              </li>
                            ))}
                          </ul>
                          <label className="flex items-center gap-2 text-xs font-medium">
                            <Checkbox checked={ackEggWithdrawal} onCheckedChange={(v) => setAckEggWithdrawal(v === true)} />
                            I have checked these eggs can be sold. Record the sale anyway.
                          </label>
                        </div>
                      </div>
                    </div>
                  )}
                  <SaleItemsHeader
                    packaging={packaging}
                    eggs={isEggsProduct || extraEggLines.some(extraLineIsEggs)}
                    quantityLabel={anyBirdLine && [formData.product, ...extraEggLines.map((l) => l.product)].every((p) => isLiveBirdProduct(p)) ? "Birds" : "Quantity"}
                  />
                  <SaleItemRow
                    index={1}
                    product={(formData.product ?? "").toString()}
                    onProductChange={setFirstLineProduct}
                    classes={eggClasses}
                    eggProductId={formData.eggProductId ?? null}
                    onClassChange={(v) => {
                      setFormData(prev => ({ ...prev, eggProductId: v, unitPrice: classPrice(v) ?? prev.unitPrice }))
                      setBoxPrice(classFor(eggClasses, v)?.pricePerBox ?? null)
                      setPiecePrice(classFor(eggClasses, v)?.pricePerPiece ?? null)
                    }}
                    size={formData.size ?? ""}
                    onSizeChange={(v) => setFormData(prev => ({ ...prev, size: v }))}
                    crates={crates}
                    loose={looseEggs}
                    onCratesChange={(c) => {
                      setCrates(c)
                      setFormData(prev => ({ ...prev, quantity: eggsOf(boxes, c, looseEggs) }))
                    }}
                    onLooseChange={(l) => {
                      setLooseEggs(l)
                      setFormData(prev => ({ ...prev, quantity: eggsOf(boxes, crates, l) }))
                    }}
                    packaging={packaging}
                    boxes={boxes}
                    onBoxesChange={(b) => {
                      setBoxes(b)
                      setFormData(prev => ({ ...prev, quantity: eggsOf(b, crates, looseEggs) }))
                    }}
                    pricePerBox={boxPrice}
                    onPricePerBoxChange={setBoxPrice}
                    pricePerPiece={piecePrice}
                    onPricePerPieceChange={setPiecePrice}
                    quantity={Number(formData.quantity) || 0}
                    onQuantityChange={(n) => setFormData(prev => ({ ...prev, quantity: n }))}
                    unitPrice={Number(formData.unitPrice) || 0}
                    onUnitPriceChange={(n) => setFormData(prev => ({ ...prev, unitPrice: n }))}
                    birdPricing={birdPricing}
                    onBirdPricingChange={setBirdPricing}
                    lineTotal={firstLineAmount}
                    options={productOptions}
                    onRemove={hasExtraEggLines ? removeFirstSaleLine : undefined}
                    note={
                      <StockCheckNotice
                        available={availableStock}
                        unitLabel={stockUnits}
                        shortfall={stockShortfall}
                        override={overrideStock}
                        onOverrideChange={setOverrideStock}
                        idPrefix="create"
                      />
                    }
                  />
                  {extraEggLines.map((l, idx) => {
                    const st = extraLineStock[idx]
                    return (
                      <SaleItemRow
                        key={l.key}
                        index={idx + 2}
                        product={l.product ?? "Fresh Eggs"}
                        onProductChange={(v) => updateSaleLine(l.key, isEggProduct(v)
                          ? { product: v, quantity: undefined }
                          : { product: v, crates: 0, loose: 0, eggProductId: null, unitPrice: byproductPrice(v) ?? l.unitPrice })}
                        classes={eggClasses}
                        eggProductId={l.eggProductId}
                        onClassChange={(v) => updateSaleLine(l.key, {
                          eggProductId: v, unitPrice: classPrice(v) ?? l.unitPrice,
                          pricePerBox: classFor(eggClasses, v)?.pricePerBox ?? null,
                          pricePerPiece: classFor(eggClasses, v)?.pricePerPiece ?? null,
                        })}
                        crates={l.crates}
                        loose={l.loose}
                        onCratesChange={(c) => updateSaleLine(l.key, { crates: c })}
                        onLooseChange={(n) => updateSaleLine(l.key, { loose: n })}
                        packaging={packaging}
                        boxes={l.boxes ?? 0}
                        onBoxesChange={(n) => updateSaleLine(l.key, { boxes: n })}
                        pricePerBox={l.pricePerBox ?? null}
                        onPricePerBoxChange={(n) => updateSaleLine(l.key, { pricePerBox: n })}
                        pricePerPiece={l.pricePerPiece ?? null}
                        onPricePerPieceChange={(n) => updateSaleLine(l.key, { pricePerPiece: n })}
                        quantity={Number(l.quantity) || 0}
                        onQuantityChange={(n) => updateSaleLine(l.key, { quantity: n })}
                        unitPrice={l.unitPrice}
                        onUnitPriceChange={(n) => updateSaleLine(l.key, { unitPrice: n })}
                        birdPricing={l.birdPricing}
                        onBirdPricingChange={(bp) => updateSaleLine(l.key, { birdPricing: bp })}
                        lineTotal={extraLineTotal(l)}
                        options={productOptions}
                        onRemove={() => setExtraEggLines(prev => prev.filter((x) => x.key !== l.key))}
                        note={st && (
                          <p className={st.short ? "text-rose-700" : undefined}>
                            In stock: <b className="tabular-nums">{st.available.toLocaleString()}</b> {st.units}
                            {st.short ? " — not enough" : ""}
                          </p>
                        )}
                      />
                    )
                  })}
                </div>
                {extraLinesAnyShort && stockShortfall === 0 && (
                  <label htmlFor="create-lines-override-stock" className="mt-3 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
                    <input
                      id="create-lines-override-stock"
                      type="checkbox"
                      checked={overrideStock}
                      onChange={(e) => setOverrideStock(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-red-400"
                    />
                    <span>
                      <b>A line asks for more than is in stock.</b> Sell it anyway — stock goes negative until the missing
                      production, or a stock correction, is recorded.
                    </span>
                  </label>
                )}
                <datalist id="egg-size-suggestions">
                  <option value="Inside" />
                  <option value="Tee" />
                  <option value="Serum" />
                  <option value="Small" />
                  <option value="Medium" />
                  <option value="Large" />
                  <option value="XLarge" />
                  <option value="Jumbo" />
                </datalist>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Label htmlFor="overrideAmount" className="text-xs font-medium text-emerald-800">Override Total Sale Amount</Label>
                      <NumberInput
                        id="overrideAmount"
                        className="h-9 w-36 bg-white text-right tabular-nums"
                        step="0.01"
                        value={overrideAmount ?? ""}
                        onChange={(e) => setOverrideAmount(e.target.value ? Number(e.target.value) : undefined)}
                        placeholder="Optional"
                      />
                    </div>
                    {hasExtraEggLines && (
                      <p className="text-xs text-emerald-800">
                        {hasOverride
                          ? "The override is shared across the lines in proportion to their amounts."
                          : saleProductCount > 1
                            ? `${saleProductCount} different products: saved as ${saleProductCount} sales, one per product, in one go.`
                            : `Saved as one sale number with ${extraEggLines.length + 1} lines and one payment.`}
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Sale total</div>
                    <div className="text-2xl font-bold tabular-nums text-emerald-700">{formatCurrency(allLinesAmount, currencyCode)}</div>
                    {hasOverride && Math.abs(allLinesAmount - calculatedSaleTotal) >= 0.005 && (
                      <div className="text-xs text-emerald-800">calculated {formatCurrency(calculatedSaleTotal, currencyCode)}</div>
                    )}
                  </div>
                </div>
                </div>
              </div>

              {/* Payment: paid now (cash-in posted) or pay later (owed). */}
              <div className="overflow-hidden rounded-xl border border-green-200">
                <div className="bg-green-600 px-4 py-2 text-sm font-semibold text-white">Payment</div>
              <div className="space-y-3 bg-green-50/40 p-4">
                {/* Only when this customer holds credit: money they already
                    paid, kept for them (e.g. from a reversed sale). */}
                {creditAvailable > 0 && (
                  <div className={cn("rounded-lg border px-3 py-2.5", useCredit ? "border-blue-300 bg-blue-50" : "border-slate-200 bg-white")}>
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <Checkbox
                        checked={useCredit}
                        onCheckedChange={(v) => {
                          const on = v === true
                          setUseCredit(on)
                          if (on) setCreditAmount(Math.round(Math.min(creditAvailable, allLinesAmount) * 100) / 100)
                        }}
                        className="mt-0.5"
                      />
                      <span className="text-sm">
                        <span className="flex items-center gap-1.5 font-medium text-slate-900">
                          <Wallet className="h-4 w-4 text-blue-600" /> Use customer credit
                        </span>
                        <span className="block text-xs text-slate-600">
                          {(formData.customerName ?? "").toString()} has{" "}
                          <b className="tabular-nums text-blue-700">{formatCurrency(creditAvailable, currencyCode)}</b> of credit.
                          {" "}No new payment is recorded and no cash moves.
                        </span>
                      </span>
                    </label>
                    {useCredit && (
                      <div className="mt-2.5 flex flex-wrap items-end gap-4 pl-6">
                        <div className="space-y-1">
                          <Label htmlFor="creditAmount" className="text-xs font-medium text-blue-800">Credit to use</Label>
                          <NumberInput
                            id="creditAmount"
                            className="h-9 w-40 bg-white text-right tabular-nums"
                            step="0.01"
                            value={creditAmount ?? ""}
                            onChange={(e) => setCreditAmount(e.target.value ? Number(e.target.value) : undefined)}
                            placeholder="0.00"
                          />
                        </div>
                        <div className="text-sm text-blue-900">
                          {creditCoversAll
                            ? <>Paid in full from credit.</>
                            : <>Rest to pay: <b className="tabular-nums">{formatCurrency(restAfterCredit, currencyCode)}</b></>}
                          {(Number(creditAmount) || 0) > Math.min(creditAvailable, allLinesAmount) + 0.005 && (
                            <span className="ml-2 text-xs text-red-600">
                              at most {formatCurrency(Math.min(creditAvailable, allLinesAmount), currencyCode)}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {!creditCoversAll && (
                <div>
                  <Label className="mb-2 block text-sm">{creditUsed > 0 ? "The rest" : "Payment status"}</Label>
                  {/* Two big choices rather than small radios: the colour says
                      which one is on (green = cash in now, amber = owed). */}
                  <div className="grid grid-cols-3 gap-2 sm:max-w-lg">
                    <label className={cn(
                      "relative flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors",
                      formData.paid !== false && !partPayment ? "border-green-600 bg-green-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-green-300")}>
                      <input
                        type="radio"
                        name="create-payment-status"
                        className="sr-only"
                        checked={formData.paid !== false && !partPayment}
                        onChange={() => { setPartPayment(false); setFormData(prev => ({ ...prev, paid: true })) }}
                      />
                      Paid now
                    </label>
                    <label className={cn(
                      "relative flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors",
                      partPayment ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300")}>
                      <input
                        type="radio"
                        name="create-payment-status"
                        className="sr-only"
                        checked={partPayment}
                        onChange={() => { setPartPayment(true); setFormData(prev => ({ ...prev, paid: false })) }}
                      />
                      Part payment
                    </label>
                    <label className={cn(
                      "relative flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors",
                      formData.paid === false && !partPayment ? "border-amber-500 bg-amber-500 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-amber-300")}>
                      <input
                        type="radio"
                        name="create-payment-status"
                        className="sr-only"
                        checked={formData.paid === false && !partPayment}
                        onChange={() => { setPartPayment(false); setFormData(prev => ({ ...prev, paid: false })) }}
                      />
                      Pay later
                    </label>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600">
                    {partPayment
                      ? "Records what the customer paid now as a payment; the rest stays owed on Customer Balances."
                      : formData.paid === false
                        ? creditUsed > 0
                          ? `Records the ${formatCurrency(restAfterCredit, currencyCode)} left after the credit as owed — record payments later.`
                          : "Records the full amount as owed — record payments later."
                        : creditUsed > 0
                          ? `Records the ${formatCurrency(restAfterCredit, currencyCode)} left after the credit as paid and posts a cash-in.`
                          : "Records the sale as fully paid and posts a cash-in."}
                  </p>
                  {partPayment && (
                    <div className="mt-3 flex flex-wrap items-end gap-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
                      <div className="space-y-1">
                        <Label htmlFor="partPaidAmount" className="text-xs font-medium text-blue-800">Amount paid now *</Label>
                        <NumberInput
                          id="partPaidAmount"
                          className="h-9 w-40 bg-white text-right tabular-nums"
                          step="0.01"
                          value={partPaidAmount ?? ""}
                          onChange={(e) => setPartPaidAmount(e.target.value ? Number(e.target.value) : undefined)}
                          placeholder="0.00"
                        />
                      </div>
                      <div className="text-sm text-blue-900">
                        Still owed:{" "}
                        <b className="tabular-nums">
                          {formatCurrency(Math.max(0, restAfterCredit - (Number(partPaidAmount) || 0)), currencyCode)}
                        </b>
                        {(Number(partPaidAmount) || 0) >= restAfterCredit && restAfterCredit > 0 && (
                          <span className="ml-2 text-xs text-red-600">covers the whole sale — choose Paid now</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                )}
                {noMoneyNow ? (
                  <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                    No money is received now, so there is no payment method or cash account to choose.
                    {payLater && " When the customer pays, record it from Customer Balances or Payments Received."}
                  </p>
                ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="paymentMethod">Payment method *</Label>
                    <Select value={formData.paymentMethod} onValueChange={(value) => setFormData(prev => ({ ...prev, paymentMethod: value }))}>
                      <SelectTrigger id="paymentMethod" className="bg-white">
                        <SelectValue placeholder="Select payment method" />
                      </SelectTrigger>
                      <SelectContent>
                        {paymentMethodOptions.map(method => (
                          <SelectItem key={method} value={method}>
                            {method}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cashAccount">Receive into cash account *</Label>
                    <Select
                      value={formData.poultryCashAccountId ? String(formData.poultryCashAccountId) : "none"}
                      onValueChange={(value) => setFormData(prev => ({ ...prev, poultryCashAccountId: value === "none" ? null : Number(value) }))}
                    >
                      <SelectTrigger id="cashAccount" className="bg-white">
                        <SelectValue placeholder="Select a cash account" />
                      </SelectTrigger>
                      <SelectContent>
                        {cashAccounts.map((a) => (
                          <SelectItem key={a.poultryCashAccountId} value={String(a.poultryCashAccountId)}>
                            {a.accountName} ({a.currentBalance.toFixed(2)})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                )}
              </div>
              </div>

              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <Label htmlFor="saleDescription">Notes</Label>
                <Input
                  id="saleDescription"
                  value={formData.saleDescription ?? ""}
                  onChange={(e) => setFormData(prev => ({ ...prev, saleDescription: e.target.value }))}
                  placeholder="Optional"
                  className="bg-white"
                />
              </div>
            </div>
            {/* Pinned to the bottom of the dialog while the form scrolls. */}
            <div className="sticky bottom-0 z-10 -mx-4 flex flex-col-reverse gap-2 border-t bg-white px-4 py-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6">
              <Button variant="outline" onClick={() => setIsCreateDialogOpen(false)}
                className="w-full border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 sm:w-auto">
                Cancel
              </Button>
              <Button onClick={handleCreateSale} disabled={savingSale}
                className="w-full bg-blue-600 px-6 text-white hover:bg-blue-700 sm:w-auto">
                {savingSale ? "Saving…"
                  : editingPending ? `Save changes · ${formatCurrency(allLinesAmount, currencyCode)}`
                  : approvalInfo?.mySalesWait ? `Send for approval · ${formatCurrency(allLinesAmount, currencyCode)}`
                  : `Record sale · ${formatCurrency(allLinesAmount, currencyCode)}`}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

            {/* 436: sales made before tracking get their own tab, so they never
                mix into this page's totals or its cash actions. */}
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1 w-full sm:w-fit">
              {([["sales", "Sales"], ["history", `Before tracking${historyCount ? ` (${historyCount})` : ""}`]] as const).map(([k, label]) => (
                <button key={k} type="button" onClick={() => setSalesView(k)}
                  className={cn("flex-1 sm:flex-none rounded-md px-4 py-2 text-sm font-medium transition-colors",
                    salesView === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
                  {label}
                </button>
              ))}
            </div>

            {salesView === "history" ? (
              <HistoricalSalesPanel currencyCode={currencyCode} onCountChange={setHistoryCount} />
            ) : (<>

            {/* Arrived here from Customer Balances -> Open sale. Say so, and
                give a one-click way back to the whole list. */}
            {focusSaleId !== null && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
                <span>Showing sale <strong>S{focusSaleId}</strong> only.</span>
                <Button variant="ghost" size="sm" onClick={() => setFocusSaleId(null)}>Show all sales</Button>
              </div>
            )}

            {/* 527: approval tabs, right above the filters. */}
            {showApprovalTabs && (
              <div className="mb-3 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 w-full sm:w-fit">
                {([
                  ["All", "All"],
                  ["Waiting", `Waiting${approvalCounts.Waiting ? ` (${approvalCounts.Waiting})` : ""}`],
                  ["Rejected", `Rejected${approvalCounts.Rejected ? ` (${approvalCounts.Rejected})` : ""}`],
                  ["Approved", "Approved"],
                  ["Withdrawn", "Withdrawn"],
                ] as const).map(([k, label]) => (
                  <button key={k} type="button" onClick={() => setApprovalTab(k)}
                    className={cn("flex-1 sm:flex-none rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                      approvalTab === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900",
                      k === "Waiting" && approvalCounts.Waiting > 0 && approvalTab !== k && "text-amber-700")}>
                    {label}
                  </button>
                ))}
              </div>
            )}

            {/* Filters */}
            {isMobile ? (
              <div className="space-y-3 w-full min-w-0">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input placeholder="Search customer or product" value={searchCustomer} onChange={(e) => setSearchCustomer(e.target.value)} className="pl-10 h-11" />
                </div>
                <div className={MOBILE_FILTERS_TOOLBAR_ROW_CLASS}>
                  <Sheet
                    open={filtersOpen}
                    onOpenChange={(open) => {
                      setFiltersOpen(open)
                      syncDraftFromCommitted()
                    }}
                  >
                    <SheetTrigger asChild>
                      <Button variant="outline" className={MOBILE_FILTERS_TRIGGER_BUTTON_CLASS}>
                        <Filter className="h-4 w-4" />
                        <span className="truncate">Filters</span>
                        {(!!searchCustomer || !!dateFrom || !!dateTo) && (
                          <span className="ml-1 h-5 min-w-[20px] px-1.5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center">
                            {[searchCustomer, dateFrom, dateTo].filter(Boolean).length}
                          </span>
                        )}
                      </Button>
                    </SheetTrigger>
                    <SheetContent side="bottom" className={MOBILE_FILTER_SHEET_CONTENT_CLASS}>
                      <MobileFilterSheetHeader />
                      <MobileFilterSheetBody>
                        <div className="space-y-2">
                          <p className="text-sm font-medium text-slate-700">Status</p>
                          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as SaleStatusFilter)}>
                            <SelectTrigger className="h-12 w-full text-base"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {SALE_STATUS_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-3">
                          <p className="text-sm font-medium text-slate-700">Date range</p>
                          <div className="flex flex-col gap-4">
                            <div className="min-w-0 space-y-2">
                              <label htmlFor="sales-filter-from" className="text-xs font-medium text-slate-500">
                                Start date
                              </label>
                              <Input
                                id="sales-filter-from"
                                type="date"
                                value={draftDateFrom}
                                onChange={(e) => setDraftDateFrom(e.target.value)}
                                className="h-12 min-w-0 w-full text-base"
                              />
                            </div>
                            <div className="min-w-0 space-y-2">
                              <label htmlFor="sales-filter-to" className="text-xs font-medium text-slate-500">
                                End date
                              </label>
                              <Input
                                id="sales-filter-to"
                                type="date"
                                value={draftDateTo}
                                onChange={(e) => setDraftDateTo(e.target.value)}
                                className="h-12 min-w-0 w-full text-base"
                              />
                            </div>
                          </div>
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-slate-700">Currency</label>
                          {/* Read-only: currency is a company setting, so it is
                              chosen once in Setup > Company and every screen
                              follows it. It used to be editable here and wrote
                              to a separate localStorage key, which is why this
                              page could disagree with the reports. */}
                          <div className="flex h-12 items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 text-base text-slate-700">
                            <span>{currencyCode}</span>
                            <Link href="/poultry-setup?section=production&tab=company-settings" className="text-sm font-medium text-amber-700 underline">Change</Link>
                          </div>
                        </div>
                      </MobileFilterSheetBody>
                      <MobileFilterSheetFooter>
                        <div className="flex gap-3">
                          <Button
                            type="button"
                            variant="outline"
                            className="h-12 flex-1"
                            onClick={() => {
                              clearFilters()
                              setFiltersOpen(false)
                              toast({ title: "Filters cleared" })
                            }}
                          >
                            Clear all
                          </Button>
                          <Button type="button" className="h-12 flex-1" onClick={applyMobileFilters} disabled={!hasDraftChanges}>
                            Apply
                          </Button>
                        </div>
                      </MobileFilterSheetFooter>
                    </SheetContent>
                  </Sheet>
                  <Button variant="outline" size="sm" onClick={handleExportSalesPdf} className="gap-2 h-11 px-4">
                    <Download className="h-4 w-4" />
                    PDF
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleEmailSalesReport} disabled={emailingReport} className="gap-2 h-11 px-4">
                    {emailingReport ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                    Email
                  </Button>
                </div>
              </div>
            ) : (
            <div className="p-3 bg-white rounded border flex flex-wrap gap-3 items-end">
              <div className="w-full sm:w-[220px]">
                <Label className="text-xs text-slate-500">Customer / Product</Label>
                <Input placeholder="Search customer or product" value={searchCustomer} onChange={(e) => setSearchCustomer(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs text-slate-500">From</Label>
                <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-[160px]" />
              </div>
              <div>
                <Label className="text-xs text-slate-500">To</Label>
                <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-[160px]" />
              </div>
              <div>
                <Label className="text-xs text-slate-500">Status</Label>
                <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as SaleStatusFilter)}>
                  <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SALE_STATUS_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs text-slate-500">Currency</Label>
                <div className="flex h-9 w-[140px] items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700">
                  <span>{currencyCode}</span>
                  <Link href="/poultry-setup?section=production&tab=company-settings" className="text-xs font-medium text-amber-700 underline">Change</Link>
                </div>
              </div>
              <div className="ml-auto flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={handleExportSalesPdf} className="gap-2">
                  <Download className="h-4 w-4" />
                  Export PDF
                </Button>
                <Button variant="outline" size="sm" onClick={handleEmailSalesReport} disabled={emailingReport} className="gap-2">
                  {emailingReport ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                  Email Report
                </Button>
                <Button variant="outline" onClick={clearFilters}>Reset filters</Button>
              </div>
            </div>
            )}

            {/* Summary Cards */}
            <div className={cn("grid gap-4", isMobile ? "grid-cols-2" : "md:grid-cols-3")}>
              <Card className="bg-white">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Total Sales</CardTitle>
                  <DollarSign className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div
                    className={cn(
                      "font-bold leading-tight",
                      isMobile ? "text-xl break-words whitespace-normal" : "text-2xl"
                    )}
                  >
                    {formatCurrency(totalSales, currencyCode)}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {filteredSales.length} transactions
                  </p>
                </CardContent>
              </Card>
              <Card className="bg-white">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Total Quantity</CardTitle>
                  <Package className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className={cn("font-bold leading-tight", isMobile ? "text-xl" : "text-2xl")}>
                    {totalQuantity.toLocaleString()}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {eggCrateBreakdown(totalQuantity, { long: true }) ?? "—"}
                  </p>
                </CardContent>
              </Card>
              <Card className="bg-white">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Average Sale</CardTitle>
                  <TrendingUp className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div
                    className={cn(
                      "font-bold leading-tight",
                      isMobile ? "text-xl break-words whitespace-normal" : "text-2xl"
                    )}
                  >
                    {formatCurrency(filteredSales.length > 0 ? (totalSales / filteredSales.length) : 0, currencyCode)}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    per transaction
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Sales Table */}
            {loading ? (
              <Card className="bg-white">
                <CardContent className="py-12 text-center">
                  <p className="text-slate-600">Loading sales...</p>
                </CardContent>
              </Card>
            ) : sales.length === 0 && visiblePending.length === 0 ? (
              <Card className="bg-white">
                <CardContent className="py-12 text-center">
                  <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                    <ShoppingCart className="w-8 h-8 text-slate-400" />
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900 mb-2">No sales found</h3>
                  <p className="text-slate-600 mb-6">Get started by adding your first sale</p>
                  <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
                    <DialogTrigger asChild>
                      <Button className="gap-2 bg-blue-600 hover:bg-blue-700">
                        <Plus className="w-4 h-4" />
                        Add Your First Sale
                      </Button>
                    </DialogTrigger>
                  </Dialog>
                </CardContent>
              </Card>
            ) : filteredSales.length === 0 && visiblePending.length === 0 ? (
              <Card className="bg-white">
                <CardContent className="py-12 text-center space-y-3">
                  <p className="text-slate-600">
                    {approvalTab === "Waiting" ? "No sales are waiting for approval."
                      : approvalTab === "Rejected" ? "No rejected sales."
                      : approvalTab === "Withdrawn" ? "No withdrawn sales."
                      : approvalTab === "Approved" ? "No sales have been approved yet."
                      : "No sales match the current filters."}
                  </p>
                  <Button variant="outline" onClick={clearFilters}>Reset filters</Button>
                </CardContent>
              </Card>
            ) : (
              <Card className="bg-white overflow-hidden">
                <CardHeader>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <CardTitle>Recent Sales</CardTitle>
                      <CardDescription>
                        View and manage your sales transactions
                        {visiblePending.length > 0 && " · sales waiting for approval are at the top and are not counted until approved"}
                      </CardDescription>
                    </div>
                    <SaleApprovalSwitch info={approvalInfo} onInfoChanged={setApprovalInfo} />
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {isMobile && !showAllColumnsMobile ? (
                    <div className="space-y-3">
                      {safePage === 1 && visiblePending.map((p) => (
                        <div key={`w-${p.pendingSaleId}`} className={cn("rounded-xl border p-4 shadow-sm", p.status === "Rejected" ? "border-red-200 bg-red-50/40" : "border-amber-300 bg-amber-50/60")}>
                          <div className="flex items-center gap-2">
                            <span className="text-xs tabular-nums text-slate-500">W{p.pendingSaleId}</span>
                            <span className="font-semibold text-slate-900">{p.saleDate ? formatDateShort(p.saleDate) : "—"}</span>
                            <span className="text-slate-500">•</span>
                            <span className="text-slate-600 truncate">{p.customerName || "Walk-in"}</span>
                          </div>
                          <div className="mt-1 flex items-baseline gap-3">
                            <span className="text-lg font-bold text-slate-700">{formatCurrency(p.totalAmount, currencyCode)}</span>
                            <span className="text-xs text-slate-500 truncate">{p.summary}</span>
                          </div>
                          <div className="mt-2"><PendingStatusBadge row={p} /></div>
                          <div className="mt-3">
                            <PendingSaleActions row={p} info={approvalInfo} onEdit={openPendingForm} onChanged={onPendingChanged} labelled />
                          </div>
                        </div>
                      ))}
                      {paginatedSales.map((sale, idx) => (
                        <Collapsible key={sale.saleId} defaultOpen className={cn("group rounded-xl border shadow-sm overflow-hidden", idx % 2 === 0 ? "bg-amber-100 border-amber-300" : "bg-white border-slate-200")}>
                          <div className={cn("p-4 active:bg-slate-50/80 transition-colors", idx % 2 === 1 && "bg-slate-50/20")}>
                            <CollapsibleTrigger asChild>
                              <div className="flex items-start justify-between gap-3 cursor-pointer">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    {/* Same order as the table: the id, then the date. */}
                                    <span className="text-xs tabular-nums text-slate-500">{sale.lines ? sale.saleGroupNo : `#${sale.saleId}`}</span>
                                    <span className="font-semibold text-slate-900">{formatDateShort(sale.saleDate)}</span>
                                    <span className="text-slate-500">•</span>
                                    <span className="text-slate-600 truncate">{sale.customerName}</span>
                                  </div>
                                  <div className="mt-1 flex items-baseline gap-3">
                                    <span className="text-lg font-bold text-emerald-600">{formatCurrency(sale.totalAmount, currencyCode)}</span>
                                    <span className="text-xs text-slate-500">{sale.product}</span>
                                  </div>
                                  {sale.lines && (
                                    <p className="mt-0.5 text-xs text-slate-500">
                                      {sale.lines.map((l) => `${eggClassLabel(l.eggProductId)} ${eggCrateBreakdown(Number(l.quantity) || 0) ?? 0}`).join(" · ")}
                                    </p>
                                  )}
                                </div>
                                <ChevronDown className="h-5 w-5 text-slate-400 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                              </div>
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-sm">
                                <div className="grid grid-cols-2 gap-2">
                                  <div><span className="text-slate-500">Quantity</span> <span className="font-medium">{sale.quantity}</span></div>
                                  <div><span className="text-slate-500">Flock</span> <span className="font-medium">{getFlockLabel(sale.flockId)}</span></div>
                                  <div><span className="text-slate-500">Paid</span> <span className="font-medium tabular-nums text-emerald-700">{formatCurrency(salePaid(sale), currencyCode)}</span></div>
                                  <div><span className="text-slate-500">Balance</span> <span className={cn("font-medium tabular-nums", saleOwed(sale) > 0 ? "text-amber-700" : "text-slate-400")}>{formatCurrency(saleOwed(sale), currencyCode)}</span></div>
                                  <div><span className="text-slate-500">Method</span> <span className="font-medium">{sale.paymentMethod}</span></div>
                                  <div className="flex items-center gap-2"><span className="text-slate-500">Status</span> <PaymentStatusBadge sale={sale} /></div>
                                </div>
                                {/* Two per row, not one flex line: four labelled
                                    buttons overflow a 375px card and the card's
                                    overflow-hidden silently clipped Invoice. */}
                                <div className="grid grid-cols-2 gap-2 pt-2">
                                  {sale.status !== "Reversed" && saleOwed(sale) > 0 && (
                                    <Button variant="outline" size="sm" className="h-10 w-full text-emerald-700 border-emerald-200 hover:bg-emerald-50" onClick={() => openPaymentDialog(sale)}>
                                      <Wallet className="h-4 w-4 mr-2" /> Pay
                                    </Button>
                                  )}
                                  <Button variant="outline" size="sm" className="h-10 w-full" onClick={() => setViewSale(sale)}>
                                    <Eye className="h-4 w-4 mr-2" /> View
                                  </Button>
                                  <ViewImpactButton type="sale" id={sale.saleId} label className="h-10 w-full border" />
                                  <Button variant="outline" size="sm" className="h-10 w-full" onClick={() => openInvoiceDialog(sale)}>
                                    <FileText className="h-4 w-4 mr-2" /> Invoice
                                  </Button>
                                  <Button variant="outline" size="sm" className="h-10 w-full" onClick={() => setHistorySale(sale)}>
                                    <History className="h-4 w-4 mr-2" /> Payments
                                  </Button>
                                  {sale.status !== "Reversed" && (
                                    <Button variant="outline" size="sm" className="h-10 w-full text-red-600 border-red-200 hover:bg-red-50" onClick={() => openReverse(sale, "reverse")}>
                                      <Undo2 className="h-4 w-4 mr-2" /> Reverse
                                    </Button>
                                  )}
                                  {canRepost(sale) && (
                                    <Button variant="outline" size="sm" className="h-10 w-full text-blue-700 border-blue-200 hover:bg-blue-50" onClick={() => repostReversed(sale)}>
                                      <RotateCcw className="h-4 w-4 mr-2" /> Edit & repost
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </CollapsibleContent>
                          </div>
                        </Collapsible>
                      ))}
                      {paginatedSales.length > 0 && (
                        <div className="px-4 py-3 bg-slate-50/50 border-t">
                          <Button variant="ghost" size="sm" className="w-full text-slate-600" onClick={() => setShowAllColumnsMobile(true)}>
                            View table format <ChevronDown className="h-4 w-4 ml-1" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                  <div className={cn("overflow-x-auto table-scroll-wrapper", isMobile && "pb-2")} style={{ WebkitOverflowScrolling: "touch" }}>
                    {isMobile && (
                      <div className="px-4 py-2 border-b bg-slate-50 flex items-center justify-between gap-2 sticky top-0 z-10">
                        <span className="text-xs text-slate-600">Table • Scroll → for more</span>
                        <Button variant="ghost" size="sm" onClick={() => setShowAllColumnsMobile(false)}>
                          <ChevronUp className="h-4 w-4 mr-1" /> Cards
                        </Button>
                      </div>
                    )}
                  <Table className={cn("w-full", !isMobile && "min-w-[1240px]")}>
                    <TableHeader>
                      <TableRow>
                        <SortableHeader label="Sale ID" sortKey="saleId" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Date" sortKey="saleDate" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className={cn(isMobile && "sticky-col-date bg-slate-50")} />
                        <SortableHeader label="Product" sortKey="product" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Customer" sortKey="customerName" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Flock" sortKey="flockId" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Quantity" sortKey="quantity" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Unit Price" sortKey="unitPrice" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Total" sortKey="totalAmount" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Paid" sortKey="amountPaid" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Balance" sortKey="balance" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Method" sortKey="paymentMethod" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <SortableHeader label="Status" sortKey="paymentStatus" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                        <TableHead className={cn("min-w-[140px] whitespace-nowrap", isMobile && "sticky-col-actions bg-slate-50")}>Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {safePage === 1 && visiblePending.map((p) => (
                        <TableRow key={`w-${p.pendingSaleId}`} className={p.status === "Rejected" ? "bg-red-50/40" : "bg-amber-50/60"}>
                          <TableCell className="whitespace-nowrap tabular-nums">
                            <span className="font-medium text-slate-700">W{p.pendingSaleId}</span>
                            {p.lineCount > 1 && <span className="block text-xs text-slate-500">{p.lineCount} lines</span>}
                          </TableCell>
                          <TableCell className={cn(isMobile && "sticky-col-date")}>{p.saleDate ? (isMobile ? formatDateShort(p.saleDate) : formatDateShort(p.saleDate)) : "—"}</TableCell>
                          <TableCell className="max-w-[260px]"><span className="line-clamp-2">{p.summary}</span></TableCell>
                          <TableCell>{p.customerName || <span className="text-slate-400">Walk-in</span>}</TableCell>
                          <TableCell>{pendingField(p, "flockId") ? getFlockLabel(Number(pendingField(p, "flockId"))) : "—"}</TableCell>
                          <TableCell className="text-slate-400">—</TableCell>
                          <TableCell className="text-slate-400">—</TableCell>
                          <TableCell className="font-medium">{formatCurrency(p.totalAmount, currencyCode)}</TableCell>
                          <TableCell className="text-slate-400">—</TableCell>
                          <TableCell className="text-slate-400">—</TableCell>
                          <TableCell>
                            {pendingField(p, "paymentMethod") ? <Badge variant="outline" className="w-fit">{pendingField(p, "paymentMethod")}</Badge> : "—"}
                          </TableCell>
                          <TableCell><PendingStatusBadge row={p} /></TableCell>
                          <TableCell className={cn("whitespace-nowrap", isMobile && "sticky-col-actions")}>
                            <PendingSaleActions row={p} info={approvalInfo} onEdit={openPendingForm} onChanged={onPendingChanged} />
                          </TableCell>
                        </TableRow>
                      ))}
                      {paginatedSales.map((sale) => (
                        <TableRow key={sale.saleId} className={cn(sale.status === "Reversed" && "bg-slate-50 text-slate-400 [&_td]:line-through [&_td:last-child]:no-underline [&_td:nth-last-child(2)]:no-underline")}>
                          <TableCell className="whitespace-nowrap tabular-nums text-slate-500">
                            {sale.lines ? (
                              <>
                                <span className="font-medium text-slate-700">{sale.saleGroupNo}</span>
                                <span className="block text-xs">{sale.lines.length} egg lines</span>
                              </>
                            ) : `#${sale.saleId}`}
                          </TableCell>
                          <TableCell className={cn("bg-white", isMobile && "sticky-col-date")}>{isMobile ? formatDateShort(sale.saleDate) : fmtDateTime(sale.saleDate, sale)}</TableCell>
                          <TableCell>
                            {sale.product}
                            {sale.lines && (
                              <span className="block text-xs text-slate-500">
                                {sale.lines.map((l) => `${eggClassLabel(l.eggProductId)} ${eggCrateBreakdown(Number(l.quantity) || 0) ?? 0}`).join(" · ")}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>{sale.customerName}</TableCell>
                          <TableCell>{getFlockLabel(sale.flockId)}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {sale.quantity}
                            {isEggProduct(sale.product) && eggCrateBreakdown(sale.quantity) && (
                              // Inline, not `block`: the crate breakdown reads as a
                              // unit of the number it follows, so stacking it made
                              // the row two lines tall for one value.
                              <span className="ml-1.5 text-xs text-slate-500">
                                ({eggCrateBreakdown(sale.quantity)})
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {formatCurrency(sale.unitPrice, currencyCode)}
                            {sale.lines && <span className="ml-1 text-xs text-slate-500">avg</span>}
                          </TableCell>
                          <TableCell className="font-medium">{formatCurrency(sale.totalAmount, currencyCode)}</TableCell>
                          <TableCell className="tabular-nums text-emerald-700">{formatCurrency(salePaid(sale), currencyCode)}</TableCell>
                          <TableCell className={cn("tabular-nums", saleOwed(sale) > 0 ? "font-semibold text-amber-700" : "text-slate-400")}>
                            {formatCurrency(saleOwed(sale), currencyCode)}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="w-fit">{sale.paymentMethod}</Badge>
                          </TableCell>
                          <TableCell><PaymentStatusBadge sale={sale} /></TableCell>
                          <TableCell className={cn("whitespace-nowrap bg-white", isMobile && "sticky-col-actions")}>
                            {/* Icon-only actions, so each one says what it does on
                                hover. The mobile card view below uses labelled
                                buttons instead — tooltips don't open on touch. */}
                            <div className="flex items-center gap-1 min-w-[100px]">
                              {sale.status !== "Reversed" && saleOwed(sale) > 0 && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50"
                                      onClick={() => openPaymentDialog(sale)}
                                      aria-label="Record payment"
                                    >
                                      <Wallet className="h-4 w-4" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">
                                    Record payment · {formatCurrency(saleOwed(sale), currencyCode)} owed
                                  </TooltipContent>
                                </Tooltip>
                              )}
                              {/* Always offered, including on a settled sale:
                                  a paid-off sale is exactly when someone asks
                                  what was paid and when. */}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setHistorySale(sale)}
                                    aria-label="Payment history"
                                  >
                                    <History className="h-4 w-4" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="top">Payment history</TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setViewSale(sale)}
                                    aria-label="View sale"
                                  >
                                    <Eye className="h-4 w-4" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="top">View sale · correct or reverse it</TooltipContent>
                              </Tooltip>
                              <ViewImpactButton type="sale" id={sale.saleId} />
                              {sale.status !== "Reversed" && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                                      onClick={() => openReverse(sale, "reverse")}
                                      aria-label="Reverse sale"
                                    >
                                      <Undo2 className="h-4 w-4" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">Reverse sale</TooltipContent>
                                </Tooltip>
                              )}
                              {canRepost(sale) && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="text-blue-700 hover:text-blue-800 hover:bg-blue-50"
                                      onClick={() => repostReversed(sale)}
                                      aria-label="Edit and repost sale"
                                    >
                                      <RotateCcw className="h-4 w-4" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">Edit & repost -- enter it again, fixed, as a new sale</TooltipContent>
                                </Tooltip>
                              )}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => openInvoiceDialog(sale)}
                                    aria-label="View invoice"
                                  >
                                    <FileText className="h-4 w-4" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="top">View invoice</TooltipContent>
                              </Tooltip>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  </div>
                  )}
                {/* Pagination */}
                {!loading && filteredSales.length > 0 && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-4 py-3 border-t bg-slate-50">
                    <div className="flex items-center gap-4">
                      <span className="text-sm text-slate-600">
                        Showing {startIndex + 1} to {Math.min(endIndex, sortedSales.length)} of {sortedSales.length} records
                      </span>
                      <Select value={String(itemsPerPage)} onValueChange={(v) => { setItemsPerPage(Number(v)); setCurrentPage(1) }}>
                        <SelectTrigger className="w-[100px] h-8"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="5">5 / page</SelectItem>
                          <SelectItem value="10">10 / page</SelectItem>
                          <SelectItem value="15">15 / page</SelectItem>
                          <SelectItem value="25">25 / page</SelectItem>
                          <SelectItem value="50">50 / page</SelectItem>
                          <SelectItem value="100">100 / page</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <Pagination>
                      <PaginationContent>
                        <PaginationItem>
                          <PaginationPrevious onClick={handlePreviousPage} className={safePage === 1 ? "pointer-events-none opacity-50" : "cursor-pointer"} />
                        </PaginationItem>
                        {getPageNumbers().map((page, index) => (
                          <PaginationItem key={index}>
                            {page === "ellipsis" ? (
                              <PaginationEllipsis />
                            ) : (
                              <PaginationLink onClick={() => handlePageChange(page as number)} isActive={safePage === page} className="cursor-pointer">{page}</PaginationLink>
                            )}
                          </PaginationItem>
                        ))}
                        <PaginationItem>
                          <PaginationNext onClick={handleNextPage} className={safePage === totalPages ? "pointer-events-none opacity-50" : "cursor-pointer"} />
                        </PaginationItem>
                      </PaginationContent>
                    </Pagination>
                  </div>
                )}
                </CardContent>
              </Card>
            )}

            </>)}

            {/* Invoice Dialog */}
            <Dialog open={isInvoiceDialogOpen} onOpenChange={closeInvoiceDialog}>
              {/* Sized to the document (820px) rather than the old 1600px, which
                  left the invoice floating in a wide empty band. */}
              <DialogContent className={cn("w-[95vw] max-w-[920px] max-h-[90vh] overflow-y-auto", isMobile ? "p-3" : "")}>
                <DialogHeader className={cn(isMobile && "text-left")}>
                  <DialogTitle>Sale invoice</DialogTitle>
                  <DialogDescription className={cn(isMobile && "sr-only")}>
                    Review the tax invoice and print or save a PDF for your customer.
                  </DialogDescription>
                </DialogHeader>

                {selectedSale ? (
                  <div className="space-y-4">
                    {/* Just the action — invoice number, date, customer, payment
                        and status all appear in the document itself below, so
                        repeating them here was noise. */}
                    <div className="flex justify-end">
                      <Button onClick={handlePrintInvoice} className={cn("gap-2", isMobile && "w-full justify-center h-11")}>
                        <Printer className="h-4 w-4" />
                        Print invoice
                      </Button>
                    </div>

                    {/* The grey "desk" the sheet sits on is a desktop nicety —
                        on a phone it's just padding stacked on the dialog's own,
                        so the sheet goes edge to edge there instead. */}
                    <div ref={invoicePrintRef} id="invoice-print-area" className="rounded-lg bg-transparent p-0 sm:bg-slate-100 sm:p-6">
                      <SaleInvoiceDocument
                        sale={selectedSale}
                        farm={{
                          name: farmInfo.name,
                          address: farmInfo.address || undefined,
                          phone: farmInfo.phone || undefined,
                          email: farmInfo.email || undefined,
                        }}
                        currencyCode={currencyCode}
                        formatMoney={formatCurrency}
                        flockLabel={getFlockLabel(selectedSale.flockId)}
                        invoiceNo={selectedSale.lines ? selectedSale.saleGroupNo : null}
                        // Every sale prints its lines, a one-line sale too, so
                        // the egg size is always on the invoice.
                        lines={(selectedSale.lines ?? [{
                          saleLineId: 0, lineNo: 1, product: selectedSale.product, eggProductId: selectedSale.eggProductId,
                          size: selectedSale.size, quantity: selectedSale.quantity, unitPrice: selectedSale.unitPrice,
                          totalAmount: selectedSale.totalAmount,
                        }]).map((l) => ({
                          label: isEggProduct(l.product) ? eggClassLabel(l.eggProductId) : (l.size ?? ""),
                          // 394: as entered, with the conversion of the day it was sold.
                          note: isEggProduct(l.product) && l.crates != null
                            ? [postedLineQuantity(l, packaging).text, postedLineConversion(l)].filter(Boolean).join(" · ")
                            : birdLineNote(l),
                          quantity: Number(l.quantity) || 0,
                          unitPrice: Number(l.unitPrice) || 0,
                          totalAmount: Number(l.totalAmount) || 0,
                        }))}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Select a sale to view invoice details.
                  </p>
                )}
              </DialogContent>
            </Dialog>
          </div>
        </main>
      </div>

      {/* 351: view a sale (read-only), and the two ways to fix one */}
      <SaleDetailsDialog
        sale={viewSale}
        farmId={getUserContext().farmId}
        currencyCode={currencyCode}
        flockLabel={getFlockLabel}
        lineLabel={(l) => `${l.product}${isEggProduct(l.product)
          // 394: a line posted with its packaging reads as entered, with its own conversion.
          ? ` · ${eggClassLabel(l.eggProductId)} ${l.crates != null
              ? `${postedLineQuantity(l, packaging).text} (${(Number(l.quantity) || 0).toLocaleString()} eggs)${postedLineConversion(l) ? ` · ${postedLineConversion(l)}` : ""}`
              : eggCrateBreakdown(Number(l.quantity) || 0) ?? l.quantity}`
          : ` · ${l.quantity}`}`}
        canReverse={can("poultry.sales.approve") || can("poultry.sales.delete")}
        onOpenChange={(o) => { if (!o) setViewSale(null) }}
        onSaveNote={saveSaleNote}
        onReverse={(row) => openReverse(row, "reverse")}
        onCorrect={(row) => openReverse(row, "correct")}
        canRepost={viewSale ? canRepost(viewSale) : false}
        onRepost={(row) => { void repostReversed(row) }}
        onInvoice={(row) => { setViewSale(null); openInvoiceDialog(row) }}
        onShowSale={(id) => {
          const row = groupedSales.find((g) => g.saleId === id)
          if (row) { setStatusFilter("All"); setViewSale(row) }
        }}
      />

      <ReverseSaleDialog
        open={!!reverseTarget}
        saleId={reverseTarget?.row.saleId ?? null}
        saleLabel={reverseTarget ? (reverseTarget.row.lines ? (reverseTarget.row.saleGroupNo ?? "") : `#${reverseTarget.row.saleId}`) : ""}
        mode={reverseTarget?.mode ?? "reverse"}
        farmId={getUserContext().farmId}
        userId={getUserContext().userId}
        currencyCode={currencyCode}
        onOpenChange={(o) => { if (!o) setReverseTarget(null) }}
        onReversed={onSaleReversed}
      />

      <ApplyCreditDialog
        target={applyCredit}
        currencyCode={currencyCode}
        onOpenChange={(o) => { if (!o) setApplyCredit(null) }}
        onApplied={(amount) => {
          toast({ title: "Credit applied", description: `${formatCurrency(amount, currencyCode)} of customer credit settled ${applyCredit?.saleLabel}. No new cash was recorded.` })
          setApplyCredit(null)
          loadSales()
        }}
      />

      {/* Record payment dialog */}
      {/* The ledger for one sale: every payment that touched it, with the
          balance it moved from and to. Reversing from here re-reads the list,
          because the sale's Paid and Balance change with it. */}
      <PaymentHistoryDialog
        open={!!historySale}
        onOpenChange={(o) => { if (!o) setHistorySale(null) }}
        module="poultry"
        side="customer"
        partyName={historySale?.customerName ?? null}
        documentType="Sale"
        documentId={historySale?.saleId ?? null}
        canReverse={canReversePayments}
        onReversed={() => { loadSales() }}
      />

      <Dialog open={payDialog.open} onOpenChange={(o) => setPayDialog((p) => ({ ...p, open: o }))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record payment</DialogTitle>
          </DialogHeader>
          {payDialog.sale && (
            <div className="space-y-4">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-sm space-y-1">
                <div className="flex justify-between"><span className="text-slate-500">Sale</span><span className="font-medium">{payDialog.sale.lines ? payDialog.sale.saleGroupNo : `#${payDialog.sale.saleId}`} · {payDialog.sale.customerName || "Walk-in"}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Total</span><span className="tabular-nums">{Number(payDialog.sale.totalAmount).toFixed(2)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Owed</span><span className="tabular-nums font-semibold text-amber-700">{saleOwed(payDialog.sale).toFixed(2)}</span></div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="pay-amount">Amount *</Label>
                  <Input id="pay-amount" type="number" step="0.01" min="0" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Method</Label>
                  <Select value={payMethod} onValueChange={setPayMethod}>
                    <SelectTrigger className="w-full"><SelectValue placeholder="Select method" /></SelectTrigger>
                    <SelectContent>
                      {["Cash", "Mobile Money", "Bank Transfer", "Cheque", "Other"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pay-note">Note</Label>
                <Input id="pay-note" value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="Optional" />
              </div>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            {/* 351: settle from money the customer already paid and is held as
                credit -- an allocation, so no second Money In. */}
            {payDialog.sale?.customerId ? (
              <Button
                variant="outline"
                className="mr-auto"
                disabled={paySaving}
                onClick={() => {
                  const s = payDialog.sale!
                  setPayDialog({ open: false, sale: null })
                  setApplyCredit({
                    customerId: Number(s.customerId),
                    customerName: s.customerName || "",
                    saleId: s.saleId,
                    saleLabel: s.saleGroupNo ?? `#${s.saleId}`,
                    outstanding: saleOwed(s),
                  })
                }}
              >
                Use customer credit
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => setPayDialog({ open: false, sale: null })} disabled={paySaving}>Cancel</Button>
            <Button onClick={recordPayment} disabled={paySaving} className="bg-emerald-600 hover:bg-emerald-700">{paySaving ? "Saving…" : "Record payment"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// Derived payment status for a poultry sale — mirrors the Water module's
// Pending/PartiallyPaid/Paid model. Falls back to the binary `paid` flag when an
// older backend hasn't populated `amountPaid`.
function paymentStatusOf(s: Sale): "Paid" | "Partial" | "Pending" {
  const total = Number(s.totalAmount) || 0
  const paidAmt = s.amountPaid != null ? Number(s.amountPaid) : (s.paid === false ? 0 : total)
  if (paidAmt <= 0) return "Pending"
  if (paidAmt + 0.001 < total) return "Partial"
  return "Paid"
}

function PaymentStatusBadge({ sale }: { sale: Sale }) {
  if (sale.status === "Reversed") {
    return (
      <span className="inline-flex w-fit rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 no-underline">
        Reversed{sale.correctedBySaleId ? ` · corrected by #${sale.correctedBySaleId}` : ""}
      </span>
    )
  }
  const status = paymentStatusOf(sale)
  const cls: Record<string, string> = {
    Paid: "bg-emerald-100 text-emerald-700",
    Partial: "bg-amber-100 text-amber-700",
    Pending: "bg-slate-100 text-slate-700",
  }
  return (
    <span className={cn("inline-flex w-fit rounded-full px-2 py-0.5 text-xs font-medium", cls[status])}>
      {status}
    </span>
  )
}
