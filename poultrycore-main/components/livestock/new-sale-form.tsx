"use client"

// Record a sale: animals from a group, tagged animals one by one, eggs, milk,
// meat or any stock; what was received now, and the rest on credit to a
// customer. Animals under a medicine withdrawal period need a confirmed reason.
// The sale number (LS-0001, ...) is given by the database (473), never typed.
//
// Used in a dialog on /livestock-sales (like poultry's Add Sale) and on the
// /livestock-sales/new page that other pages link to.

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Plus, ShoppingBag, UserRound, Wallet, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { useToast } from "@/hooks/use-toast"
import { customerCreditTotal } from "@/lib/api/customer-credit"
import { getSaleApproval, listPendingSales } from "@/lib/api/sale"
import { getUserContext } from "@/lib/utils/user-context"
import {
  createSale, getSale, getSaleOptions, listCashAccounts, LivestockApiError, updatePendingSale,
  type CashAccount, type SaleInput, type SaleLineInput, type SaleLineType, type SaleOptions,
} from "@/lib/api/livestock"
import { CustomerSelect } from "@/components/livestock/customer-select"
import { AMBER_BUTTON, fmtDate, fmtMoney, fmtNum, todayIso } from "@/components/livestock/livestock-page"

type Row = { kind: SaleLineType; groupId: number | null; animalId: number | null; itemId: number | null; quantity: string; price: string; weight: string }
// Poultry's payment methods, word for word.
const PAYMENT_METHODS = ["Cash", "Credit Card", "Bank Transfer", "Check", "Mobile Money"]
const blank = (kind: SaleLineType): Row => ({ kind, groupId: null, animalId: null, itemId: null, quantity: kind === "Tagged" ? "1" : "", price: "", weight: "" })

/** Where the form starts: blank, a group or tagged animal, a reversed sale to
 *  copy (Correct sale), or a sale still waiting for approval. */
export type SaleFormStart = { groupId?: number | null; animalId?: number | null; copy?: number | null; pending?: number | null }
/** What was saved: a posted sale, or a request waiting for approval. */
export type SaleFormResult = { saleId?: number; waiting?: boolean }

