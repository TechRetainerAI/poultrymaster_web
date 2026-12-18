"use client"

// The Supplier Payments ledger.
//
// One row per REAL PAYMENT. That is the whole point of the page: a single
// GHC 1,000,000 payment spread across two purchases is one thing that happened
// at the bank, and it is shown as one line — not two, and not one line per
// allocation. Supplier Balances answers "who do we owe"; this answers "what did
// we actually pay, out of which account, and against what".
//
// Spec §32 originally put the payable number, total and before/applied/after
// inline for a single-item payment and expanded only the multi-item ones. That
// was nineteen columns wide and scrolled sideways on any real screen, so the
// table now carries only what the page is FOR — what was paid, to whom, against
// what, out of which account — and every row expands to the rest:
//
//   allocationCount === 1  the payable is named inline with its type; the panel
//                          holds its total, the balance before and after, and
//                          where the payment was entered from.
//   allocationCount  > 1   the row says how many items, and the panel lists them.
//
// Nothing was dropped. The CSV and PDF exports still carry every column.
//
// Built on the same module/side props as BalancesPage, so poultry and water are
// two thin route wrappers rather than two copies of this file.

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { paymentImpactTarget } from "@/lib/transaction-impact/payment-target"
import { REVERSAL_REASONS } from "@/lib/reversal-reasons"
import { ReasonSelect } from "@/components/ui/reason-select"
import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select, SelectContent, SelectGroup, SelectItem,
  SelectSeparator, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormSection } from "@/components/ui/form-section"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { usePagination } from "@/hooks/use-pagination"
import { PERIOD_GROUPS, periodToRange, rangeToPeriod } from "@/lib/date-ranges"
import { useCompanyPeriodDefault } from "@/hooks/use-company-period-default"
import {
  ChevronDown, ChevronRight, Download, ExternalLink, FileText,
  Loader2, Receipt, SlidersHorizontal, Undo2,
} from "lucide-react"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { PaymentPLBadge, PaymentPLToggle } from "@/components/balances/payment-pl-control"
import { useFmt } from "@/lib/currency"
import { useAuthStore } from "@/lib/store/auth-store"
import { exportTableToPdf } from "@/lib/utils/pdf-export"
import { downloadCsv } from "@/lib/utils/download-csv"
import {
  getPayment, listPayments, reversePayment,
  type BalanceModule, type PaymentAllocationRow, type PaymentHistoryRow,
} from "@/lib/api/balances"
import { fmtDateTime, fmtInstant } from "@/lib/utils/company-datetime"

/** Where a payment was entered from. Matches the sourcetype values the SPs write. */
const SOURCE_FILTERS = [
  "SupplierBalances",
  "PurchaseEntry",
  "ExpenseEntry",
  "SupplierPaymentsPage",
] as const

/**
 * The screen a payment was entered from, in words. sourcetype is stored as a
 * component name -- "SupplierBalances", "PurchaseEntry" -- which is fine in the
 * database and wrong in front of a user.
 */
const SOURCE_LABELS: Record<string, string> = {
  SupplierBalances: "Supplier Balances",
  PurchaseEntry: "Purchase entry",
  ExpenseEntry: "Expense entry",
  SupplierPaymentsPage: "Supplier Payments",
}

export function sourceLabel(t: string | null | undefined): string {
  const s = (t ?? "").trim()
  if (!s) return "—"
  return SOURCE_LABELS[s] ?? s
}

const PAYABLE_TYPE_LABELS: Record<string, string> = {
  RawMaterialPurchase: "Purchase",
  FlockBatch: "Flock batch",
  Expense: "Expense",
  Purchase: "Purchase",
  // Restaurant (migration 329): an unpaid capital investment.
  AssetCost: "Capital investment",
}

export function payableTypeLabel(t: string | null | undefined): string {
  const s = (t ?? "").trim()
  if (!s) return "—"
  return PAYABLE_TYPE_LABELS[s] ?? s
}


