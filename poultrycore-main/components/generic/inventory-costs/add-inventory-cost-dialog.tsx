"use client"

// 717: Add Inventory Cost — one dialog used from Deferred Inventory Costing,
// the Expenses page, and a batch / item's details. The user says what the cost
// was (shipping, duty…), who charged it, and which stock it belongs to; the
// preview shows exactly how it is shared, what goes into stock and what is
// recognised now because that stock is already sold. The database does every
// calculation; this only collects the inputs and shows the answer.

import { useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, ArrowRight, Boxes, CheckCircle2, Hash, Layers, Loader2, Package, Plus, Search, Wallet, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useBusinessDate } from "@/hooks/use-business-date"
import { formatCurrency } from "@/lib/utils/currency"
import { cn } from "@/lib/utils"
import { getCashAccounts, getSuppliers, type GenericCashAccount, type GenericSupplier } from "@/lib/api/generic"
import { ExpenseReceiptsField, uploadPendingReceipts, type ReceiptItem } from "@/components/expense/expense-receipts-field"
import {
  ALLOCATION_METHODS, InventoryCostError, inventoryCostsApi,
  type AllocationMethod, type CandidateProduct, type CostCategory, type CostDetail, type CostPreview, type CostTarget,
  type InventoryCostInput, type ProductCandidates, type Recoverability,
} from "@/lib/api/generic-inventory-costs"

export interface SourceExpense {
  expenseId: number
  amount: number
  date: string
  description?: string | null
  supplierName?: string | null
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone?: (cost: CostDetail) => void
  /** Start with these already chosen (e.g. from a batch or item's details). */
  initialTargets?: CostTarget[]
  /** Open on this product's stock. */
  initialProductId?: number
  /** Move (part of) an expense already recorded into stock instead of a new invoice. */
  sourceExpense?: SourceExpense | null
}

const PAYMENT_METHODS = ["Cash", "Mobile Money", "Bank Transfer", "Cheque", "Card"]

type PickTab = "acquisitions" | "batches" | "units"

const money = (n: number | null | undefined) => formatCurrency(Number(n || 0))
const qty = (n: number | null | undefined) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 4 })

function targetKey(t: CostTarget) {
  return `${t.type}:${t.unitId ?? t.batchId ?? t.layerId ?? t.productId ?? t.purchaseItemId}`
}

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
}

