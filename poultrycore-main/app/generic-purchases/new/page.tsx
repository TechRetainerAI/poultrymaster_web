"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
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
import { ArrowLeft, CheckCircle2, Loader2, Package, Plus, Layers, RotateCcw, X } from "lucide-react"
import { RelatedProjectField, LineProjectButton, loadDocumentProjects } from "@/components/generic/projects/form-project-field"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { buildAssignment, projectIdFromQuery } from "@/lib/generic/project-math"
import type { ProjectSplit } from "@/lib/api/generic-projects"
import { resolveTax, getCompanyTaxSettings } from "@/lib/api/generic-tax"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useGenericModules } from "@/hooks/use-generic-modules"
import {
  approvePurchase, createPurchase, getCashAccounts, getProducts, getPurchase, getSuppliers, getUnitsOfMeasure, getUomConversions, updatePurchase,
  type GenericCashAccount, type GenericProduct, type GenericSupplier, type GenericUomConversion,
} from "@/lib/api/generic"
import { baseUnitOf, sameUnit, unitOptionsFor } from "@/lib/generic/unit-options"
import { getBatches, getPurchaseBatches, setPurchaseBatches, type ProductBatch } from "@/lib/api/generic-pharmacy"
import { batchKey, purchaseBatchProblem, shelfBatches } from "@/lib/generic/pharmacy"
import { SizeRunDialog } from "@/components/generic/clothing/size-run-dialog"
import { TrackingLineCell } from "@/components/generic/tracking/tracking-line-cell"
import { getAllProductTracking, type ProductTracking } from "@/lib/api/generic-inventory-tracking"
import { trackingProgress, type TrackingEntry } from "@/lib/generic/tracking"
import { usePermissions } from "@/hooks/use-permissions"
import { ExpenseReceiptField } from "@/components/expense/expense-receipt-field"
import { uploadExpenseReceipt } from "@/lib/api/receipt-upload"
import { getUserContext } from "@/lib/api/config"
import {
  RECOGNITION_POLICIES, getCostingSettings, getProductCostingMethods, setPurchaseLineRecognition, type RecognitionPolicy,
} from "@/lib/api/generic-costing"

import { companyToday } from "@/lib/regional/business-time"
// The company's own currency and decimals (Generic regional settings, 587).
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"
const PAY_METHODS = ["Cash", "MoMo", "Bank", "Card", "Credit", "Mixed"]

function fmt(n: number) {
  return formatCompanyMoney(n)
}

type Row = {
  genericProductId?: number
  description: string
  quantity: number
  unitCost: number
  discountAmount: number
  /** Unit this line is bought in ("" = the product's base unit). */
  purchaseUnit: string
  /** Base units in one purchaseUnit; stock rises by quantity x unitFactor. */
  unitFactor: number
  /** 483: this line's own project split; null = follows "Related project". */
  projects?: ProjectSplit[] | null
  /** 515: batch number and expiry of what arrived on this line (products that track expiry). */
  batchNumber: string
  expiryDate: string
  /** 538: which batch this line adds to: a shelfBatches key, "__new__" (typed), or unset (not chosen yet). */
  batchPick?: string
  /** 704: a Batch / Serial item's breakdown (batches with quantities, or one entry per item). */
  tracking?: TrackingEntry[] | null
  /** 557: this line's own cost recognition. undefined = not touched (keep what is saved), "" = the item's setting. */
  recognition?: RecognitionPolicy | ""
  // Line-level tax (629)
  taxRate: number
  taxAmount: number
  taxRecoverability?: "FullyRecoverable" | "NonRecoverable" | "PartiallyRecoverable"
  /** The tax was typed (split from the Payment box): saved as OverrideAmount so the
   *  server keeps it instead of recalculating from the product's tax setting. */
  taxOverride?: boolean
}

const blankRow = (): Row => ({ genericProductId: undefined, description: "", quantity: 1, unitCost: 0, discountAmount: 0, purchaseUnit: "", unitFactor: 1, batchNumber: "", expiryDate: "", taxRate: 0, taxAmount: 0 })

const round2 = (n: number) => Math.round(n * 100) / 100
const fmtQty = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(n)
const same = sameUnit