export interface PaymentsLedgerPageProps {
  module: BalanceModule
  /** Company type this page belongs to; other types are redirected away. */
  companyType: "Poultry" | "Water" | "Generic" | "Restaurant" | "Hotel" | "Livestock"
  /** Header icon colour. Optional; defaults to amber as before. */
  iconClassName?: string
  /** Route to a supplier's profile. */
  partyHref: (partyId: number) => string
  /** Route to a payable document, or null when it has no page of its own. */
  documentHref: (allocation: Pick<PaymentAllocationRow, "documentType" | "documentId">) => string | null
  /** Names for the cash accounts payments were made from. */
  loadCashAccounts: () => Promise<{ id: number; name: string }[]>
  permissions: { view: string; reverse: string }
  /**
   * "records" gives Restaurant and Hotel Poultry's Expenses pagination footer.
   * Omitted (Poultry, Water, Generic) = unchanged.
   */
  pagerVariant?: "compact" | "records"
  /** 370: extra header actions (Poultry: Record supplier payment); reload refreshes the list. */
  headerActions?: (reload: () => void) => React.ReactNode
  /**
   * 493 (Generic): one more filter (the Project / Contract filter), shown above
   * the everyday filters, and the test it applies to each payment. Absent = unchanged.
   */
  extraFilter?: {
    control: React.ReactNode
    matches: (row: PaymentHistoryRow) => boolean
    /** An extra column (Generic: Project / contract), shown only when given. */
    column?: { title: string; cell: (row: PaymentHistoryRow) => React.ReactNode }
  }
}