export function AddInventoryCostDialog({ open, onOpenChange, onDone, initialTargets, initialProductId, sourceExpense }: Props) {
  const { toast } = useToast()
  const { businessDate } = useBusinessDate()

  const [categories, setCategories] = useState<CostCategory[]>([])
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])

  const [costDate, setCostDate] = useState("")
  const [categoryId, setCategoryId] = useState<string>("")
  const [supplierId, setSupplierId] = useState<string>("")
  const [reference, setReference] = useState("")
  const [description, setDescription] = useState("")
  const [amount, setAmount] = useState<number>(0)
  const [withTax, setWithTax] = useState(false)
  const [taxAmount, setTaxAmount] = useState<number>(0)
  const [taxInclusive, setTaxInclusive] = useState(false)
  const [recoverability, setRecoverability] = useState<Recoverability>("FullyRecoverable")
  const [recoveryPercent, setRecoveryPercent] = useState<number>(0)
  const [paidNow, setPaidNow] = useState<number>(0)
  const [cashAccountId, setCashAccountId] = useState<string>("")
  // owed to the supplier, or (part) paid now: chosen, never guessed from an empty amount
  const [payMode, setPayMode] = useState<"credit" | "now">("credit")
  const [paymentMethod, setPaymentMethod] = useState("Cash")
  const [dueDate, setDueDate] = useState("")
  const [method, setMethod] = useState<AllocationMethod>("ByQuantity")
  const [targets, setTargets] = useState<CostTarget[]>([])
  const [notes, setNotes] = useState("")
  const [receipts, setReceipts] = useState<ReceiptItem[]>([])

  const [search, setSearch] = useState("")
  const [products, setProducts] = useState<CandidateProduct[]>([])
  const [product, setProduct] = useState<ProductCandidates | null>(null)
  const [pickTab, setPickTab] = useState<PickTab>("acquisitions")
  const [unitSearch, setUnitSearch] = useState("")

  const [preview, setPreview] = useState<CostPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [saving, setSaving] = useState<null | "draft" | "post">(null)
  const requestKey = useRef<string>(newKey())

  const fromExpense = !!sourceExpense

  // ---- open / reset ---------------------------------------------------------
  useEffect(() => {
    if (!open) return
    requestKey.current = newKey()
    setCostDate(sourceExpense?.date?.slice(0, 10) || businessDate)
    setCategoryId(""); setSupplierId(""); setReference(""); setNotes(""); setReceipts([])
    setDescription(sourceExpense?.description ?? "")
    setAmount(sourceExpense?.amount ?? 0)
    setWithTax(false); setTaxAmount(0); setTaxInclusive(false); setRecoverability("FullyRecoverable"); setRecoveryPercent(0)
    setPaidNow(0); setPayMode("credit"); setCashAccountId(""); setPaymentMethod("Cash"); setDueDate("")
    setMethod("ByQuantity"); setTargets(initialTargets ?? [])
    setSearch(""); setProduct(null); setUnitSearch(""); setPreview(null); setPreviewError(null)
    Promise.all([inventoryCostsApi.categories(), getSuppliers(), getCashAccounts()])
      .then(([c, s, a]) => {
        setCategories(c.filter((x) => x.isActive))
        setSuppliers((s as GenericSupplier[]).filter((x: any) => x.isActive !== false))
        setAccounts((a as GenericCashAccount[]).filter((x) => x.isActive))
      })
      .catch((e) => toast({ title: "Could not load the form", description: String(e?.message ?? e), variant: "destructive" }))
    if (initialProductId) openProduct(initialProductId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // product search
  useEffect(() => {
    if (!open || product) return
    const h = setTimeout(() => {
      inventoryCostsApi.products(search.trim() || undefined).then((r) => setProducts(r.products)).catch(() => setProducts([]))
    }, 250)
    return () => clearTimeout(h)
  }, [open, search, product])

  function openProduct(productId: number) {
    inventoryCostsApi.productCandidates(productId).then((r) => {
      setProduct(r)
      setPickTab(r.product.tracking === "Serial" ? "units" : r.product.tracking === "Batch" ? "batches" : "acquisitions")
    }).catch((e) => toast({ title: "Could not load the stock", description: String(e?.message ?? e), variant: "destructive" }))
  }

  useEffect(() => {
    if (!product || product.product.tracking !== "Serial") return
    const h = setTimeout(() => {
      inventoryCostsApi.productCandidates(product.product.productId, unitSearch.trim() || undefined)
        .then((r) => setProduct((p) => (p ? { ...p, units: r.units } : r))).catch(() => {})
    }, 250)
    return () => clearTimeout(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitSearch])

  // ---- targets -----------------------------------------------------------------
  const chosen = useMemo(() => new Set(targets.map(targetKey)), [targets])
  const productOf = (t: CostTarget) => t.ofProduct ?? t.productId
  /** Already in something bigger that is picked: the whole item, or the batch a purchase line is in. */
  function coveredBy(t: CostTarget): string | null {
    if (t.type === "Product") return null
    if (chosen.has(`Product:${productOf(t)}`)) return "Included in All of it"
    if (t.type === "Layer" && t.ofBatch && chosen.has(`Batch:${t.ofBatch}`)) return "Included in its batch"
    return null
  }
  // the same stock is never picked twice: the bigger choice takes the smaller ones in
  function toggle(t: CostTarget) {
    const k = targetKey(t)
    if (coveredBy(t)) return
    setTargets((list) => {
      if (list.some((x) => targetKey(x) === k)) return list.filter((x) => targetKey(x) !== k)
      const rest = t.type === "Product" ? list.filter((x) => productOf(x) !== t.productId)
        : t.type === "Batch" ? list.filter((x) => !(x.type === "Layer" && x.ofBatch === t.batchId)) : list
      return [...rest, t]
    })
  }
  function patchTarget(i: number, patch: Partial<CostTarget>) {
    setTargets((list) => list.map((t, j) => (j === i ? { ...t, ...patch } : t)))
  }

  // ---- input + live preview ------------------------------------------------------
  const input: InventoryCostInput = useMemo(() => ({
    requestKey: requestKey.current,
    costDate,
    categoryId: categoryId ? Number(categoryId) : null,
    sourceKind: fromExpense ? "ExistingExpense" : "New",
    sourceExpenseId: sourceExpense?.expenseId ?? null,
    supplierId: !fromExpense && supplierId ? Number(supplierId) : null,
    reference: reference.trim() || undefined,
    description: description.trim() || undefined,
    amount: Number(amount || 0),
    taxAmount: !fromExpense && withTax ? Number(taxAmount || 0) : 0,
    taxInclusive: !fromExpense && withTax ? taxInclusive : false,
    recoverability: !fromExpense && withTax ? recoverability : "NoTax",
    recoveryPercent: recoverability === "PartiallyRecoverable" ? Number(recoveryPercent || 0) : null,
    amountPaid: fromExpense || payMode === "credit" ? 0 : Number(paidNow || 0),
    paymentMethod: payMode === "now" && paidNow > 0 ? paymentMethod : undefined,
    cashAccountId: payMode === "now" && paidNow > 0 && cashAccountId ? Number(cashAccountId) : null,
    dueDate: dueDate || null,
    allocationMethod: method,
    notes: notes.trim() || undefined,
    targets: targets.map(({ label: _l, ofProduct: _p, ofBatch: _b, ...t }) => t),
  }), [costDate, categoryId, fromExpense, sourceExpense, supplierId, reference, description, amount, withTax, taxAmount, taxInclusive,
       recoverability, recoveryPercent, payMode, paidNow, paymentMethod, cashAccountId, dueDate, method, notes, targets])

  const payDone = payMode === "credit" || (paidNow > 0 && !!cashAccountId)
  const ready = !!costDate && !!categoryId && amount > 0 && targets.length > 0 && (fromExpense || (!!supplierId && payDone))
  const missing = !costDate ? "the date" : !categoryId ? "what kind of cost it is" : !(amount > 0) ? "the amount"
    : !fromExpense && !supplierId ? "who charged it"
    : !fromExpense && !payDone ? (paidNow > 0 ? "the account it was paid from" : "how much was paid now") : targets.length === 0 ? "the stock it belongs to" : null

  useEffect(() => {
    if (!open || !ready) { setPreview(null); setPreviewError(null); return }
    let live = true
    setPreviewing(true)
    const h = setTimeout(() => {
      inventoryCostsApi.preview(input)
        .then((p) => { if (live) { setPreview(p); setPreviewError(null) } })
        .catch((e) => { if (live) { setPreview(null); setPreviewError(e instanceof Error ? e.message : String(e)) } })
        .finally(() => { if (live) setPreviewing(false) })
    }, 400)
    return () => { live = false; clearTimeout(h) }
  }, [open, ready, input])

  async function submit(kind: "draft" | "post") {
    setSaving(kind)
    try {
      const res = kind === "post" ? await inventoryCostsApi.post(input) : await inventoryCostsApi.saveDraft(input)
      if (receipts.length) {
        try {
          const list = await uploadPendingReceipts(receipts)
          await inventoryCostsApi.setReceipts(res.costId, list)
        } catch (e) {
          toast({ title: "Cost recorded, but the documents did not upload", description: String((e as Error)?.message ?? e), variant: "destructive" })
        }
      }
      toast({
        title: kind === "post" ? `${res.number ?? "Cost"} recorded` : "Draft saved",
        description: kind === "post"
          ? `${money(res.remainingDeferred)} went into stock${res.recognized ? `, ${money(res.recognized)} recognised now` : ""}.`
          : "Nothing is posted until you record it.",
      })
      onDone?.(res)
      onOpenChange(false)
    } catch (e) {
      const msg = e instanceof InventoryCostError || e instanceof Error ? e.message : String(e)
      toast({ title: "Not recorded", description: msg, variant: "destructive" })
    } finally {
      setSaving(null)
    }
  }

  const methodInfo = ALLOCATION_METHODS.find((m) => m.value === method)
  const needsWeight = method === "ByWeight"
  const needsVolume = method === "ByVolume"
  const needsAmount = method === "ManualAmount"
  const needsPercent = method === "ManualPercent"
  const manualTotal = needsAmount ? targets.reduce((s, t) => s + Number(t.manualAmount || 0), 0)
    : needsPercent ? targets.reduce((s, t) => s + Number(t.manualPercent || 0), 0) : 0
  const capital = preview?.money.capital ?? 0

  const costDone = !!costDate && !!categoryId && amount > 0 && (fromExpense || !!supplierId)
  const stockDone = targets.length > 0
  const shareOk = !(needsAmount || needsPercent) || targets.length === 0
    || Math.abs((needsAmount ? capital : 100) - manualTotal) < 0.005
  const steps = [
    { label: "The cost", done: costDone, hint: missing && !costDone ? `Enter ${missing}` : undefined },
    { label: "Which stock", done: stockDone, hint: stockDone ? undefined : "Pick at least one item, batch or purchase" },
    { label: "How to share it", done: stockDone && shareOk, hint: shareOk ? undefined : "The shares must add up" },
  ]

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      {/* A fixed frame: header and buttons stay put, only the body scrolls. */}
      <DialogContent className="flex h-[92vh] w-[96vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl">
        <DialogHeader className="shrink-0 border-b px-6 py-4 text-left">
          <div className="flex items-start gap-3 pr-8">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Package className="h-5 w-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <DialogTitle>{fromExpense ? "Move an expense into stock" : "Add inventory cost"}</DialogTitle>
              <DialogDescription>
                {fromExpense
                  ? "This expense was a cost of getting stock ready to sell. The part you move becomes part of that stock's cost; the rest stays a running cost."
                  : "Shipping, duty, clearing, transport, insurance or preparation paid to get stock ready to sell. It is added to that stock's cost; the share on stock already sold, or on stock that was expensed when bought, is recognised now."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto bg-muted/20">
          <div className="grid gap-5 p-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            {/* ---------------- left: the form ---------------- */}
            <div className="space-y-5">
              <Section n={1} title="The cost" hint="What was charged, when and by whom" done={costDone}>
                {fromExpense && (
                  <div className="rounded-md border bg-muted/40 p-3 text-sm">
                    <div className="font-medium">Expense #{sourceExpense!.expenseId}{sourceExpense!.description ? ` · ${sourceExpense!.description}` : ""}</div>
                    <div className="text-muted-foreground">
                      {money(sourceExpense!.amount)}{sourceExpense!.supplierName ? ` · ${sourceExpense!.supplierName}` : ""} · already paid and on the P&amp;L
                    </div>
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Kind of cost" required>
                    <Select value={categoryId} onValueChange={setCategoryId}>
                      <SelectTrigger><SelectValue placeholder="Choose the kind of cost" /></SelectTrigger>
                      <SelectContent>
                        {categories.map((c) => <SelectItem key={c.categoryId} value={String(c.categoryId)}>{c.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Cost date" required>
                    <Input type="date" value={costDate} max={businessDate} onChange={(e) => setCostDate(e.target.value)} />
                  </Field>
                  {!fromExpense && (
                    <Field label="Charged by (supplier)" required>
                      <Select value={supplierId} onValueChange={setSupplierId}>
                        <SelectTrigger><SelectValue placeholder="Choose who sent the bill" /></SelectTrigger>
                        <SelectContent>
                          {suppliers.map((s) => <SelectItem key={s.genericSupplierId} value={String(s.genericSupplierId)}>{s.supplierName}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                  {!fromExpense && (
                    <Field label="Invoice / reference">
                      <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. BL-20391" />
                    </Field>
                  )}
                  <Field label={fromExpense ? "Amount to move into stock" : withTax && taxInclusive ? "Amount (tax included)" : "Amount (before tax)"} required>
                    <NumberInput min={0} step="0.01" value={amount || ""} onChange={(e) => setAmount(Number(e.target.value) || 0)} placeholder="0.00" />
                  </Field>
                  <Field label="Description">
                    <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Sea freight Tema → warehouse" />
                  </Field>
                </div>

                {!fromExpense && (
                  <div className="rounded-md border bg-muted/30">
                    <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5">
                      <span>
                        <span className="block text-sm font-medium">This invoice has tax</span>
                        <span className="block text-xs text-muted-foreground">VAT, levies or duty charged on top of the cost</span>
                      </span>
                      <Switch checked={withTax} onCheckedChange={setWithTax} />
                    </label>
                    {withTax && (
                      <div className="grid gap-4 border-t px-3 py-3 sm:grid-cols-2">
                        <Field label="Tax amount">
                          <NumberInput min={0} step="0.01" value={taxAmount || ""} onChange={(e) => setTaxAmount(Number(e.target.value) || 0)} placeholder="0.00" />
                        </Field>
                        <Field label="The amount above">
                          <Select value={taxInclusive ? "incl" : "excl"} onValueChange={(v) => setTaxInclusive(v === "incl")}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="excl">is before tax</SelectItem>
                              <SelectItem value="incl">includes the tax</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="Can you claim the tax back?">
                          <Select value={recoverability} onValueChange={(v) => setRecoverability(v as Recoverability)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="FullyRecoverable">Yes, all of it</SelectItem>
                              <SelectItem value="PartiallyRecoverable">Part of it</SelectItem>
                              <SelectItem value="NonRecoverable">No (it becomes stock cost)</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                        {recoverability === "PartiallyRecoverable" && (
                          <Field label="% you can claim back">
                            <NumberInput min={0} max={100} step="0.01" value={recoveryPercent || ""} onChange={(e) => setRecoveryPercent(Number(e.target.value) || 0)} />
                          </Field>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </Section>

              {!fromExpense && (
                <Section n={2} title="Payment" hint="Owed to the supplier, or paid now" done={payDone} icon={<Wallet className="h-4 w-4" />}>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Payment">
                    {([["credit", "Not paid yet (owed to the supplier)"], ["now", "Paid now, all or part"]] as const).map(([v, l]) => (
                      <button key={v} type="button" role="radio" aria-checked={payMode === v}
                        onClick={() => { setPayMode(v); if (v === "now" && !paidNow) setPaidNow(Math.round((Number(amount || 0) + (withTax && !taxInclusive ? Number(taxAmount || 0) : 0)) * 100) / 100) }}
                        className={cn("rounded-md border px-3 py-1.5 text-sm", payMode === v ? "border-primary bg-primary/5 font-medium" : "text-muted-foreground hover:bg-muted/50")}>{l}</button>
                    ))}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    {payMode === "now" ? (
                      <>
                        <Field label="Amount paid now" required>
                          <NumberInput min={0} step="0.01" value={paidNow || ""} onChange={(e) => setPaidNow(Number(e.target.value) || 0)} placeholder="0.00" />
                        </Field>
                        <Field label="From account" required>
                          <Select value={cashAccountId} onValueChange={setCashAccountId}>
                            <SelectTrigger><SelectValue placeholder="Choose account" /></SelectTrigger>
                            <SelectContent>
                              {accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="Method">
                          <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                          </Select>
                        </Field>
                      </>
                    ) : (
                      <Field label="Due date">
                        <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                      </Field>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">What is not paid now is owed to the supplier and shows in Supplier Balances, where you pay it later.</p>
                </Section>
              )}

              <Section n={fromExpense ? 2 : 3} title="Which stock is it for?" hint="Pick a whole item, or its purchases, batches or pieces" done={stockDone}>
                {!product ? (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the item…" />
                    </div>
                    <div className="max-h-60 divide-y overflow-y-auto rounded-md border">
                      {products.length === 0 && <div className="p-4 text-center text-sm text-muted-foreground">No stock found.</div>}
                      {products.map((p) => (
                        <button key={p.productId} type="button" onClick={() => openProduct(p.productId)}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/60">
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{p.name}</span>
                            <span className="block text-xs text-muted-foreground">{p.tracking === "Serial" ? "Serialized" : p.tracking === "Batch" ? "Batch / lot" : "Quantity"}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">{qty(p.onHand)} {p.unit} on hand <ArrowRight className="h-3.5 w-3.5" /></span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
                      <div className="min-w-0 text-sm">
                        <div className="truncate font-medium">{product.product.name}</div>
                        <div className="text-xs text-muted-foreground">{qty(product.product.onHand)} {product.product.unit} on hand</div>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant={chosen.has(`Product:${product.product.productId}`) ? "default" : "outline"}
                          onClick={() => toggle({ type: "Product", productId: product.product.productId, ofProduct: product.product.productId, label: `${product.product.name} · all stock` })}>
                          {chosen.has(`Product:${product.product.productId}`) && <CheckCircle2 className="mr-1 h-3.5 w-3.5" />}All of it
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setProduct(null)}>Change item</Button>
                      </div>
                    </div>
                    <div className="flex gap-1 rounded-md border bg-background p-1 text-sm">
                      <TabBtn active={pickTab === "acquisitions"} onClick={() => setPickTab("acquisitions")} icon={<Layers className="h-3.5 w-3.5" />}>
                        Purchases ({product.acquisitions.length})
                      </TabBtn>
                      {product.product.tracking === "Batch" && (
                        <TabBtn active={pickTab === "batches"} onClick={() => setPickTab("batches")} icon={<Boxes className="h-3.5 w-3.5" />}>
                          Batches ({product.batches.length})
                        </TabBtn>
                      )}
                      {product.product.tracking === "Serial" && (
                        <TabBtn active={pickTab === "units"} onClick={() => setPickTab("units")} icon={<Hash className="h-3.5 w-3.5" />}>
                          Items ({product.units.length})
                        </TabBtn>
                      )}
                    </div>
                    {pickTab === "units" && (
                      <div className="relative">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input className="pl-8" value={unitSearch} onChange={(e) => setUnitSearch(e.target.value)} placeholder="Search serial / VIN / IMEI…" />
                      </div>
                    )}
                    <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                      {pickTab === "acquisitions" && product.acquisitions.length === 0 && <Empty>No purchases of this item.</Empty>}
                      {pickTab === "acquisitions" && product.acquisitions.map((a) => {
                        // a serial piece (a car) is the same target here and under Items, so both lists tick together
                        const t: CostTarget = { ...(a.unitId ? { type: "Unit" as const, unitId: a.unitId } : { type: "Layer" as const, layerId: a.layerId, ofBatch: a.batchId }),
                          ofProduct: product.product.productId,
                          label: `${product.product.name} · ${a.invoice ? `Purchase ${a.invoice}` : a.sourceType}${a.batch ? ` · Batch ${a.batch}` : ""}${a.identifier ? ` · ${a.identifier}` : ""}` }
                        return (
                          <PickRow key={a.layerId} covered={coveredBy(t)} on={chosen.has(targetKey(t))} onClick={() => toggle(t)}
                            title={`${a.invoice ? `Purchase ${a.invoice}` : sourceLabel(a.sourceType)}${a.supplier ? ` · ${a.supplier}` : ""}`}
                            sub={`${a.date ? new Date(a.date).toLocaleDateString() : ""}${a.batch ? ` · Batch ${a.batch}` : ""}${a.identifier ? ` · ${a.identifier}` : ""} · ${qty(a.quantity)} bought @ ${money(a.unitCost)}`}
                            right={`${qty(a.onHand)} left`} />
                        )
                      })}
                      {pickTab === "batches" && product.batches.length === 0 && <Empty>No batches of this item.</Empty>}
                      {pickTab === "batches" && product.batches.map((b) => {
                        const t: CostTarget = { type: "Batch", batchId: b.batchId, ofProduct: product.product.productId, label: `${product.product.name} · Batch ${b.lot}` }
                        return (
                          <PickRow key={b.batchId} covered={coveredBy(t)} on={chosen.has(targetKey(t))} onClick={() => toggle(t)}
                            title={`Batch ${b.lot}`} sub={b.expiry ? `Expires ${new Date(b.expiry).toLocaleDateString()}` : "No expiry"}
                            right={`${qty(b.onHand)} on hand`} />
                        )
                      })}
                      {pickTab === "units" && product.units.length === 0 && <Empty>No pieces found.</Empty>}
                      {pickTab === "units" && product.units.map((u) => {
                        const t: CostTarget = { type: "Unit", unitId: u.unitId, ofProduct: product.product.productId, label: `${product.product.name} · ${u.identifier}` }
                        return (
                          <PickRow key={u.unitId} covered={coveredBy(t)} on={chosen.has(targetKey(t))} onClick={() => toggle(t)}
                            title={u.identifier} sub={u.owned ? "In stock" : `Gone (${u.disposition})`}
                            right={u.cost != null ? money(u.cost) : ""} />
                        )
                      })}
                    </div>
                  </div>
                )}
              </Section>

              <Section n={fromExpense ? 3 : 4} title="How to share it" hint="How the cost is split across the stock you picked" done={stockDone && shareOk}>
                <Field label="Share the cost">
                  <Select value={method} onValueChange={(v) => setMethod(v as AllocationMethod)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{ALLOCATION_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                {methodInfo && <p className="text-xs text-muted-foreground">{methodInfo.hint}</p>}

                {targets.length === 0 ? (
                  <Empty>Nothing picked yet. Choose stock in the step above.</Empty>
                ) : (
                  <div className="overflow-hidden rounded-md border">
                    <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                      <span>Picked ({targets.length})</span>
                      {(needsWeight || needsVolume || needsAmount || needsPercent) && (
                        <span>{needsWeight ? "Weight" : needsVolume ? "Volume" : needsAmount ? "Amount" : "%"}</span>
                      )}
                    </div>
                    <div className="divide-y">
                      {targets.map((t, i) => (
                        <div key={targetKey(t)} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                          <span className="min-w-0 flex-1 truncate" title={t.label ?? targetKey(t)}>{t.label ?? targetKey(t)}</span>
                          {needsWeight && <NumberInput className="h-8 w-28" placeholder="Weight" value={t.weight ?? ""} onChange={(e) => patchTarget(i, { weight: Number(e.target.value) || null })} />}
                          {needsVolume && <NumberInput className="h-8 w-28" placeholder="Volume" value={t.volume ?? ""} onChange={(e) => patchTarget(i, { volume: Number(e.target.value) || null })} />}
                          {needsAmount && <NumberInput className="h-8 w-28" placeholder="Amount" value={t.manualAmount ?? ""} onChange={(e) => patchTarget(i, { manualAmount: e.target.value === "" ? null : Number(e.target.value) })} />}
                          {needsPercent && <NumberInput className="h-8 w-24" placeholder="%" value={t.manualPercent ?? ""} onChange={(e) => patchTarget(i, { manualPercent: e.target.value === "" ? null : Number(e.target.value) })} />}
                          <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Remove" onClick={() => setTargets((l) => l.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
                        </div>
                      ))}
                    </div>
                    {(needsAmount || needsPercent) && (
                      <div className={cn("border-t px-3 py-1.5 text-xs", shareOk ? "text-emerald-700" : "text-amber-700")}>
                        {needsAmount ? `${money(manualTotal)} of ${money(capital)} shared` : `${manualTotal.toFixed(2)}% of 100% shared`}
                      </div>
                    )}
                  </div>
                )}
              </Section>

              <Section n={fromExpense ? 4 : 5} title="Notes and documents" hint="Optional">
                <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything worth remembering about this cost" />
                <ExpenseReceiptsField value={receipts} onChange={setReceipts} label="Invoice, bill of lading, customs entry…" />
              </Section>
            </div>

            {/* ---------------- right: what will happen ---------------- */}
            <div className="lg:sticky lg:top-0 lg:self-start">
              <div className="overflow-hidden rounded-lg border bg-background shadow-sm">
                <div className="flex items-center justify-between border-b px-4 py-3">
                  <div className="font-semibold">What will happen</div>
                  {previewing && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                </div>
                <div className="space-y-4 p-4">
                  {!ready && (
                    <div className="space-y-3">
                      <p className="text-sm text-muted-foreground">Fill these in to see how the cost is shared:</p>
                      <ul className="space-y-2">
                        {steps.map((s) => (
                          <li key={s.label} className="flex items-start gap-2 text-sm">
                            {s.done
                              ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                              : <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 border-muted-foreground/30" />}
                            <span>
                              <span className={s.done ? "text-muted-foreground" : "font-medium"}>{s.label}</span>
                              {!s.done && s.hint && <span className="block text-xs text-muted-foreground">{s.hint}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {ready && previewError && (
                    <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{previewError}</span>
                    </div>
                  )}
                  {ready && !preview && !previewError && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Working it out…</div>
                  )}
                  {ready && preview && (
                    <>
                      {preview.totals.immediate > 0 && (
                        <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <div className="space-y-1">
                            <p className="font-medium">{money(preview.totals.immediate)} is on stock that was expensed when bought, so it is expensed now too.</p>
                            <p>
                              This is so even if the stock is still here. To keep the cost until the stock is sold, change the purchase&apos;s cost recognition to Deferred before you record this
                              (Inventory &amp; Purchases, Purchases tab). For future purchases, choose Deferred in Financial Settings.
                            </p>
                          </div>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <Tile label="Added to stock" value={money(preview.impact.inventoryIncrease)} tone="primary" hint="Waits until the stock is sold." />
                        <Tile label="Recognised now" value={money(preview.impact.recognizedNow)} tone={preview.impact.recognizedNow ? "amber" : "muted"}
                          hint={!(preview.totals.immediate > 0) ? "Share on stock already gone."
                            : preview.totals.lateRecognized > 0 ? "Stock already gone, or expensed when bought." : "This stock was expensed when bought."} />
                        {!fromExpense && <Tile label="Cash out now" value={money(preview.impact.cashOut)} tone="muted" />}
                        {!fromExpense && <Tile label="Owed to supplier" value={money(preview.impact.supplierBalance)} tone="muted" />}
                        {preview.impact.taxCredit > 0 && <Tile label="Tax to claim back" value={money(preview.impact.taxCredit)} tone="muted" hint="Not stock cost." />}
                        {fromExpense && <Tile label="Running costs fall by" value={money(preview.money.capital)} tone="muted" hint="On the cost date." />}
                      </div>
                      {preview.money.tax > 0 && (
                        <div className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                          Invoice {money(preview.money.total)} = {money(preview.money.net)} + tax {money(preview.money.tax)}.
                          Stock cost {money(preview.money.capital)}{preview.money.nonRecoverable > 0 ? ` (includes ${money(preview.money.nonRecoverable)} tax you cannot claim back)` : ""}.
                        </div>
                      )}
                      <div>
                        <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">How it is shared</div>
                        <div className="divide-y rounded-md border">
                          {preview.lines.map((l) => (
                            <div key={l.lineNumber} className="space-y-1 px-3 py-2 text-sm">
                              <div className="flex items-start justify-between gap-2">
                                <span className="min-w-0 font-medium leading-tight">{l.label}</span>
                                <span className="shrink-0 text-right font-semibold tabular-nums">
                                  {money(l.amount)}
                                  {l.sharePercent != null && <span className="block text-[11px] font-normal text-muted-foreground">{Number(l.sharePercent).toFixed(2)}%</span>}
                                </span>
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {qty(l.onHand)} left · {qty(l.gone)} gone {l.unit} · cost {money(l.costBefore)} → {money(l.costBefore + l.amount)}
                              </div>
                              <div className="flex gap-3 text-xs">
                                <span>To stock <b className="tabular-nums">{money(l.deferredNow)}</b></span>
                                <span className={l.recognizedNow ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}>Now <b className="tabular-nums">{money(l.recognizedNow)}</b>{l.immediate > 0 ? " (expensed when bought)" : ""}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                      {preview.impact.lockedUpTo && (
                        <p className="text-xs text-muted-foreground">Books are locked up to {new Date(preview.impact.lockedUpTo).toLocaleDateString()}; the cost must be dated after that.</p>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t bg-background px-6 py-3 sm:justify-between">
          <p className="self-center text-xs text-muted-foreground">
            {preview && !previewError
              ? <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> Ready to record</span>
              : missing ? `Still needed: ${missing}.` : "Nothing is posted until you record it."}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={!!saving}>Cancel</Button>
            <Button variant="outline" onClick={() => submit("draft")} disabled={!!saving || !ready}>
              {saving === "draft" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save draft
            </Button>
            <Button onClick={() => submit("post")} disabled={!!saving || !preview || !!previewError}>
              {saving === "post" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              Record cost
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function sourceLabel(t: string) {
  switch (t) {
    case "PurchaseIn": return "Purchase"
    case "OpeningStock": case "Opening": return "Opening stock"
    case "ProductionIn": return "Production"
    case "AdjustmentIn": return "Stock added"
    case "TransferIn": return "Transfer in"
    default: return t.replace(/([a-z])([A-Z])/g, "$1 $2")
  }
}

function Section({ n, title, hint, done, icon, children }: {
  n: number; title: string; hint?: string; done?: boolean; icon?: React.ReactNode; children: React.ReactNode
}) {
  return (
    <section className="rounded-lg border bg-background shadow-sm">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          done ? "bg-emerald-100 text-emerald-700" : "bg-primary/10 text-primary")}>
          {done ? <CheckCircle2 className="h-4 w-4" /> : n}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold">{icon}{title}</div>
          {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        </div>
      </div>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  )
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-medium">{label}{required && <span className="ml-0.5 text-rose-600">*</span>}</Label>
      {children}
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">{children}</div>
}

function TabBtn({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={cn("flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5", active ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
      {icon}{children}
    </button>
  )
}

function PickRow({ on: picked, covered, onClick, title, sub, right }: { on: boolean; covered?: string | null; onClick: () => void; title: string; sub?: string; right?: string }) {
  const on = picked || !!covered
  return (
    <button type="button" onClick={onClick} disabled={!!covered} aria-pressed={on} title={covered ? `${covered}. Take that off first to pick this alone.` : undefined}
      className={cn("flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors disabled:cursor-default disabled:opacity-80",
        on ? "border-primary bg-primary/5" : "bg-background hover:bg-muted/50")}>
      <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40")}>
        {on && <CheckCircle2 className="h-3 w-3" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
        {covered && <span className="block text-xs text-primary">{covered}</span>}
      </span>
      {right && <Badge variant="secondary" className="shrink-0 font-normal">{right}</Badge>}
    </button>
  )
}

function Tile({ label, value, tone, hint }: { label: string; value: string; tone: "primary" | "amber" | "muted"; hint?: string }) {
  return (
    <div className={cn("rounded-md border p-2.5",
      tone === "primary" && "border-primary/30 bg-primary/5",
      tone === "amber" && "border-amber-300 bg-amber-50 dark:bg-amber-950/30")}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-base font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{hint}</div>}
    </div>
  )
}
