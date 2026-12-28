"use client"

import { useEffect, useMemo, useState, useCallback } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { VariantProductPicker } from "@/components/generic/variant-product-picker"
import { VariantBulkAddDialog, type BulkLine } from "@/components/generic/variant-bulk-add-dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { RelatedProjectField, LineProjectButton, loadDocumentProjects } from "@/components/generic/projects/form-project-field"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { buildAssignment, projectIdFromQuery } from "@/lib/generic/project-math"
import type { ProjectSplit } from "@/lib/api/generic-projects"
import { resolveTax, getCompanyTaxSettings } from "@/lib/api/generic-tax"
// 608: a stock line sells one project's stock (or General); warn on shortage, offer a transfer
import { SaleLineStockScope } from "@/components/generic/sales/sale-line-stock-scope"
import { TransferStockDialog, type TransferPrefill } from "@/components/generic/stock-movements/transfer-stock-dialog"
import { getStockByScope, type StockByScope } from "@/lib/api/generic-stock-movements"
import { heldElsewhere, lineScope, shortages, type Shortage } from "@/lib/generic/sale-line-scope"
import { splitRuleMessage } from "@/lib/api/generic-project-sales"
import { ArrowLeft, CheckCircle2, Loader2, Plus, Layers, ShoppingCart, X, AlertTriangle, CreditCard, RotateCcw } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  approveSale,
  createCustomer,
  createSale,
  updateSale,
  createService,
  getCashAccounts,
  getCustomers,
  getProducts,
  getServices,
  getSale,
  getUnitsOfMeasure,
  getUomConversions,
  type GenericUomConversion,
  type GenericCashAccount,
  type GenericCustomer,
  type GenericProduct,
  type GenericSale,
  type GenericSaleItem,
  type GenericService,
  type GenericServiceInput,
} from "@/lib/api/generic"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { sameUnit, unitOptionsFor } from "@/lib/generic/unit-options"

import { companyToday } from "@/lib/regional/business-time"
import { SaleTrackingPicker, pickCount, type SalePick } from "@/components/generic/tracking/sale-tracking-picker"
import { getAllProductTracking, type ProductTracking } from "@/lib/api/generic-inventory-tracking"
import { ExpenseReceiptsField, receiptItemsFromSaved, uploadPendingReceipts, type ReceiptItem } from "@/components/expense/expense-receipts-field"
import { getSaleReceipts, setSaleReceipts } from "@/lib/api/generic"
// The company's own currency and decimals (Generic regional settings, 587).
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"
/** Find or create a walk-in customer record so walk-in sales are tracked. */
async function resolveWalkInCustomer(
  name: string,
  existing: GenericCustomer[],
): Promise<{ id: number; customer: GenericCustomer | null }> {
  const trimmed = name.trim()
  const match = existing.find(
    (c) => c.customerName.toLowerCase() === trimmed.toLowerCase() && c.customerType === "Walk-in",
  )
  if (match) return { id: match.genericCustomerId, customer: match }
  const created = await createCustomer({
    customerName: trimmed,
    customerType: "Walk-in",
    creditLimit: 0,
    paymentTermsDays: 0,
    openingBalance: 0,
    isActive: true,
    notes: "Auto-created from walk-in sale",
  })
  return { id: created?.genericCustomerId ?? 0, customer: created }
}

const SALES_TYPES = [
  "WalkInSale", "CustomerSale", "ProductSale", "ServiceSale", "MixedSale",
  "CreditSale", "OnlineSale", "DeliverySale", "WholesaleSale", "RetailSale",
]
const PAY_METHODS = ["Cash", "MoMo", "Bank", "Card", "Mixed", "Credit"]

function fmt(n: number) {
  return formatCompanyMoney(n)
}

type Row = {
  itemType: "Product" | "Service"
  genericProductId?: number
  genericServiceId?: number
  description: string
  quantity: number
  unitPrice: number
  discountAmount: number
  saleUnit: string
  unitFactor: number
  /** 483: this line's own project split; null = follows "Related project". */
  projects?: ProjectSplit[] | null
  // Line-level tax (629)
  taxRate: number
  taxAmount: number
  /** 705: the batches / items this line sells (Batch / Serial items only). */
  tracking?: SalePick[] | null
}

const blankRow = (): Row => ({
  itemType: "Product",
  genericProductId: undefined,
  description: "",
  quantity: 1,
  unitPrice: 0,
  discountAmount: 0,
  saleUnit: "",
  unitFactor: 1,
  taxRate: 0,
  taxAmount: 0,
})

