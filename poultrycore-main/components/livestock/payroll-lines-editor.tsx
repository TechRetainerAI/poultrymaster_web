"use client"

// The staff lines of a livestock payroll or pay template (597), poultry's
// payroll lines: basic, days x daily rate, commission, bonus, itemised
// deductions, loan / advance deduction and the part kept as employee credit.
// Net = gross - deductions - loan - kept. One card per person.

import { Plus, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useFmt } from "@/lib/currency"
import type { PayrollLineInput, Staff } from "@/lib/api/livestock"

export const PAY_METHODS = ["Cash", "MoMo", "Bank Transfer", "Cheque", "Other"]

export function blankPayLine(s: Staff): PayrollLineInput {
  return {
    staffId: s.staffId,
    basic: s.payType === "Monthly" ? s.payRate : 0,
    days: s.payType === "Daily" ? 0 : null,
    dailyRate: s.payType === "Daily" ? s.payRate : null,
    commission: 0, bonus: 0, deductionItems: [], loanRepayment: 0, keepCredit: 0, method: "Cash", notes: null,
  }
}

export const payLineGross = (l: PayrollLineInput) =>
  Math.round(((Number(l.basic) || 0) + (Number(l.days) || 0) * (Number(l.dailyRate) || 0) + (Number(l.commission) || 0) + (Number(l.bonus) || 0)) * 100) / 100
export const payLineDeductions = (l: PayrollLineInput) => l.deductionItems.reduce((t, d) => t + (Number(d.amount) || 0), 0)
export const payLineNet = (l: PayrollLineInput) => payLineGross(l) - payLineDeductions(l) - (Number(l.loanRepayment) || 0) - (Number(l.keepCredit) || 0)

function Num({ label, value, onChange, disabled }: { label: string; value: number | null; onChange: (v: number | null) => void; disabled?: boolean }) {
  return (
    <div className="min-w-0">
      <Label className="text-xs text-slate-500">{label}</Label>
      <Input type="number" min={0} step="0.01" className="h-9 bg-white" disabled={disabled}
        value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
    </div>
  )
}

export function PayrollLinesEditor({ lines, onChange, staff, owes }: {
  lines: PayrollLineInput[]
  onChange: (lines: PayrollLineInput[]) => void
  staff: Staff[]
  /** What each person owes on loans, by staffId. */
  owes?: Record<number, number>
}) {
  const fmt = useFmt()
  const set = (i: number, patch: Partial<PayrollLineInput>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const unused = staff.filter((s) => s.isActive && !lines.some((l) => l.staffId === s.staffId))
  const totals = lines.reduce((t, l) => ({ gross: t.gross + payLineGross(l), net: t.net + payLineNet(l) }), { gross: 0, net: 0 })

  return (
    <div className="space-y-3">
      {lines.map((l, i) => {
        const s = staff.find((x) => x.staffId === l.staffId)
        const owed = owes?.[l.staffId] ?? s?.owes ?? 0
        const net = payLineNet(l)
        return (
          <div key={l.staffId} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-slate-900 truncate">{s?.name ?? `Staff #${l.staffId}`}</p>
                <p className="text-xs text-slate-500">{s?.role ?? ""}{s ? ` · ${s.payType === "Daily" ? `${fmt(s.payRate)} a day` : `${fmt(s.payRate)} a month`}` : ""}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={net < 0 ? "text-sm font-semibold text-rose-600" : "text-sm font-semibold text-emerald-700"}>Net {fmt(net)}</span>
                <Button type="button" size="icon" variant="ghost" aria-label="Remove" onClick={() => onChange(lines.filter((_, j) => j !== i))}><X className="h-4 w-4 text-rose-600" /></Button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <Num label="Basic" value={l.basic} onChange={(v) => set(i, { basic: v ?? 0 })} />
              <Num label="Days worked" value={l.days} onChange={(v) => set(i, { days: v })} />
              <Num label="Daily wage" value={l.dailyRate} onChange={(v) => set(i, { dailyRate: v })} />
              <Num label="Commission" value={l.commission} onChange={(v) => set(i, { commission: v ?? 0 })} />
              <Num label="Bonus" value={l.bonus} onChange={(v) => set(i, { bonus: v ?? 0 })} />
            </div>
            <div className="space-y-1">
              {l.deductionItems.map((d, k) => (
                <div key={k} className="grid grid-cols-[1fr_8rem_2.25rem] gap-2">
                  <Input className="h-9 bg-white" placeholder="Deduction (e.g. uniform, breakage)" value={d.description}
                    onChange={(e) => set(i, { deductionItems: l.deductionItems.map((x, m) => (m === k ? { ...x, description: e.target.value } : x)) })} />
                  <Input className="h-9 bg-white" type="number" min={0} step="0.01" value={d.amount || ""}
                    onChange={(e) => set(i, { deductionItems: l.deductionItems.map((x, m) => (m === k ? { ...x, amount: Number(e.target.value) || 0 } : x)) })} />
                  <Button type="button" size="icon" variant="ghost" aria-label="Remove deduction" onClick={() => set(i, { deductionItems: l.deductionItems.filter((_, m) => m !== k) })}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <Button type="button" variant="ghost" size="sm" className="text-amber-800" onClick={() => set(i, { deductionItems: [...l.deductionItems, { description: "", amount: 0 }] })}>
                <Plus className="h-4 w-4 mr-1" /> Add deduction
              </Button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <Num label={`Loan / advance deduction${owed > 0 ? ` (owes ${fmt(owed)})` : ""}`} value={l.loanRepayment} disabled={owed <= 0 && !l.loanRepayment}
                  onChange={(v) => set(i, { loanRepayment: v ?? 0 })} />
                {l.loanRepayment > owed + 0.005 && <p className="text-xs text-rose-700">More than is owed.</p>}
              </div>
              <Num label="Keep as employee credit" value={l.keepCredit} onChange={(v) => set(i, { keepCredit: v ?? 0 })} />
              <div>
                <Label className="text-xs text-slate-500">Payment method</Label>
                <Select value={l.method ?? "Cash"} onValueChange={(v) => set(i, { method: v })}>
                  <SelectTrigger className="h-9 bg-white"><SelectValue /></SelectTrigger>
                  <SelectContent>{PAY_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs text-slate-500">Notes</Label>
                <Input className="h-9 bg-white" value={l.notes ?? ""} onChange={(e) => set(i, { notes: e.target.value || null })} />
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Gross {fmt(payLineGross(l))} − deductions {fmt(payLineDeductions(l))} − loan {fmt(Number(l.loanRepayment) || 0)} − kept {fmt(Number(l.keepCredit) || 0)}
            </p>
          </div>
        )
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select value="" onValueChange={(v) => { const s = staff.find((x) => String(x.staffId) === v); if (s) onChange([...lines, blankPayLine(s)]) }}>
          <SelectTrigger className="w-64 bg-white"><SelectValue placeholder={unused.length ? "Add a person…" : "Everyone is on it"} /></SelectTrigger>
          <SelectContent>{unused.map((s) => <SelectItem key={s.staffId} value={String(s.staffId)}>{s.name}</SelectItem>)}</SelectContent>
        </Select>
        {unused.length > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => onChange([...lines, ...unused.map(blankPayLine)])}>Add everyone</Button>
        )}
        <p className="text-sm text-slate-700">Gross <strong>{fmt(totals.gross)}</strong> · Net to pay <strong className="text-emerald-700">{fmt(totals.net)}</strong></p>
      </div>
    </div>
  )
}
