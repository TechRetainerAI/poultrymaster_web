"use client"

// Budget phase 2 (664): summary cards, planned vs actual over time, spending
// per milestone, and the drill-down from a line's actual figure to the
// transactions behind it. Every actual comes from overview.actualsByDay or the
// drill-down endpoint, which sum to the same totals as the table.

import { useEffect, useMemo, useState } from "react"
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, LabelList } from "recharts"
import { Loader2, ReceiptText, Table2, LineChart as LineIcon } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  budgetCategoryLabel, getBudgetActuals,
  type BudgetActualRow, type BudgetBasis, type BudgetCategory, type ProjectBudgetOverview,
} from "@/lib/api/generic-projects"
import { COST_CATEGORIES, monthLabel } from "./budget-shared"

export const BASIS_LABEL: Record<BudgetBasis, string> = { committed: "Committed", cash: "Paid", recognised: "Recognised" }

const PLANNED = "#257de0"   // categorical slot 1 (validated pair with slot 2)
const ACTUAL = "#f47230"    // categorical slot 2

const monthOf = (d: string) => d.slice(0, 7)
const todayStr = () => new Date().toISOString().slice(0, 10)
const round2 = (n: number) => Math.round(n * 100) / 100

// ---------------------------------------------------------------- figures

export function budgetFigures(o: ProjectBudgetOverview, basis: BudgetBasis) {
  const line = (c: string) => o.lines.find((l) => l.category === c)
  const costPlanned = COST_CATEGORIES.reduce((s, c) => s + Number(line(c)?.planned ?? 0), 0)
  const anyCostPlanned = COST_CATEGORIES.some((c) => line(c)?.planned != null)
  const costActual = COST_CATEGORIES.reduce((s, c) => s + Number(line(c)?.[basis] ?? 0), 0)
  const revPlanned = line("Revenue")?.planned ?? null
  const revActual = Number(line("Revenue")?.[basis] ?? 0)
  const contingency = Number(line("Contingency")?.planned ?? 0)
  // Contingency is used up by the other lines running over their budgets.
  const overspend = COST_CATEGORIES.filter((c) => c !== "Contingency").reduce((s, c) => {
    const l = line(c)
    return l?.planned != null ? s + Math.max(0, Number(l[basis] ?? 0) - Number(l.planned)) : s
  }, 0)
  return { costPlanned, anyCostPlanned, costActual, revPlanned, revActual, contingency, overspend }
}

// ---------------------------------------------------------------- summary cards

export function BudgetSummaryCards({ o, basis }: { o: ProjectBudgetOverview; basis: BudgetBasis }) {
  const fmt = useFmt()
  const f = budgetFigures(o, basis)
  const pct = f.costPlanned > 0 ? (f.costActual / f.costPlanned) * 100 : null
  const remaining = f.costPlanned - f.costActual
  const profitPlanned = (f.revPlanned ?? 0) - f.costPlanned
  const profitNow = f.revActual - f.costActual
  const contPct = f.contingency > 0 ? Math.min(100, (f.overspend / f.contingency) * 100) : null

  const tile = (label: string, value: string, sub: React.ReactNode, tone?: "bad" | "good", bar?: number | null) => (
    <div className="min-w-0 rounded-lg border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cn("break-words text-base font-semibold leading-snug tabular-nums sm:text-lg", tone === "bad" && "text-rose-700", tone === "good" && "text-emerald-700")}>{value}</div>
      {bar != null && (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
          <div className={cn("h-full rounded-full", bar > 100 ? "bg-rose-600" : bar > 80 ? "bg-amber-500" : "bg-blue-600")}
               style={{ width: `${Math.min(100, bar)}%` }} />
        </div>
      )}
      <div className="mt-1 text-xs text-slate-600">{sub}</div>
    </div>
  )

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
      {tile("Cost budget", f.anyCostPlanned ? fmt(f.costPlanned) : "—", o.isApproved ? "Approved" : "Not approved yet")}
      {tile(`Spent so far (${BASIS_LABEL[basis].toLowerCase()})`, fmt(f.costActual),
        pct == null ? "No cost budget to compare with" : `${pct.toFixed(0)}% of the budget`, pct != null && pct > 100 ? "bad" : undefined, pct)}
      {tile(remaining < 0 ? "Over budget by" : "Remaining", f.anyCostPlanned ? fmt(Math.abs(remaining)) : "—",
        f.anyCostPlanned ? (remaining < 0 ? "Spending is above the whole cost budget" : "Left to spend") : "",
        remaining < 0 ? "bad" : undefined)}
      {tile("Expected profit", f.revPlanned != null || f.anyCostPlanned ? fmt(profitPlanned) : "—",
        basis === "cash"
          ? <>Cash in less cash out so far: <b className="tabular-nums">{fmt(profitNow)}</b></>
          : <>Revenue less costs so far: <b className="tabular-nums">{fmt(profitNow)}</b></>,
        profitPlanned < 0 ? "bad" : undefined)}
      {tile("Contingency used", f.contingency > 0 ? `${fmt(f.overspend)} of ${fmt(f.contingency)}` : "No contingency set",
        f.contingency > 0 ? (f.overspend > f.contingency ? "Overspending is more than the contingency" : "Taken by lines running over budget") : "Add a Contingency line to the budget to track it",
        f.overspend > f.contingency && f.contingency > 0 ? "bad" : undefined, contPct)}
    </div>
  )
}