export default function NewGenericSalePage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const farmId = useAuthStore((s) => s.activeFarmId)
  const modules = useGenericModules()
  // A car dealership sells cars, not services: no "Service" line type (kept on a line that already is one).
  const isCar = modules.industry === "CarDealership"
  const logout = useLogout()
  const { toast } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  // 697: receipts / pictures, uploaded when the sale is saved
  const [receipts, setReceipts] = useState<ReceiptItem[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  // 705: tracking settings of Batch / Serial items
  const [trackingOf, setTrackingOf] = useState<Record<number, ProductTracking>>({})
  const [services, setServices] = useState<GenericService[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])

  // Inline service creation modal
  const [inlineServiceOpen, setInlineServiceOpen] = useState(false)
  const [inlineServiceRowIdx, setInlineServiceRowIdx] = useState<number | null>(null)
  const [inlineServiceName, setInlineServiceName] = useState("")
  const [inlineServicePrice, setInlineServicePrice] = useState("")
  const [inlineServiceUnit, setInlineServiceUnit] = useState("Per Job")
  const [inlineServiceSaving, setInlineServiceSaving] = useState(false)

  const [header, setHeader] = useState(() => {
    const now = new Date()
    const date = companyToday(now)
    const pad = String(now.getHours()).padStart(2, "0") + String(now.getMinutes()).padStart(2, "0")
    const rand = String(Math.floor(Math.random() * 10000)).padStart(4, "0")
    return {
    saleDate: date,
    genericCustomerId: "",
    salesType: "WalkInSale",
    receiptNumber: `SAL-${date.replace(/-/g, "")}-${pad}${rand}`,
    headerDiscountAmount: "0",
    taxAmount: "0",
    amountPaid: "",
    paymentMethod: "Cash",
    genericCashAccountId: "",
    notes: "",
    applyCreditAmount: "0",
  }})

  // Tax inclusive/exclusive toggle — loaded from company settings, user can override
  const [taxInclusive, setTaxInclusive] = useState(false)
  // Whether the company has auto-tax enabled
  const [autoTaxEnabled, setAutoTaxEnabled] = useState(false)
  // User must check this to override the auto-calculated tax
  const [overrideAutoTax, setOverrideAutoTax] = useState(false)
  // Track whether user has manually edited the Tax field
  const [taxTouched, setTaxTouched] = useState(false)

  // Track whether user has manually edited amountPaid
  const [amountPaidTouched, setAmountPaidTouched] = useState(false)

  const [walkInName, setWalkInName] = useState("")
  // The same unit list as Record Purchase: setup units + conversions, then the
  // company's saved units and the general list.
  const [conversions, setConversions] = useState<GenericUomConversion[]>([])
  const [companyUnits, setCompanyUnits] = useState<string[]>([])
  const [rows, setRows] = useState<Row[]>([blankRow()])
  // 483: Projects & Contracts. "Record sale" inside a project preselects it.
  const { enabled: projectsEnabled } = useProjectsEnabled()
  const [projectId, setProjectId] = useState<number | null>(null)
  useEffect(() => { setProjectId(projectIdFromQuery(window.location.search)) }, [])
  // 608: what each project / General holds, per item (only with projects on)
  const [scopeStock, setScopeStock] = useState<StockByScope[]>([])
  const [transferPrefill, setTransferPrefill] = useState<TransferPrefill | null>(null)
  const loadScopeStock = useCallback(() => {
    if (!projectsEnabled) { setScopeStock([]); return }
    getStockByScope().then(setScopeStock).catch(() => setScopeStock([]))
  }, [projectsEnabled])
  useEffect(() => { loadScopeStock() }, [loadScopeStock])
  // 485: Correct sale / Edit & repost -- /generic-sales/new?corrects=<reversed sale>
  // opens this form filled in from that sale; saving links the two.
  const [corrects, setCorrects] = useState<GenericSale | null>(null)
  // 530: /generic-sales/new?edit=<draft sale> edits that Draft in place.
  const [editing, setEditing] = useState<GenericSale | null>(null)

  // 608: a tracked product line is a stock line: one scope, checked against what it holds
  const isStockLine = (r: Row) => r.itemType === "Product" && !!r.genericProductId
    && products.find((p) => p.genericProductId === r.genericProductId)?.trackInventory !== false
  const holdingsOf = useCallback((productId: number) => scopeStock.find((x) => x.productId === productId)?.scopes, [scopeStock])
  // 705: Batch / Serial items
  const methodOf = (r: Row) => (r.itemType === "Product" ? products.find((p) => p.genericProductId === r.genericProductId)?.trackingMethod : undefined) ?? "Quantity"
  const trackingCell = (r: Row, idx: number) => {
    if (r.itemType !== "Product" || !r.genericProductId || methodOf(r) === "Quantity") return null
    const p = products.find((x) => x.genericProductId === r.genericProductId)!
    const proj = r.projects?.length === 1 ? r.projects[0].projectId : (r.projects?.length ? null : projectId)
    return (
      <SaleTrackingPicker method={methodOf(r)} productId={p.genericProductId} productName={p.productName}
        unit={p.unitOfMeasure ?? ""} required={r.quantity * (r.unitFactor || 1)} value={r.tracking}
        settings={trackingOf[p.genericProductId]} onChange={(rows) => updateRow(idx, { tracking: rows })}
        scope={projectsEnabled ? (proj ? { kind: "Project", projectId: proj } : { kind: "General" }) : null} />
    )
  }
  const unitOf = (productId?: number) => scopeStock.find((x) => x.productId === productId)?.unit
    ?? products.find((p) => p.genericProductId === productId)?.unitOfMeasure ?? "units"
  const scopeShortages = useMemo<Shortage[]>(() => {
    if (!projectsEnabled || scopeStock.length === 0) return []
    return shortages(rows.map((r, index) => ({
      index, productId: r.genericProductId ?? 0, scope: lineScope(r.projects, projectId),
      baseQuantity: isStockLine(r) ? r.quantity * (r.unitFactor || 1) : 0,
    })), holdingsOf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, projectId, scopeStock, projectsEnabled, products, holdingsOf])
  const shortageFor = (idx: number) => scopeShortages.find((x) => x.lines.includes(idx)) ?? null
  const openTransfer = (sh: Shortage) => setTransferPrefill({
    productId: sh.productId,
    to: sh.scope.kind === "Project" ? `p:${sh.scope.projectId}` : "general",
    quantity: Math.round((sh.needed - sh.available) * 10000) / 10000,
  })

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    let cancelled = false
    ;(async () => {
      try {
        const [cs, ps, ss, as_] = await Promise.all([getCustomers(), getProducts(), getServices().catch(() => [] as GenericService[]), getCashAccounts()])
        getUomConversions().then((c) => { if (!cancelled) setConversions(c ?? []) }).catch(() => {})
        getUnitsOfMeasure()
          .then((us) => { if (!cancelled) setCompanyUnits(us.filter((u) => u.isActive !== false).map((u) => u.unitName)) })
          .catch(() => {})
        // Load company tax settings for inclusive/exclusive default
        if (farmId) getCompanyTaxSettings(farmId).then((ts) => {
          if (!cancelled && ts?.taxEnabled) {
            setTaxInclusive(ts.defaultPricingMethod === "TaxInclusive")
            setAutoTaxEnabled(true)
          }
        }).catch(() => {})
        if (cancelled) return
        setCustomers(cs)
        setProducts(ps.filter((p) => p.canSell === true || (p.canSell == null && p.itemType !== "SupplyItem")))
        if (ps.some((p) => p.trackingMethod && p.trackingMethod !== "Quantity")) {
          getAllProductTracking()
            .then((ts) => setTrackingOf(Object.fromEntries(ts.filter((t) => t.settings).map((t) => [t.productId, t.settings!]))))
            .catch(() => {})
        }
        setServices(ss.filter((s) => s.isActive))
        setCashAccounts(as_)
        const defaultId = modules.businessSettings?.defaultCashAccountForPayments
        const defaultAccount = defaultId ? as_.find((a) => a.genericCashAccountId === defaultId && a.isActive) : null
        const firstCash = defaultAccount ?? as_.find((a) => a.isActive)
        if (firstCash) setHeader((h) => ({ ...h, genericCashAccountId: String(firstCash.genericCashAccountId) }))

        const qp = new URLSearchParams(window.location.search)
        const editId = Number(qp.get("edit"))
        const isEdit = Number.isFinite(editId) && editId > 0
        const correctsId = isEdit ? editId : Number(qp.get("corrects"))
        if (Number.isFinite(correctsId) && correctsId > 0) {
          const old = await getSale(correctsId)
          if (cancelled) return
          if (old && isEdit && old.status !== "Draft") {
            toast({ title: `Sale #${editId} is ${old.status}`, description: "Only a Draft sale can be edited.", variant: "destructive" })
            router.replace(`/generic-sales/${editId}`)
            return
          }
          if (old) {
            if (isEdit) setEditing(old); else setCorrects(old)
            // 697: the sale's receipts come along (edit keeps them, a repost copies them)
            getSaleReceipts(correctsId).then((list) => { if (!cancelled) setReceipts(receiptItemsFromSaved(list)) }).catch(() => {})
            const lineDiscounts = (old.items ?? []).reduce((n, i) => n + (Number(i.discountAmount) || 0), 0)
            setHeader((h) => ({
              ...h,
              saleDate: (old.saleDate || h.saleDate).slice(0, 10),
              genericCustomerId: old.genericCustomerId ? String(old.genericCustomerId) : "",
              salesType: old.salesType || h.salesType,
              headerDiscountAmount: String(Math.max(0, (Number(old.discountAmount) || 0) - lineDiscounts)),
              taxAmount: String(Number(old.taxAmount) || 0),
              paymentMethod: old.paymentMethod || h.paymentMethod,
              notes: old.notes ?? "",
              // Repost: nothing is taken as paid -- money from the reversed sale was
              // paid back or kept as the customer's credit, which is applied below.
              // Edit: the Draft's own payment, credit, account and receipt number.
              amountPaid: isEdit ? String(Number(old.amountPaid) || 0) : "0",
              ...(isEdit ? {
                applyCreditAmount: String(Number(old.applyCreditAmount) || 0),
                genericCashAccountId: old.genericCashAccountId ? String(old.genericCashAccountId) : h.genericCashAccountId,
                receiptNumber: old.receiptNumber || h.receiptNumber,
              } : {}),
            }))
            // Repost: amount paid is 0, mark as touched so auto-fill doesn't override.
            // Edit: leave untouched so amount paid auto-tracks total as items change.
            if (!isEdit) setAmountPaidTouched(true)
            // 669: Restore the per-sale tax-inclusive toggle from saved items
            if (old.items?.some((i) => i.taxInclusive)) setTaxInclusive(true)
            else if (old.items?.some((i) => i.taxInclusive === false && (Number(i.taxRate) || 0) > 0)) setTaxInclusive(false)
            if (old.items?.length) {
              setRows(old.items.map((i) => ({
                itemType: i.itemType === "Service" ? "Service" : "Product",
                genericProductId: i.genericProductId ?? undefined,
                genericServiceId: i.genericServiceId ?? undefined,
                description: i.description ?? "",
                quantity: Number(i.quantity) || 0,
                unitPrice: Number(i.unitPrice) || 0,
                discountAmount: Number(i.discountAmount) || 0,
                saleUnit: i.saleUnit ?? "",
                unitFactor: Number(i.unitFactor) || 1,
                taxRate: Number(i.taxRate) || 0,
                taxAmount: Number(i.taxAmount) || 0,
                tracking: Array.isArray(i.tracking) ? i.tracking : null,
              })))
              // The sale's project / contract, line by line (a reversed sale keeps
              // its tags), so neither a repost nor an edit is left General.
              const lineIds = old.items.map((i) => i.genericSaleItemId).filter((x): x is number => !!x)
              if (lineIds.length === old.items.length) {
                const pr = await loadDocumentProjects("Sale", correctsId, lineIds)
                if (cancelled) return
                if (pr.projectId != null || pr.lines.some((l) => l)) {
                  setProjectId(pr.projectId)
                  setRows((rs) => rs.map((r, k) => ({ ...r, projects: pr.lines[k] ?? null })))
                }
              }
            }
          } else {
            toast({ title: `Sale #${correctsId} was not found`, description: "Enter the sale from scratch.", variant: "destructive" })
          }
        }
        // Barbershop pre-fill: ?from=barbershop reads sessionStorage
        if (!isEdit && !(Number.isFinite(correctsId) && correctsId > 0)) {
          const qp2 = new URLSearchParams(window.location.search)
          if (qp2.get("from") === "barbershop") {
            try {
              const raw = sessionStorage.getItem("barbershop_sale_prefill")
              if (raw) {
                sessionStorage.removeItem("barbershop_sale_prefill")
                const prefill = JSON.parse(raw) as { customerId?: number | null; customerName?: string; serviceName?: string; servicePrice?: number; notes?: string }
                // Pre-fill customer
                if (prefill.customerId) {
                  setHeader((h) => ({ ...h, genericCustomerId: String(prefill.customerId), salesType: "ServiceSale" }))
                } else if (prefill.customerName) {
                  setWalkInName(prefill.customerName)
                  setHeader((h) => ({ ...h, salesType: "WalkInSale" }))
                }
                // Pre-fill service line: match by name or create an inline service row
                const matchedSvc = ss.find((s) => s.serviceName.toLowerCase() === (prefill.serviceName ?? "").toLowerCase())
                const svcRow: Row = {
                  itemType: "Service",
                  genericServiceId: matchedSvc?.genericServiceId,
                  description: prefill.serviceName ?? "",
                  quantity: 1,
                  unitPrice: prefill.servicePrice ?? matchedSvc?.defaultPrice ?? 0,
                  discountAmount: 0,
                  saleUnit: matchedSvc?.pricingUnit ?? "Per Job",
                  unitFactor: 1,
                  taxRate: 0,
                  taxAmount: 0,
                }
                setRows([svcRow])
                if (prefill.notes) setHeader((h) => ({ ...h, notes: prefill.notes! }))
                // Auto-fill amount paid = total
                setHeader((h) => ({ ...h, amountPaid: String(prefill.servicePrice ?? 0) }))
                setAmountPaidTouched(true)
              }
            } catch {}
          }
        }

      } catch (e: any) {
        if (!cancelled) toast({ title: "Could not load options", description: e?.message ?? String(e), variant: "destructive" })
      } finally { if (!cancelled) setLoading(false) }
    })()
    return () => { cancelled = true }
  }, [activeFarmType, router, toast])

  const totals = useMemo(() => {
    const subtotal = rows.reduce((s, r) => s + (r.quantity * r.unitPrice - r.discountAmount), 0)
    const headerDisc = Number(header.headerDiscountAmount) || 0
    const lineTaxTotal = rows.reduce((s, r) => s + (r.taxAmount || 0), 0)
    // When user overrides auto tax, use their manually entered value
    const tax = (overrideAutoTax && taxTouched) ? (Number(header.taxAmount) || 0) : (lineTaxTotal > 0 ? lineTaxTotal : (Number(header.taxAmount) || 0))
    // Tax-inclusive: total stays at subtotal (tax is extracted from within, not added on top)
    // Tax-exclusive: tax is added on top of subtotal
    const total = taxInclusive
      ? subtotal - headerDisc          // inclusive: price already contains tax
      : subtotal - headerDisc + tax    // exclusive: tax added on top
    const creditApplied = Number(header.applyCreditAmount) || 0
    const paid = Number(header.amountPaid) || 0
    const balance = total - paid - creditApplied
    const overpayment = paid > total - creditApplied ? paid - (total - creditApplied) : 0
    return { subtotal, headerDisc, tax, total, paid, creditApplied, balance, overpayment, lineTaxTotal }
  }, [rows, header.headerDiscountAmount, header.taxAmount, header.amountPaid, header.applyCreditAmount, taxInclusive, overrideAutoTax, taxTouched])

  // Auto-fill amountPaid with invoice total when untouched
  useEffect(() => {
    if (!amountPaidTouched) {
      const totalAfterCredit = Math.max(totals.total - totals.creditApplied, 0)
      setHeader((h) => ({ ...h, amountPaid: totalAfterCredit > 0 ? String(totalAfterCredit) : "0" }))
    }
  }, [totals.total, totals.creditApplied, amountPaidTouched])

  // Auto-sync header Tax field from line taxes (unless user manually changed it)
  useEffect(() => {
    if (!taxTouched) {
      setHeader((h) => ({ ...h, taxAmount: String(totals.lineTaxTotal) }))
    }
  }, [totals.lineTaxTotal, taxTouched])

  // Auto-resolve tax when a product/service is selected but taxRate is still 0
  // This catches cases where the event handler's resolveLineTax call didn't fire or failed
  useEffect(() => {
    if (!farmId) return
    const timer = setTimeout(() => {
      rows.forEach((r, idx) => {
        const itemId = r.itemType === "Product" ? r.genericProductId : r.genericServiceId
        if (!itemId) return
        const lineAmt = r.quantity * r.unitPrice - r.discountAmount
        if (lineAmt <= 0) return
        // If a product/service is selected but tax hasn't been resolved yet, resolve it
        if (r.taxRate === 0 && r.taxAmount === 0) {
          resolveLineTax(idx, r.itemType, itemId, lineAmt)
        }
      })
    }, 200)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.map((r) => `${r.itemType}|${r.genericProductId}|${r.genericServiceId}|${r.unitPrice}|${r.quantity}`).join(","), farmId])

  // Recalculate line taxes when qty/price/discount changes (debounced)
  useEffect(() => {
    if (!farmId) return
    const timer = setTimeout(() => {
      rows.forEach((r, idx) => {
        const itemId = r.itemType === "Product" ? r.genericProductId : r.genericServiceId
        if (!itemId) return
        const lineAmt = r.quantity * r.unitPrice - r.discountAmount
        if (lineAmt <= 0) {
          if (r.taxAmount !== 0) updateRow(idx, { taxRate: 0, taxAmount: 0 })
          return
        }
        // Recalculate using stored rate (avoid re-fetching from API on every keystroke)
        if (r.taxRate > 0) {
          let tax: number
          if (taxInclusive) {
            tax = Math.round((lineAmt - lineAmt / (1 + r.taxRate / 100)) * 100) / 100
          } else {
            tax = Math.round(lineAmt * r.taxRate / 100 * 100) / 100
          }
          if (Math.abs(tax - r.taxAmount) > 0.005) {
            updateRow(idx, { taxAmount: tax })
          }
        }
      })
    }, 300)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.map((r) => `${r.quantity}|${r.unitPrice}|${r.discountAmount}|${r.taxRate}`).join(","), taxInclusive, farmId])

  // Customer credit available
  const selectedCustomer = useMemo(() => {
    if (!header.genericCustomerId) return null
    return customers.find((c) => c.genericCustomerId === Number(header.genericCustomerId)) ?? null
  }, [header.genericCustomerId, customers])

  const customerCreditAvailable = useMemo(() => {
    if (!selectedCustomer) return 0
    return selectedCustomer.currentBalance < 0 ? Math.abs(selectedCustomer.currentBalance) : 0
  }, [selectedCustomer])

  const updateRow = (idx: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)))

  // 721: "Add several variants" — new lines get their product once they exist, so each
  // takes the product's price, unit and tax exactly as if picked one by one.
  const [bulkOpen, setBulkOpen] = useState(false)
  const [pendingPicks, setPendingPicks] = useState<{ idx: number; productId: number }[]>([])
  const addBulk = (lines: BulkLine[]) => {
    const keep = rows.filter((r) => r.genericProductId != null || r.genericServiceId != null || !!r.description?.trim())
    setRows([...keep, ...lines.map((l) => ({ ...blankRow(), quantity: l.quantity }))])
    setPendingPicks(lines.map((l, i) => ({ idx: keep.length + i, productId: l.productId })))
  }

  // Auto-resolve tax for a sale line
  const resolveLineTax = useCallback(async (idx: number, itemType: string, itemId: number | undefined, taxableAmount: number) => {
    if (!farmId || !itemId || taxableAmount <= 0) {
      updateRow(idx, { taxRate: 0, taxAmount: 0 })
      return
    }
    try {
      const res = await resolveTax(farmId, { transactionType: "Sale", itemType, itemId })
      if (res.resolvedMode === "NotConfigured" || res.resolvedMode === "None" || res.resolvedRate === 0) {
        updateRow(idx, { taxRate: 0, taxAmount: 0 })
        return
      }
      const rate = res.resolvedRate
      // Use the inclusive flag from the toggle (user can override company setting)
      const inclusive = taxInclusive
      let tax: number
      if (inclusive) {
        tax = Math.round((taxableAmount - taxableAmount / (1 + rate / 100)) * 100) / 100
      } else {
        tax = Math.round(taxableAmount * rate / 100 * 100) / 100
      }
      updateRow(idx, { taxRate: rate, taxAmount: tax })
    } catch {
      // Silently leave tax at 0 if resolver fails
    }
  }, [farmId, taxInclusive])

  const onPickProduct = (idx: number, productId: string) => {
    const p = products.find((x) => x.genericProductId === Number(productId))
    if (!p) {
      updateRow(idx, { genericProductId: undefined, description: "", saleUnit: "", unitFactor: 1, taxRate: 0, taxAmount: 0, tracking: null })
      return
    }
    const price = p.sellingPrice > 0 ? p.sellingPrice : rows[idx].unitPrice
    const qty = rows[idx].quantity || 1
    const disc = rows[idx].discountAmount || 0
    updateRow(idx, {
      genericProductId: p.genericProductId,
      description: p.productName,
      unitPrice: price,
      saleUnit: p.salesUnit || p.unitOfMeasure || "",
      unitFactor: unitOptionsFor(p, conversions, companyUnits).find((o) => sameUnit(o.unit, p.salesUnit || p.unitOfMeasure))?.factor ?? 1,
      ...(rows[idx].genericProductId !== p.genericProductId ? { tracking: null } : {}),
    })
    resolveLineTax(idx, "Product", p.genericProductId, qty * price - disc)
  }
  useEffect(() => {
    if (pendingPicks.length === 0 || rows.length <= Math.max(...pendingPicks.map((x) => x.idx))) return
    const picks = pendingPicks
    setPendingPicks([])
    for (const x of picks) onPickProduct(x.idx, String(x.productId))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPicks, rows.length])


  const onPickService = (idx: number, serviceId: string) => {
    if (serviceId === "__new__") {
      setInlineServiceRowIdx(idx)
      setInlineServiceName("")
      setInlineServicePrice("")
      setInlineServiceUnit("Per Job")
      setInlineServiceOpen(true)
      return
    }
    const s = services.find((x) => x.genericServiceId === Number(serviceId))
    if (!s) {
      updateRow(idx, { genericServiceId: undefined, description: "", saleUnit: "", unitFactor: 1 })
      return
    }
    const price = s.defaultPrice > 0 ? s.defaultPrice : rows[idx].unitPrice
    const qty = rows[idx].quantity || 1
    updateRow(idx, {
      genericServiceId: s.genericServiceId,
      description: s.serviceName,
      unitPrice: price,
      saleUnit: s.pricingUnit || "Job",
      unitFactor: 1,
      quantity: qty,
    })
    resolveLineTax(idx, "Service", s.genericServiceId, qty * price)
  }

  const handleInlineServiceSave = async () => {
    if (!inlineServiceName.trim()) return
    setInlineServiceSaving(true)
    try {
      const input: GenericServiceInput = {
        serviceName: inlineServiceName.trim(),
        pricingUnit: inlineServiceUnit,
        defaultPrice: inlineServicePrice ? parseFloat(inlineServicePrice) : 0,
        isActive: true,
      }
      const created = await createService(input)
      if (created) {
        // Refresh service list and select the new service
        const refreshed = await getServices().catch(() => [] as GenericService[])
        setServices(refreshed.filter((s) => s.isActive))
        if (inlineServiceRowIdx != null) {
          updateRow(inlineServiceRowIdx, {
            genericServiceId: created.genericServiceId,
            description: created.serviceName,
            unitPrice: created.defaultPrice > 0 ? created.defaultPrice : rows[inlineServiceRowIdx]?.unitPrice ?? 0,
            saleUnit: created.pricingUnit || "Job",
            unitFactor: 1,
            quantity: rows[inlineServiceRowIdx]?.quantity || 1,
          })
        }
        toast({ title: `Service "${created.serviceName}" created` })
      }
      setInlineServiceOpen(false)
    } catch (e: any) {
      toast({ title: "Could not create service", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setInlineServiceSaving(false) }
  }

  // Unit options for a product: the same list as Record Purchase. factor = base
  // units in one of that unit; unknown factors start at 1 and are flagged.
  const getUnitOptions = useCallback((row: Row) => {
    if (row.itemType !== "Product" || !row.genericProductId) return []
    const p = products.find((x) => x.genericProductId === row.genericProductId)
    if (!p) return []
    const opts = unitOptionsFor(p, conversions, companyUnits)
      .map((o) => ({ label: o.unit, unit: o.unit, factor: o.factor ?? 1, known: o.factor != null, price: p.sellingPrice }))
    // A saved line's unit that is not in the list any more stays selectable.
    if (row.saleUnit && !opts.some((o) => sameUnit(o.unit, row.saleUnit)))
      opts.push({ label: row.saleUnit, unit: row.saleUnit, factor: row.unitFactor || 1, known: true, price: row.unitPrice })
    return opts
  }, [products, conversions, companyUnits])
  /** The chosen unit has no conversion in setup: the factor must be checked by hand. */
  const unknownFactor = (row: Row, opts: ReturnType<typeof getUnitOptions>) => {
    const o = opts.find((x) => sameUnit(x.unit, row.saleUnit || opts[0]?.unit))
    return !!o && !o.known
  }

  const onSave = async (approve = false) => {
    // Overpayment requires a named customer
    if (totals.overpayment > 0 && !header.genericCustomerId && !walkInName.trim()) {
      toast({
        title: "Customer required for overpayment",
        description: `${fmt(totals.overpayment)} will be saved as customer credit. Please select or enter a customer.`,
        variant: "destructive",
      })
      return
    }

    // Credit application requires a customer
    if (totals.creditApplied > 0 && !header.genericCustomerId) {
      toast({ title: "Customer required for credit application", variant: "destructive" })
      return
    }

    // Validate: service lines need a selected service
    const unselectedServiceLines = rows.filter((r) => r.itemType === "Service" && r.quantity > 0 && !r.genericServiceId)
    if (unselectedServiceLines.length > 0) {
      toast({ title: "Please select a service or create a new service before saving this sale.", variant: "destructive" })
      return
    }

    // 678: with projects on, a stock line sells only ITS scope's stock (General
    // never draws a project's). Checking the company total let a General line
    // through on another contract's stock. Say where the item is instead.
    if (scopeShortages.length > 0) {
      const details = scopeShortages.map((sh) => {
        const name = rows[sh.lines[0]]?.description || products.find((p) => p.genericProductId === sh.productId)?.productName || "Product"
        const unit = unitOf(sh.productId)
        const where = sh.scope.kind === "Project"
          ? (holdingsOf(sh.productId)?.find((h) => h.scopeKind === "Project" && h.projectId === (sh.scope as { projectId: number }).projectId)?.scope ?? "this project")
          : "General company activity"
        const others = heldElsewhere(holdingsOf(sh.productId), sh.scope)
        const advice = others.length > 0
          ? ` ${others.map((o) => `${o.label} has ${o.quantity} ${unit}`).join(", ")}. Change this line's project / contract to ${others[0].label} to sell from it, or transfer stock to ${where} first.`
          : " No project or contract holds any either."
        return `${name}: ${where} has ${sh.available} ${unit}, this sale needs ${sh.needed}.${advice}`
      }).join(" ")
      toast({ title: "Not enough stock in the chosen project", description: details, variant: "destructive" })
      return
    }

    // Block sale when a tracked product is out of stock
    const outOfStock = rows.filter((r) => {
      if (r.itemType !== "Product" || !r.genericProductId || r.quantity <= 0) return false
      const p = products.find((x) => x.genericProductId === r.genericProductId)
      if (!p || p.trackInventory === false) return false
      const needed = r.quantity * (r.unitFactor || 1)
      return p.currentStock < needed
    })
    if (outOfStock.length > 0) {
      const details = outOfStock.map((r) => {
        const p = products.find((x) => x.genericProductId === r.genericProductId)
        const name = r.description || p?.productName || "Product"
        const needed = r.quantity * (r.unitFactor || 1)
        const have = p?.currentStock ?? 0
        // Show which scopes hold stock if project data is available
        const scopes = holdingsOf(r.genericProductId!)
        const withStock = scopes?.filter((s) => s.available > 0).map((s) => `${s.label ?? (s.projectId ? `Project #${s.projectId}` : "General")}: ${s.available}`) ?? []
        const hint = withStock.length > 0 ? ` Stock found in: ${withStock.join(", ")}.` : ""
        return `${name}: needs ${needed}, only ${have} available.${hint}`
      }).join(" ")
      toast({ title: "Insufficient stock", description: details, variant: "destructive" })
      return
    }

    const keptRows = rows.filter((r) => r.quantity > 0 && (r.itemType === "Service" ? r.genericServiceId : r.genericProductId))
    // 705: approval needs the items chosen (and the batches, for items picked by hand); a draft may wait
    if (approve) {
      const short = keptRows.find((r) => {
        const m = methodOf(r)
        if (r.itemType !== "Product" || m === "Quantity") return false
        const need = r.quantity * (r.unitFactor || 1)
        const n = pickCount(m, r.tracking)
        if (m === "Serial") return Math.abs(n - need) > 0.0005
        return (n > 0 || trackingOf[r.genericProductId!]?.pickMethod === "Manual") && Math.abs(n - need) > 0.0005
      })
      if (short) {
        toast({
          title: methodOf(short) === "Serial" ? "Choose the items sold" : "Choose the batches",
          description: `${short.description || "A line"}: ${pickCount(methodOf(short), short.tracking)} of ${short.quantity * (short.unitFactor || 1)} chosen. Save as Draft to finish later.`,
          variant: "destructive",
        })
        return
      }
    }
    const items: GenericSaleItem[] = keptRows
      .map((r) => ({
        itemType: r.itemType,
        genericProductId: r.itemType === "Product" ? (r.genericProductId ?? null) : null,
        genericServiceId: r.itemType === "Service" ? (r.genericServiceId ?? null) : null,
        description: r.description || null,
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        discountAmount: r.discountAmount,
        saleUnit: r.saleUnit || null,
        unitFactor: r.unitFactor,
        taxRate: r.taxRate || 0,
        taxAmount: r.taxAmount || 0,
        taxInclusive,
        tracking: r.itemType === "Product" && methodOf(r) !== "Quantity" ? (r.tracking ?? []) : null,
      }))

    if (items.length === 0) {
      toast({ title: "Add at least one item", variant: "destructive" })
      return
    }

    // Overpayment confirmation
    if (totals.overpayment > 0) {
      const customerName = selectedCustomer?.customerName || walkInName.trim()
      if (!confirm(`${fmt(totals.overpayment)} will be saved as customer credit for ${customerName}. Continue?`)) {
        return
      }
    }

    setSaving(true)
    // 697: upload the picked receipts first, so a failed upload saves nothing.
    let receiptList: { url: string; fileName?: string | null }[]
    try { receiptList = await uploadPendingReceipts(receipts) }
    catch (e: any) {
      setSaving(false)
      toast({ title: "Could not upload the receipts", description: e?.message, variant: "destructive" })
      return
    }
    const saveReceipts = async (saleId: number) => {
      if (receiptList.length === 0 && !editing) return
      try { await setSaleReceipts(saleId, receiptList) }
      catch (e: any) { toast({ title: "The sale was saved, but not its receipts", description: e?.message ?? "Open the sale and add them again.", variant: "destructive" }) }
    }
    try {
      let resolvedCustomerId = header.genericCustomerId ? Number(header.genericCustomerId) : null
      if (!header.genericCustomerId && walkInName.trim()) {
        const { id, customer } = await resolveWalkInCustomer(walkInName, customers)
        if (id) {
          resolvedCustomerId = id
          if (customer && !customers.some((c) => c.genericCustomerId === id)) {
            setCustomers((prev) => [...prev, customer])
          }
        }
      }

      const input = {
        saleDate: header.saleDate,
        genericCustomerId: resolvedCustomerId,
        salesType: header.salesType,
        salesChannel: null,
        headerDiscountAmount: Number(header.headerDiscountAmount) || 0,
        taxAmount: (overrideAutoTax && taxTouched) ? (Number(header.taxAmount) || 0) : (totals.lineTaxTotal > 0 ? totals.lineTaxTotal : (Number(header.taxAmount) || 0)),
        amountPaid: Number(header.amountPaid) || 0,
        paymentMethod: header.paymentMethod,
        genericCashAccountId: header.genericCashAccountId ? Number(header.genericCashAccountId) : null,
        receiptNumber: header.receiptNumber || null,
        notes: header.notes || null,
        applyCreditAmount: Number(header.applyCreditAmount) || 0,
        taxInclusive,
        items,
        // 483: revenue and cost of goods follow each line's project; payments follow the sale.
        projects: projectsEnabled ? buildAssignment(projectId, keptRows.map((r) => r.projects)) : undefined,
        correctsSaleId: corrects?.genericSaleId ?? null,
      }
      if (editing) {
        await updateSale(editing.genericSaleId, { ...input, correctsSaleId: null })
        await saveReceipts(editing.genericSaleId)
        toast({ title: `Draft sale #${editing.genericSaleId} saved`, description: "Review and approve to commit it." })
        router.push(`/generic-sales/${editing.genericSaleId}`)
        return
      }
      const created = await createSale(input)
      if (created) {
        await saveReceipts(created.genericSaleId)
        if (approve) {
          try {
            await approveSale(created.genericSaleId)
            toast({ title: `Sale #${created.genericSaleId} saved and approved`, description: "Inventory, cash and customer ledger updated." })
          } catch (approveErr: any) {
            toast({ title: `Saved as Draft #${created.genericSaleId}, but not approved`, description: splitRuleMessage(approveErr?.message ?? String(approveErr)).text, variant: "destructive" })
          }
        } else {
          toast({
            title: `Sale #${created.genericSaleId} created as Draft`,
            description: corrects
              ? `It replaces reversed sale #${corrects.genericSaleId}. Review and approve to commit it.`
              : "Review and approve to commit it.",
          })
        }
        router.push(`/generic-sales/${created.genericSaleId}`)
      }
    } catch (e: any) {
      toast({ title: editing ? "Could not save the sale" : "Could not create sale", description: splitRuleMessage(e?.message ?? String(e)).text, variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Link href="/generic-sales" className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Back to sales
          </Link>
          <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2 mb-4">
            {editing
              ? <><ShoppingCart className="h-6 w-6 text-emerald-600" /> Edit draft sale #{editing.genericSaleId}</>
              : corrects
              ? <><RotateCcw className="h-6 w-6 text-blue-600" /> Correct sale #{corrects.genericSaleId}</>
              : <><ShoppingCart className="h-6 w-6 text-emerald-600" /> New sale</>}
          </h1>
          {corrects && (
            <div className="mb-4 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
              Sale #{corrects.genericSaleId} was reversed. It is filled in below: fix what was wrong and save.
              The new sale is linked to it.
              {(Number(corrects.amountPaid) || 0) > 0 && " Money the customer paid and kept as credit can be applied with \"Apply credit\"."}
            </div>
          )}

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : (
            <div className="space-y-4">
              {/* Header */}
              <Card>
                <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-6">
                  <div>
                    <Label>Sale date</Label>
                    <Input type="date" value={header.saleDate} onChange={(e) => setHeader((h) => ({ ...h, saleDate: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Sales type</Label>
                    <Select value={header.salesType} onValueChange={(v) => setHeader((h) => ({ ...h, salesType: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{SALES_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Customer (optional)</Label>
                    <Select value={header.genericCustomerId || "__walk_in__"} onValueChange={(v) => {
                      setHeader((h) => ({ ...h, genericCustomerId: v === "__walk_in__" ? "" : v, applyCreditAmount: "0" }))
                      if (v !== "__walk_in__") setWalkInName("")
                    }}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__walk_in__">— Walk-in —</SelectItem>
                        {customers.map((c) => (
                          <SelectItem key={c.genericCustomerId} value={String(c.genericCustomerId)}>
                            {c.customerName}
                            {c.currentBalance < 0 ? ` (${fmt(Math.abs(c.currentBalance))} credit)` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {!header.genericCustomerId && (
                      <Input className="mt-1.5" placeholder="Walk-in customer name (optional)" value={walkInName} onChange={(e) => setWalkInName(e.target.value)} />
                    )}
                  </div>
                  <div>
                    <Label>Receipt no.</Label>
                    <Input value={header.receiptNumber} onChange={(e) => setHeader((h) => ({ ...h, receiptNumber: e.target.value }))} maxLength={60} />
                  </div>
                  <RelatedProjectField value={projectId} onChange={setProjectId} className="md:col-span-2"
                    hint="Customer payments on this sale will count for this project automatically." />
                </CardContent>
              </Card>

              {/* Items */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-base">Items</CardTitle>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}>
                      <Layers className="h-4 w-4 mr-1" /> Add several variants
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setRows((rs) => [...rs, blankRow()])}>
                      <Plus className="h-4 w-4 mr-1" /> Add row
                    </Button>
                  </div>
                </CardHeader>
                <VariantBulkAddDialog open={bulkOpen} onOpenChange={setBulkOpen} products={products} purpose="Sale" onAdd={addBulk} money={fmt} />
                <CardContent className="p-0">
                  {/* Desktop table */}
                  <div className="hidden lg:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[110px]">Type</TableHead>
                          <TableHead>Product</TableHead>
                          <TableHead className="w-[100px]">Unit</TableHead>
                          <TableHead className="w-[80px] text-right">Factor</TableHead>
                          <TableHead className="w-[90px] text-right">Qty</TableHead>
                          <TableHead className="w-[120px] text-right">Unit price</TableHead>
                          <TableHead className="w-[110px] text-right">Discount</TableHead>
                          <TableHead className="w-[120px] text-right">Line total</TableHead>
                          <TableHead className="w-[40px]"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((r, idx) => {
                          const line = r.quantity * r.unitPrice - r.discountAmount
                          const unitOpts = getUnitOptions(r)
                          return (
                            <TableRow key={idx} className="[&>td]:align-top">
                              <TableCell>
                                <Select value={r.itemType} onValueChange={(v) => {
                                      const type = v as "Product" | "Service"
                                      updateRow(idx, {
                                        itemType: type,
                                        genericProductId: type === "Service" ? undefined : rows[idx].genericProductId,
                                        genericServiceId: type === "Product" ? undefined : rows[idx].genericServiceId,
                                        description: "",
                                        saleUnit: "",
                                        unitFactor: 1,
                                      })
                                    }}>
                                  <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="Product">Product</SelectItem>
                                    {(!isCar || r.itemType === "Service") && <SelectItem value="Service">Service</SelectItem>}
                                  </SelectContent>
                                </Select>
                              </TableCell>
                              <TableCell>
                                {r.itemType === "Product" ? (
                                  <VariantProductPicker products={products} value={r.genericProductId ?? null} onChange={(id) => onPickProduct(idx, String(id))} purpose="Sale" className="h-8" showStock money={fmt} />
                                ) : (
                                  <Select value={r.genericServiceId ? String(r.genericServiceId) : ""} onValueChange={(v) => onPickService(idx, v)}>
                                    <SelectTrigger className="h-8"><SelectValue placeholder="— select service —" /></SelectTrigger>
                                    <SelectContent>
                                      {services.map((s) => (
                                        <SelectItem key={s.genericServiceId} value={String(s.genericServiceId)}>
                                          {s.serviceName}{s.serviceCode ? ` (${s.serviceCode})` : ""}
                                        </SelectItem>
                                      ))}
                                      <SelectItem value="__new__" className="text-blue-600 font-medium">+ Create New Service</SelectItem>
                                    </SelectContent>
                                  </Select>
                                )}
                                {trackingCell(r, idx)}
                                {isStockLine(r) ? (
                                  <SaleLineStockScope projects={r.projects} headerProjectId={projectId} onChange={(p) => updateRow(idx, { projects: p })}
                                    holdings={holdingsOf(r.genericProductId!)} unit={unitOf(r.genericProductId)} shortage={shortageFor(idx)} onTransfer={openTransfer} />
                                ) : (
                                <LineProjectButton splits={r.projects} onChange={(p) => updateRow(idx, { projects: p })}
                                  headerProjectId={projectId} description={r.description || products.find((p) => p.genericProductId === r.genericProductId)?.productName || ""}
                                  wholeQuantity={r.quantity} wholeAmount={r.quantity * r.unitPrice - r.discountAmount} unit={r.saleUnit} />
                                )}
                              </TableCell>
                              <TableCell>
                                {r.itemType === "Product" && unitOpts.length > 0 ? (
                                  <Select value={r.saleUnit || unitOpts[0]?.unit || ""} onValueChange={(v) => {
                                    const opt = unitOpts.find((o) => o.unit === v)
                                    updateRow(idx, { saleUnit: v, unitFactor: opt?.factor ?? 1, unitPrice: opt?.price ?? r.unitPrice })
                                  }}>
                                    <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                      {unitOpts.map((o) => <SelectItem key={o.unit} value={o.unit}>{o.label}</SelectItem>)}
                                    </SelectContent>
                                  </Select>
                                ) : <span className="text-xs text-slate-400">—</span>}
                              </TableCell>
                              <TableCell>
                                {r.itemType === "Product" ? (
                                  <NumberInput className={`h-8 text-right ${unknownFactor(r, unitOpts) ? "border-amber-400 bg-amber-50" : ""}`} step="0.01" min="0.0001" value={r.unitFactor}
                                    title={unknownFactor(r, unitOpts) ? "Setup has no conversion for this unit: enter how many base units are in one, so stock goes down by the right amount." : undefined}
                                    onChange={(e) => updateRow(idx, { unitFactor: Number(e.target.value) || 1 })} />
                                ) : <span className="text-xs text-slate-400">—</span>}
                              </TableCell>
                              <TableCell><NumberInput className="h-8 text-right" step="0.001" min="0" value={r.quantity} onChange={(e) => updateRow(idx, { quantity: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell><NumberInput className="h-8 text-right" step="0.01" min="0" value={r.unitPrice} onChange={(e) => updateRow(idx, { unitPrice: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell><NumberInput className="h-8 text-right" step="0.01" min="0" value={r.discountAmount} onChange={(e) => updateRow(idx, { discountAmount: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell className="text-right font-semibold leading-8">{fmt(line)}</TableCell>
                              <TableCell>
                                <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))}>
                                  <X className="h-4 w-4 text-rose-600" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Mobile card stack */}
                  <div className="lg:hidden p-3 space-y-3">
                    {rows.map((r, idx) => {
                      const line = r.quantity * r.unitPrice - r.discountAmount
                      const unitOpts = getUnitOptions(r)
                      return (
                        <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
                          <div className="flex items-center gap-2">
                            <Select value={r.itemType} onValueChange={(v) => {
                                      const type = v as "Product" | "Service"
                                      updateRow(idx, {
                                        itemType: type,
                                        genericProductId: type === "Service" ? undefined : rows[idx].genericProductId,
                                        genericServiceId: type === "Product" ? undefined : rows[idx].genericServiceId,
                                        description: "",
                                        saleUnit: "",
                                        unitFactor: 1,
                                      })
                                    }}>
                              <SelectTrigger className="h-9 w-28 shrink-0"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Product">Product</SelectItem>
                                {(!isCar || r.itemType === "Service") && <SelectItem value="Service">Service</SelectItem>}
                              </SelectContent>
                            </Select>
                            <div className="flex-1 min-w-0">
                              {r.itemType === "Product" ? (
                                <VariantProductPicker products={products} value={r.genericProductId ?? null} onChange={(id) => onPickProduct(idx, String(id))} purpose="Sale" className="h-9" showStock money={fmt} />
                              ) : (
                                <Input className="h-9" value={r.description} onChange={(e) => updateRow(idx, { description: e.target.value })} placeholder="Service description" />
                              )}
                              {trackingCell(r, idx)}
                              {isStockLine(r) ? (
                                <SaleLineStockScope projects={r.projects} headerProjectId={projectId} onChange={(p) => updateRow(idx, { projects: p })}
                                  holdings={holdingsOf(r.genericProductId!)} unit={unitOf(r.genericProductId)} shortage={shortageFor(idx)} onTransfer={openTransfer} />
                              ) : (
                              <LineProjectButton splits={r.projects} onChange={(p) => updateRow(idx, { projects: p })}
                                headerProjectId={projectId} description={r.description || products.find((p) => p.genericProductId === r.genericProductId)?.productName || ""}
                                wholeQuantity={r.quantity} wholeAmount={r.quantity * r.unitPrice - r.discountAmount} unit={r.saleUnit} />
                              )}
                            </div>
                            <Button size="icon" variant="ghost" className="shrink-0" onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))}>
                              <X className="h-4 w-4 text-rose-600" />
                            </Button>
                          </div>
                          {r.itemType === "Product" && unitOpts.length > 0 && (
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="text-xs text-slate-500">Sale unit</label>
                                <Select value={r.saleUnit || unitOpts[0]?.unit || ""} onValueChange={(v) => {
                                  const opt = unitOpts.find((o) => o.unit === v)
                                  updateRow(idx, { saleUnit: v, unitFactor: opt?.factor ?? 1, unitPrice: opt?.price ?? r.unitPrice })
                                }}>
                                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    {unitOpts.map((o) => <SelectItem key={o.unit} value={o.unit}>{o.label}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div>
                                <label className="text-xs text-slate-500">Factor (units per sale unit)</label>
                                <NumberInput className={`h-9 text-right tabular-nums ${unknownFactor(r, unitOpts) ? "border-amber-400 bg-amber-50" : ""}`} step="0.01" min="0.0001" value={r.unitFactor} onChange={(e) => updateRow(idx, { unitFactor: Number(e.target.value) || 1 })} />
                              </div>
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-xs text-slate-500">Qty</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.001" min="0" value={r.quantity} onChange={(e) => updateRow(idx, { quantity: Number(e.target.value) || 0 })} />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Unit price</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.01" min="0" value={r.unitPrice} onChange={(e) => updateRow(idx, { unitPrice: Number(e.target.value) || 0 })} />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Discount</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.01" min="0" value={r.discountAmount} onChange={(e) => updateRow(idx, { discountAmount: Number(e.target.value) || 0 })} />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Line total</label>
                              <div className="h-9 flex items-center justify-end font-semibold tabular-nums pr-2">{fmt(line)}</div>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </CardContent>
              </Card>

              {/* Payment + totals */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Payment</CardTitle></CardHeader>
                  <CardContent className="grid grid-cols-2 gap-3">
                    <div>
                      <Label>Discount (header)</Label>
                      <NumberInput step="0.01" min="0" value={header.headerDiscountAmount} onChange={(e) => setHeader((h) => ({ ...h, headerDiscountAmount: e.target.value }))} />
                    </div>
                    <div>
                      <Label>Tax {autoTaxEnabled && !overrideAutoTax ? "(auto)" : overrideAutoTax ? "(override)" : ""}</Label>
                      <NumberInput step="0.01" min="0" value={header.taxAmount}
                        disabled={autoTaxEnabled && !overrideAutoTax}
                        className={autoTaxEnabled && !overrideAutoTax ? "bg-slate-100 cursor-not-allowed" : ""}
                        onChange={(e) => { setTaxTouched(true); setHeader((h) => ({ ...h, taxAmount: e.target.value })) }} />
                      {autoTaxEnabled && (
                        <label className="flex items-center gap-1.5 mt-1.5 text-xs cursor-pointer text-slate-600">
                          <input type="checkbox" checked={overrideAutoTax} onChange={(e) => {
                            setOverrideAutoTax(e.target.checked)
                            if (!e.target.checked) {
                              // Revert to auto-calculated tax
                              setTaxTouched(false)
                            }
                          }} className="accent-amber-600 h-3.5 w-3.5" />
                          Override auto tax calculation
                        </label>
                      )}
                    </div>
                    <div className="col-span-2 flex items-center gap-4">
                      <Label className="text-sm whitespace-nowrap">Pricing:</Label>
                      <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                        <input type="radio" name="taxMode" checked={!taxInclusive} onChange={() => setTaxInclusive(false)} className="accent-emerald-600" />
                        Tax excluded (added on top)
                      </label>
                      <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                        <input type="radio" name="taxMode" checked={taxInclusive} onChange={() => setTaxInclusive(true)} className="accent-emerald-600" />
                        Tax included in price
                      </label>
                    </div>

                    {/* Customer credit section */}
                    {customerCreditAvailable > 0 && (
                      <div className="col-span-2 rounded-md border border-emerald-200 bg-emerald-50 p-3">
                        <div className="flex items-center gap-2 mb-2">
                          <CreditCard className="h-4 w-4 text-emerald-600" />
                          <span className="text-sm font-medium text-emerald-800">
                            {selectedCustomer?.customerName} has {fmt(customerCreditAvailable)} credit available
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Label className="text-sm text-emerald-700 whitespace-nowrap">Apply credit</Label>
                          <NumberInput
                            className="h-8 w-32"
                            step="0.01" min="0"
                            max={Math.min(customerCreditAvailable, totals.total)}
                            value={header.applyCreditAmount}
                            onChange={(e) => {
                              const val = Math.min(Number(e.target.value) || 0, customerCreditAvailable, totals.total)
                              setHeader((h) => ({ ...h, applyCreditAmount: String(val) }))
                            }}
                          />
                          <Button size="sm" variant="outline" className="h-8 text-xs"
                            onClick={() => {
                              const max = Math.min(customerCreditAvailable, totals.total)
                              setHeader((h) => ({ ...h, applyCreditAmount: String(max) }))
                            }}>
                            Apply max
                          </Button>
                        </div>
                      </div>
                    )}

                    <div>
                      <Label>Amount paid</Label>
                      <NumberInput step="0.01" min="0"
                        value={header.amountPaid}
                        onChange={(e) => {
                          setAmountPaidTouched(true)
                          setHeader((h) => ({ ...h, amountPaid: e.target.value }))
                        }}
                      />
                    </div>
                    <div>
                      <Label>Method</Label>
                      <Select value={header.paymentMethod} onValueChange={(v) => setHeader((h) => ({ ...h, paymentMethod: v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{PAY_METHODS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="col-span-2">
                      <Label>Cash account (receives payment)</Label>
                      <Select value={header.genericCashAccountId || "__none__"} onValueChange={(v) => setHeader((h) => ({ ...h, genericCashAccountId: v === "__none__" ? "" : v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">— none / credit sale —</SelectItem>
                          {cashAccounts.filter((a) => a.isActive).map((a) => (
                            <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName} ({a.accountType})</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="col-span-2">
                      <Label>Notes</Label>
                      <Textarea rows={2} value={header.notes} onChange={(e) => setHeader((h) => ({ ...h, notes: e.target.value }))} />
                    </div>
                    <div className="col-span-2">
                      <ExpenseReceiptsField value={receipts} onChange={setReceipts} disabled={saving} label="Receipts / pictures (optional)" />
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Totals</CardTitle></CardHeader>
                  <CardContent>
                    <dl className="space-y-1 text-sm">
                      <SummaryRow label={taxInclusive ? "Subtotal (incl. tax)" : "Subtotal"} value={fmt(totals.subtotal)} />
                      <SummaryRow label="Header discount" value={fmt(totals.headerDisc)} />
                      <SummaryRow label={taxInclusive ? "Tax (included)" : "Tax"} value={fmt(totals.tax)} />
                      <SummaryRow label="Total" value={fmt(totals.total)} bold />
                      {totals.creditApplied > 0 && (
                        <SummaryRow label="Credit applied" value={`-${fmt(totals.creditApplied)}`} valueClass="text-emerald-700" />
                      )}
                      <SummaryRow label="Paid (cash)" value={fmt(totals.paid)} valueClass="text-emerald-700" />
                      <SummaryRow label="Balance" value={fmt(Math.max(totals.balance, 0))} valueClass={totals.balance > 0 ? "text-rose-700 font-bold" : ""} />
                    </dl>

                    {/* Overpayment warning */}
                    {totals.overpayment > 0 && (
                      <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                        <p className="text-sm text-amber-800">
                          <strong>{fmt(totals.overpayment)}</strong> will be saved as customer credit
                          {selectedCustomer ? ` for ${selectedCustomer.customerName}` : ""}.
                          {!header.genericCustomerId && !walkInName.trim() && (
                            <span className="block mt-1 text-rose-600 font-medium">
                              Select or enter a customer to save overpayment as credit.
                            </span>
                          )}
                        </p>
                      </div>
                    )}

                    <div className="flex justify-end gap-2 mt-4">
                      <Button variant="outline" onClick={() => router.push(editing ? `/generic-sales/${editing.genericSaleId}` : "/generic-sales")}>Cancel</Button>
                      <Button variant="outline" onClick={() => onSave(false)} disabled={saving}>
                        {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                        {editing ? "Save Draft" : "Save as Draft"}
                      </Button>
                      {!editing && (
                        <Button onClick={() => onSave(true)} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                          {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
                          Save &amp; Approve
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
          {/* 608: move stock into the project a line sells from */}
          <TransferStockDialog open={transferPrefill !== null} onOpenChange={(o) => { if (!o) setTransferPrefill(null) }}
            products={products} prefill={transferPrefill} onPosted={() => loadScopeStock()} />
        </main>
      </div>

      {/* Inline Service Creation Dialog */}
      <Dialog open={inlineServiceOpen} onOpenChange={setInlineServiceOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Create New Service</DialogTitle>
            <DialogDescription>Quick-add a service to your catalog.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Service Name</Label>
              <Input value={inlineServiceName} onChange={(e) => setInlineServiceName(e.target.value)} placeholder="e.g. Equipment Installation" />
            </div>
            <div>
              <Label>Pricing Unit</Label>
              <Select value={inlineServiceUnit} onValueChange={setInlineServiceUnit}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["Per Job", "Per Hour", "Per Day", "Per Week", "Per Month", "Per Unit", "Per Session", "Per Visit"].map((u) => (
                    <SelectItem key={u} value={u}>{u}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Default Price (optional)</Label>
              <NumberInput step="0.01" min="0" value={inlineServicePrice} onChange={(e) => setInlineServicePrice(e.target.value)} placeholder="Leave empty for variable" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInlineServiceOpen(false)}>Cancel</Button>
            <Button onClick={handleInlineServiceSave} disabled={inlineServiceSaving || !inlineServiceName.trim()}>
              {inlineServiceSaving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Create & Select
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SummaryRow({ label, value, bold = false, valueClass = "" }: { label: string; value: string; bold?: boolean; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <dt className={bold ? "font-semibold" : "text-slate-600"}>{label}</dt>
      <dd className={`${bold ? "font-semibold" : ""} ${valueClass}`}>{value}</dd>
    </div>
  )
}
