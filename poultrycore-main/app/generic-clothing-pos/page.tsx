"use client"

// Clothing -> Clothing till (migration 528).
// A point of sale for clothes and shoes. It sells through the normal Generic sale (createSale +
// approveSale), like the Pharmacy till, so the sale shows on Sales, Cash, Daily closing,
// customer credit and the P&L like any other. What it adds for a clothing shop:
//   - pick a style, then its size and colour (each its own stock), or scan a barcode;
//   - never sells more than is in stock of that size and colour;
//   - haggling: change a line's price, or type one bundle price for the whole sale; the till
//     will not go below an item's lowest price, or below cost unless the shop allows it;
//   - cash, mobile money, bank, card, or credit to a customer's account.

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AlertTriangle, Loader2, Minus, Plus, Printer, Search, ShoppingCart, Trash2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { ClothingShell } from "@/components/generic/clothing/clothing-shell"
import {
  approveSale, createSale, getCashAccounts, getCustomers,
  type GenericCashAccount, type GenericCustomer, type GenericSaleItem,
} from "@/lib/api/generic"
import { getClothingItems, getClothingSettings, type ClothingItem, type ClothingSettings } from "@/lib/api/generic-clothing"
import { DEPARTMENTS, GRADES, labelOf, priceFloor, priceProblem } from "@/lib/generic/clothing"

import { companyToday } from "@/lib/regional/business-time"
import { useAuthStore } from "@/lib/store/auth-store"
import { printHtml } from "@/lib/generic/car-print"
import { tillReceiptHtml } from "@/lib/generic/till-print"
import { SaleTrackingPicker, type SalePick } from "@/components/generic/tracking/sale-tracking-picker"
import { tillPickProblem, useTrackingMethods } from "@/components/generic/tracking/use-tracking-methods"
const PAY_METHODS = ["Cash", "MoMo", "Bank", "Card", "Credit"]

type Line = { key: number; item: ClothingItem; qty: number; price: number; tracking?: SalePick[] | null }
type Group = { key: string; name: string; items: ClothingItem[] }

