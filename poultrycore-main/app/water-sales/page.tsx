"use client"

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { toastFormGuide } from "@/lib/utils/validation-toast"
import { cn } from "@/lib/utils"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { usePagination } from "@/hooks/use-pagination"
import { ListFilters, filterByDateAndSearch } from "@/components/ui/list-filters"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Plus, Loader2, ShoppingCart, X, Wallet, CheckCircle2, Receipt, History, Undo2, RotateCcw } from "lucide-react"
// 458: a saved sale is reversed (never deleted), with the poultry dialog.
import { ReverseSaleDialog, type ReverseSaleResult } from "@/components/sales/reverse-sale-dialog"
import { getUserContext } from "@/lib/api/config"
import { PaymentHistoryDialog } from "@/components/balances/payment-history-dialog"
// 424: customer credit can pay a water sale too (an allocation, no new cash).
import { ApplyCreditDialog, type ApplyCreditTarget } from "@/components/sales/apply-credit-dialog"
import { listCustomerCredit } from "@/lib/api/customer-credit"
import { getSelectedCurrency } from "@/lib/utils/currency"
import { usePermissions } from "@/hooks/use-permissions"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  listWaterSales, getWaterSale, createWaterSale, isReversedWaterSale,
  listWaterProducts, listWaterCustomers, recordWaterPayment,
  updatePendingWaterSale, isWaterSaleSubmitted,
  type WaterSale, type WaterSaleItem, type WaterProduct, type WaterCustomer,
} from "@/lib/api/water"
// 528: water sales by staff who cannot approve them wait for approval.
import { getSaleApproval, listPendingSales, type PendingSale, type SaleApprovalInfo } from "@/lib/api/sale"
import { PendingSaleActions, PendingStatusBadge, SaleApprovalSwitch, pendingField } from "@/components/sales/pending-sales-panel"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

// Migration 084: per-line selling unit so the operator can sell the same
// product by bag OR by sachet. Stock is deducted in BaseQuantity (sachets) on
// the backend.
interface DraftItem { waterProductId: number; quantity: number; unitPrice: number; productName?: string; sellingUnit?: string }

// Build the selling-unit options for a product. Sachet products expose both
// 'Bag' and 'Sachet'; non-sachet products fall back to their own Unit (or 'Unit').
function unitOptionsFor(p?: WaterProduct | null): string[] {
  if (!p) return ["Unit"]
  if (p.isSachetProduct) return ["Bag", "Sachet"]
  return [p.unit ?? "Unit"]
}

// Pick a default price for a (product, sellingUnit) pair using the new
// BagPrice / SachetPrice columns from migration 084, falling back to UnitPrice.
function priceFor(p: WaterProduct, sellingUnit: string): number {
  if (p.isSachetProduct) {
    if (sellingUnit === "Bag")    return p.bagPrice    ?? p.unitPrice
    if (sellingUnit === "Sachet") return p.sachetPrice ?? p.unitPrice
  }
  return p.unitPrice
}

