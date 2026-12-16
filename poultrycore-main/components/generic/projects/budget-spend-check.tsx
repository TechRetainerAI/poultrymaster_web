"use client"

// 666: while a purchase or expense is being recorded against a project, say
// what it does to that project's budget line. Warn only: the form saves anyway.

import { useEffect, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { checkProjectBudget, type BudgetCheck } from "@/lib/api/generic-projects"

export interface BudgetCheckInput {
  kind: "Purchase" | "Expense"
  expenseCategoryId?: number | null
  /** The expense being edited, so its saved amount is not counted twice. */
  excludeExpenseId?: number | null
}

export function BudgetSpendCheck({ projectId, amount, costClass, input }: {
  projectId: number; amount: number; costClass?: string | null; input: BudgetCheckInput
}) {
  const fmt = useFmt()
  const [c, setC] = useState<BudgetCheck | null>(null)
  const { kind, expenseCategoryId, excludeExpenseId } = input

  useEffect(() => {
    setC(null)
    if (!(amount > 0) || (kind === "Expense" && !expenseCategoryId)) return
    let live = true
    const t = setTimeout(() => {
      checkProjectBudget(projectId, { kind, amount, expenseCategoryId, costClass, excludeExpenseId })
        .then((r) => live && setC(r)).catch(() => live && setC(null))
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [projectId, amount, kind, expenseCategoryId, costClass, excludeExpenseId])

  if (!c || (c.level !== "near" && c.level !== "over") || c.planned == null) return null
  const over = c.level === "over"
  return (
    <div role="status" className={cn("mt-1 flex gap-2 rounded-md border px-2.5 py-2 text-xs",
      over ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-900")}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {over ? <>This takes <b>{c.label}</b> over budget: </> : <>This takes <b>{c.label}</b> to {c.percentAfter}% of its budget: </>}
        <b className="tabular-nums">{fmt(c.after)}</b> of {fmt(c.planned)}{over && c.percentAfter != null ? ` (${c.percentAfter}%)` : ""}.
        {!c.isApproved && " The budget is not approved yet."} You can still save it.
      </span>
    </div>
  )
}
