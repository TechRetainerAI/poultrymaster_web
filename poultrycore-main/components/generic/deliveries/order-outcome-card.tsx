"use client"

// 694: what happened at one customer-order stop on a delivery run.
// Used by the Record Return "Customer orders" step and the run detail page.
// Recording an outcome posts no money: the order's sale (items, tax, project,
// cost of goods), its deposit and these payments are posted once, when the
// driver return is approved.

import { useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { NumberInput } from "@/components/ui/number-input"
import { Badge } from "@/components/ui/badge"
import { fmtMoney } from "@/lib/currency"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import {
  getDeliveryAssignments, getDeliveryAssignmentItems,
  type DeliveryAssignment,
} from "@/lib/api/generic-customer-orders"
import type { OrderOutcomeInput } from "@/lib/api/generic-vehicle-loadings"

export type OutcomeLine = {
  itemId: number
  name: string
  projectName: string | null
  salesUnit: string | null
  unitFactor: number
  assigned: number
  delivered: number
  refused: number
  damaged: number
  /** what the customer pays for everything sent (after line discount, with tax) */
  assignedGross: number
}

export type OrderOutcomeRow = {
  assignmentId: number
  orderId: number
  customerName: string
  orderReference: string | null
  address: string | null
  phone: string | null
  status: string
  recorded: boolean
  posted: boolean
  generatedSaleId: number | null
  depositAvailable: number
  failureReason: string
  recipientName: string
  recipientContact: string
  driverNotes: string
  cashPaid: number
  moMoPaid: number
  bankPaid: number
  /** 699: account each payment goes into; null = the default for the method */
  cashAccountId: number | null
  moMoAccountId: number | null
  bankAccountId: number | null
  lines: OutcomeLine[]
}

const r2 = (n: number) => Math.round(n * 100) / 100

type PayKey = "cashPaid" | "moMoPaid" | "bankPaid"
type PayMethod = "None" | PayKey | "Split"
const PAY_OPTIONS: { value: PayMethod; label: string }[] = [
  { value: "None", label: "Not paid yet — they owe it" },
  { value: "cashPaid", label: "Cash to the driver" },
  { value: "moMoPaid", label: "MoMo" },
  { value: "bankPaid", label: "Bank (paid to the company)" },
  { value: "Split", label: "More than one way (split)" },
]
const PAY_KEYS: PayKey[] = ["cashPaid", "moMoPaid", "bankPaid"]

// One colour per customer card so neighbouring stops are easy to tell apart.
const CARD_TONES = [
  { edge: "border-l-sky-500",     head: "bg-sky-50 border-sky-100",         dot: "bg-sky-500" },
  { edge: "border-l-violet-500",  head: "bg-violet-50 border-violet-100",   dot: "bg-violet-500" },
  { edge: "border-l-emerald-500", head: "bg-emerald-50 border-emerald-100", dot: "bg-emerald-500" },
  { edge: "border-l-orange-500",  head: "bg-orange-50 border-orange-100",   dot: "bg-orange-500" },
  { edge: "border-l-pink-500",    head: "bg-pink-50 border-pink-100",       dot: "bg-pink-500" },
  { edge: "border-l-teal-500",    head: "bg-teal-50 border-teal-100",       dot: "bg-teal-500" },
]

const ACCOUNT_KEY: Record<PayKey, "cashAccountId" | "moMoAccountId" | "bankAccountId"> = {
  cashPaid: "cashAccountId", moMoPaid: "moMoAccountId", bankPaid: "bankAccountId",
}

// The company's active accounts, fetched once per company for every card.
const accountCache = new Map<string, Promise<GenericCashAccount[]>>()
function activeAccounts(): Promise<GenericCashAccount[]> {
  const key = (typeof window !== "undefined" && localStorage.getItem("farmId")) || ""
  if (!accountCache.has(key)) {
    accountCache.set(key, getCashAccounts().then(a => a.filter(x => x.isActive)).catch(() => { accountCache.delete(key); return [] }))
  }
  return accountCache.get(key)!
}

/** Same pick as fngenericdelivery_cashaccount: the account approval uses when none is chosen. */
function defaultAccountFor(accounts: GenericCashAccount[], key: PayKey): GenericCashAccount | undefined {
  const rank = (a: GenericCashAccount) => {
    const t = a.accountType
    if (key === "cashPaid") return ["MainCashBox", "CashBox", "Till"].includes(t) ? 0 : t === "PettyCash" ? 1 : 2
    if (key === "moMoPaid") return ["MoMoWallet", "MobileMoney"].includes(t) ? 0 : 2
    return ["BankAccount", "Bank"].includes(t) ? 0 : 2
  }
  return [...accounts].sort((a, b) => rank(a) - rank(b) || a.genericCashAccountId - b.genericCashAccountId)[0]
}

/** The method a saved outcome was paid by, read from its amounts. */
function methodOf(row: OrderOutcomeRow): PayMethod {
  const used = PAY_KEYS.filter(k => row[k] > 0)
  return used.length === 0 ? "None" : used.length === 1 ? used[0] : "Split"
}

/** Customer-order stops of a run (cancelled ones left out). */
export async function loadOrderOutcomes(farmId: string, loadingId: number): Promise<OrderOutcomeRow[]> {
  const list: DeliveryAssignment[] = await getDeliveryAssignments(farmId, loadingId)
  const open = list.filter(a => a.assignmentStatus !== "Cancelled")
  return Promise.all(open.map(async a => {
    const items = await getDeliveryAssignmentItems(farmId, a.genericDeliveryAssignmentId)
    const recorded = !!a.outcomeRecordedAt
    return {
      assignmentId: a.genericDeliveryAssignmentId,
      orderId: a.genericCustomerOrderId,
      customerName: a.customerName ?? "—",
      orderReference: a.orderReference ?? null,
      address: a.deliveryAddress ?? null,
      phone: a.contactPhone ?? null,
      status: a.assignmentStatus,
      recorded,
      posted: !!a.postedAt,
      generatedSaleId: a.generatedSaleId ?? null,
      depositAvailable: a.depositAvailable ?? 0,
      failureReason: a.failureReason ?? "",
      recipientName: a.recipientName ?? "",
      recipientContact: a.recipientContact ?? "",
      driverNotes: a.driverNotes ?? "",
      cashPaid: a.cashPaid ?? 0,
      moMoPaid: a.moMoPaid ?? 0,
      bankPaid: a.bankPaid ?? 0,
      cashAccountId: a.cashAccountId ?? null,
      moMoAccountId: a.moMoAccountId ?? null,
      bankAccountId: a.bankAccountId ?? null,
      lines: items.map(i => ({
        itemId: i.genericDeliveryAssignmentItemId,
        name: i.productName ?? `Product #${i.genericProductId}`,
        projectName: i.projectName ?? null,
        salesUnit: i.salesUnit ?? null,
        unitFactor: i.unitFactor ?? 1,
        assigned: i.assignedQuantity,
        // not recorded yet: assume everything was delivered (the operator corrects it)
        delivered: recorded ? i.deliveredQuantity : i.assignedQuantity,
        refused: recorded ? (i.refusedQuantity ?? 0) : 0,
        damaged: recorded ? i.damagedQuantity : 0,
        assignedGross: i.assignedGross ?? i.assignedQuantity * i.unitPrice,
      })),
    }
  }))
}

/** Value of what was delivered (what the order's sale will be). */
export function outcomeValue(row: OrderOutcomeRow): number {
  return r2(row.lines.reduce((s, l) => s + (l.assigned > 0 ? l.assignedGross * l.delivered / l.assigned : 0), 0))
}

export function outcomeProblems(row: OrderOutcomeRow): string | null {
  for (const l of row.lines) {
    if (l.delivered < 0 || l.damaged < 0 || l.refused < 0) return `${l.name}: quantities cannot be negative.`
    if (l.delivered + l.damaged > l.assigned + 0.0005) return `${l.name}: delivered + damaged is more than the ${l.assigned} sent.`
    if (l.refused > l.assigned - l.delivered - l.damaged + 0.0005) return `${l.name}: refused is more than what came back.`
  }
  const paid = row.cashPaid + row.moMoPaid + row.bankPaid
  if (paid > outcomeValue(row) + 0.004) return `${row.customerName} cannot pay more than what was delivered.`
  if (row.lines.every(l => l.delivered <= 0) && !row.failureReason.trim()) return `${row.customerName}: nothing delivered — say why.`
  return null
}

export function toOutcomeInput(row: OrderOutcomeRow, deliveryDate?: string | null): OrderOutcomeInput {
  return {
    genericDeliveryAssignmentId: row.assignmentId,
    failureReason: row.failureReason.trim() || null,
    recipientName: row.recipientName.trim() || null,
    recipientContact: row.recipientContact.trim() || null,
    driverNotes: row.driverNotes.trim() || null,
    deliveryDate: deliveryDate ?? null,
    cashPaid: row.cashPaid, moMoPaid: row.moMoPaid, bankPaid: row.bankPaid,
    // an account only counts for a method that was paid
    cashAccountId: row.cashPaid > 0 ? row.cashAccountId : null,
    moMoAccountId: row.moMoPaid > 0 ? row.moMoAccountId : null,
    bankAccountId: row.bankPaid > 0 ? row.bankAccountId : null,
    items: row.lines.map(l => ({
      genericDeliveryAssignmentItemId: l.itemId,
      deliveredQuantity: l.delivered, refusedQuantity: l.refused, damagedQuantity: l.damaged,
    })),
  }
}

export function OrderOutcomeCard({ row, onChange, readOnly, index = 0 }: {
  row: OrderOutcomeRow
  onChange: (next: OrderOutcomeRow) => void
  readOnly?: boolean
  /** position on the run: picks the card colour and the stop number */
  index?: number
}) {
  const tone = CARD_TONES[index % CARD_TONES.length]
  const value = outcomeValue(row)
  const depositUsed = Math.min(row.depositAvailable, value)
  const paid = row.cashPaid + row.moMoPaid + row.bankPaid
  const owing = Math.max(r2(value - depositUsed - paid), 0)
  const problem = outcomeProblems(row)
  const nothing = row.lines.every(l => l.delivered <= 0)
  const [method, setMethod] = useState<PayMethod>(() => methodOf(row))
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  useEffect(() => {
    let live = true
    activeAccounts().then(a => { if (live) setAccounts(a) })
    return () => { live = false }
  }, [])
  const accountName = (key: PayKey) => {
    const id = row[ACCOUNT_KEY[key]]
    return (id ? accounts.find(a => a.genericCashAccountId === id) : defaultAccountFor(accounts, key))?.accountName ?? null
  }
  // "Into account" picker for one payment method; "auto" = the default for that method.
  const accountPicker = (key: PayKey) => {
    const def = defaultAccountFor(accounts, key)
    const id = row[ACCOUNT_KEY[key]]
    return (
      <label className="text-xs text-slate-600 space-y-1 w-full sm:w-60">
        <span>Into account</span>
        <Select value={id ? String(id) : "auto"}
          onValueChange={(v) => onChange({ ...row, [ACCOUNT_KEY[key]]: v === "auto" ? null : Number(v) })}>
          <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{def ? `Default — ${def.accountName}` : "Default account for the method"}</SelectItem>
            {accounts.map(a => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
    )
  }
  const due = Math.max(r2(value - depositUsed), 0)
  // Switching method moves what was entered (or, from nothing, the full amount due) to it.
  const pickMethod = (m: PayMethod) => {
    setMethod(m)
    if (m === "Split") return
    const zero = { cashPaid: 0, moMoPaid: 0, bankPaid: 0 }
    onChange(m === "None" ? { ...row, ...zero } : { ...row, ...zero, [m]: paid > 0 ? paid : due })
  }
  const setLine = (id: number, patch: Partial<OutcomeLine>) =>
    onChange({ ...row, lines: row.lines.map(l => l.itemId === id ? { ...l, ...patch } : l) })

  return (
    <div className={`rounded-lg border border-l-[6px] ${tone.edge} p-3 space-y-3 shadow-sm ${problem && !readOnly ? "border-amber-300 bg-amber-50/60" : "border-slate-200 bg-white"}`}>
      <div className={`-mx-3 -mt-3 px-3 py-2 rounded-tr-lg border-b ${tone.head} flex flex-wrap items-start justify-between gap-2`}>
        <div className="min-w-0 flex items-start gap-2">
          <span className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${tone.dot}`}>{index + 1}</span>
          <div className="min-w-0">
          <div className="font-semibold text-slate-900">{row.customerName}{row.orderReference ? <span className="font-normal text-slate-500"> · {row.orderReference}</span> : null}</div>
          {(row.address || row.phone) && <div className="text-xs text-slate-500">{[row.address, row.phone].filter(Boolean).join(" · ")}</div>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {row.posted ? <Badge className="bg-green-100 text-green-700">Reconciled{row.generatedSaleId ? ` · sale #${row.generatedSaleId}` : ""}</Badge>
            : row.recorded ? <Badge className="bg-blue-100 text-blue-700">Outcome recorded</Badge>
            : <Badge className="bg-slate-100 text-slate-700">Not recorded yet</Badge>}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-slate-500">
              <th className="text-left font-medium py-1">Product</th>
              <th className="text-right font-medium">Sent</th>
              <th className="text-right font-medium">Delivered</th>
              <th className="text-right font-medium">Damaged</th>
              <th className="text-right font-medium">Refused</th>
              <th className="text-right font-medium">Back to stock</th>
            </tr>
          </thead>
          <tbody>
            {row.lines.map(l => (
              <tr key={l.itemId} className="border-t border-slate-100">
                <td className="py-1 pr-2">
                  <div className="truncate">{l.name}</div>
                  {l.projectName && <div className="text-[11px] text-slate-500">{l.projectName}</div>}
                </td>
                <td className="text-right tabular-nums">{l.assigned}{l.salesUnit ? ` ${l.salesUnit}` : ""}</td>
                <td className="text-right">
                  {readOnly ? <span className="tabular-nums">{l.delivered}</span> :
                    <NumberInput min={0} max={l.assigned} value={l.delivered} className="w-20 h-8 ml-auto text-right"
                      onChange={(e) => setLine(l.itemId, { delivered: Number(e.target.value) || 0 })} />}
                </td>
                <td className="text-right">
                  {readOnly ? <span className="tabular-nums">{l.damaged}</span> :
                    <NumberInput min={0} max={l.assigned} value={l.damaged} className="w-20 h-8 ml-auto text-right"
                      onChange={(e) => setLine(l.itemId, { damaged: Number(e.target.value) || 0 })} />}
                </td>
                <td className="text-right">
                  {readOnly ? <span className="tabular-nums">{l.refused}</span> :
                    <NumberInput min={0} max={l.assigned} value={l.refused} className="w-20 h-8 ml-auto text-right"
                      onChange={(e) => setLine(l.itemId, { refused: Number(e.target.value) || 0 })} />}
                </td>
                <td className="text-right tabular-nums">{Math.max(l.assigned - l.delivered - l.damaged, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {readOnly ? (
        <div className="text-xs text-slate-600">
          Payment: <span className="text-sm text-slate-900">
            {method === "None" ? "Not paid yet — they owe it"
              : PAY_KEYS.filter(k => row[k] > 0).map(k => {
                  const acc = accountName(k)
                  return `${PAY_OPTIONS.find(o => o.value === k)!.label} ${fmtMoney(row[k])}${acc ? ` → ${acc}` : ""}`
                }).join(" · ")}
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3 items-end">
          <label className="text-xs text-slate-600 space-y-1 w-full sm:w-72">
            <span>How did they pay?</span>
            <Select value={method} onValueChange={(v) => pickMethod(v as PayMethod)}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PAY_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          {method !== "None" && method !== "Split" && (
            <label className="text-xs text-slate-600 space-y-1 w-full sm:w-44">
              <span>Amount paid{due > 0 ? ` (due ${fmtMoney(due)})` : ""}</span>
              <NumberInput min={0} step="0.01" value={row[method]} className="text-right"
                onChange={(e) => onChange({ ...row, [method]: Number(e.target.value) || 0 })} />
            </label>
          )}
          {method !== "None" && method !== "Split" && accountPicker(method)}
          {method === "None" && due > 0 && (
            <div className="text-xs text-amber-800 pb-2">
              {fmtMoney(due)} is recorded as a credit sale. It's added to what {row.customerName} owes, and you collect it later under Customer Payments.
            </div>
          )}
          {method === "Split" && (
            <div className="w-full space-y-2">
              {PAY_KEYS.map(k => (
                <div key={k} className="flex flex-wrap gap-3 items-end">
                  <label className="text-xs text-slate-600 space-y-1 w-full sm:w-44">
                    <span>{PAY_OPTIONS.find(o => o.value === k)!.label}</span>
                    <NumberInput min={0} step="0.01" value={row[k]} className="text-right"
                      onChange={(e) => onChange({ ...row, [k]: Number(e.target.value) || 0 })} />
                  </label>
                  {row[k] > 0 && accountPicker(k)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <label className="text-xs text-slate-600 space-y-1 w-full sm:w-64">
          <span>Received by</span>
          <Input value={row.recipientName} disabled={readOnly} onChange={(e) => onChange({ ...row, recipientName: e.target.value })} />
        </label>
        <label className="text-xs text-slate-600 space-y-1 w-full sm:w-48">
          <span>Their phone</span>
          <Input value={row.recipientContact} disabled={readOnly} onChange={(e) => onChange({ ...row, recipientContact: e.target.value })} />
        </label>
        {(nothing || row.lines.some(l => l.delivered < l.assigned)) && (
          <label className="text-xs text-slate-600 space-y-1 w-full max-w-xl">
            <span>{nothing ? "Why was nothing delivered? (required)" : "Why was part of it not delivered?"}</span>
            <Input value={row.failureReason} disabled={readOnly} placeholder="Customer not available, refused, wrong address…"
              onChange={(e) => onChange({ ...row, failureReason: e.target.value })} />
          </label>
        )}
      </div>

      <div className="rounded-md bg-slate-50 px-3 py-2 text-xs grid grid-cols-2 md:grid-cols-4 gap-2">
        <div><div className="text-slate-500">Delivered value</div><div className="font-semibold tabular-nums">{fmtMoney(value)}</div></div>
        <div><div className="text-slate-500">Deposit applied</div><div className="font-semibold tabular-nums">{fmtMoney(depositUsed)}</div></div>
        <div><div className="text-slate-500">Paid now</div><div className="font-semibold tabular-nums">{fmtMoney(paid)}</div></div>
        <div><div className="text-slate-500">Left on their account</div><div className={`font-semibold tabular-nums ${owing > 0 ? "text-amber-700" : ""}`}>{fmtMoney(owing)}</div></div>
      </div>
      {problem && !readOnly && <div className="text-xs text-amber-800">{problem}</div>}
    </div>
  )
}
