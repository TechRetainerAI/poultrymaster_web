"use client"

// 694: what happened at one customer-order stop on a delivery run.
// Used by the Record Return "Customer orders" step and the run detail page.
// Recording an outcome posts no money: the order's sale (items, tax, project,
// cost of goods), its deposit and these payments are posted once, when the
// driver return is approved.

import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Badge } from "@/components/ui/badge"
import { fmtMoney } from "@/lib/currency"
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
  lines: OutcomeLine[]
}

const r2 = (n: number) => Math.round(n * 100) / 100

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
    items: row.lines.map(l => ({
      genericDeliveryAssignmentItemId: l.itemId,
      deliveredQuantity: l.delivered, refusedQuantity: l.refused, damagedQuantity: l.damaged,
    })),
  }
}

export function OrderOutcomeCard({ row, onChange, readOnly }: {
  row: OrderOutcomeRow
  onChange: (next: OrderOutcomeRow) => void
  readOnly?: boolean
}) {
  const value = outcomeValue(row)
  const depositUsed = Math.min(row.depositAvailable, value)
  const paid = row.cashPaid + row.moMoPaid + row.bankPaid
  const owing = Math.max(r2(value - depositUsed - paid), 0)
  const problem = outcomeProblems(row)
  const nothing = row.lines.every(l => l.delivered <= 0)
  const setLine = (id: number, patch: Partial<OutcomeLine>) =>
    onChange({ ...row, lines: row.lines.map(l => l.itemId === id ? { ...l, ...patch } : l) })

  return (
    <div className={`rounded-lg border p-3 space-y-3 ${problem && !readOnly ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-slate-900">{row.customerName}{row.orderReference ? <span className="font-normal text-slate-500"> · {row.orderReference}</span> : null}</div>
          {(row.address || row.phone) && <div className="text-xs text-slate-500">{[row.address, row.phone].filter(Boolean).join(" · ")}</div>}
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

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {([
          ["cashPaid", "Cash to the driver"],
          ["moMoPaid", "MoMo"],
          ["bankPaid", "Bank (paid to the company)"],
        ] as const).map(([k, label]) => (
          <label key={k} className="text-xs text-slate-600 space-y-1">
            <span>{label}</span>
            {readOnly ? <div className="tabular-nums text-sm text-slate-900">{fmtMoney(row[k])}</div> :
              <NumberInput min={0} step="0.01" value={row[k]} className="text-right"
                onChange={(e) => onChange({ ...row, [k]: Number(e.target.value) || 0 })} />}
          </label>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="text-xs text-slate-600 space-y-1">
          <span>Received by</span>
          <Input value={row.recipientName} disabled={readOnly} onChange={(e) => onChange({ ...row, recipientName: e.target.value })} />
        </label>
        <label className="text-xs text-slate-600 space-y-1">
          <span>Their phone</span>
          <Input value={row.recipientContact} disabled={readOnly} onChange={(e) => onChange({ ...row, recipientContact: e.target.value })} />
        </label>
        {(nothing || row.lines.some(l => l.delivered < l.assigned)) && (
          <label className="text-xs text-slate-600 space-y-1 sm:col-span-2">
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