export default function NewGenericPurchasePage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const logout = useLogout()
  const { toast } = useToast()
  const industry = useGenericModules().industry
  const isPharmacy = industry === "Pharmacy"
  // 528 Clothing: add a style's sizes as lines in one go.
  const isClothing = industry === "Clothing"
  const [sizeRunOpen, setSizeRunOpen] = useState(false)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  // 538: batches already on the shelf, so a medicine line can add to one of them.
  const [shelfRows, setShelfRows] = useState<ProductBatch[]>([])
  // 704: tracking settings of Batch / Serial items (labels, required fields)
  const [trackingOf, setTrackingOf] = useState<Record<number, ProductTracking>>({})
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])
  const [conversions, setConversions] = useState<GenericUomConversion[]>([])
  /** The company's saved units of measure (names). */
  const [companyUnits, setCompanyUnits] = useState<string[]>([])
  /** Set when the page edits an existing Draft (?edit=<id>). */
  const [editId, setEditId] = useState<number | null>(null)
  // Receipt photo, as on Expenses: a new file is uploaded on save; a saved one
  // (editing a draft, or reposting) is kept unless removed.
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [savedReceipt, setSavedReceipt] = useState<string | null>(null)
  /** 520: Edit & repost (?corrects=<reversed purchase>) -- the new purchase is linked to it on save. */
  const [correctsId, setCorrectsId] = useState<number | null>(null)
  const [correctsNumber, setCorrectsNumber] = useState<string | null>(null)
  /** Once the user types their own "Amount paid now", it stops following the total. */
  const [paidTouched, setPaidTouched] = useState(false)
  // Tax inclusive/exclusive toggle — loaded from company settings, user can override
  const [taxInclusive, setTaxInclusive] = useState(false)
  // Track whether user has manually edited the Tax field
  const [taxTouched, setTaxTouched] = useState(false)
  /** A tax total typed in the Payment box. While set, it stays split across every line
   *  (re-split when lines are added, removed or changed). null = each product's own tax. */
  const [typedTax, setTypedTax] = useState<number | null>(null)
  const typedTaxRef = useRef<number | null>(null)
  typedTaxRef.current = typedTax

  const [header, setHeader] = useState(() => {
    const now = new Date()
    const date = companyToday(now)
    const pad = String(now.getHours()).padStart(2, "0") + String(now.getMinutes()).padStart(2, "0")
    const rand = String(Math.floor(Math.random() * 10000)).padStart(4, "0")
    const invoiceNumber = `PUR-${date.replace(/-/g, "")}-${pad}${rand}`
    return {
      purchaseDate: date,
      genericSupplierId: "",
      supplierName: "",
      invoiceNumber,
      headerDiscountAmount: "0",
      taxAmount: "0",
      amountPaid: "0",
      paymentMethod: "Cash",
      genericCashAccountId: "",
      notes: "",
    }
  })

  const [rows, setRows] = useState<Row[]>([blankRow()])
  // 557: cost recognition -- the item's policy shows on each line; a line may
  // override it only when the company allows it and the user may manage costing.
  const permissions = usePermissions()
  const canOverrideRecognition = permissions.isAdmin || permissions.can("generic.inventory-costing.edit")
  const [rec, setRec] = useState<{ company: RecognitionPolicy; allow: boolean; byProduct: Record<number, RecognitionPolicy> } | null>(null)
  useEffect(() => {
    Promise.all([getCostingSettings(), getProductCostingMethods()])
      .then(([st, ms]) => setRec({
        company: st.recognitionPolicy ?? "EXPENSE_AT_PURCHASE",
        allow: !!st.allowPurchaseOverride,
        byProduct: Object.fromEntries(ms.map((m) => [m.genericProductId, m.effectiveRecognition])),
      }))
      .catch(() => setRec(null))   // costing not available: lines show nothing extra
  }, [])
  // 483: Projects & Contracts. Opened from a project ("Record purchase") = preselected.
  const { enabled: projectsEnabled } = useProjectsEnabled()
  const [projectId, setProjectId] = useState<number | null>(null)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    let cancelled = false
    ;(async () => {
      try {
        const editParam = Number(new URLSearchParams(window.location.search).get("edit")) || null
        const correctsParam = editParam ? null : (Number(new URLSearchParams(window.location.search).get("corrects")) || null)
        const loadId = editParam ?? correctsParam
        setProjectId(projectIdFromQuery(window.location.search))
        const [ss, ps, as, cs, existing] = await Promise.all([
          getSuppliers(), getProducts(), getCashAccounts(),
          getUomConversions().catch(() => [] as GenericUomConversion[]),
          loadId ? getPurchase(loadId) : Promise.resolve(null),
        ])
        if (cancelled) return
        getUnitsOfMeasure()
          .then((us) => { if (!cancelled) setCompanyUnits(us.filter((u) => u.isActive !== false).map((u) => u.unitName)) })
          .catch(() => {})
        setSuppliers(ss); setProducts(ps); setCashAccounts(as); setConversions(cs ?? [])
        // Load company tax settings for inclusive/exclusive default
        if (farmId) getCompanyTaxSettings(farmId).then((ts) => {
          if (!cancelled && ts?.taxEnabled) setTaxInclusive(ts.defaultPricingMethod === "TaxInclusive")
        }).catch(() => {})
        if (ps.some((p) => p.trackingMethod && p.trackingMethod !== "Quantity")) {
          getAllProductTracking()
            .then((ts) => { if (!cancelled) setTrackingOf(Object.fromEntries(ts.filter((t) => t.settings).map((t) => [t.productId, t.settings!]))) })
            .catch(() => {})
        }
        if (ps.some((p) => p.trackExpiry)) {
          getBatches().then((bs) => { if (!cancelled) setShelfRows(bs ?? []) }).catch(() => {})
        }
        if (loadId) {
          if (!existing) throw new Error(`Purchase #${loadId} was not found.`)
          if (editParam && existing.status !== "Draft") {
            toast({ title: `Purchase #${editParam} is ${existing.status}`, description: "Only a Draft purchase can be edited.", variant: "destructive" })
            router.replace("/generic-inventory?tab=purchases")
            return
          }
          // 520: only a reversed purchase (status Cancelled once reversed) is reposted.
          if (correctsParam && existing.status !== "Cancelled") {
            toast({ title: `Purchase #${correctsParam} is ${existing.status}`, description: "Only a reversed purchase can be reposted. Reverse it first.", variant: "destructive" })
            router.replace("/generic-inventory?tab=purchases")
            return
          }
          if (editParam) setEditId(editParam)
          if (correctsParam) { setCorrectsId(correctsParam); setCorrectsNumber((existing as any).reversalNumber ?? null) }
          setHeader({
            purchaseDate: String(existing.purchaseDate ?? "").slice(0, 10),
            genericSupplierId: existing.genericSupplierId ? String(existing.genericSupplierId) : "",
            supplierName: "",
            invoiceNumber: existing.invoiceNumber ?? "",
            headerDiscountAmount: String(existing.discountAmount ?? 0),
            taxAmount: String(existing.taxAmount ?? 0),
            amountPaid: String(existing.amountPaid ?? 0),
            paymentMethod: existing.paymentMethod || "Cash",
            genericCashAccountId: existing.genericCashAccountId ? String(existing.genericCashAccountId) : "",
            notes: existing.notes ?? "",
          })
          setSavedReceipt(existing.receiptUrl ?? null)
          // A saved part-payment is the user's own figure; a full payment keeps following the total.
          setPaidTouched(round2(existing.amountPaid ?? 0) !== round2(existing.totalAmount ?? 0))
          // A draft saved with a typed tax keeps it as the typed total.
          if ((existing.items ?? []).some((i: any) => i.taxMode === "OverrideAmount")) setTypedTax(round2(Number(existing.taxAmount) || 0))
          // Restore tax-inclusive toggle from saved items
          if ((existing.items ?? []).some((i: any) => i.taxInclusive)) setTaxInclusive(true)
          else if ((existing.items ?? []).some((i: any) => i.taxInclusive === false && (Number(i.taxRate) || 0) > 0)) setTaxInclusive(false)
          setRows((existing.items ?? []).map((i) => ({
            genericProductId: i.genericProductId,
            description: i.description ?? "",
            quantity: Number(i.quantity) || 0,
            unitCost: Number(i.unitCost) || 0,
            discountAmount: Number(i.discountAmount) || 0,
            purchaseUnit: i.purchaseUnit ?? "",
            unitFactor: Number(i.unitFactor) || 1,
            batchNumber: "",
            expiryDate: "",
            taxRate: Number((i as any).taxRate) || 0,
            taxAmount: Number((i as any).taxAmount) || 0,
            taxRecoverability: (i as any).recoverability || undefined,
            taxOverride: (i as any).taxMode === "OverrideAmount",
            tracking: Array.isArray((i as any).tracking) ? (i as any).tracking : null,
          })))
          // 515: batch details saved on the Draft's lines (same order).
          getPurchaseBatches(loadId)
            .then((bs) => { if (!cancelled) setRows((rs) => rs.map((r, k) => ({ ...r, batchNumber: bs[k]?.batchNumber ?? "", expiryDate: bs[k]?.expiryDate ? String(bs[k].expiryDate).slice(0, 10) : "" }))) })
            .catch(() => {})
          // The saved project split, line by line.
          const lineIds = (existing.items ?? []).map((i) => i.genericPurchaseItemId).filter((x): x is number => !!x)
          if (lineIds.length === (existing.items ?? []).length) {
            const pr = await loadDocumentProjects("Purchase", loadId, lineIds)
            if (!cancelled) {
              setProjectId(pr.projectId)
              setRows((rs) => rs.map((r, k) => ({ ...r, projects: pr.lines[k] ?? null })))
            }
          }
        } else {
          const firstCash = as.find((a) => a.isActive)
          if (firstCash) setHeader((h) => ({ ...h, genericCashAccountId: String(firstCash.genericCashAccountId) }))
        }
      } catch (e: any) {
        if (!cancelled) toast({ title: "Could not load options", description: e?.message ?? String(e), variant: "destructive" })
      } finally { if (!cancelled) setLoading(false) }
    })()
    return () => { cancelled = true }
  }, [activeFarmType, router, toast])

  const selectedSupplier = useMemo(
    () => header.genericSupplierId ? suppliers.find((s) => String(s.genericSupplierId) === header.genericSupplierId) ?? null : null,
    [header.genericSupplierId, suppliers],
  )

  const totals = useMemo(() => {
    const subtotal = rows.reduce((s, r) => s + (r.quantity * r.unitCost - r.discountAmount), 0)
    const headerDisc = Number(header.headerDiscountAmount) || 0
    const lineTaxTotal = rows.reduce((s, r) => s + (r.taxAmount || 0), 0)
    const tax = lineTaxTotal > 0 ? lineTaxTotal : (Number(header.taxAmount) || 0)
    // Tax-inclusive: total stays at subtotal (tax is extracted from within, not added on top)
    const total = taxInclusive
      ? subtotal - headerDisc
      : subtotal - headerDisc + tax
    const paid = Number(header.amountPaid) || 0
    return { subtotal, headerDisc, tax, total, paid, balance: total - paid, lineTaxTotal }
  }, [rows, header.headerDiscountAmount, header.taxAmount, header.amountPaid, taxInclusive])

  // Auto-sync header Tax field from line taxes (unless user manually changed it)
  useEffect(() => {
    if (!taxTouched && totals.lineTaxTotal > 0) {
      setHeader((h) => ({ ...h, taxAmount: String(round2(totals.lineTaxTotal)) }))
    }
  }, [totals.lineTaxTotal, taxTouched])

  // "Amount paid now" follows the total until the user types their own figure.
  // On credit (no cash account, or the Credit method) it stays 0.
  const paysNow = !!header.genericCashAccountId && header.paymentMethod !== "Credit"
  useEffect(() => {
    if (loading || paidTouched) return
    const next = String(paysNow ? Math.max(0, round2(totals.total)) : 0)
    setHeader((h) => (h.amountPaid === next ? h : { ...h, amountPaid: next }))
  }, [loading, paidTouched, paysNow, totals.total])

  const updateRow = (idx: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)))

  // 721: "Add several variants" — new lines get their product once they exist, so each
  // takes the product's price, unit and tax exactly as if picked one by one.
  const [bulkOpen, setBulkOpen] = useState(false)
  const [pendingPicks, setPendingPicks] = useState<{ idx: number; productId: number }[]>([])
  const addBulk = (lines: BulkLine[]) => {
    const keep = rows.filter((r) => r.genericProductId != null)
    setRows([...keep, ...lines.map((l) => ({ ...blankRow(), quantity: l.quantity }))])
    setPendingPicks(lines.map((l, i) => ({ idx: keep.length + i, productId: l.productId })))
  }

  const productOf = (r: Row) => products.find((x) => x.genericProductId === r.genericProductId)

  // Recalculate line taxes when qty/price/discount changes (debounced)
  useEffect(() => {
    if (!farmId || typedTax !== null) return // a typed total is re-split instead (below)
    const timer = setTimeout(() => {
      rows.forEach((r, idx) => {
        if (!r.genericProductId) return
        const lineAmt = r.quantity * r.unitCost - r.discountAmount
        if (lineAmt <= 0) {
          if (r.taxAmount !== 0) updateRow(idx, { taxRate: 0, taxAmount: 0 })
          return
        }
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
  }, [rows.map((r) => `${r.quantity}|${r.unitCost}|${r.discountAmount}|${r.taxRate}`).join(","), taxInclusive, farmId, typedTax])

  // A tax typed in the Payment box is split across the product lines by line amount,
  // so each line shows its tax and recoverability and is saved with them. The rate
  // is derived from the share, so changing qty/price later keeps the same rate.
  const spreadHeaderTax = (value: number) => {
    setRows((rs) => {
      const amt = (r: Row) => (r.genericProductId ? r.quantity * r.unitCost - r.discountAmount : 0)
      const taxable = rs.filter((r) => amt(r) > 0)
      const base = taxable.reduce((s, r) => s + amt(r), 0)
      if (base <= 0) return rs
      const tax = Math.max(0, round2(value || 0))
      let left = tax
      let seen = 0
      return rs.map((r) => {
        const a = amt(r)
        if (a <= 0) return r
        seen++
        if (tax <= 0) return { ...r, taxRate: 0, taxAmount: 0, taxRecoverability: undefined, taxOverride: true }
        const share = seen === taxable.length ? round2(left) : round2(tax * a / base)
        left -= share
        const rate = taxInclusive ? (a - share > 0 ? share / (a - share) * 100 : 0) : share / a * 100
        return { ...r, taxRate: rate, taxAmount: share, taxRecoverability: r.taxRecoverability ?? "FullyRecoverable", taxOverride: true }
      })
    })
  }

  // Keep a typed tax total split across the current lines: re-split whenever a line is
  // added, removed, or its product/qty/price/discount changes, or the pricing toggles.
  const splitKey = rows.map((r) => `${r.genericProductId ?? ""}|${r.quantity}|${r.unitCost}|${r.discountAmount}`).join(",")
  useEffect(() => {
    if (typedTax !== null) spreadHeaderTax(typedTax)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitKey, typedTax, taxInclusive])

  // Auto-resolve tax for a purchase line
  const resolveLineTax = useCallback(async (idx: number, productId: number | undefined, taxableAmount: number) => {
    if (typedTaxRef.current !== null) return // the typed total covers this line
    if (!farmId || !productId || taxableAmount <= 0) {
      updateRow(idx, { taxRate: 0, taxAmount: 0 })
      return
    }
    try {
      const res = await resolveTax(farmId, { transactionType: "Purchase", itemType: "Product", itemId: productId })
      if (res.resolvedMode === "NotConfigured" || res.resolvedMode === "None" || res.resolvedRate === 0) {
        updateRow(idx, { taxRate: 0, taxAmount: 0, taxRecoverability: undefined, taxOverride: false })
        return
      }
      const rate = res.resolvedRate
      const inclusive = taxInclusive
      let tax: number
      if (inclusive) {
        tax = Math.round((taxableAmount - taxableAmount / (1 + rate / 100)) * 100) / 100
      } else {
        tax = Math.round(taxableAmount * rate / 100 * 100) / 100
      }
      // 681: Store the resolved recoverability from product/company config
      const recov = res.recoverability === "NonRecoverable" ? "NonRecoverable"
        : res.recoverability === "PartiallyRecoverable" ? "PartiallyRecoverable"
        : "FullyRecoverable"
      updateRow(idx, { taxRate: rate, taxAmount: tax, taxRecoverability: recov as Row["taxRecoverability"], taxOverride: false })
    } catch {}
  }, [farmId, taxInclusive])

  const onPickProduct = (idx: number, productId: string) => {
    const p = products.find((x) => x.genericProductId === Number(productId))
    if (!p) { updateRow(idx, { genericProductId: undefined, description: "", purchaseUnit: "", unitFactor: 1, taxRate: 0, taxAmount: 0 }); return }
    const opts = unitOptionsFor(p, conversions, companyUnits)
    const pick = opts.find((o) => p.purchaseUnit && same(o.unit, p.purchaseUnit)) ?? opts[0]
    const factor = pick.factor ?? 1
    const cost = p.costPrice > 0 ? round2(p.costPrice * factor) : rows[idx].unitCost
    const qty = rows[idx].quantity || 1
    const disc = rows[idx].discountAmount || 0
    updateRow(idx, {
      genericProductId: p.genericProductId,
      description: p.productName,
      purchaseUnit: pick.unit === opts[0].unit ? "" : pick.unit,
      unitFactor: factor,
      unitCost: cost,
      ...(rows[idx].genericProductId !== p.genericProductId ? { batchPick: undefined, batchNumber: "", expiryDate: "", tracking: null } : {}),
    })
    resolveLineTax(idx, p.genericProductId, qty * cost - disc)
  }
  useEffect(() => {
    if (pendingPicks.length === 0 || rows.length <= Math.max(...pendingPicks.map((x) => x.idx))) return
    const picks = pendingPicks
    setPendingPicks([])
    for (const x of picks) onPickProduct(x.idx, String(x.productId))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPicks, rows.length])


  /** Switch a line's unit; the cost follows the product's base cost when it has one. */
  const onPickUnit = (idx: number, unit: string) => {
    const r = rows[idx]
    const p = productOf(r)
    const opts = unitOptionsFor(p, conversions, companyUnits)
    const o = opts.find((x) => x.unit === unit) ?? opts[0]
    const isBase = o.unit === opts[0].unit
    const factor = o.factor ?? 1
    updateRow(idx, {
      purchaseUnit: isBase ? "" : o.unit,
      unitFactor: factor,
      unitCost: p && p.costPrice > 0 ? round2(p.costPrice * factor) : r.unitCost,
    })
  }

  const unitCell = (r: Row, idx: number, h: string) => {
    const p = productOf(r)
    const opts = unitOptionsFor(p, conversions, companyUnits)
    const base = opts[0].unit
    const current = r.purchaseUnit || base
    const isBase = !r.purchaseUnit || same(r.purchaseUnit, base)
    // A saved unit no longer in setup still shows, so the line keeps its meaning.
    const shown = opts.some((o) => o.unit === current) ? opts : [...opts, { unit: current, factor: r.unitFactor }]
    return (
      <div className="space-y-1">
        <Select value={current} onValueChange={(v) => onPickUnit(idx, v)} disabled={!p}>
          <SelectTrigger className={h}><SelectValue placeholder="unit" /></SelectTrigger>
          <SelectContent>
            {shown.map((o) => (
              <SelectItem key={o.unit} value={o.unit}>
                {o.unit}{o.unit !== base && o.factor != null ? ` (= ${fmtQty(o.factor)} ${base})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {p && !isBase && (
          <div className={`flex items-center gap-1 text-[11px] whitespace-nowrap ${opts.find((o) => o.unit === current)?.factor == null ? "text-amber-700" : "text-slate-500"}`}
            title={opts.find((o) => o.unit === current)?.factor == null ? `Setup does not say how many ${base} are in one ${current}. Enter it so stock goes up by the right amount.` : undefined}>
            1 {current} =
            <NumberInput className="h-6 w-16 px-1 text-right text-[11px]" step="0.001" min="0" value={r.unitFactor}
              onChange={(e) => updateRow(idx, { unitFactor: Number(e.target.value) || 0 })} />
            {base}
          </div>
        )}
      </div>
    )
  }

  /** 557: the policy a line will be stamped with. */
  const lineRecognition = (r: Row): RecognitionPolicy | null => {
    const p = productOf(r)
    if (!rec || !p || p.trackInventory === false) return null
    return r.recognition || rec.byProduct[p.genericProductId] || rec.company
  }
  /** 557: same share the P&L uses -- deferred lines' cost over all lines' cost.
   * Deferred inventory cost = pre-tax line amount (recoverable tax is NOT part of acquisition cost). */
  const recognitionPreview = (() => {
    if (!rec) return null
    const all = rows.reduce((a, r) => a + r.quantity * r.unitCost, 0)
    const deferred = rows.reduce((a, r) => a + (lineRecognition(r) === "DEFERRED" ? r.quantity * r.unitCost : 0), 0)
    if (deferred <= 0 || all <= 0) return null
    // Use pre-tax subtotal for deferred cost (recoverable tax is not acquisition cost)
    const preTaxTotal = totals.subtotal - totals.headerDisc
    const def = Math.round(preTaxTotal * deferred / all * 100) / 100
    return { expensed: preTaxTotal - def, deferred: def }
  })()
  const recognitionCell = (r: Row, idx: number) => {
    const policy = lineRecognition(r)
    if (!policy) return null
    const label = (v: RecognitionPolicy) => v === "DEFERRED" ? "Deferred until sold or used" : "Expensed at purchase"
    if (rec?.allow && canOverrideRecognition) {
      const itemPolicy = rec.byProduct[r.genericProductId!] || rec.company
      return (
        <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
          <span>P&amp;L:</span>
          <Select value={r.recognition || "ITEM"} onValueChange={(v) => updateRow(idx, { recognition: v === "ITEM" ? "" : (v as RecognitionPolicy) })}>
            <SelectTrigger className="h-7 w-auto text-[11px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ITEM">Item setting ({label(itemPolicy)})</SelectItem>
              {RECOGNITION_POLICIES.map((x) => <SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )
    }
    return <div className="text-[11px] text-slate-500 mt-0.5">P&amp;L: {label(policy)}</div>
  }

  /** "10 bag x GHS 100 per bag -> 500 kg into stock" under a line. */
  // 704: Batch / Serial items. A pharmacy keeps its one-batch-per-line picker (it fills the same breakdown).
  const methodOf = (r: Row) => productOf(r)?.trackingMethod ?? "Quantity"
  const usesTrackingCell = (r: Row) => !!r.genericProductId && methodOf(r) !== "Quantity" && !(isPharmacy && methodOf(r) === "Batch")
  const trackingCell = (r: Row, idx: number) => {
    if (!usesTrackingCell(r)) return null
    const p = productOf(r)!
    const factor = r.unitFactor > 0 ? r.unitFactor : 1
    return (
      <TrackingLineCell method={methodOf(r)} productId={p.genericProductId} productName={p.productName}
        unit={baseUnitOf(p)} required={r.quantity * factor} unitCost={r.unitCost / factor}
        value={r.tracking} settings={trackingOf[p.genericProductId]} today={companyToday()}
        onChange={(rows, avg) => updateRow(idx, { tracking: rows, ...(avg != null ? { unitCost: round2(avg * factor) } : {}) })} />
    )
  }

  const lineHint = (r: Row) => {
    const p = productOf(r)
    if (!p) return null
    const base = baseUnitOf(p)
    const unit = r.purchaseUnit || base
    const stockQty = r.quantity * (r.unitFactor || 0)
    return (
      <div className="text-[11px] text-slate-500 mt-1">
        {fmtQty(r.quantity)} {unit} × {fmt(r.unitCost)} per {unit}
        {p.trackInventory !== false && <> → <strong className="text-slate-700">{fmtQty(stockQty)} {base}</strong> into stock</>}
      </div>
    )
  }

  /**
   * 515 + 538: the batch under a medicine line. The line ADDS TO a batch already on the shelf
   * (pick it: its batch no. and expiry fill in and cannot be changed, so they always match), or it
   * is a NEW batch (type the batch no. and expiry from the pack; a known batch no. with another
   * expiry, or a date that has passed, is refused here and by the database).
   */
  const batchesOf = (productId?: number) => (productId ? shelfBatches(shelfRows, productId).filter((b) => !b.expired) : [])
  const batchPickOf = (r: Row): string => {
    if (r.batchPick) return r.batchPick
    const bs = batchesOf(r.genericProductId)
    if (r.batchNumber.trim() || r.expiryDate) {
      const k = batchKey(r.batchNumber, r.expiryDate)
      return bs.some((b) => b.key === k) ? k : "__new__"
    }
    return bs.length ? "" : "__new__"
  }
  const pickBatch = (idx: number, r: Row, pick: string) => {
    if (pick === "__new__") { updateRow(idx, { batchPick: pick, batchNumber: "", expiryDate: "" }); return }
    const b = batchesOf(r.genericProductId).find((x) => x.key === pick)
    if (b) updateRow(idx, { batchPick: pick, batchNumber: b.batchNumber ?? "", expiryDate: b.expiryDate ?? "" })
  }
  /** Typing a new batch that turns out to be one already on the shelf (same no. + date) selects it. */
  const typeBatch = (idx: number, r: Row, patch: { batchNumber?: string; expiryDate?: string }) => {
    const next = { ...r, ...patch }
    const k = batchKey(next.batchNumber, next.expiryDate)
    const hit = next.batchNumber.trim() && next.expiryDate ? batchesOf(r.genericProductId).find((b) => b.key === k) : undefined
    updateRow(idx, { ...patch, batchPick: hit ? hit.key : "__new__" })
  }
  const batchLineProblem = (r: Row): string | null => {
    const p = productOf(r)
    if (!p?.trackExpiry) return null
    const pick = batchPickOf(r)
    if (pick === "") return "Pick the batch this stock adds to, or choose New batch."
    if (pick !== "__new__") return null
    return purchaseBatchProblem(r.batchNumber, r.expiryDate, shelfBatches(shelfRows, r.genericProductId!))
  }
  const fmtDate = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "no expiry")

  const batchCell = (r: Row, idx: number) => {
    const p = productOf(r)
    if (!p || !p.trackExpiry || usesTrackingCell(r)) return null
    const bs = batchesOf(r.genericProductId)
    const pick = batchPickOf(r)
    const chosen = bs.find((b) => b.key === pick)
    const typed = pick === "__new__"
    const problem = (r.batchNumber.trim() || r.expiryDate || pick === "") ? batchLineProblem(r) : null
    const today = companyToday()
    return (
      <div className="mt-1 space-y-1">
        {bs.length > 0 && (
          <Select value={pick || undefined} onValueChange={(v) => pickBatch(idx, r, v)}>
            <SelectTrigger className={`h-8 text-xs ${pick === "" ? "border-amber-400" : ""}`}><SelectValue placeholder="Adds to which batch? Pick one, or New batch" /></SelectTrigger>
            <SelectContent>
              {bs.map((b) => (
                <SelectItem key={b.key} value={b.key}>
                  {b.batchNumber ? `Batch ${b.batchNumber}` : "No batch no."} · expires {fmtDate(b.expiryDate)} · {fmtQty(b.left)} left
                </SelectItem>
              ))}
              <SelectItem value="__new__">+ New batch (type the batch no. and expiry)</SelectItem>
            </SelectContent>
          </Select>
        )}
        {chosen && !typed && (
          <div className="rounded bg-emerald-50 px-2 py-1 text-xs text-emerald-800">
            Adds to {chosen.batchNumber ? <>batch <strong>{chosen.batchNumber}</strong></> : "the batch"} expiring <strong>{fmtDate(chosen.expiryDate)}</strong>.
          </div>
        )}
        {typed && (
          <div className="grid grid-cols-2 gap-2">
            <Input className="h-8 text-xs" placeholder="Batch no. (on the pack)" maxLength={80} value={r.batchNumber}
              onChange={(e) => typeBatch(idx, r, { batchNumber: e.target.value })} />
            <Input className="h-8 text-xs" type="date" title="Expiry date (on the pack)" min={today} value={r.expiryDate}
              onChange={(e) => typeBatch(idx, r, { expiryDate: e.target.value })} />
          </div>
        )}
        {problem && <div className="text-xs text-rose-600">{problem}</div>}
      </div>
    )
  }

  // Opened from a project's "Record purchase": go back to that project.
  const afterSave = () => {
    const from = typeof window !== "undefined" ? projectIdFromQuery(window.location.search) : null
    return from ? `/generic-projects/${from}?tab=inventory` : "/generic-inventory?tab=purchases"
  }

  const onSave = async (approve: boolean) => {
    const keptRows = rows.filter((r) => r.quantity > 0 && r.genericProductId)
    const items = keptRows
      .map((r) => ({
        genericProductId: r.genericProductId!,
        description: r.description || null,
        quantity: r.quantity,
        unitCost: r.unitCost,
        discountAmount: r.discountAmount,
        purchaseUnit: r.purchaseUnit || null,
        unitFactor: r.unitFactor > 0 ? r.unitFactor : 1,
        taxMode: r.taxOverride ? "OverrideAmount" : null,
        taxRate: r.taxRate || 0,
        taxAmount: r.taxAmount || 0,
        taxInclusive,
        recoverability: r.taxRecoverability || null,
        // 704: only Batch / Serial items carry a breakdown (the pharmacy picker fills its own)
        tracking: usesTrackingCell(r) ? (r.tracking ?? []) : null,
      }))
    if (items.length === 0) {
      toast({ title: "Add at least one product line", variant: "destructive" })
      return
    }
    const badUnit = rows.find((r) => r.genericProductId && r.quantity > 0 && !(r.unitFactor > 0))
    if (badUnit) {
      toast({ title: "Say how many base units one purchase unit holds", description: `${badUnit.description}: fill in "1 ${badUnit.purchaseUnit} = ..." under the unit.`, variant: "destructive" })
      return
    }
    // 515 + 538: a medicine's line must say which batch it adds to (or a valid new batch).
    const badBatch = isPharmacy ? keptRows.find((r) => batchLineProblem(r)) : undefined
    if (badBatch) {
      toast({ title: "Check the batch", description: `${badBatch.description || "A line"}: ${batchLineProblem(badBatch)}`, variant: "destructive" })
      return
    }
    // 704: approving needs every batch / item entered; a draft may be unfinished
    if (approve) {
      const short = keptRows.find((r) => usesTrackingCell(r) && !trackingProgress(methodOf(r) as "Batch" | "Serial", r.tracking, r.quantity * (r.unitFactor || 1)).done)
      if (short) {
        const pr = trackingProgress(methodOf(short) as "Batch" | "Serial", short.tracking, short.quantity * (short.unitFactor || 1))
        toast({
          title: methodOf(short) === "Serial" ? "Enter every item" : "Put every unit in a batch",
          description: `${short.description || "A line"}: ${fmtQty(pr.entered)} of ${fmtQty(pr.required)} entered. Save as Draft to finish later.`,
          variant: "destructive",
        })
        return
      }
    }
    if (totals.balance > 0 && !header.genericSupplierId) {
      toast({ title: "Credit purchase requires a supplier", variant: "destructive" })
      return
    }
    setSaving(true)
    let savedId: number | null = editId
    try {
      let receiptUrl = savedReceipt
      if (receiptFile) {
        const up = await uploadExpenseReceipt(receiptFile, getUserContext().farmId ?? "")
        if (!up.success || !up.path) throw new Error(up.message ?? "Could not upload the receipt.")
        receiptUrl = up.path
      }
      const input = {
        purchaseDate: header.purchaseDate,
        genericSupplierId: header.genericSupplierId ? Number(header.genericSupplierId) : null,
        headerDiscountAmount: Number(header.headerDiscountAmount) || 0,
        taxAmount: totals.lineTaxTotal > 0 ? totals.lineTaxTotal : (Number(header.taxAmount) || 0),
        amountPaid: Number(header.amountPaid) || 0,
        paymentMethod: header.paymentMethod,
        genericCashAccountId: header.genericCashAccountId ? Number(header.genericCashAccountId) : null,
        invoiceNumber: header.invoiceNumber || null,
        notes: !header.genericSupplierId && header.supplierName.trim()
          ? (header.notes ? `Supplier: ${header.supplierName.trim()} | ${header.notes}` : `Supplier: ${header.supplierName.trim()}`)
          : (header.notes || null),
        receiptUrl,
        taxInclusive,
        items,
        // 483: saved in the same statement as the purchase (nothing sent when the module is off).
        projects: projectsEnabled ? buildAssignment(projectId, keptRows.map((r) => r.projects)) : undefined,
      }
      if (editId) {
        await updatePurchase(editId, input)
      } else {
        const created = await createPurchase({ ...input, correctsPurchaseId: correctsId })
        savedId = created?.genericPurchaseId ?? null
      }
      // 515: batch no. / expiry per line, saved on the Draft before it is approved
      // (approving turns them into batches). Lines go in the same order as `items`.
      if (savedId && (editId || keptRows.some((r) => r.batchNumber.trim() || r.expiryDate))) {
        try {
          await setPurchaseBatches(savedId, keptRows.map((r) => ({
            genericProductId: r.genericProductId!,
            batchNumber: r.batchNumber.trim() || null,
            expiryDate: r.expiryDate || null,
          })))
        } catch (e: any) {
          // The purchase itself is saved; stop before approving so the batches are not lost.
          toast({ title: `Purchase #${savedId} saved as Draft, but its batch details were not`, description: e?.message ?? String(e), variant: "destructive" })
          setSaving(false)
          if (!editId) {
            setEditId(savedId)
            window.history.replaceState(null, "", `/generic-purchases/new?edit=${savedId}`)
          }
          return
        }
      }
      // 557: a line's own cost recognition, set on the Draft before approval
      // stamps it on the cost layer (only lines the user changed).
      const recRows = keptRows.filter((r) => r.recognition !== undefined)
      if (savedId && recRows.length > 0) {
        try {
          for (const r of recRows) await setPurchaseLineRecognition(savedId, r.genericProductId!, r.recognition || null)
        } catch (e: any) {
          toast({ title: `Purchase #${savedId} saved as Draft, but its cost recognition was not`, description: e?.message ?? String(e), variant: "destructive" })
          setSaving(false)
          if (!editId) {
            setEditId(savedId)
            window.history.replaceState(null, "", `/generic-purchases/new?edit=${savedId}`)
          }
          return
        }
      }
    } catch (e: any) {
      toast({ title: editId ? "Could not save purchase" : "Could not create purchase", description: e?.message ?? String(e), variant: "destructive" })
      setSaving(false)
      return
    }
    if (!approve || !savedId) {
      toast({ title: `Purchase #${savedId ?? ""} saved as Draft`, description: "Review and approve to bump inventory and cash." })
      router.push(afterSave())
      return
    }
    try {
      await approvePurchase(savedId)
      toast({ title: `Purchase #${savedId} saved and approved`, description: "Stock and cash are updated." })
      router.push(afterSave())
    } catch (e: any) {
      // The purchase is saved; only the approval failed (e.g. not enough in the cash account).
      toast({ title: `Saved as Draft #${savedId}, but not approved`, description: e?.message ?? String(e), variant: "destructive" })
      if (!editId) {
        setEditId(savedId)
        window.history.replaceState(null, "", `/generic-purchases/new?edit=${savedId}`)
      }
      setSaving(false)
    }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Link href="/generic-purchases" className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Back to purchases
          </Link>
          <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2 mb-4">
            {correctsId && !editId
              ? <><RotateCcw className="h-6 w-6 text-blue-600" /> Edit &amp; repost purchase #{correctsId}</>
              : <><Package className="h-6 w-6 text-orange-600" /> {editId ? `Edit purchase #${editId}` : "New purchase"}</>}
            {editId && <span className="text-xs font-medium rounded bg-slate-100 text-slate-600 px-2 py-0.5">Draft</span>}
          </h1>
          {correctsId && !editId && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
              <span>
                Purchase #{correctsId}{correctsNumber ? ` (${correctsNumber})` : ""} was reversed. It is filled in below: fix what was wrong and save.
                The new purchase is a Draft linked to it. If the money paid was kept as supplier credit, set Amount paid now to 0
                and apply the credit from Supplier Payments.
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setCorrectsId(null)}>Save as an unlinked purchase</Button>
            </div>
          )}

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : (
            <div className="space-y-4">
              <Card>
                <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-6">
                  <div>
                    <Label>Purchase date</Label>
                    <Input type="date" value={header.purchaseDate} onChange={(e) => setHeader((h) => ({ ...h, purchaseDate: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Supplier</Label>
                    <Select value={header.genericSupplierId || "__none__"} onValueChange={(v) => setHeader((h) => ({ ...h, genericSupplierId: v === "__none__" ? "" : v, supplierName: v !== "__none__" ? "" : h.supplierName }))}>
                      <SelectTrigger><SelectValue placeholder="— none —" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">— none —</SelectItem>
                        {suppliers.map((s) => (
                          <SelectItem key={s.genericSupplierId} value={String(s.genericSupplierId)}>
                            <span className="flex items-center justify-between gap-2 w-full">
                              <span>{s.supplierName}</span>
                              {s.currentBalance > 0 && (
                                <span className="text-[10px] font-medium text-red-600 bg-red-50 px-1.5 py-0.5 rounded">owes {fmt(s.currentBalance)}</span>
                              )}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {!header.genericSupplierId && (
                      <Input
                        className="mt-1.5"
                        placeholder="Type supplier name (optional)"
                        value={header.supplierName}
                        onChange={(e) => setHeader((h) => ({ ...h, supplierName: e.target.value }))}
                      />
                    )}
                    {selectedSupplier && selectedSupplier.currentBalance > 0 && (
                      <div className="mt-1.5 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2">
                        <span className="text-xs text-red-800">
                          <strong>{selectedSupplier.supplierName}</strong> has an outstanding balance of <strong className="text-red-700">{fmt(selectedSupplier.currentBalance)}</strong>
                        </span>
                      </div>
                    )}
                    {selectedSupplier && selectedSupplier.currentBalance === 0 && (
                      <div className="mt-1.5 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2">
                        <span className="text-xs text-emerald-800">
                          <strong>{selectedSupplier.supplierName}</strong> — no outstanding balance
                        </span>
                      </div>
                    )}
                  </div>
                  <div>
                    <Label>Invoice number</Label>
                    <Input value={header.invoiceNumber} onChange={(e) => setHeader((h) => ({ ...h, invoiceNumber: e.target.value }))} maxLength={60} />
                  </div>
                  <RelatedProjectField value={projectId} onChange={setProjectId}
                    budgetCheck={{ kind: "Purchase", amount: totals.total }}
                    hint="Inventory is assigned to the project selected on each item. Acquisition costs are recognized according to each item's cost recognition policy." />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-base">Items</CardTitle>
                  <div className="flex gap-2">
                    {isClothing && (
                      <Button size="sm" variant="outline" className="border-indigo-300 text-indigo-700" onClick={() => setSizeRunOpen(true)}>
                        <Plus className="h-4 w-4 mr-1" /> Add by size
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}>
                      <Layers className="h-4 w-4 mr-1" /> Add several variants
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setRows((rs) => [...rs, blankRow()])}>
                      <Plus className="h-4 w-4 mr-1" /> Add row
                    </Button>
                  </div>
                </CardHeader>
                <VariantBulkAddDialog open={bulkOpen} onOpenChange={setBulkOpen} products={products} purpose="Purchase" onAdd={addBulk} money={fmt} />
                {isClothing && (
                  <SizeRunDialog open={sizeRunOpen} onOpenChange={setSizeRunOpen}
                    onAdd={(ls) => setRows((rs) => [
                      ...rs.filter((r) => r.genericProductId != null),
                      ...ls.map((l) => ({ ...blankRow(), genericProductId: l.genericProductId, description: l.description, quantity: l.quantity, unitCost: l.unitCost })),
                    ])} />
                )}
                <CardContent className="p-0">
                  {/* Same responsive split as generic-sales/new: dense table
                      on lg+, two-column card-per-row on phones/tablets. */}
                  <div className="hidden lg:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Product</TableHead>
                          <TableHead className="w-[110px] text-right">Qty</TableHead>
                          <TableHead className="w-[170px]">Unit</TableHead>
                          <TableHead className="w-[130px] text-right">Cost per unit</TableHead>
                          <TableHead className="w-[130px] text-right">Discount</TableHead>
                          <TableHead className="w-[130px] text-right">Line total</TableHead>
                          <TableHead className="w-[90px] text-right">Tax</TableHead>
                          <TableHead className="w-[130px]">Recoverability</TableHead>
                          <TableHead className="w-[40px]"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((r, idx) => {
                          const line = r.quantity * r.unitCost - r.discountAmount
                          return (
                            <TableRow key={idx}>
                              <TableCell className="align-top">
                                <VariantProductPicker products={products} value={r.genericProductId ?? null} onChange={(id) => onPickProduct(idx, String(id))} purpose="Purchase" className="h-8" money={fmt} />
                                {lineHint(r)}
                                {batchCell(r, idx)}
                                {trackingCell(r, idx)}
                                {recognitionCell(r, idx)}
                                <LineProjectButton splits={r.projects} onChange={(p) => updateRow(idx, { projects: p })}
                                  headerProjectId={projectId} description={r.description || productOf(r)?.productName || ""}
                                  wholeQuantity={r.quantity} wholeAmount={r.quantity * r.unitCost - r.discountAmount}
                                  unit={r.purchaseUnit || baseUnitOf(productOf(r))} />
                              </TableCell>
                              <TableCell className="align-top"><NumberInput className="h-8 text-right"  step="0.001" min="0" value={r.quantity} onChange={(e) => updateRow(idx, { quantity: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell className="align-top">{unitCell(r, idx, "h-8")}</TableCell>
                              <TableCell className="align-top"><NumberInput className="h-8 text-right"  step="0.01" min="0" value={r.unitCost} onChange={(e) => updateRow(idx, { unitCost: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell className="align-top"><NumberInput className="h-8 text-right"  step="0.01" min="0" value={r.discountAmount} onChange={(e) => updateRow(idx, { discountAmount: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell className="align-top text-right font-semibold leading-8">{fmt(line)}</TableCell>
                              <TableCell className="align-top text-right text-xs leading-8 text-slate-500">{r.taxAmount > 0 ? <span title={`${round2(r.taxRate)}%`}>{fmt(r.taxAmount)}</span> : "—"}</TableCell>
                              <TableCell className="align-top">
                                {r.taxRate > 0 ? (
                                  <Select value={r.taxRecoverability ?? "FullyRecoverable"} onValueChange={(v) => updateRow(idx, { taxRecoverability: v as Row["taxRecoverability"] })}>
                                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="FullyRecoverable">Fully recoverable</SelectItem>
                                      <SelectItem value="NonRecoverable">Non-recoverable</SelectItem>
                                      <SelectItem value="PartiallyRecoverable">Partially recoverable</SelectItem>
                                    </SelectContent>
                                  </Select>
                                ) : <span className="text-xs text-slate-400 leading-8">—</span>}
                              </TableCell>
                              <TableCell className="align-top"><Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))}><X className="h-4 w-4 text-rose-600" /></Button></TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="lg:hidden p-3 space-y-3">
                    {rows.map((r, idx) => {
                      const line = r.quantity * r.unitCost - r.discountAmount
                      return (
                        <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 min-w-0">
                              <VariantProductPicker products={products} value={r.genericProductId ?? null} onChange={(id) => onPickProduct(idx, String(id))} purpose="Purchase" className="h-9" money={fmt} />
                              {lineHint(r)}
                              {batchCell(r, idx)}
                              {trackingCell(r, idx)}
                              {recognitionCell(r, idx)}
                              <LineProjectButton splits={r.projects} onChange={(p) => updateRow(idx, { projects: p })}
                                headerProjectId={projectId} description={r.description || productOf(r)?.productName || ""}
                                wholeQuantity={r.quantity} wholeAmount={r.quantity * r.unitCost - r.discountAmount}
                                unit={r.purchaseUnit || baseUnitOf(productOf(r))} />
                            </div>
                            <Button size="icon" variant="ghost" className="shrink-0" onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))}>
                              <X className="h-4 w-4 text-rose-600" />
                            </Button>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-xs text-slate-500">Qty</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.001" min="0" value={r.quantity} onChange={(e) => updateRow(idx, { quantity: Number(e.target.value) || 0 })} />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Unit</label>
                              {unitCell(r, idx, "h-9")}
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Cost per {r.purchaseUnit || baseUnitOf(productOf(r))}</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.01" min="0" value={r.unitCost} onChange={(e) => updateRow(idx, { unitCost: Number(e.target.value) || 0 })} />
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

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Payment</CardTitle></CardHeader>
                  <CardContent className="grid grid-cols-2 gap-3">
                    <div><Label>Discount (header)</Label><NumberInput step="0.01" min="0" value={header.headerDiscountAmount} onChange={(e) => setHeader((h) => ({ ...h, headerDiscountAmount: e.target.value }))} /></div>
                    <div>
                      <Label>Tax {typedTax !== null ? "(typed — split across lines)" : totals.lineTaxTotal > 0 && !taxTouched ? "(auto)" : ""}</Label>
                      <NumberInput step="0.01" min="0" value={header.taxAmount}
                        onChange={(e) => {
                          const v = e.target.value
                          setTaxTouched(true)
                          setHeader((h) => ({ ...h, taxAmount: v }))
                          if (v.trim() === "") {
                            // Cleared: go back to each product's own tax setting.
                            typedTaxRef.current = null
                            setTypedTax(null)
                            rows.forEach((r, idx) => resolveLineTax(idx, r.genericProductId, r.quantity * r.unitCost - r.discountAmount))
                          } else {
                            setTypedTax(Math.max(0, Number(v) || 0))
                          }
                        }}
                        onBlur={() => setTaxTouched(false)} />
                      <p className="text-[11px] text-slate-500 mt-1">
                        {typedTax !== null
                          ? "Split across all product lines by amount. Clear the box to use each product's own tax."
                          : "Type the invoice's tax to split it across the product lines by amount."}
                      </p>
                    </div>
                    <div className="col-span-2 flex items-center gap-4">
                      <Label className="text-sm whitespace-nowrap">Pricing:</Label>
                      <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                        <input type="radio" name="taxMode" checked={!taxInclusive} onChange={() => setTaxInclusive(false)} className="accent-orange-600" />
                        Tax excluded (added on top)
                      </label>
                      <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                        <input type="radio" name="taxMode" checked={taxInclusive} onChange={() => setTaxInclusive(true)} className="accent-orange-600" />
                        Tax included in price
                      </label>
                    </div>
                    <div>
                      <Label>Amount paid now</Label>
                      <NumberInput step="0.01" min="0" value={header.amountPaid} onChange={(e) => { setPaidTouched(true); setHeader((h) => ({ ...h, amountPaid: e.target.value })) }} />
                      <p className="text-[11px] text-slate-500 mt-1">
                        {paidTouched
                          ? <>Your own figure. <button type="button" className="underline" onClick={() => setPaidTouched(false)}>Pay the full total</button></>
                          : paysNow ? "Fills in the full total; change it for a part payment." : "On credit: nothing paid now."}
                      </p>
                    </div>
                    <div>
                      <Label>Method</Label>
                      <Select value={header.paymentMethod} onValueChange={(v) => setHeader((h) => ({ ...h, paymentMethod: v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{PAY_METHODS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="col-span-2">
                      <Label>Cash account (paid from)</Label>
                      <Select value={header.genericCashAccountId || "__none__"} onValueChange={(v) => setHeader((h) => ({ ...h, genericCashAccountId: v === "__none__" ? "" : v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">— none / credit —</SelectItem>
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
                      <ExpenseReceiptField
                        label="Receipt / invoice photo (optional)"
                        existingPath={savedReceipt}
                        resolveReceiptFarmId={getUserContext().farmId ?? ""}
                        pendingFile={receiptFile}
                        onPendingFileChange={setReceiptFile}
                        onRemoveExisting={() => setSavedReceipt(null)}
                        disabled={saving}
                      />
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Totals</CardTitle></CardHeader>
                  <CardContent>
                    <dl className="space-y-1 text-sm">
                      <Row label={taxInclusive ? "Subtotal (incl. tax)" : "Subtotal"} value={fmt(totals.subtotal)} />
                      <Row label="Header discount" value={fmt(totals.headerDisc)} />
                      <Row label={taxInclusive ? "Tax (included)" : "Tax"} value={fmt(totals.tax)} />
                      <Row label="Total" value={fmt(totals.total)} bold />
                      <Row label="Paid now" value={fmt(totals.paid)} valueClass="text-emerald-700" />
                      <Row label="Balance owed to supplier" value={fmt(totals.balance)} valueClass={totals.balance > 0 ? "text-rose-700 font-bold" : ""} />
                      {/* 557: financial impact preview */}
                      {recognitionPreview && <>
                        <Row label="Expensed on approval (P&L)" value={fmt(recognitionPreview.expensed)} />
                        <Row label="Deferred until sold or used" value={fmt(recognitionPreview.deferred)} valueClass="text-teal-700" />
                      </>}
                    </dl>
                    {recognitionPreview && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Cash and the supplier balance follow what is paid, whatever the cost recognition.
                      </p>
                    )}
                    <div className="flex justify-end gap-2 mt-4">
                      <Button variant="outline" onClick={() => router.push("/generic-purchases")}>Cancel</Button>
                      <Button variant="outline" onClick={() => onSave(false)} disabled={saving}>{saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}{editId ? "Save Draft" : "Save as Draft"}</Button>
                      <Button onClick={() => onSave(true)} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                        {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}Save &amp; Approve
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}

function Row({ label, value, bold = false, valueClass = "" }: { label: string; value: string; bold?: boolean; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <dt className={bold ? "font-semibold" : "text-slate-600"}>{label}</dt>
      <dd className={`${bold ? "font-semibold" : ""} ${valueClass}`}>{value}</dd>
    </div>
  )
}
