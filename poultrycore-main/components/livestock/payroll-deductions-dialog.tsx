"use client"

// What one payroll line's Deductions figure is made of -- poultry's
// PayrollDeductionsDialog for livestock: the itemised other deductions, the
// advance / loan repayment and the pay kept as employee credit. Editable while
// the run is a Draft; read-only after.

import { useEffect, useState } from "react"
import { HandCoins, Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import type { PayDeductionItem, PayrollLine } from "@/lib/api/livestock"

export type LivestockDeductionsChange = { deductionItems: PayDeductionItem[]; loanRepayment: number; keepCredit: number }

export function LivestockPayrollDeductionsDialog({ line, editable, fmt, onClose, onSave }: {
  line: PayrollLine | null
  editable: boolean
  fmt: (n: number) => string
  onClose: () => void
  onSave: (lineId: number, change: LivestockDeductionsChange) => Promise<void>
}) {
  const [items, setItems] = useState<PayDeductionItem[]>([])
  const [loan, setLoan] = useState(0)
  const [keep, setKeep] = useState(0)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!line) return
    setItems(line.deductionItems.map((d) => ({ ...d })))
    setLoan(Number(line.loanRepayment) || 0)
    setKeep(Number(line.keepCredit) || 0)
  }, [line])

  const other = items.reduce((t, d) => t + (Number(d.amount) || 0), 0)
  const total = other + loan + keep
  const setItem = (i: number, patch: Partial<PayDeductionItem>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  return (
    <Dialog open={!!line} onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><HandCoins className="h-5 w-5 text-indigo-600" /> Deductions · {line?.staffName}</DialogTitle>
          <DialogDescription>Gross {fmt(line?.gross ?? 0)} · deductions {fmt(total)} · paid now {fmt((line?.gross ?? 0) - total)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FormSection title="Other deductions" color="amber" columns={1}>
            {items.length === 0 && <p className="text-sm text-slate-500">None.</p>}
            {items.map((d, i) => (
              <div key={i} className="flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <Input disabled={!editable} placeholder="What for (uniform, damage…)" value={d.description}
                    onChange={(e) => setItem(i, { description: e.target.value })} />
                </div>
                <NumberInput className="w-32 text-right" step="0.01" disabled={!editable} value={d.amount}
                  onChange={(e) => setItem(i, { amount: Number(e.target.value) || 0 })} />
                {editable && <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
              </div>
            ))}
            {editable && (
              <Button size="sm" variant="outline" className="w-fit" onClick={() => setItems((xs) => [...xs, { description: "", amount: 0 }])}>
                <Plus className="h-4 w-4 mr-1" /> Add deduction
              </Button>
            )}
          </FormSection>
          <FormSection title="Advances and credit" color="indigo">
            <FormField label="Advance / loan repayment">
              <NumberInput step="0.01" disabled={!editable} value={loan} onChange={(e) => setLoan(Number(e.target.value) || 0)} />
              {(line?.owesOnLoans ?? 0) > 0 && <p className="mt-1 text-[11px] text-slate-500">Owes {fmt(line!.owesOnLoans)} on advances.</p>}
            </FormField>
            <FormField label="Keep as employee credit">
              <NumberInput step="0.01" disabled={!editable} value={keep} onChange={(e) => setKeep(Number(e.target.value) || 0)} />
            </FormField>
          </FormSection>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end sm:gap-3">
            <Button variant="ghost" onClick={onClose} disabled={saving}>{editable ? "Cancel" : "Close"}</Button>
            {editable && (
              <Button className="bg-amber-700 text-white hover:bg-amber-800" disabled={saving || items.some((d) => (Number(d.amount) || 0) > 0 && !d.description.trim())}
                onClick={async () => {
                  if (!line) return
                  setSaving(true)
                  try {
                    await onSave(line.lineId, {
                      deductionItems: items.filter((d) => (Number(d.amount) || 0) > 0).map((d) => ({ description: d.description.trim(), amount: Number(d.amount) })),
                      loanRepayment: loan, keepCredit: keep,
                    })
                    onClose()
                  } finally { setSaving(false) }
                }}>
                {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save deductions
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