function WaterSalesPageInner() {
  const router = useRouter()
  const { toast } = useToast()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const searchParams = useSearchParams()
  const logout = useLogout()

  const [sales, setSales] = useState<WaterSale[]>([])
  const [products, setProducts] = useState<WaterProduct[]>([])
  const [customers, setCustomers] = useState<WaterCustomer[]>([])
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [loading, setLoading] = useState(true)
  // 458: Reverse / Edit & repost. "correct" reverses, then opens New sale filled in from it.
  const [reverseTarget, setReverseTarget] = useState<{ sale: WaterSale; mode: "reverse" | "correct" } | null>(null)
  // A reversed sale never LOOKS deleted: the list shows everything by default.
  const [statusFilter, setStatusFilter] = useState<"All" | "Active" | "Reversed">("All")
  // Edit & repost: the reversed sale the New sale dialog is correcting.
  const [draftCorrects, setDraftCorrects] = useState<WaterSale | null>(null)
  // ?saleId= from Customer Balances -> Open sale. Held in state rather than read
  // from the URL on every render so clearing it needs no navigation.
  const [focusSaleId, setFocusSaleId] = useState<number | null>(null)

  // 528: sales sent for approval. Tabs above the filters; "All" is the sales
  // list as always with waiting / rejected ones on top.
  const [approvalInfo, setApprovalInfo] = useState<SaleApprovalInfo | null>(null)
  const [pendingRows, setPendingRows] = useState<PendingSale[]>([])
  const [approvalTab, setApprovalTab] = useState<"All" | "Waiting" | "Rejected" | "Approved" | "Withdrawn">("All")
  const [editingPending, setEditingPending] = useState<PendingSale | null>(null)
  const loadApproval = useCallback(async () => {
    const farmId = getUserContext().farmId
    if (!farmId) return
    try { setApprovalInfo(await getSaleApproval(farmId, "water")) } catch { setApprovalInfo(null) }
    try { setPendingRows(await listPendingSales(farmId, null, "water")) } catch { setPendingRows([]) }
  }, [])
  useEffect(() => { void loadApproval() }, [loadApproval])
  const approvedSaleIds = useMemo(
    () => new Set(pendingRows.filter((r) => r.status === "Approved" && r.postedSaleId).map((r) => r.postedSaleId as number)),
    [pendingRows])
  const approvalCounts = useMemo(() => ({
    Waiting: pendingRows.filter((r) => r.status === "Waiting" || r.status === "Approving").length,
    Rejected: pendingRows.filter((r) => r.status === "Rejected").length,
  }), [pendingRows])
  const showApprovalTabs = !!(approvalInfo?.active || approvalInfo?.isOwner || pendingRows.length > 0)

  useEffect(() => {
    const sid = Number(searchParams.get("saleId"))
    setFocusSaleId(Number.isFinite(sid) && sid > 0 ? sid : null)
  }, [searchParams])

  const clearSaleFocus = () => {
    setFocusSaleId(null)
    router.replace("/water-sales", { scroll: false })
  }

  const visibleSales = useMemo(
    () => {
      // Narrowing to the one sale is the point of the link, so it wins over the
      // other filters. The banner above the table offers the way back out.
      if (focusSaleId !== null) return sales.filter((s) => s.waterSaleId === focusSaleId)
      // 528: Waiting / Rejected / Withdrawn are not sales; Approved = those that came through approval.
      if (approvalTab === "Waiting" || approvalTab === "Rejected" || approvalTab === "Withdrawn") return []
      const byStatus = sales.filter((s) =>
        approvalTab === "Approved" && !approvedSaleIds.has(s.waterSaleId) ? false
        : statusFilter === "All" ? true
        : statusFilter === "Reversed" ? isReversedWaterSale(s)
        : s.status !== "Cancelled")
      return filterByDateAndSearch(byStatus, {
        search, dateFrom, dateTo,
        searchKeys: ["customerName", "status", "notes"],
        dateKey: "saleDate",
      })
    },
    [sales, search, dateFrom, dateTo, focusSaleId, statusFilter, approvalTab, approvedSaleIds],
  )

  // 528: the waiting rows shown, filtered like the sales.
  const visiblePending = useMemo(() => {
    if (focusSaleId !== null || approvalTab === "Approved") return []
    if (approvalTab === "All" && statusFilter === "Reversed") return []
    const q = search.trim().toLowerCase()
    return pendingRows.filter((r) => {
      const waiting = r.status === "Waiting" || r.status === "Approving"
      if (approvalTab === "All" && !(waiting || r.status === "Rejected")) return false
      if (approvalTab === "Waiting" && !waiting) return false
      if (approvalTab === "Rejected" && r.status !== "Rejected") return false
      if (approvalTab === "Withdrawn" && r.status !== "Withdrawn") return false
      if (q && !(r.customerName ?? "").toLowerCase().includes(q) && !(r.summary ?? "").toLowerCase().includes(q)) return false
      const d = (r.saleDate ?? r.submittedAt ?? "").slice(0, 10)
      if (d && dateFrom && d < dateFrom) return false
      if (d && dateTo && d > dateTo) return false
      return true
    })
  }, [pendingRows, focusSaleId, approvalTab, statusFilter, search, dateFrom, dateTo])

  // Client-side paging: the whole list is already in memory, so this is a
  // slice. Feed the SAME slice to the cards and the desktop table.
  const pg = usePagination(visibleSales)

  const [newOpen, setNewOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draftCustomerId, setDraftCustomerId] = useState<number | null>(null)
  const [draftNotes, setDraftNotes] = useState("")
  const [draftItems, setDraftItems] = useState<DraftItem[]>([])
  // Issue 6 (test-report): walk-in cash sales should be marked paid in one
  // step instead of forcing the operator into the Details → Record payment
  // sub-flow. "Paid now" defaults Cash but the method is editable below.
  const [draftPaidNow, setDraftPaidNow] = useState<boolean>(false)
  const [draftPaidMethod, setDraftPaidMethod] = useState<string>("Cash")
  // Part payment: with "Paid now", a customer who hands over less than the
  // total. Blank = paid in full. The rest stays on the sale as their balance,
  // so the daily closing counts it as credit instead of a cash shortfall.
  const [draftPartPaid, setDraftPartPaid] = useState<boolean>(false)
  const [draftPaidAmount, setDraftPaidAmount] = useState<number | undefined>(undefined)

  const [detailSale, setDetailSale] = useState<WaterSale | null>(null)
  const [payOpen, setPayOpen] = useState(false)
  const [payAmount, setPayAmount] = useState<number>(0)
  const [payMethod, setPayMethod] = useState<string>("Cash")
  // When opening the payment modal we now route through this so we can also
  // launch it directly from a pending row (issue 6, sub-fix 2).
  const [payForSale, setPayForSale] = useState<WaterSale | null>(null)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Water") { router.replace("/dashboard"); return }
    void loadAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  async function loadAll() {
    setLoading(true)
    try {
      const [s, p, c] = await Promise.all([listWaterSales(), listWaterProducts(), listWaterCustomers()])
      setSales(s); setProducts(p); setCustomers(c)
      // 424: which customers hold credit. Best-effort: before 424 is deployed
      // the route is missing and the button simply never shows.
      listCustomerCredit()
        .then((rows) => setCreditByCustomer(new Map(rows.map((r) => [r.customerId, r.availableCredit]))))
        .catch(() => setCreditByCustomer(new Map()))
    } catch (e: any) { toast({ title: "Could not load sales", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setLoading(false) }
  }

  const draftTotal = useMemo(
    () => draftItems.reduce((a, i) => a + (i.quantity || 0) * (i.unitPrice || 0), 0),
    [draftItems],
  )

  // Only Finished Goods are sellable. RawMaterial / PackagingMaterial belong on
  // /water-supply-purchases and the production-batch recipe pickers — they were
  // leaking into the Sales dropdown because the previous filter only checked
  // `isActive`. Migration 063 added ProductType for exactly this distinction.
  const saleableProducts = useMemo(
    () => products.filter((p) => p.isActive && p.productType === "FinishedGood"),
    [products],
  )

  function addLine() {
    if (saleableProducts.length === 0) return toast({ title: "Add a finished-good product first" })
    const first = saleableProducts[0]
    const unit = unitOptionsFor(first)[0]
    setDraftItems((d) => [...d, {
      waterProductId: first.waterProductId,
      quantity: 1,
      unitPrice: priceFor(first, unit),
      productName: first.name,
      sellingUnit: unit,
    }])
  }

  function removeLine(idx: number) { setDraftItems((d) => d.filter((_, i) => i !== idx)) }

  function setLine(idx: number, patch: Partial<DraftItem>) {
    setDraftItems((d) => d.map((row, i) => {
      if (i !== idx) return row
      // Switching product → reset selling unit + auto-fill price.
      if (patch.waterProductId !== undefined) {
        const p = products.find((x) => x.waterProductId === patch.waterProductId)
        if (p) {
          const unit = unitOptionsFor(p)[0]
          return { ...row, ...patch, unitPrice: priceFor(p, unit), productName: p.name, sellingUnit: unit }
        }
      }
      // Switching selling unit → auto-fill the matching price.
      if (patch.sellingUnit !== undefined) {
        const p = products.find((x) => x.waterProductId === row.waterProductId)
        if (p) return { ...row, ...patch, unitPrice: priceFor(p, patch.sellingUnit) }
      }
      return { ...row, ...patch }
    }))
  }

  async function saveSale() {
    if (draftItems.length === 0) return toast({ title: "Add at least one product", variant: "destructive" })
    if (draftItems.some((i) => !i.quantity || i.quantity < 1)) return toast({ title: "Quantity must be ≥ 1", variant: "destructive" })
    if (draftPartPaid) {
      const paidNow = Number(draftPaidAmount) || 0
      if (!draftCustomerId) { toastFormGuide(toast, "A part payment needs a customer, so the rest can be owed by someone."); return }
      if (paidNow <= 0) { toastFormGuide(toast, "Enter the amount the customer paid now."); return }
      if (paidNow >= draftTotal) { toastFormGuide(toast, "That covers the whole sale. Choose Paid now instead."); return }
    }
    setSaving(true)
    try {
      const input = {
        waterCustomerId: draftCustomerId ?? null,
        notes: draftNotes || null,
        correctsSaleId: draftCorrects?.waterSaleId ?? null,
        // 528: kept with a sale that waits for approval; recorded when approved.
        paidNow: draftPaidNow,
        paidMethod: draftPaidNow ? draftPaidMethod || "Cash" : null,
        // The server records this payment in the sale's own transaction
        // (as poultry): the whole total for Paid now, the amount for Part payment.
        paidAmount: draftPaidNow ? (draftPartPaid ? Number(draftPaidAmount) || 0 : draftTotal) : null,
        items: draftItems.map((i) => ({
          waterProductId: i.waterProductId,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          // Migration 084 — pass the selling unit so the backend deducts stock
          // in the correct base quantity (sachets for sachet products).
          sellingUnit: i.sellingUnit ?? null,
        })),
      } as Parameters<typeof createWaterSale>[0]
      const result = editingPending
        ? await updatePendingWaterSale(editingPending.pendingSaleId, input)
        : await createWaterSale(input)
      if (isWaterSaleSubmitted(result)) {
        // Not posted: it waits for approval. No sale, so no payment to record now.
        toast({
          title: editingPending ? "Waiting sale updated" : "Sent for approval",
          description: result.message || "It will be posted once someone who can approve sales approves it.",
        })
        setNewOpen(false); setDraftItems([]); setDraftCustomerId(null); setDraftNotes("")
        setDraftPaidNow(false); setDraftPaidMethod("Cash"); setDraftCorrects(null); setEditingPending(null)
        setDraftPartPaid(false); setDraftPaidAmount(undefined)
        await loadApproval()
        return
      }
      const created = result as WaterSale
      // The payment (Paid now / Part payment) was recorded by the server in the
      // same transaction as the sale, as poultry does — nothing left to post here.
      const saleTotal = Number(created?.totalAmount ?? draftTotal)
      const cashNow = draftPartPaid ? Number(draftPaidAmount) || 0 : 0
      const partNote = draftPartPaid
        ? ` Paid ${cashNow.toFixed(2)}. Owed ${Math.max(0, saleTotal - cashNow).toFixed(2)}.`
        : ""
      toast(draftPaidNow
        ? { title: `Sale #${created?.waterSaleId ?? ""} created`, description: draftPartPaid ? partNote.trim() : "Paid in full." }
        : {
            title: `Sale #${created?.waterSaleId ?? ""} created`,
            description: saleTotal > 0 ? "Records the full amount as owed — record payments later." : undefined,
          })
      setNewOpen(false); setDraftItems([]); setDraftCustomerId(null); setDraftNotes("")
      setDraftPaidNow(false); setDraftPaidMethod("Cash"); setDraftCorrects(null)
      setDraftPartPaid(false); setDraftPaidAmount(undefined)
      await loadAll()
    } catch (e: any) { toast({ title: "Sale failed", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  async function openDetail(sale: WaterSale) {
    try { setDetailSale(await getWaterSale(sale.waterSaleId)) }
    catch (e: any) { toast({ title: "Could not load sale", description: e?.message, variant: "destructive" }) }
  }

  // Issue 6 (sub-fix 2): opens the payment modal directly from a pending row
  // — no detour through the Details dialog. Works for both list-row triggers
  // (sets payForSale) and the in-detail "Record payment" button (already sets
  // detailSale, so we just mirror it into payForSale).
  // Which sale we are showing the payment ledger for. Same dialog the Customer
  // Balances page uses, scoped to one sale, so a payment reads the same
  // wherever it is opened from.
  const [historySale, setHistorySale] = useState<WaterSale | null>(null)
  const { can } = usePermissions()
  const [creditByCustomer, setCreditByCustomer] = useState<Map<number, number>>(new Map())
  const [applyCredit, setApplyCredit] = useState<ApplyCreditTarget | null>(null)
  /** 424: the sale's customer holds credit that can pay it. */
  const creditFor = (sale: WaterSale) =>
    sale.waterCustomerId != null && sale.status !== "Cancelled" && sale.balance > 0
      ? (creditByCustomer.get(sale.waterCustomerId) ?? 0) : 0
  function openApplyCredit(sale: WaterSale) {
    if (sale.waterCustomerId == null) return
    setApplyCredit({
      customerId: sale.waterCustomerId,
      customerName: sale.customerName ?? "Customer",
      saleId: sale.waterSaleId,
      saleLabel: `sale W${sale.waterSaleId}`,
      outstanding: sale.balance,
    })
  }

  function openPay(sale: WaterSale) {
    setPayForSale(sale)
    setPayAmount(sale.balance)
    setPayMethod("Cash")
    setPayOpen(true)
  }

  async function recordPayment() {
    const target = payForSale ?? detailSale
    if (!target) return
    if (!payAmount || payAmount <= 0) return toast({ title: "Enter an amount", variant: "destructive" })
    if (payAmount > target.balance + 0.001) return toast({ title: "Amount exceeds balance", variant: "destructive" })
    setSaving(true)
    try {
      await recordWaterPayment({ waterSaleId: target.waterSaleId, amount: payAmount, paymentMethod: payMethod })
      toast({ title: "Payment recorded" })
      setPayOpen(false); setPayAmount(0); setPayForSale(null)
      if (detailSale && detailSale.waterSaleId === target.waterSaleId) {
        const refreshed = await getWaterSale(detailSale.waterSaleId)
        setDetailSale(refreshed)
      }
      await loadAll()
    } catch (e: any) { toast({ title: "Payment failed", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  // A sale that came from a delivery is owned by its driver return and must be
  // undone there — never deleted from the Sales page.
  const isFromDelivery = (s: WaterSale) => (s.sourceType ?? "") === "DeliveryRun"

  // Who may reverse: POST .../reverse needs water.sales.reverse (the page-access
  // upgrade gave reverse its own key; the API falls back to approve only when
  // a page has no reverse key, and water sales has one).
  const canReverse = can("water.sales.reverse")
  const canCreate = can("water.sales.create")

  /** 528: open the New sale form on a sale waiting for approval. */
  function openPendingForm(p: PendingSale) {
    const items = (pendingField(p, "items") ?? []) as any[]
    const f = (o: any, k: string) => o?.[k] ?? o?.[k.charAt(0).toUpperCase() + k.slice(1)]
    setDraftCorrects(null)
    setDraftCustomerId(pendingField(p, "waterCustomerId") ?? null)
    setDraftNotes(pendingField(p, "notes") ?? "")
    setDraftItems(items.map((i) => {
      const id = Number(f(i, "waterProductId"))
      return {
        waterProductId: id,
        quantity: Number(f(i, "quantity")) || 1,
        unitPrice: Number(f(i, "unitPrice")) || 0,
        productName: products.find((x) => x.waterProductId === id)?.name,
        sellingUnit: f(i, "sellingUnit") ?? undefined,
      }
    }))
    setDraftPaidNow(!!pendingField(p, "paidNow"))
    setDraftPaidMethod(pendingField(p, "paidMethod") || "Cash")
    const pa = Number(pendingField(p, "paidAmount")) || 0
    const full = pa > 0 && pa >= items.reduce((a: number, i: any) => a + (Number(f(i, "quantity")) || 0) * (Number(f(i, "unitPrice")) || 0), 0)
    setDraftPartPaid(pa > 0 && !full); setDraftPaidAmount(pa > 0 && !full ? pa : undefined)
    setEditingPending(p)
    setNewOpen(true)
  }
  const onPendingChanged = (posted: boolean) => {
    void loadApproval()
    if (posted) void loadAll()
  }
  /** A direct, still-active sale: the only kind the Sales page reverses. */
  const reversible = (s: WaterSale) => !isFromDelivery(s) && s.status !== "Cancelled"

  /** Edit & repost: a NEW sale filled in from the reversed one, linked to it. */
  async function openCorrection(sale: WaterSale) {
    try {
      const full = sale.items?.length ? sale : await getWaterSale(sale.waterSaleId)
      setDraftCorrects(full)
      setDraftCustomerId(full.waterCustomerId ?? null)
      setDraftNotes(full.notes ?? "")
      setDraftItems(full.items.map((i) => ({
        waterProductId: i.waterProductId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        productName: i.productName ?? undefined,
        sellingUnit: i.sellingUnit ?? undefined,
      })))
      setDraftPaidNow(false); setDraftPaidMethod("Cash"); setDraftPartPaid(false); setDraftPaidAmount(undefined)
      setNewOpen(true)
    } catch (e: any) { toast({ title: "Could not load the sale", description: e?.message, variant: "destructive" }) }
  }

  async function onSaleReversed(result: ReverseSaleResult) {
    const target = reverseTarget
    setReverseTarget(null)
    const r = result.reversal
    const credit = r?.creditCreated ?? 0
    const back = r?.cashReversed ?? 0
    toast({
      title: `Sale #${target?.sale.waterSaleId ?? ""} reversed${r?.reversalNumber ? ` (${r.reversalNumber})` : ""}`,
      description: [
        "Stock put back.",
        credit > 0 ? `${credit.toFixed(2)} kept as customer credit.` : null,
        back > 0 ? `${back.toFixed(2)} of payments reversed.` : null,
      ].filter(Boolean).join(" "),
    })
    if (detailSale && target && detailSale.waterSaleId === target.sale.waterSaleId) setDetailSale(null)
    await loadAll()
    if (target?.mode === "correct") await openCorrection(target.sale)
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <ShoppingCart className="h-6 w-6 text-sky-600" /> Water sales
            </h1>
            {canCreate && (
              <Button onClick={() => { setDraftItems([]); setDraftCustomerId(null); setDraftNotes(""); setDraftPaidNow(false); setDraftPaidMethod("Cash"); setDraftPartPaid(false); setDraftPaidAmount(undefined); setDraftCorrects(null); setEditingPending(null); setNewOpen(true) }} className="w-full sm:w-auto h-11 sm:h-10">
                <Plus className="h-4 w-4 mr-1" /> New sale
              </Button>
            )}
          </div>

          {/* Arrived here from Customer Balances -> Open sale. Say so, and give
              a one-click way back to the whole list. */}
          {focusSaleId !== null && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              <span>Showing sale <strong>W{focusSaleId}</strong> only.</span>
              <Button variant="ghost" size="sm" onClick={clearSaleFocus}>Show all sales</Button>
            </div>
          )}

          {/* 528: approval tabs, right above the filters. */}
          {showApprovalTabs && (
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 w-full sm:w-fit">
                {([
                  ["All", "All"],
                  ["Waiting", `Waiting${approvalCounts.Waiting ? ` (${approvalCounts.Waiting})` : ""}`],
                  ["Rejected", `Rejected${approvalCounts.Rejected ? ` (${approvalCounts.Rejected})` : ""}`],
                  ["Approved", "Approved"],
                  ["Withdrawn", "Withdrawn"],
                ] as const).map(([k, label]) => (
                  <button key={k} type="button" onClick={() => setApprovalTab(k)}
                    className={`flex-1 sm:flex-none rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${approvalTab === k ? "bg-white text-slate-900 shadow-sm" : k === "Waiting" && approvalCounts.Waiting > 0 ? "text-amber-700 hover:text-amber-800" : "text-slate-600 hover:text-slate-900"}`}>
                    {label}
                  </button>
                ))}
              </div>
              <SaleApprovalSwitch info={approvalInfo} onInfoChanged={setApprovalInfo} module="water" />
            </div>
          )}

          <ListFilters
            search={search} setSearch={setSearch}
            dateFrom={dateFrom} setDateFrom={setDateFrom}
            dateTo={dateTo} setDateTo={setDateTo}
            searchPlaceholder="Search customer, status or notes"
          />
          <div className="mb-3 flex items-center gap-2">
            <Label className="text-sm text-slate-600">Show</Label>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as "All" | "Active" | "Reversed")}>
              <SelectTrigger className="h-9 w-40 bg-white"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All sales</SelectItem>
                <SelectItem value="Active">Active</SelectItem>
                <SelectItem value="Reversed">Reversed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Card>
            <CardContent className="p-0">
              {loading ? (
                <div className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
              ) : sales.length === 0 && visiblePending.length === 0 ? (
                <div className="p-8 text-center text-slate-500">No sales yet.</div>
              ) : visibleSales.length === 0 && visiblePending.length === 0 ? (
                <div className="p-8 text-center text-slate-500">
                  {approvalTab === "Waiting" ? "No sales are waiting for approval."
                    : approvalTab === "Rejected" ? "No rejected sales."
                    : approvalTab === "Withdrawn" ? "No withdrawn sales."
                    : approvalTab === "Approved" ? "No sales have been approved yet."
                    : "No sales match the current filters."}
                </div>
              ) : (
                <>
                {/* 528: waiting sales above the sales. Not sales yet, so never in
                    the totals, payments or reversal. */}
                {visiblePending.length > 0 && (
                  // Cards on phones; on wider screens they are rows in the table,
                  // except when there are no sales to draw the table with.
                  <div className={`space-y-3 p-3 ${visibleSales.length > 0 ? "lg:hidden" : ""}`}>
                    {visiblePending.map((p) => (
                      <div key={`p-${p.pendingSaleId}`} className={`rounded-xl border p-4 shadow-sm ${p.status === "Rejected" ? "border-red-200 bg-red-50/40" : p.status === "Withdrawn" ? "border-slate-200 bg-slate-50" : "border-amber-300 bg-amber-50/60"}`}>
                        <div className="flex items-center gap-2 text-sm">
                          <span className="tabular-nums text-slate-500">P{p.pendingSaleId}</span>
                          <span className="font-semibold text-slate-900 truncate">{p.customerName || "Walk-in"}</span>
                        </div>
                        <div className="mt-1 flex items-baseline gap-3">
                          <span className="text-lg font-bold text-slate-700 tabular-nums">{p.totalAmount.toFixed(2)}</span>
                          <span className="text-xs text-slate-500 truncate">{p.summary}</span>
                        </div>
                        <div className="mt-2"><PendingStatusBadge row={p} /></div>
                        <div className="mt-3">
                          <PendingSaleActions row={p} info={approvalInfo} onEdit={openPendingForm} onChanged={onPendingChanged} labelled module="water" prefix="P" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <MobileCardList
                  striped
                  defaultOpen
                  items={pg.pageItems}
                  pagination={pg.paginationProps}
                  getKey={(s) => s.waterSaleId}
                  primary={(s) => `#${s.waterSaleId} · ${s.customerName ?? "Walk-in"}`}
                  secondary={(s) => (
                    <>
                      <span>{new Date(s.saleDate).toLocaleString()}</span>
                      <span>·</span>
                      <StatusBadge sale={s} />
                      <span>·</span>
                      <span className="tabular-nums">
                        Paid <strong>{s.amountPaid.toFixed(2)}</strong> / {s.totalAmount.toFixed(2)}
                      </span>
                    </>
                  )}
                  highlights={(s) => [
                    { label: "Total", value: s.totalAmount.toFixed(2), accent: "blue" },
                    { label: "Paid", value: s.amountPaid.toFixed(2), accent: "emerald" },
                    { label: "Balance", value: s.balance.toFixed(2), accent: s.balance > 0 ? "rose" : "slate", wide: true },
                  ]}
                  details={(s) => [
                    { label: "Date", value: new Date(s.saleDate).toLocaleString() },
                    { label: "Customer", value: s.customerName ?? "Walk-in" },
                    { label: "Method", value: <MethodBadge method={s.paymentMethod} /> },
                    { label: "Status", value: <StatusBadge sale={s} /> },
                    { label: "Source", value: isFromDelivery(s) ? `Delivery #${s.sourceId ?? "—"}` : "Direct sale" },
                  ]}
                  actions={(s) => (
                    <>
                      <ViewImpactButton type="sale" id={s.waterSaleId} label className="flex-1 h-10 border" />
                      {/* Issue 6 (sub-fix 2): surface a primary "Mark as Paid"
                          button on every pending/partial row so staff don't
                          have to discover the Details → Record payment path. */}
                      {s.status !== "Cancelled" && s.balance > 0 && (
                        <Button
                          size="sm"
                          className="flex-1 h-10 bg-emerald-600 hover:bg-emerald-700 text-white"
                          onClick={() => openPay(s)}
                        >
                          <CheckCircle2 className="h-4 w-4 mr-1" /> Mark as Paid
                        </Button>
                      )}
                      <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => openDetail(s)}>Details</Button>
                      {isFromDelivery(s) ? (
                        <span className="flex-1 h-10 flex items-center justify-center text-xs text-slate-400" title="This sale came from a delivery — undo it from the delivery return.">From delivery</span>
                      ) : reversible(s) && canReverse ? (
                        <Button size="sm" variant="outline" className="flex-1 h-10 text-red-600 border-red-200" onClick={() => setReverseTarget({ sale: s, mode: "reverse" })}>
                          <Undo2 className="h-4 w-4 mr-1" /> Reverse
                        </Button>
                      ) : isReversedWaterSale(s) && !s.correctedBySaleId && canReverse ? (
                        <Button size="sm" variant="outline" className="flex-1 h-10" onClick={() => openCorrection(s)}>
                          <RotateCcw className="h-4 w-4 mr-1" /> Edit &amp; repost
                        </Button>
                      ) : null}
                    </>
                  )}
                  desktopTable={
                    <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>#</TableHead>
                          <TableHead>Date</TableHead>
                          <TableHead>Customer</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead className="text-right">Paid</TableHead>
                          <TableHead className="text-right">Balance</TableHead>
                          <TableHead>Method</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pg.page === 1 && visiblePending.map((p) => (
                          <TableRow key={`p-${p.pendingSaleId}`} className={p.status === "Rejected" ? "bg-red-50/40" : p.status === "Withdrawn" ? "bg-slate-50 text-slate-500" : "bg-amber-50/60"}>
                            <TableCell className="tabular-nums">P{p.pendingSaleId}</TableCell>
                            <TableCell>{new Date(p.saleDate ?? p.submittedAt).toLocaleString()}</TableCell>
                            <TableCell>
                              {p.customerName ?? <span className="text-slate-400">Walk-in</span>}
                              <span className="block max-w-[260px] truncate text-xs text-slate-500">{p.summary}</span>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{p.totalAmount.toFixed(2)}</TableCell>
                            <TableCell className="text-right text-slate-400">—</TableCell>
                            <TableCell className="text-right text-slate-400">—</TableCell>
                            <TableCell>{pendingField(p, "paidNow") ? (
                              <>
                                <MethodBadge method={pendingField(p, "paidMethod") || "Cash"} />
                                {Number(pendingField(p, "paidAmount")) > 0 && Number(pendingField(p, "paidAmount")) < p.totalAmount && (
                                  <span className="block text-xs text-amber-700 tabular-nums">Part paid {Number(pendingField(p, "paidAmount")).toFixed(2)}</span>
                                )}
                              </>
                            ) : <span className="text-slate-400">Pay later</span>}</TableCell>
                            <TableCell><PendingStatusBadge row={p} /></TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end">
                                <PendingSaleActions row={p} info={approvalInfo} onEdit={openPendingForm} onChanged={onPendingChanged} module="water" prefix="P" />
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                        {pg.pageItems.map((s) => (
                          <TableRow key={s.waterSaleId} className={isReversedWaterSale(s) ? "bg-slate-50/70 text-slate-500" : undefined}>
                            <TableCell>#{s.waterSaleId}</TableCell>
                            <TableCell>{new Date(s.saleDate).toLocaleString()}</TableCell>
                            <TableCell>{s.customerName ?? <span className="text-slate-400">Walk-in</span>}</TableCell>
                            <TableCell className={`text-right tabular-nums ${isReversedWaterSale(s) ? "line-through" : ""}`}>{s.totalAmount.toFixed(2)}</TableCell>
                            <TableCell className={`text-right tabular-nums ${isReversedWaterSale(s) ? "line-through" : ""}`}>{s.amountPaid.toFixed(2)}</TableCell>
                            <TableCell className={`text-right tabular-nums ${s.balance > 0 ? "text-rose-600" : "text-slate-500"}`}>{s.balance.toFixed(2)}</TableCell>
                            <TableCell><MethodBadge method={s.paymentMethod} /></TableCell>
                            <TableCell>
                              <StatusBadge sale={s} />
                              {/* Issue 6 (sub-fix 3): clickable "Awaiting
                                  payment →" prompt next to the badge so pending
                                  rows have visible urgency without the staff
                                  needing to know what "Details" means. */}
                              {s.status !== "Cancelled" && s.balance > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openPay(s)}
                                  className="ml-2 inline-flex items-center text-xs font-medium text-rose-600 hover:text-rose-700 hover:underline"
                                >
                                  Awaiting payment →
                                </button>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              {/* Issue 6 (sub-fix 2): inline Mark as Paid on
                                  the row beats hiding it behind Details. */}
                              {s.status !== "Cancelled" && s.balance > 0 && (
                                <Button
                                  size="sm"
                                  className="mr-1 h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
                                  onClick={() => openPay(s)}
                                >
                                  <CheckCircle2 className="h-4 w-4 mr-1" /> Mark as Paid
                                </Button>
                              )}
                              {creditFor(s) > 0 && can("water.customer-payments.create") && (
                                <Button size="sm" variant="outline" className="mr-1 h-8"
                                        title={`This customer holds ${creditFor(s).toFixed(2)} of credit`}
                                        onClick={() => openApplyCredit(s)}>
                                  Apply credit
                                </Button>
                              )}
                              {/* Offered on settled sales too: a paid-off sale
                                  is exactly when someone asks what was paid. */}
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setHistorySale(s)}
                                aria-label="Payment history"
                                title="Payment history"
                              >
                                <History className="h-4 w-4" />
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => openDetail(s)}>Details</Button>
                              <ViewImpactButton type="sale" id={s.waterSaleId} />
                              {isFromDelivery(s) ? (
                                <span className="text-xs text-slate-400 ml-1" title="From a delivery — undo it from the delivery return.">From delivery</span>
                              ) : reversible(s) && canReverse ? (
                                <>
                                  <Button size="sm" variant="ghost" onClick={() => setReverseTarget({ sale: s, mode: "correct" })} title="Correct sale (reverse it and enter it again)">
                                    <RotateCcw className="h-4 w-4 text-blue-600" />
                                  </Button>
                                  <Button size="sm" variant="ghost" onClick={() => setReverseTarget({ sale: s, mode: "reverse" })} title="Reverse sale">
                                    <Undo2 className="h-4 w-4 text-red-500" />
                                  </Button>
                                </>
                              ) : isReversedWaterSale(s) && !s.correctedBySaleId && canReverse ? (
                                <Button size="sm" variant="outline" className="h-8" onClick={() => openCorrection(s)} title="Enter this sale again, corrected">
                                  <RotateCcw className="h-4 w-4 mr-1" /> Edit &amp; repost
                                </Button>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    </div>
                  }
                />
                </>
              )}
            </CardContent>
          </Card>
        </main>
      </div>

      {/* New sale dialog */}
      <Dialog open={newOpen} onOpenChange={(o) => { setNewOpen(o); if (!o) setEditingPending(null) }}>
        <DialogContent className="w-[95vw] max-w-[1600px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editingPending ? `Waiting sale P${editingPending.pendingSaleId}` : draftCorrects ? `Correct sale #${draftCorrects.waterSaleId}` : "New water sale"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {editingPending ? (
              <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">
                Not posted yet. Change what is wrong and save: it stays waiting for approval until someone approves it.
              </p>
            ) : approvalInfo?.mySalesWait ? (
              <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">
                Your sales need approval. This sale will wait until someone who can approve sales approves it; nothing is posted until then.
              </p>
            ) : null}
            {draftCorrects && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
                <span>
                  Sale #{draftCorrects.waterSaleId} was reversed. Fix what was wrong and save: the new sale is linked to it.
                  {(draftCorrects.amountPaid ?? 0) > 0 && " Money kept as credit can be applied once it is saved."}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setDraftCorrects(null)}>Save as an unlinked sale</Button>
              </div>
            )}
            <div>
              <Label>Customer</Label>
              <Select value={draftCustomerId ? String(draftCustomerId) : "0"} onValueChange={(v) => setDraftCustomerId(v === "0" ? null : parseInt(v, 10))}>
                <SelectTrigger><SelectValue placeholder="Walk-in / cash" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Walk-in / cash</SelectItem>
                  {customers.map((c) => <SelectItem key={c.waterCustomerId} value={String(c.waterCustomerId)}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <Label>Items</Label>
                <Button size="sm" variant="outline" onClick={addLine}><Plus className="h-3 w-3 mr-1" /> Add line</Button>
              </div>
              {draftItems.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-300 p-4 text-center text-sm text-slate-400">
                  No items. Click <span className="font-medium">Add line</span>.
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Issue 5 (test-report): the items grid was using
                      col-span-1 for Quantity and Line Total so the input
                      boxes were too narrow and visibly clipped digits. We
                      now use a 24-column grid for finer balance, give Qty
                      two cols (~2/24 ≈ 8% → small but with bigger numeric
                      padding from tabular-nums), keep Product the widest,
                      and stack the stock count as a muted subline inside
                      the SelectItem so long names don't fight the same row
                      for space. The X column drops to a fixed 32px so it
                      doesn't steal width from data columns. */}
                  <div className="hidden md:grid grid-cols-[minmax(0,11fr)_minmax(0,4fr)_minmax(0,3fr)_minmax(0,3fr)_minmax(0,3fr)_32px] gap-2 text-xs text-slate-500 px-1">
                    <div>Product</div>
                    <div>Selling Unit</div>
                    <div className="text-right">Quantity</div>
                    <div className="text-right">Unit Price</div>
                    <div className="text-right">Line Total</div>
                    <div />
                  </div>
                  {draftItems.map((row, idx) => {
                    const p = products.find((x) => x.waterProductId === row.waterProductId)
                    const units = unitOptionsFor(p)
                    const lineTotal = (row.quantity || 0) * (row.unitPrice || 0)
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-12 md:grid-cols-[minmax(0,11fr)_minmax(0,4fr)_minmax(0,3fr)_minmax(0,3fr)_minmax(0,3fr)_32px] gap-2 items-end"
                      >
                        <div className="col-span-12 md:col-auto min-w-0" title={p?.name}>
                          <Label className="md:hidden text-xs text-slate-500">Product</Label>
                          <Select value={String(row.waterProductId)} onValueChange={(v) => setLine(idx, { waterProductId: parseInt(v, 10) })}>
                            <SelectTrigger className="min-w-0">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {saleableProducts.map((p) => (
                                <SelectItem key={p.waterProductId} value={String(p.waterProductId)}>
                                  {/* Stack name + stock so the product cell
                                      doesn't have to fit "Sachet water (sachet) · stock 300"
                                      on one line. */}
                                  <span className="flex flex-col leading-tight">
                                    <span className="truncate">{p.name} {p.unit ? `(${p.unit})` : ""}</span>
                                    <span className="text-[11px] text-slate-400">stock {p.stockOnHand}</span>
                                  </span>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="col-span-6 md:col-auto min-w-0">
                          <Label className="md:hidden text-xs text-slate-500">Selling Unit</Label>
                          <Select value={row.sellingUnit ?? units[0]} onValueChange={(v) => setLine(idx, { sellingUnit: v })}>
                            <SelectTrigger className="min-w-0"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {units.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="col-span-3 md:col-auto min-w-0">
                          <Label className="md:hidden text-xs text-slate-500">Qty</Label>
                          <NumberInput
                            className="text-right tabular-nums"
                            min={1}
                            value={row.quantity}
                            onChange={(e) => setLine(idx, { quantity: parseInt(e.target.value || "0", 10) })}
                          />
                        </div>
                        <div className="col-span-3 md:col-auto min-w-0">
                          <Label className="md:hidden text-xs text-slate-500">Unit Price</Label>
                          <NumberInput
                            className="text-right tabular-nums"
                            min={0}
                            step="0.01"
                            value={row.unitPrice}
                            onChange={(e) => setLine(idx, { unitPrice: parseFloat(e.target.value || "0") })}
                          />
                        </div>
                        <div className="col-span-10 md:col-auto text-right tabular-nums font-medium text-slate-700 self-center">
                          <Label className="md:hidden text-xs text-slate-500">Line Total</Label>
                          {lineTotal.toFixed(2)}
                        </div>
                        <div className="col-span-2 md:col-auto text-right">
                          <Button size="icon" variant="ghost" onClick={() => removeLine(idx)} title="Remove line">
                            <X className="h-4 w-4 text-red-500" />
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              <div className="mt-3 text-right text-sm">
                Total: <span className="font-semibold tabular-nums">{draftTotal.toFixed(2)}</span>
              </div>
            </div>

            {/* Payment status — copied from the poultry New sale form: three
                equal choices, Part payment records what was paid now and leaves
                the rest owed, so the daily closing counts it as credit sales. */}
            <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
              <div>
                <Label className="mb-2 block text-sm">Payment status</Label>
                {/* Two big choices rather than small radios: the colour says
                    which one is on (green = cash in now, amber = owed). */}
                <div className="grid grid-cols-3 gap-2 sm:max-w-lg">
                  <label className={cn(
                    "relative flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors",
                    draftPaidNow && !draftPartPaid ? "border-green-600 bg-green-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-green-300")}>
                    <input
                      type="radio"
                      name="water-payment-status"
                      className="sr-only"
                      checked={draftPaidNow && !draftPartPaid}
                      onChange={() => { setDraftPartPaid(false); setDraftPaidNow(true) }}
                    />
                    Paid now
                  </label>
                  <label className={cn(
                    "relative flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors",
                    draftPartPaid ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300")}>
                    <input
                      type="radio"
                      name="water-payment-status"
                      className="sr-only"
                      checked={draftPartPaid}
                      onChange={() => { setDraftPartPaid(true); setDraftPaidNow(true) }}
                    />
                    Part payment
                  </label>
                  <label className={cn(
                    "relative flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors",
                    !draftPaidNow ? "border-amber-500 bg-amber-500 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-amber-300")}>
                    <input
                      type="radio"
                      name="water-payment-status"
                      className="sr-only"
                      checked={!draftPaidNow}
                      onChange={() => { setDraftPartPaid(false); setDraftPaidNow(false) }}
                    />
                    Pay later
                  </label>
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  {draftPartPaid
                    ? "Records what the customer paid now as a payment; the rest stays owed on Customer Balances."
                    : !draftPaidNow
                      ? "Records the full amount as owed — record payments later."
                      : "Records the sale as fully paid."}
                </p>
                {draftPartPaid && (
                  <div className="mt-3 flex flex-wrap items-end gap-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
                    <div className="space-y-1">
                      <Label htmlFor="waterPartPaidAmount" className="text-xs font-medium text-blue-800">Amount paid now *</Label>
                      <NumberInput
                        id="waterPartPaidAmount"
                        className="h-9 w-40 bg-white text-right tabular-nums"
                        step="0.01"
                        value={draftPaidAmount ?? ""}
                        onChange={(e) => setDraftPaidAmount(e.target.value ? Number(e.target.value) : undefined)}
                        placeholder="0.00"
                      />
                    </div>
                    <div className="text-sm text-blue-900">
                      Still owed:{" "}
                      <b className="tabular-nums">{Math.max(0, draftTotal - (Number(draftPaidAmount) || 0)).toFixed(2)}</b>
                      {(Number(draftPaidAmount) || 0) >= draftTotal && draftTotal > 0 && (
                        <span className="ml-2 text-xs text-red-600">covers the whole sale — choose Paid now</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
              {!draftPaidNow ? (
                <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                  No money is received now, so there is no payment method to choose.
                  {" "}When the customer pays, record it from Customer Balances or Payments.
                </p>
              ) : (
                <div className="space-y-1.5 sm:max-w-xs">
                  <Label>Payment method *</Label>
                  <Select value={draftPaidMethod} onValueChange={setDraftPaidMethod}>
                    <SelectTrigger className="bg-white"><SelectValue placeholder="Select payment method" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Cash">Cash</SelectItem>
                      <SelectItem value="Mobile Money">Mobile Money</SelectItem>
                      <SelectItem value="Bank">Bank transfer</SelectItem>
                      <SelectItem value="Cheque">Cheque</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div><Label>Notes</Label>
              <Input value={draftNotes} onChange={(e) => setDraftNotes(e.target.value)} /></div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setNewOpen(false)}>Cancel</Button>
              <Button onClick={saveSale} disabled={saving || draftItems.length === 0}>
                {saving ? "Saving…" : editingPending ? "Save changes" : approvalInfo?.mySalesWait ? "Send for approval" : "Record sale"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Detail dialog */}
      {/* The ledger for one sale: every payment that touched it, with the
          balance it moved from and to. Reversing from here reloads the list,
          because the sale balance and status change with it. */}
      <ApplyCreditDialog
        target={applyCredit}
        currencyCode={getSelectedCurrency()}
        onOpenChange={(o) => { if (!o) setApplyCredit(null) }}
        onApplied={(amount) => {
          toast({ title: "Credit applied", description: `${amount.toFixed(2)} of customer credit settled ${applyCredit?.saleLabel}. No new cash was recorded.` })
          setApplyCredit(null)
          void loadAll()
        }}
      />

      <PaymentHistoryDialog
        open={!!historySale}
        onOpenChange={(o) => { if (!o) setHistorySale(null) }}
        module="water"
        side="customer"
        partyName={historySale?.customerName ?? null}
        documentType="WaterSale"
        documentId={historySale?.waterSaleId ?? null}
        canReverse={can("water.customer-payments.reverse")}
        onReversed={() => { void loadAll() }}
      />

      <Dialog open={!!detailSale} onOpenChange={(o) => { if (!o) setDetailSale(null) }}>
        <DialogContent className="w-[95vw] max-w-xl max-h-[90vh] overflow-y-auto p-0 gap-0">
          {detailSale && (
            <>
              <DialogHeader className="px-5 pt-5 pb-3 border-b">
                <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-600">
                    <Receipt className="h-4 w-4" />
                  </span>
                  <span>Sale #{detailSale.waterSaleId}</span>
                  <StatusBadge sale={detailSale} />
                </DialogTitle>
              </DialogHeader>

              <div className="px-5 py-4 space-y-4">
                {/* Customer + date */}
                <div className="rounded-lg border bg-slate-50/70 divide-y text-sm">
                  <div className="flex items-center justify-between px-3 py-2">
                    <span className="text-slate-500">Customer</span>
                    <span className="font-medium text-slate-900">{detailSale.customerName ?? "Walk-in"}</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2">
                    <span className="text-slate-500">Date</span>
                    <span className="text-slate-700">{new Date(detailSale.saleDate).toLocaleString()}</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2">
                    <span className="text-slate-500">Payment method</span>
                    <MethodBadge method={detailSale.paymentMethod} />
                  </div>
                </div>

                {isReversedWaterSale(detailSale) && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900 space-y-0.5">
                    <div className="font-medium">
                      Reversed{detailSale.reversalNumber ? ` · ${detailSale.reversalNumber}` : ""}
                      {detailSale.reversedAt ? ` · ${new Date(detailSale.reversedAt).toLocaleString()}` : ""}
                    </div>
                    {detailSale.reversalReason && <div>Reason: {detailSale.reversalReason}</div>}
                    {detailSale.correctedBySaleId
                      ? <div>Corrected by sale #{detailSale.correctedBySaleId}</div>
                      : <div className="text-rose-800/80">Its stock was put back. It stays here as history.</div>}
                  </div>
                )}
                {detailSale.correctsSaleId && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
                    Corrects reversed sale #{detailSale.correctsSaleId}
                  </div>
                )}

                {/* Money tiles */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">Total</div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums">{detailSale.totalAmount.toFixed(2)}</div>
                  </div>
                  <div className="rounded-lg border p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">Paid</div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums text-emerald-700">{detailSale.amountPaid.toFixed(2)}</div>
                  </div>
                  <div className="rounded-lg border p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">Balance</div>
                    <div className={`mt-0.5 text-lg font-semibold tabular-nums ${detailSale.balance > 0 ? "text-rose-600" : "text-emerald-700"}`}>{detailSale.balance.toFixed(2)}</div>
                  </div>
                </div>

                {/* Items */}
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">Items</div>
                  <div className="rounded-lg border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-slate-50 hover:bg-slate-50">
                          <TableHead>Product</TableHead>
                          <TableHead>Selling Unit</TableHead>
                          <TableHead className="text-right">Qty</TableHead>
                          <TableHead className="text-right">Unit Price</TableHead>
                          <TableHead className="text-right">Line Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detailSale.items.map((it: WaterSaleItem) => (
                          <TableRow key={it.waterSaleItemId}>
                            <TableCell className="font-medium">{it.productName}</TableCell>
                            <TableCell className="text-slate-600">
                              {it.sellingUnit ?? "—"}
                              {it.baseUnit && it.baseQuantity != null && it.sellingUnit && it.sellingUnit !== it.baseUnit
                                ? <span className="text-xs text-slate-400 ml-1">({Number(it.baseQuantity).toLocaleString()} {it.baseUnit})</span>
                                : null}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{it.quantity}</TableCell>
                            <TableCell className="text-right tabular-nums">{it.unitPrice.toFixed(2)}</TableCell>
                            <TableCell className="text-right tabular-nums font-medium">{(it.lineTotal ?? it.quantity * it.unitPrice).toFixed(2)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 px-5 py-3 border-t bg-slate-50/50">
                {detailSale.status !== "Cancelled" && detailSale.balance > 0 && (
                  <Button onClick={() => openPay(detailSale)}>
                    <Wallet className="h-4 w-4 mr-1" /> Record payment
                  </Button>
                )}
                <Button variant="outline" onClick={() => setDetailSale(null)}>Close</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Payment dialog */}
      <Dialog
        open={payOpen}
        onOpenChange={(o) => { setPayOpen(o); if (!o) setPayForSale(null) }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Record payment
              {payForSale ? ` · Sale #${payForSale.waterSaleId}` : detailSale ? ` · Sale #${detailSale.waterSaleId}` : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label>Amount</Label>
                <NumberInput min={0} step="0.01" value={payAmount || ""} onChange={(e) => setPayAmount(parseFloat(e.target.value || "0"))} /></div>
              <div><Label>Method</Label>
                <Select value={payMethod} onValueChange={setPayMethod}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Cash">Cash</SelectItem>
                    <SelectItem value="Mobile Money">Mobile Money</SelectItem>
                    <SelectItem value="Bank">Bank transfer</SelectItem>
                    <SelectItem value="Cheque">Cheque</SelectItem>
                  </SelectContent>
                </Select></div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPayOpen(false)}>Cancel</Button>
              <Button onClick={recordPayment} disabled={saving}>{saving ? "Saving…" : "Record"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 458: Reverse / Correct a direct sale. Delivery-sourced sales never reach
          here -- the driver return owns them. */}
      <ReverseSaleDialog
        module="water"
        open={!!reverseTarget}
        saleId={reverseTarget?.sale.waterSaleId ?? null}
        saleLabel={reverseTarget ? `#${reverseTarget.sale.waterSaleId}` : ""}
        mode={reverseTarget?.mode ?? "reverse"}
        farmId={getUserContext().farmId}
        userId={getUserContext().userId}
        currencyCode={getSelectedCurrency()}
        onOpenChange={(o) => { if (!o) setReverseTarget(null) }}
        onReversed={onSaleReversed}
      />
    </div>
  )
}

function StatusBadge({ sale }: { sale: Pick<WaterSale, "status" | "saleReversalId"> }) {
  const map: Record<string, string> = {
    Paid:          "bg-emerald-100 text-emerald-700",
    PartiallyPaid: "bg-amber-100 text-amber-700",
    Pending:       "bg-slate-100 text-slate-700",
    Cancelled:     "bg-rose-100 text-rose-700",
    Reversed:      "bg-rose-100 text-rose-700",
  }
  // 458: a reversed sale keeps status Cancelled in the database; say what happened.
  const label = isReversedWaterSale(sale) ? "Reversed" : sale.status
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${map[label] ?? "bg-slate-100 text-slate-700"}`}>{label}</span>
}

// How the sale was paid — derived server-side from its payment rows (migration
// 225). Null means nothing has been paid yet, so it reads as an em dash rather
// than an empty badge. "Mixed" = more than one method across the payments.
function MethodBadge({ method }: { method?: string | null }) {
  if (!method) return <span className="text-slate-400">—</span>
  return (
    <span className="inline-block rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700">
      {method}
    </span>
  )
}

export default function WaterSalesPage() {
  // useSearchParams needs a Suspense boundary during prerender.
  return (
    <Suspense fallback={null}>
      <WaterSalesPageInner />
    </Suspense>
  )
}