export function PaymentsLedgerPage({
  module, companyType, partyHref, documentHref, loadCashAccounts, permissions, iconClassName, pagerVariant, headerActions,
  extraFilter,
}: PaymentsLedgerPageProps) {
  const fmt = useFmt()
  const router = useRouter()
  const { toast } = useToast()
  const logout = useLogout()
  const { can, isLoading: permsLoading } = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)

  const [rows, setRows] = useState<PaymentHistoryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [accounts, setAccounts] = useState<{ id: number; name: string }[]>([])

  // paymentId -> its allocations. Filled lazily: on expand for a multi-item
  // payment, and eagerly for the single-item payments on the CURRENT PAGE so
  // their inline columns can be filled. Bounded by the page size, and cached, so
  // a farm with 2,000 payments does not make 2,000 requests.
  const [allocations, setAllocations] = useState<Record<string, PaymentAllocationRow[]>>({})
  const [expanded, setExpanded] = useState<string | null>(null)

  // The payment being reversed, in a modal (the same shape as reversing a customer debt).
  const [reversing, setReversing] = useState<PaymentHistoryRow | null>(null)
  const [reason, setReason] = useState("")
  const [reverseBusy, setReverseBusy] = useState(false)
  const [reverseError, setReverseError] = useState<string | null>(null)
  const openReverse = (row: PaymentHistoryRow) => { setReversing(row); setReason(""); setReverseError(null) }

  const [search, setSearch] = useState("")
  const [period, setPeriod] = useState("all")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  // Company Setup → Default period (All time when the company chose none).
  useCompanyPeriodDefault(from, to, (f, t) => { setFrom(f); setTo(t); setPeriod(rangeToPeriod(f, t)) })
  const [supplierFilter, setSupplierFilter] = useState("all")
  const [methodFilter, setMethodFilter] = useState("all")
  const [accountFilter, setAccountFilter] = useState("all")
  const [sourceFilter, setSourceFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState("all")
  const [appliedToFilter, setAppliedToFilter] = useState("all")
  const [payableTypeFilter, setPayableTypeFilter] = useState("all")
  const [minAmount, setMinAmount] = useState("")
  const [maxAmount, setMaxAmount] = useState("")
  const [showMore, setShowMore] = useState(false)

  const canView = can(permissions.view)
  const canReverse = can(permissions.reverse)
  // 521: a Generic payment made with a purchase is reversed with the purchase,
  // on Inventory & Purchases only (the database refuses it here too).
  const reversedElsewhere = (r: PaymentHistoryRow) => module === "generic" && r.sourceType === "PurchaseEntry"

  const load = useCallback(async () => {
    setLoading(true)
    try {
      // Only the date range goes to the server — it is the only filter the
      // history SP takes, and it is the one that actually bounds the result set.
      // Everything else is applied below over rows already in hand, which is how
      // BalancesPage filters payment method too.
      const list = await listPayments(module, "supplier", { from: from || null, to: to || null })
      setRows(list)
      // Allocations belong to payments; a refetch must not leave stale ones behind.
      setAllocations({})
      setExpanded(null)
    } catch (e: any) {
      toast({ title: "Could not load payments", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, from, to])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await loadCashAccounts()
        if (!cancelled) setAccounts(list)
      } catch {
        if (!cancelled) setAccounts([])
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module])

  const accountName = useCallback(
    (id?: number | null) => (id ? (accounts.find((a) => a.id === id)?.name ?? `Account #${id}`) : "—"),
    [accounts],
  )

  // Options come from the whole loaded set, not the filtered view: options that
  // disappear as you filter make the filter impossible to change your mind about.
  const supplierOptions = useMemo(() => {
    const seen = new Map<number, string>()
    for (const r of rows) if (r.partyId) seen.set(r.partyId, r.partyName ?? `Supplier #${r.partyId}`)
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [rows])
  // Payments with no supplier get their own option, like Walk-in on Customer Payments.
  const hasNoSupplier = useMemo(() => rows.some((r) => !r.partyId), [rows])

  const methodOptions = useMemo(
    () => [...new Set(rows.map((r) => (r.paymentMethod ?? "").trim()).filter(Boolean))].sort(),
    [rows],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const min = minAmount.trim() === "" ? null : Number(minAmount)
    const max = maxAmount.trim() === "" ? null : Number(maxAmount)

    return rows.filter((r) => {
      if (supplierFilter === "none" ? !!r.partyId : supplierFilter !== "all" && String(r.partyId ?? "") !== supplierFilter) return false
      if (methodFilter !== "all" && (r.paymentMethod ?? "") !== methodFilter) return false
      if (accountFilter !== "all" && String(r.cashAccountId ?? "") !== accountFilter) return false
      if (sourceFilter !== "all" && (r.sourceType ?? "") !== sourceFilter) return false
      if (statusFilter !== "all" && r.status !== statusFilter) return false
      if (appliedToFilter === "single" && r.allocationCount !== 1) return false
      if (appliedToFilter === "multiple" && r.allocationCount <= 1) return false
      if (min !== null && !Number.isNaN(min) && r.totalAmount < min) return false
      if (max !== null && !Number.isNaN(max) && r.totalAmount > max) return false
      if (extraFilter && !extraFilter.matches(r)) return false

      // Payable type can only be judged once the allocation is known. A row whose
      // allocation has not been fetched is KEPT rather than hidden — filtering a
      // row out because we have not looked at it yet would silently change the
      // totals as the page loads.
      if (payableTypeFilter !== "all") {
        const allocs = allocations[r.paymentId]
        if (allocs && !allocs.some((a) => a.documentType === payableTypeFilter)) return false
      }

      if (q) {
        const allocs = allocations[r.paymentId] ?? []
        const hay = [
          r.partyName, r.reference, r.notes, r.sourceType, r.paymentId,
          ...allocs.map((a) => a.reference), ...allocs.map((a) => a.label),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [
    rows, search, supplierFilter, methodFilter, accountFilter, sourceFilter,
    statusFilter, appliedToFilter, payableTypeFilter, minAmount, maxAmount, allocations, extraFilter,
  ])

  const pg = usePagination(filtered, 10)

  // How many of the folded-away filters are currently narrowing the list. A
  // filter you cannot see is a filter you will not think of when a payment you
  // expected is not there, so the toggle wears the number.
  const moreFiltersActive = useMemo(
    () =>
      [methodFilter, accountFilter, sourceFilter, appliedToFilter, payableTypeFilter]
        .filter((v) => v !== "all").length
      + [from, to, minAmount.trim(), maxAmount.trim()].filter(Boolean).length,
    [methodFilter, accountFilter, sourceFilter, appliedToFilter, payableTypeFilter,
     from, to, minAmount, maxAmount],
  )

  // Fill in the inline allocation columns for the single-item payments on this
  // page. One small request each, once per payment for the life of the page.
  useEffect(() => {
    const wanted = pg.pageItems.filter((r) => r.allocationCount === 1 && !allocations[r.paymentId])
    if (wanted.length === 0) return
    let cancelled = false
    ;(async () => {
      const results = await Promise.all(
        wanted.map(async (r) => {
          try {
            const detail = await getPayment(module, "supplier", r.paymentId)
            return [r.paymentId, detail.allocations] as const
          } catch {
            // A row whose allocation will not load still shows its payment
            // columns; the inline detail just stays blank.
            return [r.paymentId, [] as PaymentAllocationRow[]] as const
          }
        }),
      )
      if (cancelled) return
      setAllocations((prev) => {
        const next = { ...prev }
        for (const [id, allocs] of results) next[id] = allocs
        return next
      })
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pg.pageItems, module])

  const toggle = async (row: PaymentHistoryRow) => {
    if (expanded === row.paymentId) { setExpanded(null); return }
    setExpanded(row.paymentId)
    if (allocations[row.paymentId]) return
    try {
      const detail = await getPayment(module, "supplier", row.paymentId)
      setAllocations((prev) => ({ ...prev, [row.paymentId]: detail.allocations }))
    } catch (e: any) {
      toast({ title: "Could not load allocation", description: e?.message ?? String(e), variant: "destructive" })
    }
  }

  /** The one allocation behind a single-item payment, if we have it yet. */
  const soleAllocation = (row: PaymentHistoryRow): PaymentAllocationRow | null => {
    if (row.allocationCount !== 1) return null
    const allocs = allocations[row.paymentId]
    return allocs && allocs.length === 1 ? allocs[0] : null
  }

  const doReverse = async () => {
    const row = reversing
    if (!row || !reason.trim()) return
    setReverseBusy(true); setReverseError(null)
    try {
      await reversePayment(module, "supplier", row.paymentId, reason.trim())
      toast({ title: "Payment reversed", description: `${fmt(row.totalAmount)} put back on the balance.` })
      setReversing(null)
      setReason("")
      await load()
    } catch (e: any) {
      // Kept in the modal so the reason is not lost and they can try again.
      setReverseError(e?.message ?? String(e))
    } finally {
      setReverseBusy(false)
    }
  }

  const resetFilters = () => {
    setSearch(""); setPeriod("all"); setFrom(""); setTo("")
    setSupplierFilter("all"); setMethodFilter("all"); setAccountFilter("all")
    setSourceFilter("all"); setStatusFilter("all"); setAppliedToFilter("all")
    setPayableTypeFilter("all"); setMinAmount(""); setMaxAmount("")
  }

  const EXPORT_HEADERS = [
    "Date", "Payment #", "Supplier", "Payable #", "Payable type", "Payable total",
    "Payment amount", "Balance before", "Applied", "Balance after", "Applied to",
    "Method", "Cash account", "Reference", "Source", "Paid by", "Status",
  ]

  const exportRows = () =>
    filtered.map((r) => {
      const a = soleAllocation(r)
      const multi = r.allocationCount > 1
      return [
        fmtDateTime(r.paymentDate, r),
        r.paymentId,
        r.partyName ?? "—",
        multi ? "Multiple" : (a?.reference ?? a?.documentId ?? "—"),
        multi ? "Multiple" : payableTypeLabel(a?.documentType),
        multi ? "" : (a ? a.documentTotal.toFixed(2) : ""),
        r.totalAmount.toFixed(2),
        multi ? "" : (a ? a.balanceBefore.toFixed(2) : ""),
        multi ? r.totalAmount.toFixed(2) : (a ? a.amountApplied.toFixed(2) : ""),
        multi ? "" : (a ? a.balanceAfter.toFixed(2) : ""),
        `${r.allocationCount} item${r.allocationCount === 1 ? "" : "s"}`,
        r.paymentMethod ?? "—",
        accountName(r.cashAccountId),
        r.reference ?? "—",
        sourceLabel(r.sourceType),
        r.createdBy ?? "—",
        r.status,
      ]
    })

  const onExportCsv = () => downloadCsv("supplier-payments", EXPORT_HEADERS, exportRows())

  const onExportPdf = async () => {
    const posted = filtered.filter((r) => r.status === "Posted")
    await exportTableToPdf({
      title: "Supplier Payments",
      filename: "supplier-payments",
      orientation: "landscape",
      fromDate: from || undefined,
      toDate: to || undefined,
      summaryCards: [
        { label: "Payments", value: String(filtered.length) },
        { label: "Total paid", value: fmt(posted.reduce((s, r) => s + r.totalAmount, 0)), accent: "rose" },
        { label: "Reversed", value: String(filtered.filter((r) => r.status === "Reversed").length) },
      ],
      columns: EXPORT_HEADERS.map((h) => ({ header: h, dataKey: h })),
      rows: exportRows(),
    })
  }

  if (!permsLoading && !canView) {
    return (
      <div className="flex h-screen bg-slate-50">
        <DashboardSidebar onLogout={logout} />
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <DashboardHeader />
          <main className="flex-1 overflow-auto p-6">
            <Card><CardContent className="p-8 text-center text-slate-500">
              You do not have access to supplier payments.
            </CardContent></Card>
          </main>
        </div>
      </div>
    )
  }

  const postedTotal = filtered
    .filter((r) => r.status === "Posted")
    .reduce((s, r) => s + r.totalAmount, 0)

  // The visible table answers the question the page is for: what was paid, to
  // whom, against what, out of which account. Everything else — the payable's
  // own total, the balance before and after, which screen it was entered from
  // and by whom — is audit detail, and it lives one click down rather than in
  // nineteen columns the user has to scroll sideways through. Nothing is lost:
  // the expanded panel and both exports still carry all of it.
  const desktopTable = (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8" />
            <TableHead>Date</TableHead>
            <TableHead>Payment #</TableHead>
            <TableHead>Supplier</TableHead>
            {extraFilter?.column && <TableHead>{extraFilter.column.title}</TableHead>}
            <TableHead>Paid against</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead>Method</TableHead>
            <TableHead>Cash account</TableHead>
            <TableHead>Reference</TableHead>
            <TableHead>Status</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {pg.pageItems.map((row) => {
            const isReversed = row.status === "Reversed"
            const multi = row.allocationCount > 1
            const a = soleAllocation(row)
            const isOpen = expanded === row.paymentId
            const allocs = allocations[row.paymentId]

            return (
              <Fragment key={row.paymentId}>
                <TableRow className={isReversed ? "text-slate-400" : undefined}>
                  <TableCell>
                    {/* Every row expands now, single-item ones included: the
                        panel carries the balance figures and the provenance
                        that used to sit in columns, so the click pays. */}
                    <button type="button" onClick={() => toggle(row)} aria-label="Show allocation">
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {fmtDateTime(row.paymentDate, row)}
                  </TableCell>
                  <TableCell className="font-medium whitespace-nowrap">SPAY-{row.paymentId}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {row.partyId ? (
                      <button
                        type="button"
                        className="text-sky-700 hover:underline"
                        onClick={() => router.push(partyHref(row.partyId!))}
                      >
                        {row.partyName ?? `#${row.partyId}`}
                      </button>
                    ) : (
                      <span className="text-slate-400">No supplier</span>
                    )}
                  </TableCell>
                  {extraFilter?.column && <TableCell>{extraFilter.column.cell(row)}</TableCell>}

                  {/* One item names it and says what kind; several say how many. */}
                  <TableCell className="whitespace-nowrap">
                    {multi ? (
                      <span className="text-slate-500">{row.allocationCount} items</span>
                    ) : (
                      <>
                        {a?.reference ?? (a ? `#${a.documentId}` : "—")}
                        {a && (
                          <span className="ml-1.5 text-xs text-slate-500">
                            {payableTypeLabel(a.documentType)}
                          </span>
                        )}
                      </>
                    )}
                  </TableCell>
                  <TableCell className={`text-right font-semibold ${isReversed ? "line-through" : ""}`}>
                    {fmt(row.totalAmount)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{row.paymentMethod ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{accountName(row.cashAccountId)}</TableCell>
                  <TableCell className="whitespace-nowrap">{row.reference ?? "—"}</TableCell>
                  <TableCell>
                    {isReversed
                      ? <Badge variant="outline" className="text-slate-500">Reversed</Badge>
                      : <Badge variant="secondary">Posted</Badge>}
                    {(module === "poultry" || module === "water") && <PaymentPLBadge row={row} side="supplier" className="mt-1 block w-fit" />}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {!multi && a && documentHref(a) && (
                      <Button variant="ghost" size="sm" onClick={() => router.push(documentHref(a)!)} title="Open the item this paid">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {(module === "poultry" || module === "water") && (
                      <PaymentPLToggle row={row} side="supplier" onChanged={() => { void load() }} className="mr-1" />
                    )}
                    {canReverse && !isReversed && !reversedElsewhere(row) && (
                      <Button variant="ghost" size="sm" onClick={() => openReverse(row)}>
                        <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Reverse
                      </Button>
                    )}
                    {!isReversed && reversedElsewhere(row) && (
                      <span className="text-xs italic text-slate-400" title="Reverse the purchase on Inventory & Purchases">
                        Reverse via purchase
                      </span>
                    )}
                    {(() => { const t = paymentImpactTarget(module, "supplier", row); return t && <ViewImpactButton type={t.type} id={t.id} /> })()}
                  </TableCell>
                </TableRow>

                {isReversed && row.reversalReason && (
                  <TableRow>
                    <TableCell />
                    <TableCell colSpan={extraFilter?.column ? 11 : 10} className="py-1 text-xs text-slate-500">
                      Reversed{row.reversedBy ? ` by ${row.reversedBy}` : ""}
                      {row.reversedAt ? ` on ${fmtInstant(row.reversedAt)}` : ""}: {row.reversalReason}
                    </TableCell>
                  </TableRow>
                )}

                {isOpen && (
                  <TableRow>
                    <TableCell />
                    <TableCell colSpan={extraFilter?.column ? 11 : 10} className="py-2">
                      {!allocs ? (
                        <span className="flex items-center gap-2 text-sm text-slate-500">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading allocation…
                        </span>
                      ) : (
                        <div className="space-y-2">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Type</TableHead>
                                <TableHead>Purchase / Expense #</TableHead>
                                <TableHead>Item</TableHead>
                                <TableHead>Date</TableHead>
                                <TableHead className="text-right">Payable total</TableHead>
                                <TableHead className="text-right">Balance before</TableHead>
                                <TableHead className="text-right">Applied</TableHead>
                                <TableHead className="text-right">Balance after</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead />
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {allocs.map((al) => (
                                <TableRow key={al.allocationId}>
                                  <TableCell>{payableTypeLabel(al.documentType)}</TableCell>
                                  <TableCell className="font-medium">{al.reference ?? `#${al.documentId}`}</TableCell>
                                  <TableCell className="text-slate-600">{al.label ?? "—"}</TableCell>
                                  <TableCell>{al.documentDate ? fmtDateTime(al.documentDate, al) : "—"}</TableCell>
                                  <TableCell className="text-right">{fmt(al.documentTotal)}</TableCell>
                                  <TableCell className="text-right text-slate-500">{fmt(al.balanceBefore)}</TableCell>
                                  <TableCell className="text-right font-medium">{fmt(al.amountApplied)}</TableCell>
                                  <TableCell className="text-right">{fmt(al.balanceAfter)}</TableCell>
                                  <TableCell>
                                    {al.status === "Reversed"
                                      ? <Badge variant="outline" className="text-slate-500">Reversed</Badge>
                                      : <Badge variant="secondary">Posted</Badge>}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    {documentHref(al) && (
                                      <Button variant="ghost" size="sm" onClick={() => router.push(documentHref(al)!)}>
                                        <ExternalLink className="h-3.5 w-3.5" />
                                      </Button>
                                    )}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                          {/* Where the payment came from. "SupplierBalances" and
                              "PurchaseEntry" are screen names, not something a
                              user should have to read in a column header. */}
                          <p className="text-xs text-slate-500">
                            Entered from {sourceLabel(row.sourceType)}
                            {row.createdBy ? ` by ${row.createdBy}` : ""}
                          </p>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h1 className="mb-1 flex items-center gap-2 text-2xl font-semibold text-slate-900">
              <Receipt className={iconClassName ? `h-6 w-6 ${iconClassName}` : "h-6 w-6 text-amber-600"} />
              Supplier Payments
            </h1>
            {headerActions?.(() => { void load() })}
          </div>
          <p className="mb-4 text-sm text-slate-500">
            Track payments made to suppliers and apply them to unpaid or partially paid purchases and expenses.
          </p>

          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card><CardContent className="p-4">
              <div className="text-xs text-slate-500">Payments</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">{filtered.length}</div>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <div className="text-xs text-slate-500">Total paid</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">{fmt(postedTotal)}</div>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <div className="text-xs text-slate-500">Across several items</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">
                {filtered.filter((r) => r.allocationCount > 1).length}
              </div>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <div className="text-xs text-slate-500">Reversed</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">
                {filtered.filter((r) => r.status === "Reversed").length}
              </div>
            </CardContent></Card>
          </div>

          {/* Thirteen filters in three full-width rows pushed the table below
              the fold. The four that get used every day stay on one line; the
              rest fold away behind a toggle that says how many of them are
              currently narrowing the list, so a hidden filter can never be the
              silent reason a payment is missing. */}
          <Card className="mb-4">
            <CardContent className="space-y-3 p-3">
              {extraFilter && <div className="flex flex-wrap items-end gap-2">{extraFilter.control}</div>}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-12">
                <div className="space-y-1 lg:col-span-4">
                  <Label htmlFor="sp-search" className="text-xs text-slate-500">Search</Label>
                  <Input
                    id="sp-search" value={search} onChange={(e) => setSearch(e.target.value)}
                    className="h-8"
                    placeholder="Supplier, payment #, item, reference"
                  />
                </div>
                <div className="space-y-1 lg:col-span-3">
                  <Label className="text-xs text-slate-500">Supplier</Label>
                  <Select value={supplierFilter} onValueChange={setSupplierFilter}>
                    <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All suppliers</SelectItem>
                      {supplierOptions.map((s) => (
                        <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                      ))}
                      {hasNoSupplier && <SelectItem value="none">No supplier</SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 lg:col-span-3">
                  <Label className="text-xs text-slate-500">Period</Label>
                  <Select
                    value={period}
                    onValueChange={(v) => {
                      setPeriod(v)
                      const range = periodToRange(v as any)
                      setFrom(range?.from ?? "")
                      setTo(range?.to ?? "")
                    }}
                  >
                    <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All time</SelectItem>
                      <SelectSeparator />
                      {PERIOD_GROUPS.map((g) => (
                        <SelectGroup key={g.label}>
                          {g.options.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 lg:col-span-2">
                  <Label className="text-xs text-slate-500">Status</Label>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="Posted">Posted</SelectItem>
                      <SelectItem value="Reversed">Reversed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {showMore && (
                <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="space-y-1">
                    <Label htmlFor="sp-from" className="text-xs text-slate-500">From</Label>
                    <Input
                      id="sp-from" type="date" value={from} className="h-8"
                      onChange={(e) => { setFrom(e.target.value); setPeriod(rangeToPeriod(e.target.value, to) ?? "custom") }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="sp-to" className="text-xs text-slate-500">To</Label>
                    <Input
                      id="sp-to" type="date" value={to} className="h-8"
                      onChange={(e) => { setTo(e.target.value); setPeriod(rangeToPeriod(from, e.target.value) ?? "custom") }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-500">Payment method</Label>
                    <Select value={methodFilter} onValueChange={setMethodFilter}>
                      <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All methods</SelectItem>
                        {methodOptions.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-500">Cash account</Label>
                    <Select value={accountFilter} onValueChange={setAccountFilter}>
                      <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All accounts</SelectItem>
                        {accounts.map((a) => (
                          <SelectItem key={a.id} value={String(a.id)}>{a.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-500">Entered from</Label>
                    <Select value={sourceFilter} onValueChange={setSourceFilter}>
                      <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Anywhere</SelectItem>
                        {SOURCE_FILTERS.map((s) => <SelectItem key={s} value={s}>{sourceLabel(s)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-500">Payable type</Label>
                    <Select value={payableTypeFilter} onValueChange={setPayableTypeFilter}>
                      <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All types</SelectItem>
                        <SelectItem value="RawMaterialPurchase">Purchase</SelectItem>
                        <SelectItem value="FlockBatch">Flock batch</SelectItem>
                        <SelectItem value="Expense">Expense</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-xs text-slate-500">Applied to</Label>
                    <Select value={appliedToFilter} onValueChange={setAppliedToFilter}>
                      <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Any number of items</SelectItem>
                        <SelectItem value="single">A single item</SelectItem>
                        <SelectItem value="multiple">Several items</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="sp-min" className="text-xs text-slate-500">Min amount</Label>
                    <Input id="sp-min" type="number" className="h-8" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="0" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="sp-max" className="text-xs text-slate-500">Max amount</Label>
                    <Input id="sp-max" type="number" className="h-8" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} placeholder="Any" />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" className="h-8" onClick={() => setShowMore((v) => !v)}>
                  <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
                  {showMore ? "Fewer filters" : "More filters"}
                  {moreFiltersActive > 0 && (
                    <Badge variant="secondary" className="ml-1.5 px-1.5">{moreFiltersActive}</Badge>
                  )}
                </Button>
                <Button variant="outline" size="sm" className="h-8" onClick={resetFilters}>Reset</Button>
                <div className="flex-1" />
                <Button variant="outline" size="sm" className="h-8" onClick={onExportCsv} disabled={filtered.length === 0}>
                  <Download className="mr-1.5 h-3.5 w-3.5" /> CSV
                </Button>
                <Button variant="outline" size="sm" className="h-8" onClick={onExportPdf} disabled={filtered.length === 0}>
                  <FileText className="mr-1.5 h-3.5 w-3.5" /> PDF
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-0">
              {loading ? (
                <div className="flex items-center gap-2 p-6 text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading payments…
                </div>
              ) : (
                <MobileCardList
                  items={pg.pageItems}
                  pagination={{ ...pg.paginationProps, variant: pagerVariant }}
                  defaultOpen
                  striped
                  stripeAccent="blue"
                  getKey={(r) => r.paymentId}
                  primary={(r) => `SPAY-${r.paymentId}`}
                  secondary={(r) => (
                    <>
                      {r.partyName ?? "No supplier"} · {fmtDateTime(r.paymentDate, r)}
                    </>
                  )}
                  highlights={(r) => [
                    // What was paid, and what it was paid against. The amount
                    // used to hang off the payment number in the title, where
                    // the figure the card exists to state read as part of a
                    // reference code.
                    { label: "Paid", value: fmt(r.totalAmount), accent: "blue" },
                    {
                      label: "Applied to",
                      value: `${r.allocationCount} item${r.allocationCount === 1 ? "" : "s"}`,
                      accent: "violet",
                    },
                  ]}
                  trailing={(r) => (
                    <span className="flex flex-col items-end gap-1">
                      {r.status === "Reversed"
                        ? <Badge variant="outline" className="text-slate-500">Reversed</Badge>
                        : <Badge variant="secondary">Posted</Badge>}
                      {(module === "poultry" || module === "water") && <PaymentPLBadge row={r} side="supplier" />}
                    </span>
                  )}
                  details={(r) => {
                    const a = soleAllocation(r)
                    const multi = r.allocationCount > 1
                    return [
                      { label: "Purchase / Expense #", value: multi ? "Multiple" : (a?.reference ?? "—") },
                      { label: "Payable type", value: multi ? "Multiple" : payableTypeLabel(a?.documentType) },
                      { label: "Balance before", value: multi || !a ? "—" : fmt(a.balanceBefore) },
                      { label: "Applied", value: multi ? fmt(r.totalAmount) : a ? fmt(a.amountApplied) : "—" },
                      { label: "Balance after", value: multi || !a ? "—" : fmt(a.balanceAfter) },
                      { label: "Method", value: r.paymentMethod ?? "—" },
                      { label: "Cash account", value: accountName(r.cashAccountId) },
                      { label: "Reference", value: r.reference ?? "—" },
                      { label: "Entered from", value: sourceLabel(r.sourceType) },
                      { label: "Paid by", value: r.createdBy ?? "—" },
                      ...(extraFilter?.column ? [{ label: extraFilter.column.title, value: extraFilter.column.cell(r) }] : []),
                    ]
                  }}
                  actions={(r) => (
                    <>
                      {canReverse && r.status === "Posted" && !reversedElsewhere(r) && (
                        <Button
                          size="sm" variant="outline" className="h-10 flex-1"
                          onClick={() => openReverse(r)}
                        >
                          <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Reverse
                        </Button>
                      )}
                      {(module === "poultry" || module === "water") && (
                        <PaymentPLToggle row={r} side="supplier" onChanged={() => { void load() }} className="h-10 flex-1" />
                      )}
                      {(() => { const t = paymentImpactTarget(module, "supplier", r); return t && <ViewImpactButton type={t.type} id={t.id} label className="h-10 flex-1 border bg-white" /> })()}
                    </>
                  )}
                  emptyState={
                    <div className="p-8 text-center text-slate-500">
                      No supplier payments match these filters.
                    </div>
                  }
                  desktopTable={desktopTable}
                />
              )}
            </CardContent>
          </Card>
        </main>
      </div>

      <Dialog open={!!reversing} onOpenChange={(o) => { if (!o && !reverseBusy) setReversing(null) }}>
        <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
          <DialogHeader>
            <FormDialogTitle icon={Undo2} color="red">
              Reverse {reversing?.paymentNumber ?? "this payment"}?
            </FormDialogTitle>
            <DialogDescription>
              {reversing && `${fmt(reversing.totalAmount)} to ${reversing.partyName ?? "the supplier"}. `}
              {!reversing?.allocationCount
                ? "It was not applied to any purchase, so only the cash movement is undone. "
                : `The balance is restored on ${reversing.allocationCount === 1 ? "the item" : `all ${reversing.allocationCount} items`} it paid and the cash movement is undone. `}
              The payment stays in the history, marked Reversed.
            </DialogDescription>
          </DialogHeader>
          <div className="min-w-0 space-y-4 text-sm">
            {reversing && (
              <FormSection title="This reversal will" color="amber" tinted columns={1}>
                <div className="flex items-center justify-between gap-2 rounded-md border bg-white p-3">
                  <span className="text-slate-500">{reversing.partyName ?? "the supplier"}</span>
                  <span className="font-semibold tabular-nums">{fmt(reversing.totalAmount)}</span>
                </div>
              </FormSection>
            )}
            <FormSection title="Reason" color="slate" tinted columns={1}>
              <div className="space-y-1">
                <Label htmlFor="sp-reverse-reason">Reason *</Label>
                <ReasonSelect id="sp-reverse-reason" options={REVERSAL_REASONS} value={reason} onChange={setReason} />
              </div>
            </FormSection>
            {reverseError && <p className="rounded-md bg-red-50 p-2.5 text-red-700">{reverseError}</p>}
          </div>
          <FormDialogFooter onCancel={() => setReversing(null)} cancelDisabled={reverseBusy}>
            <Button className={cn("px-6", FORM_DIALOG_PRIMARY.red)} onClick={doReverse} disabled={reverseBusy || !reason.trim()}>
              {reverseBusy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Reverse payment{reversing ? ` · ${fmt(reversing.totalAmount)}` : ""}
            </Button>
          </FormDialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