export function LivestockSaleForm({ start = {}, onDone, onCancel, inDialog = false }: {
  start?: SaleFormStart
  onDone: (r: SaleFormResult) => void
  onCancel: () => void
  inDialog?: boolean
}) {
  const { toast } = useToast()
  const [opts, setOpts] = useState<SaleOptions | null>(null)
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [customerId, setCustomerId] = useState<number | null>(null)
  const [date, setDate] = useState(todayIso())
  const [notes, setNotes] = useState("")
  const [rows, setRows] = useState<Row[]>([blank("Tagged")])
  const [payment, setPayment] = useState<"full" | "part" | "none">("full")
  const [received, setReceived] = useState("")
  const [accountId, setAccountId] = useState<number | null>(null)
  const [dueDate, setDueDate] = useState("")
  const [saving, setSaving] = useState(false)
  const [withdrawal, setWithdrawal] = useState<string | null>(null)
  // 591/592: poultry's payment method and "Use customer credit".
  const [method, setMethod] = useState("Cash")
  const [creditAvailable, setCreditAvailable] = useState(0)
  const [useCredit, setUseCredit] = useState(false)
  const [creditAmount, setCreditAmount] = useState("")
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null)
  // 593: the caller's sales wait for approval; or this edits a waiting sale.
  const [mySalesWait, setMySalesWait] = useState(false)
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    setCreditAvailable(0); setUseCredit(false); setCreditAmount("")
    if (!customerId) return
    customerCreditTotal(customerId).then(setCreditAvailable).catch(() => setCreditAvailable(0))
  }, [customerId])

  useEffect(() => {
    getSaleOptions().then((o) => {
      setOpts(o)
      // No tagged animals to sell: an untouched first line becomes eggs, milk, stock.
      if (o.animals.length === 0) setRows((rs) => (rs.length === 1 && rs[0].kind === "Tagged" && !rs[0].animalId ? [blank("Product")] : rs))
    }).catch(() => setOpts({ groups: [], animals: [], products: [] }))
    listCashAccounts().then((a) => { setAccounts(a); setAccountId(a.find((x) => x.isDefault)?.accountId ?? a[0]?.accountId ?? null) }).catch(() => setAccounts([]))
    if (start.groupId) setRows([{ ...blank("Animals"), groupId: start.groupId }])
    if (start.animalId) setRows([{ ...blank("Tagged"), animalId: start.animalId }])
    const farm = getUserContext().farmId
    getSaleApproval(farm, "livestock").then((i) => setMySalesWait(!!i.mySalesWait)).catch(() => {})
    // 593: edit a sale still waiting for approval -- its request, as it was sent.
    if (start.pending) listPendingSales(farm, null, "livestock").then((rows) => {
      const row = rows.find((r) => r.pendingSaleId === start.pending)
      if (!row) return
      const b = row.payload ?? {}
      setPendingId(row.pendingSaleId)
      setCustomerId(b.customerId ?? null)
      if (b.date) setDate(String(b.date).slice(0, 10))
      setNotes(b.notes ?? "")
      if (b.dueDate) setDueDate(String(b.dueDate).slice(0, 10))
      if (b.paymentMethod) setMethod(b.paymentMethod)
      if (b.accountId) setAccountId(b.accountId)
      setRows((b.lines ?? []).map((l: any) => ({
        kind: l.lineType, groupId: l.groupId ?? null, animalId: l.animalId ?? null, itemId: l.itemId ?? null,
        quantity: l.lineType === "Tagged" ? "1" : String(l.quantity ?? ""), price: String(l.unitPrice ?? ""), weight: l.weightKg ? String(l.weightKg) : "",
      })))
      const total = (b.lines ?? []).reduce((t: number, l: any) => t + (l.lineType === "Tagged" ? 1 : Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0)
      const recv = Number(b.amountReceived) || 0
      setPayment(recv <= 0 ? "none" : recv >= total ? "full" : "part")
      if (recv > 0 && recv < total) setReceived(String(recv))
    }).catch(() => {})
    // Correct sale / Edit & repost: start from the reversed sale.
    if (start.copy) getSale(start.copy).then((s) => {
      setCopiedFrom(s.reference ?? `#${s.saleId}`)
      setCustomerId(s.customerId)
      setNotes(s.notes ?? "")
      setRows(s.lines.map((l) => ({
        kind: l.lineType, groupId: l.groupId, animalId: l.animalId, itemId: l.itemId,
        quantity: l.lineType === "Tagged" ? "1" : String(l.quantity), price: String(l.unitPrice), weight: l.weightKg ? String(l.weightKg) : "",
      })))
    }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the form starts once; the dialog remounts it per opening.
  }, [])

  const lineTotal = (r: Row) => (r.kind === "Tagged" ? 1 : Number(r.quantity) || 0) * (Number(r.price) || 0)
  const total = useMemo(() => rows.reduce((s, r) => s + lineTotal(r), 0), [rows])
  const creditUse = useCredit ? Math.min(Number(creditAmount) || 0, creditAvailable, total) : 0
  const due = Math.max(total - creditUse, 0)
  const creditCoversAll = creditUse > 0 && due <= 0.005
  const amount = creditCoversAll ? 0 : payment === "full" ? due : payment === "none" ? 0 : Number(received) || 0
  const noMoneyNow = creditCoversAll || payment === "none"
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const usedAnimals = new Set(rows.filter((r) => r.kind === "Tagged" && r.animalId).map((r) => r.animalId))

  const submit = async (override: string | null) => {
    const lines: SaleLineInput[] = rows.filter((r) => (r.kind === "Tagged" ? r.animalId : r.quantity)).map((r) =>
      r.kind === "Animals" ? { lineType: "Animals", groupId: r.groupId as number, quantity: Number(r.quantity), unitPrice: Number(r.price) || 0, weightKg: r.weight ? Number(r.weight) : null }
      : r.kind === "Tagged" ? { lineType: "Tagged", animalId: r.animalId as number, unitPrice: Number(r.price) || 0, weightKg: r.weight ? Number(r.weight) : null }
      : { lineType: "Product", itemId: r.itemId as number, quantity: Number(r.quantity), unitPrice: Number(r.price) || 0 })
    const input: SaleInput = { customerId, date, reference: null, dueDate: dueDate || null, notes: notes.trim() || null,
      overrideWithdrawal: override, lines, amountReceived: amount, accountId: amount > 0 ? accountId : null,
      paymentMethod: amount > 0 ? method : null, creditToUse: creditUse > 0 ? creditUse : null }
    setSaving(true)
    try {
      if (pendingId) {
        await updatePendingSale(pendingId, input)
        toast({ title: "Changes saved", description: "The sale is waiting for approval." })
        onDone({ waiting: true })
        return
      }
      const r = await createSale(input)
      if (r.pendingSaleId) {
        toast({ title: "Sent for approval", description: "It is posted when someone who can approve sales approves it." })
        onDone({ waiting: true })
        return
      }
      toast({ title: "Sale recorded" })
      onDone({ saleId: r.saleId })
    } catch (e: any) {
      if (e instanceof LivestockApiError && e.code === "WithdrawalPeriod") setWithdrawal(e.message)
      else toast({ title: "Not recorded", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  const rowsOk = rows.some((r) => lineTotal(r) >= 0 && (r.kind === "Tagged" ? r.animalId : r.quantity))
    && rows.every((r) => r.kind === "Tagged" ? (!r.animalId || r.price !== "") : (!r.quantity || ((r.kind === "Animals" ? r.groupId : r.itemId) && r.price !== "")))
  const needsCustomer = !customerId && amount < total
  const overpaid = payment === "part" && amount > due
  const canSave = rowsOk && date && (amount === 0 || accountId) && !needsCustomer && !overpaid

  return (
    <>
      <div className="space-y-4">
        {!inDialog && mySalesWait && !pendingId && (
          <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">Your sales need approval. This sale will wait until someone who can approve sales approves it; nothing is posted until then.</p>
        )}
        {copiedFrom && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            Filled in from reversed sale {copiedFrom}. Fix what was wrong, then record it. It gets a new sale number.
          </div>
        )}
        <section className="rounded-lg border border-amber-200 bg-amber-50/60 p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-amber-900"><UserRound className="h-4 w-4" />Who bought</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-2"><Label>Customer</Label><CustomerSelect value={customerId} onChange={setCustomerId} allowNone /></div>
            <div><Label htmlFor="sa-date">Date</Label><Input id="sa-date" className="bg-white" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div><Label>Sale no.</Label><div className="h-9 px-3 flex items-center rounded-md border border-dashed border-amber-300 bg-white text-sm text-amber-800">Given automatically (LS-0001…)</div></div>
          </div>
        </section>

        <section className="rounded-lg border border-amber-200 overflow-hidden bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-amber-200">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-900"><ShoppingBag className="h-4 w-4" />What was sold</h3>
            <div className="flex gap-2 flex-wrap">
              <Button variant="outline" size="sm" className="border-amber-300 text-amber-800 hover:bg-amber-50" onClick={() => setRows((rs) => [...rs, blank("Product")])}><Plus className="h-4 w-4 mr-1" />Eggs, milk, stock</Button>
              <Button variant="outline" size="sm" className="border-amber-300 text-amber-800 hover:bg-amber-50" onClick={() => setRows((rs) => [...rs, blank("Animals")])}><Plus className="h-4 w-4 mr-1" />Animals from a group</Button>
              {(opts?.animals.length ?? 0) > 0 && <Button variant="outline" size="sm" className="border-amber-300 text-amber-800 hover:bg-amber-50" onClick={() => setRows((rs) => [...rs, blank("Tagged")])}><Plus className="h-4 w-4 mr-1" />Tagged animal</Button>}
            </div>
          </div>
          <div className="hidden sm:grid grid-cols-[1fr_7rem_7rem_9rem_8rem_2.5rem] gap-2 px-4 py-2 bg-amber-600 text-xs font-semibold text-white">
            <div>Item</div><div>Quantity</div><div>Live weight</div><div>Price</div><div className="text-right">Amount</div><div />
          </div>
          <div className="divide-y divide-amber-100">
            {rows.map((r, i) => {
              const g = opts?.groups.find((x) => x.groupId === r.groupId)
              const pr = opts?.products.find((x) => x.itemId === r.itemId)
              const over = (r.kind === "Animals" && g && Number(r.quantity) > g.untagged) || (r.kind === "Product" && pr && Number(r.quantity) > pr.stock)
              return (
                <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_7rem_7rem_9rem_8rem_2.5rem] gap-2 items-start px-4 py-2 odd:bg-white even:bg-amber-50/40">
                  <div>
                    {r.kind === "Product" && (
                      <Select value={r.itemId ? String(r.itemId) : ""} onValueChange={(v) => setRow(i, { itemId: Number(v) })}>
                        <SelectTrigger><SelectValue placeholder="Eggs, milk or stock" /></SelectTrigger>
                        <SelectContent>{opts?.products.map((x) => <SelectItem key={x.itemId} value={String(x.itemId)}>{x.name} · {fmtNum(x.stock)} {x.unit}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {r.kind === "Animals" && (
                      <Select value={r.groupId ? String(r.groupId) : ""} onValueChange={(v) => setRow(i, { groupId: Number(v) })}>
                        <SelectTrigger><SelectValue placeholder="From group" /></SelectTrigger>
                        <SelectContent>{opts?.groups.filter((x) => x.untagged > 0).map((x) => <SelectItem key={x.groupId} value={String(x.groupId)}>{x.name} · {x.untagged} untagged</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {r.kind === "Tagged" && (
                      <Select value={r.animalId ? String(r.animalId) : ""} onValueChange={(v) => setRow(i, { animalId: Number(v) })}>
                        <SelectTrigger><SelectValue placeholder="Tag" /></SelectTrigger>
                        <SelectContent>{opts?.animals.filter((a) => a.animalId === r.animalId || !usedAnimals.has(a.animalId)).map((a) =>
                          <SelectItem key={a.animalId} value={String(a.animalId)}>{a.tagNumber} · {a.speciesName}{a.sex !== "Unknown" ? ` ${a.sex.toLowerCase()}` : ""} · {a.groupName}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {g?.meatWithdrawalUntil && g.meatWithdrawalUntil >= date && (
                      <p className="text-xs text-rose-700 mt-1 flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Withdrawal until {fmtDate(g.meatWithdrawalUntil)}</p>
                    )}
                    {over && <p className="text-xs text-rose-700 mt-1">More than there is.</p>}
                  </div>
                  <Input type="number" min={0} step={r.kind === "Product" ? "any" : 1} disabled={r.kind === "Tagged"} placeholder={r.kind === "Product" ? pr?.unit ?? "Qty" : "Head"}
                    value={r.quantity} onChange={(e) => setRow(i, { quantity: e.target.value })} aria-label="Quantity" />
                  {r.kind === "Product" ? <div /> : (
                    <Input type="number" min={0} step="0.1" placeholder="kg (optional)" value={r.weight} onChange={(e) => setRow(i, { weight: e.target.value })} aria-label="Live weight" />
                  )}
                  <Input type="number" min={0} step="0.01" placeholder={r.kind === "Product" ? `Price per ${pr?.unit ?? "unit"}` : "Price each"} value={r.price}
                    onChange={(e) => setRow(i, { price: e.target.value })} aria-label="Price" />
                  <div className="text-right text-sm pt-2 font-medium text-amber-900">{fmtMoney(lineTotal(r))}</div>
                  <Button variant="ghost" size="icon" aria-label="Remove line" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><X className="h-4 w-4 text-rose-600" /></Button>
                </div>
              )
            })}
          </div>
          <div className="flex justify-end px-4 py-3 border-t border-amber-200 bg-amber-50 text-base font-bold text-amber-900">Total {fmtMoney(total)}</div>
        </section>

        {/* Payment: poultry's section -- customer credit, then Paid now /
            Part payment / Pay later, then method and cash account. */}
        <div className="overflow-hidden rounded-xl border border-green-200">
          <div className="bg-green-600 px-4 py-2 text-sm font-semibold text-white">Payment</div>
          <div className="space-y-3 bg-green-50/40 p-4">
            {/* Only when this customer holds credit: money they already paid, kept for them. */}
            {creditAvailable > 0 && (
              <div className={cn("rounded-lg border px-3 py-2.5", useCredit ? "border-blue-300 bg-blue-50" : "border-slate-200 bg-white")}>
                <label className="flex cursor-pointer items-start gap-2.5">
                  <Checkbox checked={useCredit} className="mt-0.5"
                    onCheckedChange={(v) => { const on = v === true; setUseCredit(on); if (on) setCreditAmount(String(Math.round(Math.min(creditAvailable, total) * 100) / 100)) }} />
                  <span className="text-sm">
                    <span className="flex items-center gap-1.5 font-medium text-slate-900"><Wallet className="h-4 w-4 text-blue-600" /> Use customer credit</span>
                    <span className="block text-xs text-slate-600">
                      This customer has <b className="tabular-nums text-blue-700">{fmtMoney(creditAvailable)}</b> of credit. No new payment is recorded and no cash moves.
                    </span>
                  </span>
                </label>
                {useCredit && (
                  <div className="mt-2.5 flex flex-wrap items-end gap-4 pl-6">
                    <div className="space-y-1">
                      <Label htmlFor="sa-credit-amt" className="text-xs font-medium text-blue-800">Credit to use</Label>
                      <NumberInput id="sa-credit-amt" className="h-9 w-40 bg-white text-right tabular-nums" step="0.01" placeholder="0.00"
                        value={creditAmount} onChange={(e) => setCreditAmount(e.target.value)} />
                    </div>
                    <div className="text-sm text-blue-900">
                      {creditCoversAll ? <>Paid in full from credit.</> : <>Rest to pay: <b className="tabular-nums">{fmtMoney(due)}</b></>}
                      {(Number(creditAmount) || 0) > Math.min(creditAvailable, total) + 0.005 && (
                        <span className="ml-2 text-xs text-red-600">at most {fmtMoney(Math.min(creditAvailable, total))}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            {!creditCoversAll && (
              <div>
                <Label className="mb-2 block text-sm">{creditUse > 0 ? "The rest" : "Payment status"}</Label>
                <div className="grid grid-cols-3 gap-2 sm:max-w-lg">
                  {([
                    ["full", "Paid now", "border-green-600 bg-green-600 text-white", "hover:border-green-300"],
                    ["part", "Part payment", "border-blue-600 bg-blue-600 text-white", "hover:border-blue-300"],
                    ["none", "Pay later", "border-amber-500 bg-amber-500 text-white", "hover:border-amber-300"],
                  ] as const).map(([v, label, on, hover]) => (
                    <label key={v} className={cn("relative flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors",
                      payment === v ? on : `border-slate-200 bg-white text-slate-600 ${hover}`)}>
                      <input type="radio" name="ls-payment-status" className="sr-only" checked={payment === v} onChange={() => setPayment(v)} />
                      {label}
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  {payment === "part"
                    ? "Records what the customer paid now as a payment; the rest stays owed on Customer Balances."
                    : payment === "none"
                      ? creditUse > 0 ? `Records the ${fmtMoney(due)} left after the credit as owed — record payments later.` : "Records the full amount as owed — record payments later."
                      : creditUse > 0 ? `Records the ${fmtMoney(due)} left after the credit as paid and posts a cash-in.` : "Records the sale as fully paid and posts a cash-in."}
                </p>
                {payment === "part" && (
                  <div className="mt-3 flex flex-wrap items-end gap-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
                    <div className="space-y-1">
                      <Label htmlFor="sa-recv" className="text-xs font-medium text-blue-800">Amount paid now *</Label>
                      <NumberInput id="sa-recv" className="h-9 w-40 bg-white text-right tabular-nums" step="0.01" placeholder="0.00"
                        value={received} onChange={(e) => setReceived(e.target.value)} />
                    </div>
                    <div className="text-sm text-blue-900">
                      Still owed: <b className="tabular-nums">{fmtMoney(Math.max(0, due - (Number(received) || 0)))}</b>
                      {(Number(received) || 0) >= due && due > 0 && <span className="ml-2 text-xs text-red-600">covers the whole sale — choose Paid now</span>}
                    </div>
                  </div>
                )}
                {payment !== "full" && (
                  <div className="mt-3 max-w-xs space-y-1">
                    <Label htmlFor="sa-due" className="text-xs">To be paid by</Label>
                    <Input id="sa-due" className="h-9 bg-white" type="date" min={date} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                  </div>
                )}
                {needsCustomer && total > 0 && <p className="mt-2 text-xs text-rose-700">Choose the customer at the top: they will owe the rest.</p>}
              </div>
            )}
            {noMoneyNow ? (
              <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                No money is received now, so there is no payment method or cash account to choose.
                {payment === "none" && !creditCoversAll && " When the customer pays, record it from Customer Balances or Customer Payments."}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sa-method">Payment method *</Label>
                  <Select value={method} onValueChange={setMethod}>
                    <SelectTrigger id="sa-method" className="bg-white"><SelectValue placeholder="Select payment method" /></SelectTrigger>
                    <SelectContent>{[...new Set([...PAYMENT_METHODS, method])].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sa-account">Receive into cash account *</Label>
                  <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
                    <SelectTrigger id="sa-account" className="bg-white"><SelectValue placeholder={accounts.length ? "Select a cash account" : "Add a cash account first"} /></SelectTrigger>
                    <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} ({Number(a.balance ?? 0).toFixed(2)})</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <Label htmlFor="sa-notes">Notes</Label>
          <Input id="sa-notes" className="bg-white" placeholder="Optional" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className={inDialog
          ? "sticky bottom-0 z-10 -mx-4 flex flex-col-reverse gap-2 border-t bg-white px-4 py-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6"
          : "flex justify-end gap-2"}>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button className={AMBER_BUTTON} disabled={saving || !canSave} onClick={() => submit(null)}>{saving ? "Saving…" : `${pendingId ? "Save changes" : mySalesWait ? "Send for approval" : "Record sale"} · ${fmtMoney(total)}`}</Button>
        </div>
      </div>

      <PromptDialog
        open={!!withdrawal}
        onOpenChange={(o) => !o && setWithdrawal(null)}
        title="These animals are under a withdrawal period"
        description={<>{withdrawal} Sell anyway only if they are not going for meat (for breeding, for example). Say why; it is kept on the sale.</>}
        label="Why they can be sold"
        confirmLabel="Sell anyway"
        confirmVariant="destructive"
        onSubmit={async (reason) => { setWithdrawal(null); await submit(reason) }}
      />
    </>
  )
}

/** Poultry's Add Sale dialog, for livestock. A new form each time it opens. */
export function LivestockNewSaleDialog({ open, onOpenChange, start, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  start?: SaleFormStart
  onDone: (r: SaleFormResult) => void
}) {
  const [mySalesWait, setMySalesWait] = useState(false)
  useEffect(() => {
    if (!open) return
    getSaleApproval(getUserContext().farmId, "livestock").then((i) => setMySalesWait(!!i.mySalesWait)).catch(() => {})
  }, [open])
  const title = start?.pending ? `Waiting sale W${start.pending}` : start?.copy ? "Corrected sale" : "New sale"
  const description = start?.pending
    ? "Not posted yet. Change what is wrong and save: it stays waiting for approval until someone approves it."
    : start?.copy
    ? "Filled in from the reversed sale. Fix what was wrong and save: this becomes a new sale with a new number."
    : "Add a line for each thing sold: animals from a group, tagged animals, eggs, milk or stock. Several lines are saved as one sale."
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-6xl max-h-[92vh] overflow-y-auto gap-4 p-4 pb-0 sm:p-6 sm:pb-0">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-700 text-white"><ShoppingBag className="h-5 w-5" /></span>
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
          {!start?.pending && mySalesWait && (
            <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">Your sales need approval. This sale will wait until someone who can approve sales approves it; nothing is posted until then.</p>
          )}
        </DialogHeader>
        {open && <LivestockSaleForm inDialog start={start} onDone={(r) => { onOpenChange(false); onDone(r) }} onCancel={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}