type Receipt = {
  saleId: number; receiptNumber: string; date: string; customer: string; paymentMethod: string
  lines: { name: string; qty: number; price: number; total: number }[]
  subtotal: number; discount: number; total: number; received: number; change: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

export default function ClothingPosPage() {
  const { toast } = useToast()
  const fmt = useFmt()
  const searchRef = useRef<HTMLInputElement>(null)
  const nextKey = useRef(1)

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<ClothingItem[]>([])
  const [settings, setSettings] = useState<ClothingSettings>({ stockMode: "Both", allowBelowCost: false, slowDays: 60, saved: false })
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])

  const [search, setSearch] = useState("")
  const [dep, setDep] = useState("all")
  const [lines, setLines] = useState<Line[]>([])
  // 715: batch / serial picks for tracked items
  const trackingOf = useTrackingMethods()
  const [bundle, setBundle] = useState("")
  const [customerId, setCustomerId] = useState("walk-in")
  const [walkInName, setWalkInName] = useState("")
  const [payMethod, setPayMethod] = useState("Cash")
  const [cashAccountId, setCashAccountId] = useState("")
  const [received, setReceived] = useState("")
  const [completing, setCompleting] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)

  const sellable = (all: ClothingItem[]) => all.filter((i) => i.isActive && i.canSell && !i.isBale)
  const loadItems = () => getClothingItems().then((all) => setItems(sellable(all)))

  useEffect(() => {
    ;(async () => {
      try {
        const [it, st, cs, ca] = await Promise.all([
          getClothingItems(), getClothingSettings(), getCustomers().catch(() => [] as GenericCustomer[]), getCashAccounts(),
        ])
        setItems(sellable(it)); setSettings(st); setCustomers(cs); setCashAccounts(ca)
        const first = ca.find((a) => a.isActive)
        if (first) setCashAccountId(String(first.genericCashAccountId))
      } catch (e: any) {
        toast({ title: "Could not load the till", description: e?.message, variant: "destructive" })
      } finally { setLoading(false) }
    })()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Items grouped by style (an item with no style is its own group). */
  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const match = (i: ClothingItem) => (dep === "all" || i.department === dep) && (!q ||
      [i.productName, i.styleName, i.barcode, i.sku, i.size, i.colour, i.subtype].some((v) => (v ?? "").toLowerCase().includes(q)))
    const map = new Map<string, Group>()
    for (const i of items.filter(match)) {
      const key = i.genericClothingStyleId ? `s${i.genericClothingStyleId}` : `p${i.genericProductId}`
      const g = map.get(key) ?? { key, name: i.styleName ?? i.productName, items: [] }
      g.items.push(i)
      map.set(key, g)
    }
    return [...map.values()].slice(0, 40)
  }, [items, search, dep])

  const inCart = useMemo(() => {
    const m = new Map<number, number>()
    for (const l of lines) m.set(l.item.genericProductId, (m.get(l.item.genericProductId) ?? 0) + l.qty)
    return m
  }, [lines])
  const overStock = useMemo(() => {
    const out = new Set<number>()
    for (const [pid, qty] of inCart) {
      const it = items.find((x) => x.genericProductId === pid)
      if (it && it.trackInventory && qty > it.currentStock + 1e-9) out.add(pid)
    }
    return out
  }, [inCart, items])

  const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.price, 0))
  const bundleNum = bundle.trim() === "" ? null : Number(bundle)
  const discount = bundleNum != null && bundleNum >= 0 && bundleNum < subtotal ? round2(subtotal - bundleNum) : 0
  const total = round2(subtotal - discount)
  const floorTotal = round2(lines.reduce((s, l) => s + l.qty * (priceFloor(l.item, settings.allowBelowCost) ?? 0), 0))
  const lineProblems = lines.map((l) => priceProblem(l.price, l.item, settings.allowBelowCost)).filter(Boolean) as string[]
  const bundleProblem = discount > 0 && total + 1e-9 < floorTotal
    ? `The bundle price is below the lowest the till can accept for these items (${fmt(floorTotal)}).` : null
  const receivedNum = Number(received) || 0
  const change = payMethod === "Cash" ? round2(receivedNum - total) : 0

  const add = (it: ClothingItem) => {
    if (it.trackInventory && (inCart.get(it.genericProductId) ?? 0) + 1 > it.currentStock + 1e-9) {
      toast({ title: "Not enough stock", description: `${it.productName}: ${it.currentStock} in stock.`, variant: "destructive" })
      return
    }
    setLines((ls) => {
      const same = ls.find((l) => l.item.genericProductId === it.genericProductId)
      if (same) return ls.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l))
      return [...ls, { key: nextKey.current++, item: it, qty: 1, price: it.sellingPrice }]
    })
    setSearch("")
    searchRef.current?.focus()
  }
  /** Enter in the search box: an exact barcode / code adds that item straight away. */
  const onEnter = () => {
    const q = search.trim().toLowerCase()
    if (!q) return
    const exact = items.find((i) => (i.barcode ?? "").toLowerCase() === q || (i.sku ?? "").toLowerCase() === q)
    if (exact) return add(exact)
    if (groups.length === 1 && groups[0].items.length === 1) add(groups[0].items[0])
  }

  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const clear = () => { setLines([]); setBundle(""); setReceived(""); setCustomerId("walk-in"); setWalkInName("") }

  const complete = async () => {
    if (lines.length === 0) { toast({ title: "Nothing to sell yet", variant: "destructive" }); return }
    if (lines.some((l) => !(l.qty > 0))) { toast({ title: "Every line needs a quantity", variant: "destructive" }); return }
    if (overStock.size > 0) { toast({ title: "Not enough stock", description: "Lower the quantities shown in red.", variant: "destructive" }); return }
    if (lineProblems.length) { toast({ title: "Price too low", description: lineProblems[0], variant: "destructive" }); return }
    if (bundleProblem) { toast({ title: "Bundle price too low", description: bundleProblem, variant: "destructive" }); return }
    if (bundleNum != null && (Number.isNaN(bundleNum) || bundleNum < 0)) { toast({ title: "Check the bundle price", variant: "destructive" }); return }
    const credit = payMethod === "Credit"
    if (credit && customerId === "walk-in") { toast({ title: "Choose the customer", description: "A credit sale must be on a customer's account.", variant: "destructive" }); return }
    if (!credit && !cashAccountId) { toast({ title: "Choose where the money goes", description: "Pick a cash account.", variant: "destructive" }); return }
    if (payMethod === "Cash" && received && receivedNum < total) { toast({ title: "Amount received is less than the total", variant: "destructive" }); return }
    const unpicked = lines.find((l) => tillPickProblem(trackingOf[l.item.genericProductId], l.qty, l.tracking))
    if (unpicked) {
      toast({ title: "Check the batches / items", description: `${unpicked.item.productName}: ${tillPickProblem(trackingOf[unpicked.item.genericProductId], unpicked.qty, unpicked.tracking)}.`, variant: "destructive" }); return
    }

    setCompleting(true)
    const now = new Date()
    const stamp = `${companyToday(now).replace(/-/g, "")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`
    const receiptNumber = `CL-${stamp}`
    const cust = customerId !== "walk-in" ? customers.find((c) => String(c.genericCustomerId) === customerId) : undefined
    try {
      const saleItems: GenericSaleItem[] = lines.map((l) => ({
        itemType: "Product",
        genericProductId: l.item.genericProductId,
        genericServiceId: null,
        description: l.item.productName,
        quantity: l.qty,
        unitPrice: l.price,
        discountAmount: 0,
        saleUnit: l.item.baseUnit,
        unitFactor: 1,
        notes: null,
        tracking: trackingOf[l.item.genericProductId] && trackingOf[l.item.genericProductId] !== "Quantity" && (l.tracking?.length ?? 0) > 0 ? l.tracking : null,
      }))
      const sale = await createSale({
        saleDate: companyToday(now),
        genericCustomerId: cust ? cust.genericCustomerId : null,
        salesType: cust ? "CustomerSale" : "WalkInSale",
        salesChannel: "Clothing till",
        headerDiscountAmount: discount,
        taxAmount: 0,
        amountPaid: credit ? 0 : total,
        paymentMethod: payMethod,
        genericCashAccountId: credit ? null : Number(cashAccountId),
        receiptNumber,
        notes: [!cust && walkInName.trim() ? `Walk-in: ${walkInName.trim()}` : null, discount > 0 ? `Bundle price ${bundleNum}` : null].filter(Boolean).join(" · ") || null,
        items: saleItems,
      })
      if (!sale) throw new Error("The sale was not created.")
      await approveSale(sale.genericSaleId)

      setReceipt({
        saleId: sale.genericSaleId, receiptNumber, date: now.toLocaleString(),
        customer: cust?.customerName ?? (walkInName.trim() || "Walk-in"), paymentMethod: payMethod,
        lines: lines.map((l) => ({ name: l.item.productName, qty: l.qty, price: l.price, total: round2(l.qty * l.price) })),
        subtotal, discount, total,
        received: payMethod === "Cash" ? (receivedNum || total) : credit ? 0 : total,
        change: payMethod === "Cash" && receivedNum > total ? change : 0,
      })
      toast({ title: `Sale ${receiptNumber} completed` })
      clear()
      loadItems().catch(() => {})
    } catch (e: any) {
      toast({ title: "Could not complete the sale", description: e?.message, variant: "destructive" })
    } finally { setCompleting(false) }
  }

  return (
    <ClothingShell title="Clothing till / counter" subtitle="Pick the style, then the size and colour, or scan the barcode" wide>
      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
          <Card className="py-0">
            <CardContent className="space-y-3 p-3">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                  <Input ref={searchRef} autoFocus className="pl-8" placeholder="Search style, size, colour, barcode…" value={search}
                    onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") onEnter() }} />
                </div>
                <Select value={dep} onValueChange={setDep}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    {DEPARTMENTS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {items.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Nothing to sell yet. Add styles in <Link className="text-indigo-700 underline" href="/generic-clothing-styles">Styles &amp; sizes</Link>,
                  items in <Link className="text-indigo-700 underline" href="/generic-products">Products &amp; Services</Link>, or open a bale.
                </p>
              ) : (
                <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-1">
                  {groups.map((g) => {
                    const prices = g.items.map((i) => i.sellingPrice)
                    const lo = Math.min(...prices), hi = Math.max(...prices)
                    const first = g.items[0]
                    return (
                      <div key={g.key} className="rounded-md border bg-white p-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-medium leading-tight">{g.name}</div>
                          <div className="text-xs font-semibold whitespace-nowrap">{lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`}</div>
                        </div>
                        {first.isClothing && (
                          <div className="text-[11px] text-slate-500">
                            {[first.subtype, first.grade && first.grade !== "New" ? labelOf(GRADES, first.grade) : null].filter(Boolean).join(" · ")}
                          </div>
                        )}
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {g.items.map((i) => {
                            const out = i.trackInventory && i.currentStock - (inCart.get(i.genericProductId) ?? 0) <= 0
                            const label = [i.size, i.colour].filter(Boolean).join(" · ") || (g.items.length === 1 ? "Add" : i.productName)
                            return (
                              <button key={i.genericProductId} onClick={() => add(i)} disabled={out}
                                title={`${i.productName} · ${fmt(i.sellingPrice)}${i.barcode ? ` · ${i.barcode}` : ""}`}
                                className={`rounded-md border px-2 py-1 text-xs transition ${out ? "cursor-not-allowed border-rose-200 text-rose-400 line-through" : "hover:border-indigo-400 hover:bg-indigo-50"}`}>
                                {label} <span className="text-slate-400">({i.trackInventory ? i.currentStock : "∞"})</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><ShoppingCart className="h-4 w-4" /> Sale</CardTitle></CardHeader>
              <CardContent className="space-y-2 p-3 pt-0">
                {lines.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-500">Tap a size to add it.</p>
                ) : lines.map((l) => {
                  const over = overStock.has(l.item.genericProductId)
                  const low = priceProblem(l.price, l.item, settings.allowBelowCost)
                  return (
                    <div key={l.key} className={`rounded-md border p-2 ${over || low ? "border-rose-300 bg-rose-50" : ""}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-medium leading-tight">{l.item.productName}</div>
                          {trackingOf[l.item.genericProductId] && trackingOf[l.item.genericProductId] !== "Quantity" && (
                            <SaleTrackingPicker method={trackingOf[l.item.genericProductId]} productId={l.item.genericProductId} productName={l.item.productName}
                              unit={l.item.baseUnit ?? ""} required={l.qty} value={l.tracking}
                              onChange={(rows) => setLine(l.key, { tracking: rows })} />
                          )}
                          {over && <div className="flex items-center gap-1 text-xs text-rose-600"><AlertTriangle className="h-3 w-3" /> Only {l.item.currentStock} in stock</div>}
                          {low && <div className="flex items-center gap-1 text-xs text-rose-600"><AlertTriangle className="h-3 w-3" /> {low}</div>}
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} title="Remove">
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                      <div className="mt-1 grid grid-cols-[auto_1fr_auto] items-center gap-2">
                        <div className="flex items-center">
                          <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => setLine(l.key, { qty: Math.max(1, l.qty - 1) })}><Minus className="h-3 w-3" /></Button>
                          <NumberInput className="h-8 w-14 text-center" min="0" step="1" value={l.qty} onChange={(e) => setLine(l.key, { qty: Number(e.target.value) || 0 })} />
                          <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => setLine(l.key, { qty: l.qty + 1 })}><Plus className="h-3 w-3" /></Button>
                        </div>
                        <NumberInput className="h-8 text-right" min="0" step="0.01" value={l.price} onChange={(e) => setLine(l.key, { price: Number(e.target.value) || 0 })} title="Price each (agreed price)" />
                        <div className="w-20 text-right font-medium">{fmt(l.qty * l.price)}</div>
                      </div>
                    </div>
                  )
                })}
                {lines.length > 0 && (
                  <div className="grid grid-cols-2 items-end gap-2 border-t pt-2">
                    <div>
                      <Label className="text-xs">Bundle price for everything (optional)</Label>
                      <NumberInput min="0" step="0.01" value={bundle} placeholder={String(subtotal)} onChange={(e) => setBundle(e.target.value)} />
                    </div>
                    <div className="text-right text-sm">
                      {discount > 0 && <div className="text-slate-500">Items {fmt(subtotal)} · less {fmt(discount)}</div>}
                      {bundleProblem && <div className="text-xs text-rose-600">{bundleProblem}</div>}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between border-t pt-2 text-lg font-semibold">
                  <span>Total</span><span>{fmt(total)}</span>
                </div>
              </CardContent>
            </Card>

            <Card className="py-0">
              <CardContent className="grid gap-3 p-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs">Customer</Label>
                  <Select value={customerId} onValueChange={setCustomerId}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="walk-in">Walk-in</SelectItem>
                      {customers.filter((c) => c.isActive !== false).map((c) => <SelectItem key={c.genericCustomerId} value={String(c.genericCustomerId)}>{c.customerName}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {customerId === "walk-in" ? (
                  <div><Label className="text-xs">Name (optional)</Label><Input value={walkInName} maxLength={100} onChange={(e) => setWalkInName(e.target.value)} /></div>
                ) : <div />}
                <div>
                  <Label className="text-xs">Payment</Label>
                  <Select value={payMethod} onValueChange={setPayMethod}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{PAY_METHODS.map((p) => <SelectItem key={p} value={p}>{p === "Credit" ? "Credit (pay later)" : p === "MoMo" ? "Mobile money" : p}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {payMethod !== "Credit" && (
                  <div>
                    <Label className="text-xs">Into</Label>
                    <Select value={cashAccountId} onValueChange={setCashAccountId}>
                      <SelectTrigger><SelectValue placeholder="Cash account" /></SelectTrigger>
                      <SelectContent>{cashAccounts.filter((a) => a.isActive).map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                )}
                {payMethod === "Cash" && (
                  <>
                    <div><Label className="text-xs">Amount received</Label><NumberInput min="0" step="0.01" value={received} placeholder={String(total)} onChange={(e) => setReceived(e.target.value)} /></div>
                    <div className="flex flex-col justify-end text-sm">
                      <span className="text-slate-500">Change</span>
                      <span className={`text-lg font-semibold ${change < 0 ? "text-rose-600" : ""}`}>{received ? fmt(Math.max(0, change)) : "—"}</span>
                    </div>
                  </>
                )}
                <div className="flex gap-2 sm:col-span-2">
                  <Button variant="outline" onClick={clear} disabled={completing || lines.length === 0}>Clear</Button>
                  <Button className="flex-1 bg-indigo-600 hover:bg-indigo-700" onClick={complete} disabled={completing || lines.length === 0}>
                    {completing && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Complete sale · {fmt(total)}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      <Dialog open={!!receipt} onOpenChange={(o) => { if (!o) setReceipt(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Receipt {receipt?.receiptNumber}</DialogTitle></DialogHeader>
          {receipt && (
            <div className="space-y-2 text-sm">
              <div className="text-slate-500">{receipt.date} · {receipt.customer}</div>
              {receipt.lines.map((l, i) => (
                <div key={i} className="flex justify-between gap-2"><span>{l.qty} × {l.name}</span><span>{fmt(l.total)}</span></div>
              ))}
              {receipt.discount > 0 && <div className="flex justify-between text-slate-500"><span>Bundle discount</span><span>−{fmt(receipt.discount)}</span></div>}
              <div className="flex justify-between border-t pt-2 font-semibold"><span>Total</span><span>{fmt(receipt.total)}</span></div>
              <div className="flex justify-between"><span>{receipt.paymentMethod === "Credit" ? "On account" : `Paid (${receipt.paymentMethod})`}</span><span>{fmt(receipt.received)}</span></div>
              {receipt.change > 0 && <div className="flex justify-between"><span>Change</span><span>{fmt(receipt.change)}</span></div>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => receipt && printHtml(tillReceiptHtml({ ...receipt, discountLabel: "Bundle discount" }, useAuthStore.getState().activeFarmName || "Clothing & shoes", fmt, { accent: "clothing", tagline: "Clothing & shoes", footer: "Thank you for shopping with us. Please keep your receipt." }), { allowSizes: true })}><Printer className="h-4 w-4 mr-1" /> Print</Button>
            <Button onClick={() => setReceipt(null)}>Next sale</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ClothingShell>
  )
}