// ---------------------------------------------------------------- planned vs actual over time

/** Planned cost per month from the compared version's spread (milestones go to the month of their date). */
function plannedByMonth(o: ProjectBudgetOverview) {
  const out = new Map<string, number>()
  let unscheduled = 0
  const v = o.basis
  if (!v) return { out, unscheduled, spread: false }
  for (const l of v.lines) {
    if (l.category === "Revenue") continue
    for (const s of l.spread) {
      let m: string | null = null
      if (s.month) m = s.month
      else if (s.milestoneId != null) {
        const ms = o.milestones.find((x) => x.milestoneId === s.milestoneId)
        const d = ms?.completedDate ?? ms?.plannedDate
        m = d ? monthOf(d) : null
      }
      if (m) out.set(m, (out.get(m) ?? 0) + Number(s.amount))
      else unscheduled += Number(s.amount)
    }
  }
  return { out, unscheduled, spread: v.spreadBy !== "None" }
}

export function PlannedVsActual({ o, basis }: { o: ProjectBudgetOverview; basis: BudgetBasis }) {
  const fmt = useFmt()
  const [asTable, setAsTable] = useState(false)
  const { out: planned, unscheduled, spread } = useMemo(() => plannedByMonth(o), [o])
  const actual = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of o.actualsByDay ?? []) {
      if (r.basis !== basis || r.category === "Revenue") continue
      m.set(monthOf(r.day), (m.get(monthOf(r.day)) ?? 0) + Number(r.amount))
    }
    return m
  }, [o.actualsByDay, basis])

  const nowMonth = monthOf(todayStr())
  const rows = useMemo(() => {
    const keys = [...planned.keys(), ...actual.keys()]
    if (!keys.length) return []
    if (o.project.startDate) keys.push(monthOf(o.project.startDate))
    if (o.project.expectedEndDate) keys.push(monthOf(o.project.expectedEndDate))
    keys.sort()
    const first = keys[0], last = keys[keys.length - 1]
    const months: string[] = []
    const [y0, m0] = first.split("-").map(Number)
    for (let i = 0; months.length < 120; i++) {
      const d = new Date(Date.UTC(y0, m0 - 1 + i, 1))
      const k = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
      months.push(k)
      if (k >= last) break
    }
    let cp = 0, ca = 0
    return months.map((k) => {
      cp += planned.get(k) ?? 0
      ca += actual.get(k) ?? 0
      return {
        month: k, label: monthLabel(k),
        planned: round2(planned.get(k) ?? 0), actual: round2(actual.get(k) ?? 0),
        cumPlanned: spread ? round2(cp) : null,
        // The actual line stops at the current month: the future has no actuals yet.
        cumActual: k <= nowMonth ? round2(ca) : null,
      }
    })
  }, [planned, actual, spread, nowMonth, o.project.startDate, o.project.expectedEndDate])

  const f = budgetFigures(o, basis)
  const plannedEnd = rows.length ? rows[rows.length - 1].cumPlanned ?? 0 : 0
  const notSpread = spread ? round2(f.costPlanned - plannedEnd - unscheduled) : 0
  const nowRow = rows.find((r) => r.month === nowMonth) ?? [...rows].reverse().find((r) => r.month <= nowMonth)
  const gap = nowRow && nowRow.cumPlanned != null && nowRow.cumActual != null ? nowRow.cumActual - nowRow.cumPlanned : null
  const lastActualIdx = rows.reduce((i, r, k) => (r.cumActual != null ? k : i), -1)

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="text-base">Planned vs actual spending over time</CardTitle>
          <CardDescription>
            {gap == null
              ? "Cumulative cost, month by month."
              : gap > 0.005
                ? <>Spending is <b className="text-rose-700">{fmt(gap)} ahead of plan</b> this month.</>
                : gap < -0.005
                  ? <>Spending is <b className="text-emerald-700">{fmt(-gap)} behind plan</b> this month.</>
                  : "Spending is exactly on plan this month."}
          </CardDescription>
        </div>
        {rows.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setAsTable((x) => !x)}>
            {asTable ? <><LineIcon className="mr-1 h-4 w-4" />Show chart</> : <><Table2 className="mr-1 h-4 w-4" />Show table</>}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {!rows.length && <p className="text-sm text-slate-600">No spending yet, and the budget is not spread over time.</p>}
        {rows.length > 0 && !asTable && (
          <div className="h-72 w-full">
            <ResponsiveContainer>
              <LineChart data={rows} margin={{ top: 16, right: 96, bottom: 4, left: 8 }}>
                <CartesianGrid vertical={false} stroke="#e5e7eb" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} minTickGap={16} />
                <YAxis tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={false} width={80}
                       tickFormatter={(v: number) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(v)} />
                <Tooltip
                  cursor={{ stroke: "#94a3b8", strokeWidth: 1 }}
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null
                    const r = payload[0].payload as (typeof rows)[number]
                    return (
                      <div className="rounded-md border bg-white p-2 text-xs shadow-sm">
                        <div className="mb-1 font-medium text-slate-900">{label}</div>
                        {r.cumPlanned != null && <div className="flex items-center gap-2"><span className="inline-block h-0.5 w-3" style={{ background: PLANNED }} />Planned to date <b className="ml-auto tabular-nums text-slate-900">{fmt(r.cumPlanned)}</b></div>}
                        {r.cumActual != null && <div className="flex items-center gap-2"><span className="inline-block h-0.5 w-3" style={{ background: ACTUAL }} />Actual to date <b className="ml-auto tabular-nums text-slate-900">{fmt(r.cumActual)}</b></div>}
                        <div className="mt-1 text-slate-500">This month: planned {fmt(r.planned)}, actual {fmt(r.actual)}</div>
                      </div>
                    )
                  }} />
                <ReferenceLine x={monthLabel(nowMonth)} stroke="#64748b" strokeDasharray="3 3"
                               label={{ value: "Today", position: "insideTopLeft", fill: "#475569", fontSize: 11 }} />
                {spread && (
                  <Line type="monotone" dataKey="cumPlanned" name="Planned" stroke={PLANNED} strokeWidth={2} strokeDasharray="6 4"
                        dot={false} activeDot={{ r: 4 }} isAnimationActive={false}>
                    <LabelList dataKey="cumPlanned" content={(p: any) => p.index === rows.length - 1
                      ? <text x={p.x + 8} y={p.y} dy={4} fontSize={12} fill="#334155" stroke="#fff" strokeWidth={4} paintOrder="stroke">Planned {new Intl.NumberFormat(undefined, { notation: "compact" }).format(p.value)}</text> : null} />
                  </Line>
                )}
                <Line type="monotone" dataKey="cumActual" name="Actual" stroke={ACTUAL} strokeWidth={2} connectNulls={false}
                      dot={false} activeDot={{ r: 4 }} isAnimationActive={false}>
                  <LabelList dataKey="cumActual" content={(p: any) => p.index === lastActualIdx
                    ? <text x={p.x + 8} y={p.y} dy={spread ? (p.index === rows.length - 1 ? 16 : -10) : 4} fontSize={12} fill="#334155" stroke="#fff" strokeWidth={4} paintOrder="stroke">Actual {new Intl.NumberFormat(undefined, { notation: "compact" }).format(p.value)}</text> : null} />
                </Line>
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        {rows.length > 0 && asTable && (
          <div className="max-h-80 overflow-auto rounded-md border">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Month</TableHead><TableHead className="text-right">Planned</TableHead><TableHead className="text-right">Actual</TableHead>
                <TableHead className="text-right">Planned to date</TableHead><TableHead className="text-right">Actual to date</TableHead>
              </TableRow></TableHeader>
              <TableBody>{rows.map((r) => (
                <TableRow key={r.month} className={r.month === nowMonth ? "bg-blue-50/50" : undefined}>
                  <TableCell>{r.label}{r.month === nowMonth && <span className="ml-1 text-xs text-slate-500">(this month)</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{spread ? fmt(r.planned) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(r.actual)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.cumPlanned == null ? "—" : fmt(r.cumPlanned)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.cumActual == null ? "—" : fmt(r.cumActual)}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </div>
        )}
        {rows.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
            {spread && <span className="flex items-center gap-1.5"><svg width="18" height="4" aria-hidden><line x1="0" y1="2" x2="18" y2="2" stroke={PLANNED} strokeWidth="2" strokeDasharray="5 3" /></svg>Planned (dashed)</span>}
            <span className="flex items-center gap-1.5"><svg width="18" height="4" aria-hidden><line x1="0" y1="2" x2="18" y2="2" stroke={ACTUAL} strokeWidth="2" /></svg>Actual, {BASIS_LABEL[basis].toLowerCase()}</span>
            {!spread && <span>Spread the budget across milestones or months to draw the planned line.</span>}
            {spread && notSpread > 0.005 && <span className="text-amber-700">{fmt(notSpread)} of the budget is not spread, so the planned line ends below the total.</span>}
            {unscheduled > 0.005 && <span className="text-amber-700">{fmt(unscheduled)} is on milestones without a date and is not on the chart.</span>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- by milestone

export function MilestoneBreakdown({ o, basis }: { o: ProjectBudgetOverview; basis: BudgetBasis }) {
  const fmt = useFmt()
  const v = o.basis
  if (!v || v.spreadBy !== "Milestone" || !o.milestones.length) return null

  const plannedFor = (id: number) => v.lines.filter((l) => l.category !== "Revenue")
    .reduce((s, l) => s + l.spread.filter((x) => x.milestoneId === id).reduce((a, x) => a + Number(x.amount), 0), 0)
  const costDays = (o.actualsByDay ?? []).filter((r) => r.basis === basis && r.category !== "Revenue")
  const spentBetween = (after: string | null, upTo: string | null) =>
    costDays.filter((r) => (after == null || r.day > after) && (upTo == null || r.day <= upTo)).reduce((s, r) => s + Number(r.amount), 0)

  const dated = o.milestones.filter((m) => m.status !== "Cancelled" && (m.completedDate ?? m.plannedDate))
    .map((m) => ({ ...m, end: (m.completedDate ?? m.plannedDate)!.slice(0, 10) }))
    .sort((a, b) => a.end.localeCompare(b.end))
  const undated = o.milestones.filter((m) => m.status !== "Cancelled" && !(m.completedDate ?? m.plannedDate))
  let prev: string | null = null
  const rows = dated.map((m) => {
    const r = { m, planned: plannedFor(m.milestoneId), actual: spentBetween(prev, m.end), from: prev }
    prev = m.end
    return r
  })
  const after = prev ? spentBetween(prev, null) : 0

  const statusTone: Record<string, string> = {
    Completed: "border-emerald-200 bg-emerald-50 text-emerald-700", InProgress: "border-blue-200 bg-blue-50 text-blue-700",
    Missed: "border-rose-200 bg-rose-50 text-rose-700", Planned: "border-slate-200 bg-slate-50 text-slate-700",
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Spending by milestone</CardTitle>
        <CardDescription>
          Actual is the {BASIS_LABEL[basis].toLowerCase()} spending dated after the previous milestone, up to this one&apos;s date
          (its completion date once it is done).
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Milestone</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Planned</TableHead>
            <TableHead className="text-right">Actual</TableHead><TableHead className="w-44">Used</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.map(({ m, planned, actual }) => {
              const pct = planned > 0 ? (actual / planned) * 100 : null
              return (
                <TableRow key={m.milestoneId}>
                  <TableCell>
                    <div className="font-medium">{m.name}</div>
                    <div className="text-xs text-slate-500">{m.completedDate ? `Done ${m.completedDate.slice(0, 10)}` : `Due ${m.plannedDate?.slice(0, 10)}`}</div>
                  </TableCell>
                  <TableCell><Badge variant="outline" className={statusTone[m.status] ?? statusTone.Planned}>{m.status === "InProgress" ? "In progress" : m.status}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(planned)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", pct != null && pct > 100 && "font-medium text-rose-700")}>{fmt(actual)}</TableCell>
                  <TableCell>
                    {pct == null ? <span className="text-xs text-slate-500">Nothing planned</span> : (
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                          <div className={cn("h-full rounded-full", pct > 100 ? "bg-rose-600" : pct > 80 ? "bg-amber-500" : "bg-blue-600")} style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                        <span className="w-10 text-right text-xs tabular-nums">{pct.toFixed(0)}%</span>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
            {after > 0.005 && (
              <TableRow>
                <TableCell className="text-slate-600">After the last milestone</TableCell><TableCell />
                <TableCell className="text-right">—</TableCell><TableCell className="text-right tabular-nums">{fmt(after)}</TableCell><TableCell />
              </TableRow>
            )}
            {undated.map((m) => (
              <TableRow key={m.milestoneId}>
                <TableCell><div className="font-medium">{m.name}</div><div className="text-xs text-amber-700">No date: give it one to place its spending</div></TableCell>
                <TableCell><Badge variant="outline" className={statusTone[m.status] ?? statusTone.Planned}>{m.status === "InProgress" ? "In progress" : m.status}</Badge></TableCell>
                <TableCell className="text-right tabular-nums">{fmt(plannedFor(m.milestoneId))}</TableCell>
                <TableCell className="text-right">—</TableCell><TableCell />
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- drill-down

/** Impact Explorer types for the sources a budget row can come from. */
const IMPACT_TYPE: Record<string, string> = {
  purchase: "purchase", purchasereversal: "purchase", expense: "expense", payroll: "payroll", payrollrun: "payroll", sale: "sale",
}
const SOURCE_LABEL: Record<string, string> = {
  purchase: "Purchase", purchasereversal: "Purchase reversal", expense: "Expense", payroll: "Payroll", payrollrun: "Payroll",
  sale: "Sale", saleproduct: "Sale", supplierpayment: "Supplier payment", customerpayment: "Customer payment",
}

export function BudgetDrillDialog({ projectId, category, basis, total, planned, onClose }: {
  projectId: number; category: BudgetCategory; basis: BudgetBasis; total: number
  /** The approved budget for the line: the transaction that took it over is marked. */
  planned?: number | null
  onClose: () => void
}) {
  const fmt = useFmt()
  const [rows, setRows] = useState<BudgetActualRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    getBudgetActuals(projectId, category, basis).then((r) => live && setRows(r)).catch((e) => live && setError(e?.message ?? "Could not load."))
    return () => { live = false }
  }, [projectId, category, basis])

  // Rows are newest first; walk oldest first to find the one that crossed the budget.
  let overIndex = -1
  if (rows && planned != null) {
    let run = 0
    for (let i = rows.length - 1; i >= 0; i--) {
      const before = run
      run += Number(rows[i].amount)
      if (before <= Number(planned) && run > Number(planned) + 0.005) { overIndex = i; break }
    }
  }

  return (
    <Dialog open onOpenChange={(x) => !x && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ReceiptText} color="slate">{budgetCategoryLabel(category)}: {BASIS_LABEL[basis].toLowerCase()} {fmt(total)}</FormDialogTitle>
          <DialogDescription>The transactions behind this figure, newest first.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-2">
          {error && <p className="text-sm text-rose-700">{error}</p>}
          {!rows && !error && <Loader2 className="mx-auto my-6 h-6 w-6 animate-spin text-slate-400" />}
          {rows && rows.length === 0 && <p className="text-sm text-slate-600">Nothing recorded against this line yet.</p>}
          {rows?.map((r, i) => {
            const t = r.sourceType?.toLowerCase() ?? ""
            const crossed = i === overIndex
            return (
              <div key={`${t}-${r.sourceId}-${i}`} className={cn("flex items-center gap-3 rounded-lg border p-2.5", crossed && "border-rose-300 bg-rose-50")}>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{r.description || r.ref || `${SOURCE_LABEL[t] ?? t} #${r.sourceId}`}</div>
                  <div className="text-xs text-slate-500">
                    {r.day?.slice(0, 10)} · {SOURCE_LABEL[t] ?? t}{r.ref ? ` · ${r.ref}` : ""}
                  </div>
                  {crossed && <div className="text-xs font-medium text-rose-700">This took the line over its budget of {fmt(Number(planned))}.</div>}
                </div>
                <span className={cn("shrink-0 text-sm font-semibold tabular-nums", r.amount < 0 && "text-emerald-700")}>{fmt(r.amount)}</span>
                {IMPACT_TYPE[t] ? <ViewImpactButton type={IMPACT_TYPE[t]} id={r.sourceId} /> : <span className="w-8" />}
              </div>
            )
          })}
          {rows && rows.length > 0 && (
            <div className="flex justify-between border-t px-1 pt-2 text-sm">
              <span className="text-slate-600">{rows.length} transaction{rows.length === 1 ? "" : "s"}</span>
              <b className="tabular-nums">{fmt(rows.reduce((s, r) => s + Number(r.amount), 0))}</b>
            </div>
          )}
        </div>
        <FormDialogFooter onCancel={onClose} cancelLabel="Close" />
      </DialogContent>
    </Dialog>
  )
}
