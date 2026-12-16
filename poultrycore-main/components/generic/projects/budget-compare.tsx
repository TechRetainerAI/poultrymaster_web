"use client"

// Compare two budget versions (663): totals, then one card per line that
// changed, listing the line items added, removed or changed.

import { useEffect, useState } from "react"
import { GitCompare, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useFmt } from "@/lib/currency"
import { fmtInstant } from "@/lib/utils/company-datetime"
import { cn } from "@/lib/utils"
import { BUDGET_CATEGORIES, getBudgetVersion, type BudgetItem, type BudgetVersionDetail } from "@/lib/api/generic-projects"
import { STATUS_LABEL, versionCostTotal, versionRevenue } from "./budget-shared"

const itemText = (i: BudgetItem, fmt: (n: number) => string) =>
  i.quantity != null && i.unitPrice != null
    ? `${i.quantity}${i.unit ? ` ${i.unit}` : ""} × ${fmt(i.unitPrice)} = ${fmt(i.amount)}`
    : fmt(i.amount)

export function BudgetCompareDialog({
  projectId, versions, onClose,
}: { projectId: number; versions: [number, number]; onClose: () => void }) {
  const fmt = useFmt()
  const [a, setA] = useState<BudgetVersionDetail | null>(null)
  const [b, setB] = useState<BudgetVersionDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [older, newer] = [Math.min(...versions), Math.max(...versions)]

  useEffect(() => {
    let live = true
    Promise.all([getBudgetVersion(projectId, older), getBudgetVersion(projectId, newer)])
      .then(([x, y]) => { if (live) { setA(x); setB(y) } })
      .catch((e) => live && setError(e?.message ?? "Could not load the versions."))
    return () => { live = false }
  }, [projectId, older, newer])

  const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : fmt(0))

  const body = () => {
    if (error) return <p className="text-sm text-rose-700">{error}</p>
    if (!a || !b) return <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-slate-400" />

    const tiles = [
      { label: "Total costs", from: versionCostTotal(a), to: versionCostTotal(b), costLike: true },
      { label: "Expected revenue", from: versionRevenue(a), to: versionRevenue(b), costLike: false },
      { label: "Expected profit", from: versionRevenue(a) - versionCostTotal(a), to: versionRevenue(b) - versionCostTotal(b), costLike: false },
    ]

    const unchanged: string[] = []
    const cards = BUDGET_CATEGORIES.flatMap((c) => {
      const la = a.lines.find((l) => l.category === c.value)
      const lb = b.lines.find((l) => l.category === c.value)
      const pa = Number(la?.planned ?? 0), pb = Number(lb?.planned ?? 0)
      const key = (i: BudgetItem) => i.description.trim().toLowerCase()
      const ia = new Map((la?.items ?? []).map((i) => [key(i), i]))
      const ib = new Map((lb?.items ?? []).map((i) => [key(i), i]))
      const changes: { kind: "Added" | "Removed" | "Changed"; text: string }[] = []
      for (const [k, i] of ib) {
        const old = ia.get(k)
        if (!old) changes.push({ kind: "Added", text: `${i.description}: ${itemText(i, fmt)}` })
        else if (itemText(old, fmt) !== itemText(i, fmt))
          changes.push({ kind: "Changed", text: `${i.description}: ${itemText(old, fmt)} → ${itemText(i, fmt)}` })
      }
      for (const [k, i] of ia) if (!ib.has(k)) changes.push({ kind: "Removed", text: `${i.description}: ${itemText(i, fmt)}` })
      if (pa === pb && !changes.length) { if (la || lb) unchanged.push(c.label); return [] }
      return [{ label: c.label, pa, pb, changes, revenue: c.value === "Revenue" }]
    })

    return (
      <div className="min-w-0 space-y-4">
        <div className="grid gap-2 sm:grid-cols-3">
          {tiles.map((t) => {
            const d = t.to - t.from
            return (
              <div key={t.label} className="rounded-lg border bg-slate-50 p-3">
                <div className="text-xs text-slate-500">{t.label}</div>
                <div className="text-lg font-semibold tabular-nums">{fmt(t.to)}</div>
                <div className={cn("text-xs tabular-nums",
                  d === 0 ? "text-slate-500" : (d > 0) === t.costLike ? "text-rose-700" : "text-emerald-700")}>
                  {d === 0 ? "No change" : `${signed(d)} from ${fmt(t.from)}`}
                </div>
              </div>
            )
          })}
        </div>

        <div className="rounded-lg border p-3 text-sm">
          <div className="font-medium">Version {newer} · {STATUS_LABEL[b.status]}</div>
          <div className="text-slate-600">
            Prepared by {b.createdBy ?? "—"}{b.createdAt ? `, ${fmtInstant(b.createdAt)}` : ""}
            {b.approvedBy ? ` · approved by ${b.approvedBy}${b.approvedAt ? `, ${fmtInstant(b.approvedAt)}` : ""}` : ""}
          </div>
          {b.reason && <div className="mt-1"><span className="text-slate-500">Reason: </span>{b.reason}</div>}
          {a.spreadBy !== b.spreadBy && (
            <div className="mt-1 text-slate-600">Spread changed from {a.spreadBy === "None" ? "not spread" : `by ${a.spreadBy.toLowerCase()}`} to {b.spreadBy === "None" ? "not spread" : `by ${b.spreadBy.toLowerCase()}`}.</div>
          )}
        </div>

        {cards.length === 0 && <p className="text-sm text-slate-600">The amounts and line items are the same in both versions.</p>}
        {cards.map((c) => {
          const d = c.pb - c.pa
          return (
            <div key={c.label} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{c.label}</span>
                <span className="text-sm tabular-nums">
                  {fmt(c.pa)} → <b>{fmt(c.pb)}</b>{" "}
                  {d !== 0 && <span className={(d > 0) !== c.revenue ? "text-rose-700" : "text-emerald-700"}>({signed(d)})</span>}
                </span>
              </div>
              {c.changes.length > 0 && (
                <ul className="mt-2 space-y-1 text-sm">
                  {c.changes.map((x, i) => (
                    <li key={i} className="flex gap-2">
                      <span className={cn("w-16 shrink-0 text-xs font-medium",
                        x.kind === "Added" ? "text-emerald-700" : x.kind === "Removed" ? "text-rose-700" : "text-blue-700")}>{x.kind}</span>
                      <span className="min-w-0">{x.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
        {unchanged.length > 0 && <p className="text-xs text-slate-500">No change: {unchanged.join(", ")}.</p>}
      </div>
    )
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={GitCompare} color="slate">Version {older} compared with version {newer}</FormDialogTitle>
          <DialogDescription>What changed between the two budgets.</DialogDescription>
        </DialogHeader>
        {body()}
        <FormDialogFooter onCancel={onClose} cancelLabel="Close" />
      </DialogContent>
    </Dialog>
  )
}
