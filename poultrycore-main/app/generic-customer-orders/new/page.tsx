"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ArrowLeft, Loader2, Plus, X, ClipboardList, Save, CheckCircle2, CreditCard } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  createCustomerOrder, updateCustomerOrder, getCustomerOrder, getCustomerOrderItems, getOrderDeliverySettings,
  FULFILLMENT_METHODS,
  type CustomerOrderItemInput,
} from "@/lib/api/generic-customer-orders"
import {
  getCustomers, getProducts, getServices,
  getCashAccounts,
  getUomConversions, getUnitsOfMeasure,
  type GenericCustomer, type GenericProduct, type GenericService,
  type GenericUomConversion, type GenericCashAccount,
} from "@/lib/api/generic"
import { resolveTax } from "@/lib/api/generic-tax"
import { ProjectPicker } from "@/components/generic/projects/project-picker"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { companyToday } from "@/lib/regional/business-time"
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"
import { sameUnit, unitOptionsFor } from "@/lib/generic/unit-options"

function fmt(n: number) { return formatCompanyMoney(n) }

type Row = {
  itemType: "Product" | "Service"
  genericProductId?: number
  genericServiceId?: number
  description: string
  orderedQuantity: number
  salesUnit: string
  unitFactor: number
  agreedUnitPrice: number
  discountAmount: number
  taxRate: number
  taxAmount: number
  /** 694: the company's sale tax setting for this item (price already includes tax) */
  taxInclusive: boolean
  /** 694: which project/contract the line is for — carried to its sale */
  genericProjectId: number | null
  notes: string
}

const blankRow = (): Row => ({
  itemType: "Product",
  genericProductId: undefined,
  description: "",
  orderedQuantity: 1,
  salesUnit: "",
  unitFactor: 1,
  agreedUnitPrice: 0,
  discountAmount: 0,
  taxRate: 0,
  taxAmount: 0,
  taxInclusive: false,
  genericProjectId: null,
  notes: "",
})

const r2 = (n: number) => Math.round(n * 100) / 100
// Tax on a line's amount after discounts, at the line's resolved rate.
const taxOn = (net: number, rate: number, inclusive: boolean) =>
  rate <= 0 || net <= 0 ? 0 : inclusive ? r2(net - net / (1 + rate / 100)) : r2(net * rate / 100)

const FULFILLMENT_LABELS: Record<string, string> = {
  CompanyDelivery: "Company Delivery",
  CustomerCollection: "Customer Collection",
  ThirdParty: "Third-Party Delivery",
  ServiceFulfillment: "Service Fulfillment",
  Other: "Other",
}

