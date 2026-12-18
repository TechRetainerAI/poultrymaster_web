"use client"

// Budget phase 3 (666): the forecast at completion with its early warnings,
// the cash runway, and costs that fall outside the budget lines. The rules are
// in lib/generic-projects/budget-intelligence.ts.

import { useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2, Loader2, OctagonAlert, TrendingUp, Wallet } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { setExpenseCategoryBudget, type ProjectBudgetOverview } from "@/lib/api/generic-projects"
import { budgetWarnings, cashRunway, forecastAtCompletion } from "@/lib/generic-projects/budget-intelligence"
import { monthLabel } from "./budget-shared"

const today = () => new Date().toISOString().slice(0, 10)

export function ForecastCard({ o }: { o: ProjectBudgetOverview }) {
  const fmt = useFmt()
  const f = useMemo(() => forecastAtCompletion(o, today()), [o])
  const warnings = useMemo(() => budgetWarnings(o, f, today(), fmt), [o, f, fmt])

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="h-4 w-4 text-slate-500" />Forecast and warnings</CardTitle>
        <CardDescription>Based on committed spending. Warnings never block anything.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {f.kind === "forecast" ? (
          <div className={cn("rounded-lg border p-3", f.overBy > 0.005 ? "border-rose-200 bg-rose-50" : "border-emerald-200 bg-emerald-50")}>
            <div className="text-sm">
              At this rate the project will finish at <b className="tabular-nums">{fmt(f.atCompletion)}</b>,{" "}
              {f.overBy > 0.005
                ? <b className="text-rose-700">{fmt(f.overBy)} over budget</b>
                : f.overBy < -0.005
                  ? <b className="text-emerald-700">{fmt(-f.overBy)} under budget</b>
                  : <b>on budget</b>}
              <span className="text-slate-600"> (budget {fmt(f.budget)}, spent {fmt(f.spent)}).</span>
            </div>
            <div className="mt-1 text-xs text-slate-600">How: {f.explanation}</div>
          </div>
        ) : (
          <div className="rounded-lg border bg-slate-50 p-3 text-sm text-slate-600">{f.reason}</div>
        )}

        {warnings.length === 0 ? (
          <div className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />No warnings.</div>
        ) : (
          <ul className="space-y-2">
            {warnings.map((w) => {
              const Icon = w.level === "serious" ? OctagonAlert : AlertTriangle
              return (
                <li key={w.key} className={cn("flex gap-2 rounded-lg border p-2.5 text-sm",
                  w.level === "serious" ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50")}>
                  <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", w.level === "serious" ? "text-rose-700" : "text-amber-700")} />
                  <div className="min-w-0">
                    <div className="font-medium">
                      <span className="sr-only">{w.level === "serious" ? "Serious: " : "Warning: "}</span>{w.title}
                    </div>
                    <div className="text-slate-700">{w.detail}</div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export function CashRunwayCard({ o }: { o: ProjectBudgetOverview }) {
  const fmt = useFmt()
  const r = useMemo(() => cashRunway(o, today()), [o])
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Wallet className="h-4 w-4 text-slate-500" />Cash runway</CardTitle>
        <CardDescription>
          The project&apos;s cash today ({o.cash ? fmt(o.cash.balance) : "—"}, including owner and partner money put in), plus billing
          due on milestones, less the budget still to be paid as spread over time.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {r.kind === "none" ? (
          <p className="text-sm text-slate-600">{r.reason}</p>
        ) : (
          <>
            <div className={cn("rounded-lg border p-3 text-sm", r.shortfall > 0 ? "border-rose-200 bg-rose-50" : "border-emerald-200 bg-emerald-50")}>
              {r.shortfall > 0
                ? <>You&apos;ll need <b className="text-rose-700">{fmt(r.shortfall)} more</b> by <b>{monthLabel(r.shortfallMonth!)}</b>, from billing earlier, funding or a loan.</>
                : <>The money covers the plan. The project is expected to end with <b className="tabular-nums">{fmt(r.endBalance)}</b>.</>}
            </div>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Month</TableHead><TableHead className="text-right">Money in (billing)</TableHead>
                  <TableHead className="text-right">Money out (budget)</TableHead><TableHead className="text-right">Cash at month end</TableHead>
                </TableRow></TableHeader>
                <TableBody>{r.months.map((m) => (
                  <TableRow key={m.month}>
                    <TableCell>{monthLabel(m.month)}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.in ? fmt(m.in) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.out ? fmt(m.out) : "—"}</TableCell>
                    <TableCell className={cn("text-right font-medium tabular-nums", m.balance < 0 && "text-rose-700")}>{fmt(m.balance)}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            </div>
            <p className="text-xs text-slate-500">
              Money in counts milestones with a billing amount that are not completed yet (overdue ones count this month). Add billing
              amounts on the Milestones tab to make this more accurate.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}

const LINE_CHOICES = [
  { value: "Materials", label: "Materials" }, { value: "Labor", label: "Labour" }, { value: "Transport", label: "Transport" },
  { value: "OtherDirect", label: "Other direct costs (keep)" }, { value: "Overhead", label: "Shared overhead" },
]

export function UnbudgetedCard({ o, canEdit, onChanged }: { o: ProjectBudgetOverview; canEdit: boolean; onChanged: () => void }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [busy, setBusy] = useState<number | null>(null)
  const rows = o.unbudgeted ?? []
  if (!rows.length) return null

  const map = async (id: number, line: string, name: string) => {
    setBusy(id)
    try {
      await setExpenseCategoryBudget(id, line)
      toast({ title: `${name} now counts as ${LINE_CHOICES.find((x) => x.value === line)?.label}`, description: "For every project in this company." })
      onChanged()
    } catch (e: any) {
      toast({ title: "Could not change it", description: e?.message, variant: "destructive" })
    } finally { setBusy(null) }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Costs with no budget line</CardTitle>
        <CardDescription>
          These expense categories don&apos;t say which budget line they belong to, so their costs land in Other direct costs.
          Choosing a line here applies to the category in every project.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.map((r) => (
          <div key={r.expenseCategoryId} className="flex flex-wrap items-center gap-3 rounded-lg border p-2.5">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{r.name}</div>
              <div className="text-xs text-slate-500">{r.count} expense{r.count === 1 ? "" : "s"} · {fmt(r.amount)}</div>
            </div>
            {canEdit ? (
              <div className="flex items-center gap-2">
                {busy === r.expenseCategoryId && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                <Select disabled={busy != null} onValueChange={(v) => map(r.expenseCategoryId, v, r.name)}>
                  <SelectTrigger className="w-56"><SelectValue placeholder="Count it under…" /></SelectTrigger>
                  <SelectContent>{LINE_CHOICES.map((x) => <SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ) : <span className="text-xs text-slate-500">Ask someone who can change budgets to set its line.</span>}
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