export default function NewCustomerOrderPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const logout = useLogout()
  const { toast } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editId, setEditId] = useState<number | null>(null)
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [services, setServices] = useState<GenericService[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])
  const [conversions, setConversions] = useState<GenericUomConversion[]>([])
  const [companyUnits, setCompanyUnits] = useState<string[]>([])

  const [header, setHeader] = useState(() => {
    const now = new Date()
    const date = companyToday(now)
    const pad = String(now.getHours()).padStart(2, "0") + String(now.getMinutes()).padStart(2, "0")
    const rand = String(Math.floor(Math.random() * 10000)).padStart(4, "0")
    return {
      orderDate: date,
      genericCustomerId: "",
      orderReference: `ORD-${date.replace(/-/g, "")}-${pad}${rand}`,
      customerPOReference: "",
      billingAddress: "",
      deliveryAddress: "",
      contactPerson: "",
      contactPhone: "",
      requestedDeliveryDate: "",
      fulfillmentMethod: "CompanyDelivery",
      deliveryInstructions: "",
      paymentTerms: "",
      advancePaymentAmount: "0",
      headerDiscountAmount: "0",
      taxAmount: "0",
      amountPaid: "",
      paymentMethod: "Cash",
      genericCashAccountId: "",
      specialInstructions: "",
      internalNotes: "",
    }
  })

  const [rows, setRows] = useState<Row[]>([blankRow()])

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    let cancelled = false
    ;(async () => {
      try {
        const [cs, ps, ss, as_] = await Promise.all([
          getCustomers(),
          getProducts(),
          getServices().catch(() => [] as GenericService[]),
          getCashAccounts(),
        ])
        getUomConversions().then(c => { if (!cancelled) setConversions(c ?? []) }).catch(() => {})
        getUnitsOfMeasure().then(us => { if (!cancelled) setCompanyUnits(us.filter(u => u.isActive !== false).map(u => u.unitName)) }).catch(() => {})
        if (cancelled) return
        setCustomers(cs)
        setProducts(ps.filter(p => p.canSell === true || (p.canSell == null && p.itemType !== "SupplyItem")))
        setServices(ss.filter(s => s.isActive))
        setCashAccounts(as_)
        const firstCash = as_.find(a => a.isActive)
        if (firstCash) setHeader(h => ({ ...h, genericCashAccountId: String(firstCash.genericCashAccountId) }))
        // 696: the company's default fulfilment method for a new order (an edited order keeps its own)
        if (activeFarmId) getOrderDeliverySettings(activeFarmId)
          .then(st => { if (!cancelled && st?.defaultFulfillmentMethod) setHeader(h => h.fulfillmentMethod === "CompanyDelivery" ? { ...h, fulfillmentMethod: st.defaultFulfillmentMethod } : h) })
          .catch(() => {})

        // Load existing order for editing or reordering
        const qp = new URLSearchParams(window.location.search)
        const reorderId = Number(qp.get("reorder"))
        const eid = reorderId > 0 ? reorderId : Number(qp.get("edit"))
        if (eid > 0 && activeFarmId) {
          if (!reorderId) setEditId(eid)  // Only set editId for edits, not reorders
          try {
            const [order, orderItems] = await Promise.all([
              getCustomerOrder(activeFarmId, eid),
              getCustomerOrderItems(activeFarmId, eid),
            ])
            if (order && !cancelled) {
              setHeader(h => ({
                ...h,
                orderDate: order.orderDate ? String(order.orderDate).split("T")[0] : "",
                genericCustomerId: order.genericCustomerId ? String(order.genericCustomerId) : "",
                orderReference: order.orderReference ?? "",
                customerPOReference: order.customerPOReference ?? "",
                billingAddress: order.billingAddress ?? "",
                deliveryAddress: order.deliveryAddress ?? "",
                contactPerson: order.contactPerson ?? "",
                contactPhone: order.contactPhone ?? "",
                requestedDeliveryDate: order.requestedDeliveryDate ? String(order.requestedDeliveryDate).split("T")[0] : "",
                fulfillmentMethod: order.fulfillmentMethod ?? "CompanyDelivery",
                deliveryInstructions: order.deliveryInstructions ?? "",
                paymentTerms: order.paymentTerms ?? "",
                advancePaymentAmount: String(order.advancePaymentAmount ?? 0),
                specialInstructions: order.specialInstructions ?? "",
                internalNotes: order.internalNotes ?? "",
              }))
              if (orderItems.length > 0) {
                setRows(orderItems.map(i => ({
                  itemType: (i.itemType as "Product" | "Service") ?? "Product",
                  genericProductId: i.genericProductId ?? undefined,
                  genericServiceId: i.genericServiceId ?? undefined,
                  description: i.productName ?? i.description ?? "",
                  orderedQuantity: i.orderedQuantity,
                  salesUnit: i.salesUnit ?? "",
                  unitFactor: i.unitFactor ?? 1,
                  agreedUnitPrice: i.agreedUnitPrice,
                  discountAmount: i.discountAmount ?? 0,
                  taxRate: i.taxRate ?? 0,
                  taxAmount: i.taxAmount ?? 0,
                  taxInclusive: !!order.taxInclusive,
                  genericProjectId: i.genericProjectId ?? null,
                  notes: i.notes ?? "",
                })))
              }
            }
          } catch {}
        }
      } catch (e: any) {
        toast({ title: "Failed to load data", description: e?.message, variant: "destructive" })
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  // Auto-fill customer info when selected
  const onCustomerChange = (val: string) => {
    setHeader(h => ({ ...h, genericCustomerId: val }))
    const c = customers.find(x => x.genericCustomerId === Number(val))
    if (c) {
      setHeader(h => ({
        ...h,
        genericCustomerId: val,
        contactPerson: c.customerName ?? h.contactPerson,
        contactPhone: c.phoneNumber ?? h.contactPhone,
        billingAddress: c.address ?? h.billingAddress,
        deliveryAddress: c.address ?? h.deliveryAddress,
      }))
    }
  }

  const updateRow = (idx: number, patch: Partial<Row>) =>
    setRows(rs => rs.map((r, i) => i === idx ? { ...r, ...patch } : r))

  // Auto-resolve tax for a line item
  const resolveLineTax = async (idx: number, itemType: string, itemId: number | undefined, taxableAmount: number) => {
    if (!activeFarmId || !itemId || taxableAmount <= 0) {
      updateRow(idx, { taxRate: 0, taxAmount: 0 })
      return
    }
    try {
      const res = await resolveTax(activeFarmId, { transactionType: "Sale", itemType, itemId })
      if (res.resolvedMode === "NotConfigured" || res.resolvedMode === "None" || res.resolvedRate === 0) {
        updateRow(idx, { taxRate: 0, taxAmount: 0 })
        return
      }
      const rate = res.resolvedRate
      let tax: number
      if (res.taxInclusive) {
        tax = Math.round((taxableAmount - taxableAmount / (1 + rate / 100)) * 100) / 100
      } else {
        tax = Math.round(taxableAmount * rate / 100 * 100) / 100
      }
      updateRow(idx, { taxRate: rate, taxAmount: tax, taxInclusive: !!res.taxInclusive })
    } catch {
      // Silently leave tax at 0 if resolver fails
    }
  }

  const onPickProduct = (idx: number, productId: string) => {
    const p = products.find(x => x.genericProductId === Number(productId))
    if (!p) {
      updateRow(idx, { genericProductId: undefined, description: "", salesUnit: "", unitFactor: 1, taxRate: 0, taxAmount: 0 })
      return
    }
    updateRow(idx, {
      genericProductId: p.genericProductId,
      description: p.productName,
      agreedUnitPrice: p.sellingPrice ?? 0,
      salesUnit: p.unitOfMeasure ?? "",
      unitFactor: 1,
    })
    // Auto-resolve tax after product selection
    const lineAmt = 1 * (p.sellingPrice ?? 0)
    if (lineAmt > 0) resolveLineTax(idx, "Product", p.genericProductId, lineAmt)
  }

  const onPickService = (idx: number, serviceId: string) => {
    const s = services.find(x => x.genericServiceId === Number(serviceId))
    if (!s) {
      updateRow(idx, { genericServiceId: undefined, description: "" })
      return
    }
    updateRow(idx, {
      genericServiceId: s.genericServiceId,
      description: s.serviceName,
      agreedUnitPrice: s.defaultPrice ?? 0,
      salesUnit: s.pricingUnit ?? "Per Job",
    })
    // Auto-resolve tax after service selection
    const lineAmt = 1 * (s.defaultPrice ?? 0)
    if (lineAmt > 0) resolveLineTax(idx, "Service", s.genericServiceId, lineAmt)
  }

  const getUnitOptions = useCallback((row: Row) => {
    if (row.itemType !== "Product" || !row.genericProductId) return []
    const p = products.find(x => x.genericProductId === row.genericProductId)
    if (!p) return []
    const opts = unitOptionsFor(p, conversions, companyUnits)
      .map(o => ({ label: o.unit, unit: o.unit, factor: o.factor ?? 1, known: o.factor != null, price: p.sellingPrice }))
    if (row.salesUnit && !opts.some(o => sameUnit(o.unit, row.salesUnit)))
      opts.push({ label: row.salesUnit, unit: row.salesUnit, factor: row.unitFactor || 1, known: true, price: row.agreedUnitPrice })
    return opts
  }, [products, conversions, companyUnits])

  const PAY_METHODS = ["Cash", "MoMo", "Bank", "Card", "Credit"]

  const { enabled: projectsOn } = useProjectsEnabled()
  const lineTotal = (r: Row) => r.orderedQuantity * r.agreedUnitPrice - r.discountAmount
  const subtotal = rows.reduce((s, r) => s + lineTotal(r), 0)
  const headerDisc = Number(header.headerDiscountAmount) || 0
  // 694: the header discount is shared over the lines (by line amount) before tax,
  // so every line — and the sale made from it on delivery — carries its part.
  const spreadLines = useMemo(() => {
    const valid = rows.map((r, i) => ({ r, i })).filter(x => (x.r.genericProductId || x.r.genericServiceId) && x.r.orderedQuantity > 0)
    const base = valid.reduce((s, x) => s + Math.max(lineTotal(x.r), 0), 0)
    let left = Math.min(headerDisc, base)
    return valid.map((x, k) => {
      const own = Math.max(lineTotal(x.r), 0)
      const share = k === valid.length - 1 ? r2(left) : base > 0 ? r2(headerDisc * own / base) : 0
      left -= share
      const discount = r2(x.r.discountAmount + Math.min(share, own))
      const net = r2(x.r.orderedQuantity * x.r.agreedUnitPrice - discount)
      return { row: x.r, discount, net, tax: taxOn(net, x.r.taxRate, x.r.taxInclusive) }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, headerDisc])
  const taxInclusive = rows.some(r => r.taxInclusive && r.taxRate > 0)
  const lineTaxTotal = spreadLines.reduce((s, l) => s + l.tax, 0)
  const tax = lineTaxTotal > 0 ? lineTaxTotal : (Number(header.taxAmount) || 0)
  const grandTotal = subtotal - headerDisc + (taxInclusive ? 0 : tax)
  const paid = Number(header.amountPaid) || 0
  const balance = grandTotal - paid

  // Credit limit warning
  const selectedCustomer = customers.find(c => c.genericCustomerId === Number(header.genericCustomerId))

  const customerCreditAvailable = useMemo(() => {
    if (!selectedCustomer) return 0
    return selectedCustomer.currentBalance < 0 ? Math.abs(selectedCustomer.currentBalance) : 0
  }, [selectedCustomer])
  const creditLimitWarning = selectedCustomer && selectedCustomer.creditLimit > 0 &&
    (selectedCustomer.currentBalance ?? 0) + grandTotal > selectedCustomer.creditLimit
    ? `This order (${fmt(grandTotal)}) plus outstanding balance (${fmt(selectedCustomer.currentBalance ?? 0)}) exceeds credit limit (${fmt(selectedCustomer.creditLimit)}).`
    : null

  async function handleSave(confirmAfter: boolean) {
    if (!activeFarmId) return
    if (!header.genericCustomerId) {
      toast({ title: "Customer is required", variant: "destructive" }); return
    }
    const validRows = rows.filter(r => (r.genericProductId || r.genericServiceId) && r.orderedQuantity > 0)
    if (validRows.length === 0) {
      toast({ title: "At least one line item is required", variant: "destructive" }); return
    }

    setSaving(true)
    try {
      const items: CustomerOrderItemInput[] = spreadLines.map(({ row: r, discount, tax: lineTax }) => ({
        itemType: r.itemType,
        genericProductId: r.genericProductId ?? null,
        genericServiceId: r.genericServiceId ?? null,
        description: r.description || null,
        orderedQuantity: r.orderedQuantity,
        salesUnit: r.salesUnit || null,
        unitFactor: r.unitFactor,
        agreedUnitPrice: r.agreedUnitPrice,
        discountAmount: discount,
        taxRate: r.taxRate,
        taxAmount: lineTax,
        genericProjectId: projectsOn ? r.genericProjectId : null,
        notes: r.notes || null,
      }))

      const orderData = {
        orderDate: header.orderDate || null,
        genericCustomerId: Number(header.genericCustomerId) || null,
        orderReference: header.orderReference || null,
        customerPOReference: header.customerPOReference || null,
        billingAddress: header.billingAddress || null,
        deliveryAddress: header.deliveryAddress || null,
        contactPerson: header.contactPerson || null,
        contactPhone: header.contactPhone || null,
        requestedDeliveryDate: header.requestedDeliveryDate || null,
        fulfillmentMethod: header.fulfillmentMethod || null,
        deliveryInstructions: header.deliveryInstructions || null,
        paymentTerms: header.paymentTerms || null,
        advancePaymentAmount: Number(header.advancePaymentAmount) || 0,
        specialInstructions: header.specialInstructions || null,
        internalNotes: header.internalNotes || null,
        taxInclusive,
        items,
      }

      let id: number
      if (editId) {
        await updateCustomerOrder(activeFarmId, editId, orderData)
        id = editId
      } else {
        const result = await createCustomerOrder(activeFarmId, orderData)
        id = result.id
      }

      if (confirmAfter && !editId) {
        const { confirmCustomerOrder } = await import("@/lib/api/generic-customer-orders")
        await confirmCustomerOrder(activeFarmId, id)
      }

      toast({ title: editId ? "Order updated" : confirmAfter ? "Order created & confirmed" : "Order saved as draft" })
      router.push("/generic-customer-orders")
    } catch (e: any) {
      toast({ title: "Failed to save order", description: e?.message, variant: "destructive" })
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
          <div className="mb-4 flex items-center gap-2">
            <Link href="/generic-customer-orders">
              <Button variant="ghost" size="sm" className="gap-1"><ArrowLeft className="h-4 w-4" /> Back</Button>
            </Link>
          </div>

          <div className="mb-4 flex items-center gap-2">
            <ClipboardList className="h-6 w-6 text-sky-600" />
            <h1 className="text-xl sm:text-2xl font-semibold text-slate-900">{editId ? `Edit Order #${editId}` : "New Customer Order"}</h1>
          </div>

          {loading ? (
            <Card><CardContent className="p-6 flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</CardContent></Card>
          ) : (
            <div className="space-y-4">
              {/* Order Header */}
              <Card>
                <CardHeader><CardTitle className="text-base">Order Details</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <Label>Customer *</Label>
                    <Select value={header.genericCustomerId} onValueChange={onCustomerChange}>
                      <SelectTrigger><SelectValue placeholder="Select customer" /></SelectTrigger>
                      <SelectContent>
                        {customers.map(c => (
                          <SelectItem key={c.genericCustomerId} value={String(c.genericCustomerId)}>{c.customerName}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Order Date</Label>
                    <Input type="date" value={header.orderDate} onChange={e => setHeader(h => ({ ...h, orderDate: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Order Reference</Label>
                    <Input value={header.orderReference} onChange={e => setHeader(h => ({ ...h, orderReference: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Customer PO Reference</Label>
                    <Input value={header.customerPOReference} onChange={e => setHeader(h => ({ ...h, customerPOReference: e.target.value }))} placeholder="Customer's purchase order #" />
                  </div>
                  <div>
                    <Label>Requested Delivery Date</Label>
                    <Input type="date" value={header.requestedDeliveryDate} onChange={e => setHeader(h => ({ ...h, requestedDeliveryDate: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Fulfillment Method</Label>
                    <Select value={header.fulfillmentMethod} onValueChange={v => setHeader(h => ({ ...h, fulfillmentMethod: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {FULFILLMENT_METHODS.map(m => (
                          <SelectItem key={m} value={m}>{FULFILLMENT_LABELS[m] ?? m}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Payment Terms</Label>
                    <Input value={header.paymentTerms} onChange={e => setHeader(h => ({ ...h, paymentTerms: e.target.value }))} placeholder="e.g. Net 30, COD" />
                  </div>
                  <div>
                    <Label>Advance Payment</Label>
                    <Input type="number" step="0.01" min="0" value={header.advancePaymentAmount} onChange={e => setHeader(h => ({ ...h, advancePaymentAmount: e.target.value }))} />
                  </div>
                </CardContent>
              </Card>

              {/* Credit Limit Warning */}
              {creditLimitWarning && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  <span className="font-medium">⚠ Credit Limit:</span> {creditLimitWarning}
                </div>
              )}

              {/* Delivery & Contact */}
              <Card>
                <CardHeader><CardTitle className="text-base">Delivery & Contact</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label>Contact Person</Label>
                    <Input value={header.contactPerson} onChange={e => setHeader(h => ({ ...h, contactPerson: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Contact Phone</Label>
                    <Input value={header.contactPhone} onChange={e => setHeader(h => ({ ...h, contactPhone: e.target.value }))} />
                  </div>
                  <div>
                    <Label>Billing Address</Label>
                    <Textarea value={header.billingAddress} onChange={e => setHeader(h => ({ ...h, billingAddress: e.target.value }))} rows={2} />
                  </div>
                  <div>
                    <Label>Delivery Address</Label>
                    <Textarea value={header.deliveryAddress} onChange={e => setHeader(h => ({ ...h, deliveryAddress: e.target.value }))} rows={2} />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>Delivery Instructions</Label>
                    <Textarea value={header.deliveryInstructions} onChange={e => setHeader(h => ({ ...h, deliveryInstructions: e.target.value }))} rows={2} placeholder="Landmark, preferred time, special handling…" />
                  </div>
                </CardContent>
              </Card>

              {/* Line Items */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">Order Items</CardTitle>
                    <Button variant="outline" size="sm" onClick={() => setRows(rs => [...rs, blankRow()])} className="gap-1">
                      <Plus className="h-3 w-3" /> Add Line
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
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
                          {projectsOn && <TableHead className="w-[170px]">Project</TableHead>}
                          <TableHead className="w-[120px] text-right">Line total</TableHead>
                          <TableHead className="w-[40px]"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((row, idx) => {
                          const line = lineTotal(row)
                          const unitOpts = getUnitOptions(row)
                          return (
                            <TableRow key={idx} className="[&>td]:align-top">
                              <TableCell>
                                <Select value={row.itemType} onValueChange={v => updateRow(idx, { itemType: v as "Product" | "Service", genericProductId: undefined, genericServiceId: undefined, description: "", agreedUnitPrice: 0, salesUnit: "", unitFactor: 1 })}>
                                  <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="Product">Product</SelectItem>
                                    <SelectItem value="Service">Service</SelectItem>
                                  </SelectContent>
                                </Select>
                              </TableCell>
                              <TableCell>
                                {row.itemType === "Product" ? (
                                  <Select value={row.genericProductId ? String(row.genericProductId) : ""} onValueChange={v => onPickProduct(idx, v)}>
                                    <SelectTrigger className="h-8"><SelectValue placeholder="— select —" /></SelectTrigger>
                                    <SelectContent>
                                      {products.map(p => (
                                        <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>
                                          {p.productName}{p.sku ? ` (${p.sku})` : ""}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                ) : (
                                  <Select value={row.genericServiceId ? String(row.genericServiceId) : ""} onValueChange={v => onPickService(idx, v)}>
                                    <SelectTrigger className="h-8"><SelectValue placeholder="— select service —" /></SelectTrigger>
                                    <SelectContent>
                                      {services.map(s => (
                                        <SelectItem key={s.genericServiceId} value={String(s.genericServiceId)}>
                                          {s.serviceName}{s.serviceCode ? ` (${s.serviceCode})` : ""}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                )}
                              </TableCell>
                              <TableCell>
                                {row.itemType === "Product" && unitOpts.length > 0 ? (
                                  <Select value={row.salesUnit || unitOpts[0]?.unit || ""} onValueChange={v => {
                                    const opt = unitOpts.find(o => o.unit === v)
                                    updateRow(idx, { salesUnit: v, unitFactor: opt?.factor ?? 1, agreedUnitPrice: opt?.price ?? row.agreedUnitPrice })
                                  }}>
                                    <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                      {unitOpts.map(o => <SelectItem key={o.unit} value={o.unit}>{o.label}</SelectItem>)}
                                    </SelectContent>
                                  </Select>
                                ) : <span className="text-xs text-slate-400">—</span>}
                              </TableCell>
                              <TableCell>
                                {row.itemType === "Product" ? (
                                  <NumberInput className="h-8 text-right" step="0.01" min="0.0001" value={row.unitFactor}
                                    onChange={e => updateRow(idx, { unitFactor: Number(e.target.value) || 1 })} />
                                ) : <span className="text-xs text-slate-400">—</span>}
                              </TableCell>
                              <TableCell><NumberInput className="h-8 text-right" step="0.001" min="0" value={row.orderedQuantity} onChange={e => updateRow(idx, { orderedQuantity: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell><NumberInput className="h-8 text-right" step="0.01" min="0" value={row.agreedUnitPrice} onChange={e => updateRow(idx, { agreedUnitPrice: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell><NumberInput className="h-8 text-right" step="0.01" min="0" value={row.discountAmount} onChange={e => updateRow(idx, { discountAmount: Number(e.target.value) || 0 })} /></TableCell>
                              {projectsOn && (
                                <TableCell><ProjectPicker value={row.genericProjectId} onChange={v => updateRow(idx, { genericProjectId: v })} /></TableCell>
                              )}
                              <TableCell className="text-right font-semibold leading-8">{fmt(line)}</TableCell>
                              <TableCell>
                                <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setRows(rs => rs.filter((_, i) => i !== idx))}>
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
                    {rows.map((row, idx) => {
                      const line = lineTotal(row)
                      return (
                        <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
                          <div className="flex items-center gap-2">
                            <Select value={row.itemType} onValueChange={v => updateRow(idx, { itemType: v as "Product" | "Service", genericProductId: undefined, genericServiceId: undefined, description: "", agreedUnitPrice: 0 })}>
                              <SelectTrigger className="h-9 w-28 shrink-0"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Product">Product</SelectItem>
                                <SelectItem value="Service">Service</SelectItem>
                              </SelectContent>
                            </Select>
                            <div className="flex-1 min-w-0">
                              {row.itemType === "Product" ? (
                                <Select value={row.genericProductId ? String(row.genericProductId) : ""} onValueChange={v => onPickProduct(idx, v)}>
                                  <SelectTrigger className="h-9"><SelectValue placeholder="— select product —" /></SelectTrigger>
                                  <SelectContent>
                                    {products.map(p => (
                                      <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              ) : (
                                <Select value={row.genericServiceId ? String(row.genericServiceId) : ""} onValueChange={v => onPickService(idx, v)}>
                                  <SelectTrigger className="h-9"><SelectValue placeholder="— select service —" /></SelectTrigger>
                                  <SelectContent>
                                    {services.map(s => (
                                      <SelectItem key={s.genericServiceId} value={String(s.genericServiceId)}>{s.serviceName}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}
                            </div>
                            <Button size="icon" variant="ghost" className="shrink-0" onClick={() => setRows(rs => rs.filter((_, i) => i !== idx))}>
                              <X className="h-4 w-4 text-rose-600" />
                            </Button>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-xs text-slate-500">Qty</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.001" min="0" value={row.orderedQuantity} onChange={e => updateRow(idx, { orderedQuantity: Number(e.target.value) || 0 })} />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Unit price</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.01" min="0" value={row.agreedUnitPrice} onChange={e => updateRow(idx, { agreedUnitPrice: Number(e.target.value) || 0 })} />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Discount</label>
                              <NumberInput className="h-9 text-right tabular-nums" step="0.01" min="0" value={row.discountAmount} onChange={e => updateRow(idx, { discountAmount: Number(e.target.value) || 0 })} />
                            </div>
                            {projectsOn && (
                              <div className="col-span-2">
                                <label className="text-xs text-slate-500">Project</label>
                                <ProjectPicker value={row.genericProjectId} onChange={v => updateRow(idx, { genericProjectId: v })} />
                              </div>
                            )}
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

              {/* Payment + Totals */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Payment</CardTitle></CardHeader>
                  <CardContent className="grid grid-cols-2 gap-3">
                    <div>
                      <Label>Discount (header)</Label>
                      <NumberInput step="0.01" min="0" value={header.headerDiscountAmount} onChange={e => setHeader(h => ({ ...h, headerDiscountAmount: e.target.value }))} />
                    </div>
                    <div>
                      <Label>Tax</Label>
                      <NumberInput step="0.01" min="0" value={header.taxAmount} onChange={e => setHeader(h => ({ ...h, taxAmount: e.target.value }))} />
                    </div>

                    {customerCreditAvailable > 0 && (
                      <div className="col-span-2 rounded-md border border-emerald-200 bg-emerald-50 p-3">
                        <div className="flex items-center gap-2">
                          <CreditCard className="h-4 w-4 text-emerald-600" />
                          <span className="text-sm font-medium text-emerald-800">
                            {selectedCustomer?.customerName} has {fmt(customerCreditAvailable)} credit available
                          </span>
                        </div>
                      </div>
                    )}

                    <div>
                      <Label>Amount paid</Label>
                      <NumberInput step="0.01" min="0" value={header.amountPaid} onChange={e => setHeader(h => ({ ...h, amountPaid: e.target.value }))} />
                    </div>
                    <div>
                      <Label>Method</Label>
                      <Select value={header.paymentMethod} onValueChange={v => setHeader(h => ({ ...h, paymentMethod: v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{PAY_METHODS.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="col-span-2">
                      <Label>Cash account (receives payment)</Label>
                      <Select value={header.genericCashAccountId || "__none__"} onValueChange={v => setHeader(h => ({ ...h, genericCashAccountId: v === "__none__" ? "" : v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">— none / credit sale —</SelectItem>
                          {cashAccounts.filter(a => a.isActive).map(a => (
                            <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName} ({a.accountType})</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Totals</CardTitle></CardHeader>
                  <CardContent>
                    <dl className="space-y-1 text-sm">
                      <div className="flex justify-between"><dt className="text-slate-600">Subtotal</dt><dd>{fmt(subtotal)}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-600">Header discount</dt><dd>{fmt(headerDisc)}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-600">{taxInclusive ? "Tax (included in prices)" : "Tax"}</dt><dd>{fmt(tax)}</dd></div>
                      <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{fmt(grandTotal)}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-600">Paid</dt><dd className="text-emerald-700">{fmt(paid)}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-600">Balance</dt><dd className={balance > 0 ? "text-rose-700 font-bold" : ""}>{fmt(Math.max(balance, 0))}</dd></div>
                    </dl>

                    <div className="flex justify-end gap-2 mt-4">
                      <Button variant="outline" onClick={() => router.push("/generic-customer-orders")}>Cancel</Button>
                      <Button variant="outline" disabled={saving} onClick={() => handleSave(false)}>
                        {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                        <Save className="h-4 w-4 mr-1" /> Save as Draft
                      </Button>
                      <Button disabled={saving} onClick={() => handleSave(true)}>
                        {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                        <CheckCircle2 className="h-4 w-4 mr-1" /> Confirm Order
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Notes */}
              <Card>
                <CardHeader><CardTitle className="text-base">Notes</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label>Special Instructions (for customer)</Label>
                    <Textarea value={header.specialInstructions} onChange={e => setHeader(h => ({ ...h, specialInstructions: e.target.value }))} rows={2} />
                  </div>
                  <div>
                    <Label>Internal Notes</Label>
                    <Textarea value={header.internalNotes} onChange={e => setHeader(h => ({ ...h, internalNotes: e.target.value }))} rows={2} />
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
