"use client"

// The project Budget tab (486, extended by 663): approval status, budget vs
// actual split into income, costs and profit, line items and spread under each
// line, and the version history with compare.

import { Fragment, useCallback, useEffect, useState } from "react"
import {
  AlertTriangle, BookmarkPlus, CheckCircle2, ChevronDown, ChevronRight, Clock, GitCompare, Loader2, Pencil, Send, Undo2, Wallet,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { fmtInstant } from "@/lib/utils/company-datetime"
import { cn } from "@/lib/utils"
import {
  budgetCategoryLabel, decideProjectBudget, getProjectBudget, submitProjectBudget, withdrawProjectBudget,
  type BudgetBasis, type BudgetCategory, type BudgetVersionDetail, type ProjectBudgetOverview,
} from "@/lib/api/generic-projects"
import { BudgetEditor } from "./budget-editor"
import { BudgetCompareDialog } from "./budget-compare"
import { CashRunwayCard, ForecastCard, UnbudgetedCard } from "./budget-forecast"
import { BudgetSummaryText, SaveTemplateDialog } from "./budget-templates"
import { BASIS_LABEL, BudgetDrillDialog, BudgetSummaryCards, MilestoneBreakdown, PlannedVsActual } from "./budget-insights"
import { COST_CATEGORIES, STATUS_CLASS, STATUS_LABEL, spreadKey, spreadLabel } from "./budget-shared"

type Basis = BudgetBasis
const BASES: { value: Basis; label: string }[] = [
  { value: "committed", label: "Committed (approved purchases & expenses)" },
  { value: "cash", label: "Cash actually paid" },
  { value: "recognised", label: "Recognised cost in the P&L" },
]

export function BudgetTab({ projectId }: { projectId: number }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const { can } = usePermissions()
  const canEdit = can("generic.project-budgets.edit")
  const [o, setO] = useState<ProjectBudgetOverview | null>(null)
  const [basis, setBasis] = useState<Basis>("committed")
  const [editing, setEditing] = useState(false)
  const [returning, setReturning] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<number[]>([])
  const [comparing, setComparing] = useState<[number, number] | null>(null)
  const [templating, setTemplating] = useState<number | null>(null)
  const [drill, setDrill] = useState<{ category: BudgetCategory; basis: Basis; total: number } | null>(null)

  const load = useCallback(async () => {
    try { setO(await getProjectBudget(projectId)) }
    catch (e: any) { toast({ title: "Could not load the budget", description: e?.message, variant: "destructive" }) }
  }, [projectId, toast])
  useEffect(() => { void load() }, [load])

  const act = async (key: string, run: () => Promise<ProjectBudgetOverview>, done: string) => {
    setBusy(key)
    try { setO(await run()); toast({ title: done }) }
    catch (e: any) { toast({ title: "That did not work", description: e?.message, variant: "destructive" }) }
    finally { setBusy(null) }
  }

  if (!o) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />

  const open = o.open
  const hasAny = o.versions.length > 0 || !!open

  // ---------------------------------------------------------------- empty state
  if (!hasAny) {
    return (
      <>
        <Card>
          <CardContent className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600"><Wallet className="h-6 w-6" /></span>
            <div className="text-base font-semibold">Set your first budget</div>
            <p className="max-w-xl text-sm text-slate-600">
              Plan the contract&apos;s income and costs, break them into line items, and spread them across milestones or months.
              Once it is approved, every purchase, expense and payroll for this project is compared with it.
            </p>
            {canEdit
              ? <Button className={FORM_DIALOG_PRIMARY.blue} onClick={() => setEditing(true)}><Pencil className="mr-1 h-4 w-4" />Start the budget</Button>
              : <p className="text-xs text-slate-500">Ask someone who can change project budgets to set one.</p>}
          </CardContent>
        </Card>
        {editing && <BudgetEditor projectId={projectId} overview={o} onClose={() => setEditing(false)} onSaved={(x) => { setO(x); setEditing(false) }} />}
      </>
    )
  }

  // ---------------------------------------------------------------- figures
  const BASIS_KEYS: Basis[] = ["committed", "cash", "recognised"]
  const line = (c: string) => o.lines.find((l) => l.category === c)
  const actualOf = (c: string, k: Basis) => Number(line(c)?.[k] ?? 0)
  // Costs: budget less actual (negative = over). Revenue and profit: actual less budget (negative = short).
  const varianceOf = (c: string, k: Basis) => {
    const p = line(c)?.planned
    if (p == null) return null
    return c === "Revenue" ? actualOf(c, k) - Number(p) : Number(p) - actualOf(c, k)
  }
  const costLines = COST_CATEGORIES.map((c) => line(c)).filter(Boolean) as ProjectBudgetOverview["lines"]
  const anyCostPlanned = costLines.some((l) => l.planned != null)
  const costPlanned = costLines.reduce((s, l) => s + Number(l.planned ?? 0), 0)
  const costActualOf = (k: Basis) => COST_CATEGORIES.reduce((s, c) => s + actualOf(c, k), 0)
  const revPlanned = line("Revenue")?.planned
  const profitPlanned = revPlanned != null || anyCostPlanned ? Number(revPlanned ?? 0) - costPlanned : null
  const profitOf = (k: Basis) => actualOf("Revenue", k) - costActualOf(k)

  const basisDetail = o.basis
  const detailLine = (c: string) => basisDetail?.lines.find((l) => l.category === c)
  const hasDetail = (c: string) => {
    const d = detailLine(c)
    return !!d && (d.items.length > 0 || d.spread.length > 0)
  }
  const toggle = (c: string) => setExpanded((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); return n })

  const sel = (k: Basis) => k === basis ? "bg-blue-50/60" : ""
  const moneyCell = (v: number | null | undefined, bad = false, extra = "") => (
    <TableCell className={cn("text-right tabular-nums", bad && "font-medium text-rose-700", extra)}>{v == null ? "—" : fmt(v)}</TableCell>
  )
  const actualCell = (c: BudgetCategory, k: Basis) => {
    const v = actualOf(c, k)
    return (
      <TableCell key={k} className={cn("text-right tabular-nums", sel(k))}>
        {v === 0 ? fmt(0) : (
          <button type="button" className="tabular-nums text-blue-700 underline-offset-2 hover:underline"
                  title="See the transactions" onClick={(e) => { e.stopPropagation(); setDrill({ category: c, basis: k, total: v }) }}>
            {fmt(v)}
          </button>
        )}
      </TableCell>
    )
  }

  const row = (c: BudgetCategory) => {
    const l = line(c)
    const v = varianceOf(c, basis)
    const d = detailLine(c)
    const canOpen = hasDetail(c)
    const isOpen = expanded.has(c)
    return (
      <Fragment key={c}>
        <TableRow className={canOpen ? "cursor-pointer" : undefined} onClick={canOpen ? () => toggle(c) : undefined}>
          <TableCell>
            <span className="flex items-center gap-1">
              {canOpen ? (isOpen ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />) : <span className="w-4" />}
              {budgetCategoryLabel(c)}
              {d && d.items.length > 0 && <span className="text-xs text-slate-500">· {d.items.length} item{d.items.length === 1 ? "" : "s"}</span>}
            </span>
          </TableCell>
          {moneyCell(l?.planned)}
          {BASIS_KEYS.map((k) => actualCell(c, k))}
          {moneyCell(v, v != null && v < 0)}
        </TableRow>
        {canOpen && isOpen && d && (
          <TableRow className="bg-slate-50/70 hover:bg-slate-50/70">
            <TableCell colSpan={6} className="py-2 pl-10">
              <LineDetail detail={d} overview={o} fmt={fmt} />
            </TableCell>
          </TableRow>
        )}
      </Fragment>
    )
  }

  const section = (label: string) => (
    <TableRow className="bg-slate-50 hover:bg-slate-50">
      <TableCell colSpan={6} className="py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</TableCell>
    </TableRow>
  )

  const totalVariance = anyCostPlanned ? costPlanned - costActualOf(basis) : null
  const profitVariance = profitPlanned != null ? profitOf(basis) - profitPlanned : null

  return (
    <div className="space-y-4">
      {open && <StatusBanner
        open={open} overview={o} canEdit={canEdit} busy={busy}
        onEdit={() => setEditing(true)}
        onSubmit={() => act("submit", () => submitProjectBudget(projectId, open.version), "Budget sent for approval")}
        onWithdraw={() => act("withdraw", () => withdrawProjectBudget(projectId, open.version), "Budget withdrawn; it is a draft again")}
        onApprove={() => act("approve", () => decideProjectBudget(projectId, open.version, "Approve"), `Version ${open.version} approved`)}
        onReturn={() => { setNote(""); setReturning(true) }}
      />}

      {o.alerts.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {o.alerts.map((a) => <div key={a.category} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{a.message}</div>)}
          <div className="text-xs text-amber-700">A warning only; nothing is blocked.</div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">Measure spending as</span>
          <Select value={basis} onValueChange={(v) => setBasis(v as Basis)}>
            <SelectTrigger className="w-auto min-w-72 max-w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{BASES.map((x) => <SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {canEdit && !open && (
          <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="mr-1 h-4 w-4" />Change budget</Button>
        )}
      </div>

      <BudgetSummaryText o={o} />
      <BudgetSummaryCards o={o} basis={basis} />

      <div className="grid gap-4 xl:grid-cols-2">
        <ForecastCard o={o} />
        <CashRunwayCard o={o} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            Budget vs actual
            {o.version != null && <span className="text-xs font-normal text-slate-500">version {o.version}</span>}
            {o.status && <Badge variant="outline" className={STATUS_CLASS[o.status]}>{STATUS_LABEL[o.status]}</Badge>}
          </CardTitle>
          <CardDescription>
            {o.isApproved ? "Compared with the approved budget." : "Nothing is approved yet, so this compares with the draft."}
            {" "}Click a line for its items and spread, or an amount for the transactions behind it.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Line</TableHead><TableHead className="text-right">Budget</TableHead>
                {BASIS_KEYS.map((k) => <TableHead key={k} className={cn("text-right", sel(k), k === basis && "text-blue-800")}>{BASIS_LABEL[k]}</TableHead>)}
                <TableHead className="text-right">Variance ({BASIS_LABEL[basis].toLowerCase()})</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {section("Income")}
              {row("Revenue")}
              {section("Costs")}
              {COST_CATEGORIES.map((c) => row(c))}
              <TableRow className="border-t-2 font-medium">
                <TableCell className="pl-9">Total costs</TableCell>
                {moneyCell(anyCostPlanned ? costPlanned : null)}
                {BASIS_KEYS.map((k) => <Fragment key={k}>{moneyCell(costActualOf(k), false, sel(k))}</Fragment>)}
                {moneyCell(totalVariance, totalVariance != null && totalVariance < 0)}
              </TableRow>
              <TableRow className="bg-emerald-50/50 font-semibold hover:bg-emerald-50/50">
                <TableCell className="pl-9">Profit</TableCell>
                {moneyCell(profitPlanned, profitPlanned != null && profitPlanned < 0)}
                {BASIS_KEYS.map((k) => <Fragment key={k}>{moneyCell(profitOf(k), profitOf(k) < 0, sel(k))}</Fragment>)}
                {moneyCell(profitVariance, profitVariance != null && profitVariance < 0)}
              </TableRow>
            </TableBody>
          </Table>
          <p className="border-t px-4 py-2 text-xs text-slate-500">
            Committed = purchases, expenses and payroll approved, and sales recorded. Paid = money actually paid out and received.
            Recognised = what is in the project P&amp;L (cost of goods sold, not bought). A negative variance means over budget on costs,
            or below plan on revenue and profit.
          </p>
        </CardContent>
      </Card>

      <UnbudgetedCard o={o} canEdit={canEdit} onChanged={load} />
      <PlannedVsActual o={o} basis={basis} />
      <MilestoneBreakdown o={o} basis={basis} />

      {o.versions.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Versions</CardTitle>
              <CardDescription>Every approved budget is kept. Tick two to compare them.</CardDescription>
            </div>
            <Button variant="outline" disabled={picked.length !== 2}
                    onClick={() => setComparing([picked[0], picked[1]])}>
              <GitCompare className="mr-1 h-4 w-4" />Compare{picked.length ? ` (${picked.length}/2)` : ""}
            </Button>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" /><TableHead>Version</TableHead><TableHead>Status</TableHead>
                  <TableHead>Prepared</TableHead><TableHead>Approved</TableHead><TableHead>Reason</TableHead>
                  <TableHead className="text-right">Costs</TableHead><TableHead className="text-right">Revenue</TableHead>
                  {canEdit && <TableHead className="w-10" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.versions.map((v) => {
                  const on = picked.includes(v.version)
                  return (
                    <TableRow key={v.version}>
                      <TableCell>
                        <Checkbox checked={on} aria-label={`Compare version ${v.version}`}
                                  disabled={!on && picked.length >= 2}
                                  onCheckedChange={() => setPicked((p) => on ? p.filter((x) => x !== v.version) : [...p, v.version])} />
                      </TableCell>
                      <TableCell className="font-medium">{v.version}</TableCell>
                      <TableCell><Badge variant="outline" className={STATUS_CLASS[v.status]}>{STATUS_LABEL[v.status]}</Badge></TableCell>
                      <TableCell className="text-sm">{v.createdBy ?? "—"}<div className="text-xs text-slate-500">{fmtInstant(v.createdAt)}</div></TableCell>
                      <TableCell className="text-sm">
                        {v.approvedBy ? <>{v.approvedBy}<div className="text-xs text-slate-500">{fmtInstant(v.approvedAt)}</div></>
                          : v.status === "Approved" ? <span className="text-xs text-slate-500">Before approvals</span> : "—"}
                      </TableCell>
                      <TableCell className="max-w-xs text-sm text-slate-700">{v.reason ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{v.total == null ? "—" : fmt(v.total)}</TableCell>
                      <TableCell className="text-right tabular-nums">{v.revenue == null ? "—" : fmt(v.revenue)}</TableCell>
                      {canEdit && (
                        <TableCell>
                          <Button variant="ghost" size="icon" className="h-8 w-8" title="Save as a template"
                                  aria-label={`Save version ${v.version} as a template`} onClick={() => setTemplating(v.version)}>
                            <BookmarkPlus className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-slate-500">
        Purchases count as Materials and payroll as Labour. Expenses count against the budget line set on their expense category
        (otherwise Other direct costs; Overhead when assigned as overhead).
      </p>

      {editing && <BudgetEditor projectId={projectId} overview={o} onClose={() => setEditing(false)} onSaved={(x) => { setO(x); setEditing(false) }} />}
      {drill && <BudgetDrillDialog projectId={projectId} category={drill.category} basis={drill.basis} total={drill.total}
        planned={o.isApproved && drill.category !== "Revenue" ? line(drill.category)?.planned ?? null : null} onClose={() => setDrill(null)} />}
      {templating != null && <SaveTemplateDialog projectId={projectId} version={templating} onClose={() => setTemplating(null)} />}
      {comparing && <BudgetCompareDialog projectId={projectId} versions={comparing} onClose={() => setComparing(null)} />}
      {returning && open && (
        <Dialog open onOpenChange={(x) => !x && setReturning(false)}>
          <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-lg")}>
            <DialogHeader>
              <FormDialogTitle icon={Undo2} color="amber">Return version {open.version} for changes</FormDialogTitle>
              <DialogDescription>The person who prepared it sees your note and can edit and send it again.</DialogDescription>
            </DialogHeader>
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What needs to change?" />
            <FormDialogFooter onCancel={() => setReturning(false)}>
              <Button className={FORM_DIALOG_PRIMARY.amber} disabled={!note.trim() || busy === "return"}
                      onClick={async () => {
                        await act("return", () => decideProjectBudget(projectId, open.version, "Return", note.trim()), "Budget returned for changes")
                        setReturning(false)
                      }}>
                {busy === "return" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Return budget
              </Button>
            </FormDialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- pieces

function StatusBanner({
  open, overview, canEdit, busy, onEdit, onSubmit, onWithdraw, onApprove, onReturn,
}: {
  open: BudgetVersionDetail; overview: ProjectBudgetOverview; canEdit: boolean; busy: string | null
  onEdit: () => void; onSubmit: () => void; onWithdraw: () => void; onApprove: () => void; onReturn: () => void
}) {
  const spin = (k: string) => busy === k && <Loader2 className="mr-1 h-4 w-4 animate-spin" />
  const tone = open.status === "Submitted" ? "border-blue-200 bg-blue-50" : open.status === "Returned" ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-slate-50"
  const Icon = open.status === "Submitted" ? Clock : open.status === "Returned" ? Undo2 : Pencil

  return (
    <div className={cn("flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between", tone)}>
      <div className="flex min-w-0 gap-2 text-sm">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0">
          <div className="font-medium">
            Version {open.version}: {STATUS_LABEL[open.status].toLowerCase()}
            {overview.isApproved && <span className="font-normal text-slate-600"> · the approved budget stays in force until this is approved</span>}
          </div>
          {open.status === "Submitted" && (
            <div className="text-slate-600">Sent by {open.submittedBy ?? "—"}{open.submittedAt ? `, ${fmtInstant(open.submittedAt)}` : ""}.</div>
          )}
          {open.status === "Returned" && (
            <div className="text-slate-700">Returned by {open.returnedBy ?? "—"}: “{open.returnNote}”</div>
          )}
          {open.status === "Draft" && (
            <div className="text-slate-600">Last saved by {open.updatedBy ?? open.createdBy ?? "—"}. Send it for approval when it is ready.</div>
          )}
          {open.reason && <div className="text-slate-600">Reason: {open.reason}</div>}
          {open.status === "Submitted" && !overview.canApprove && overview.approveBlockedReason && (
            <div className="mt-1 text-xs text-slate-500">{overview.approveBlockedReason}</div>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {open.status !== "Submitted" && canEdit && (
          <>
            <Button variant="outline" size="sm" onClick={onEdit}><Pencil className="mr-1 h-4 w-4" />Edit</Button>
            <Button size="sm" className={FORM_DIALOG_PRIMARY.blue} disabled={!!busy} onClick={onSubmit}>
              {spin("submit") || <Send className="mr-1 h-4 w-4" />}Send for approval
            </Button>
          </>
        )}
        {open.status === "Submitted" && canEdit && (
          <Button variant="outline" size="sm" disabled={!!busy} onClick={onWithdraw}>{spin("withdraw")}Withdraw</Button>
        )}
        {open.status === "Submitted" && overview.canApprove && (
          <>
            <Button variant="outline" size="sm" disabled={!!busy} onClick={onReturn}><Undo2 className="mr-1 h-4 w-4" />Return</Button>
            <Button size="sm" className={FORM_DIALOG_PRIMARY.emerald} disabled={!!busy} onClick={onApprove}>
              {spin("approve") || <CheckCircle2 className="mr-1 h-4 w-4" />}Approve
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function LineDetail({ detail, overview, fmt }: {
  detail: BudgetVersionDetail["lines"][number]; overview: ProjectBudgetOverview; fmt: (n: number) => string
}) {
  const spread = detail.spread
  const spreadSum = spread.reduce((s, x) => s + Number(x.amount), 0)
  const left = Math.round((Number(detail.planned) - spreadSum) * 100) / 100
  return (
    <div className="space-y-2 text-sm">
      {detail.items.length > 0 && (
        <div className="max-w-2xl divide-y rounded-md border bg-white">
          {detail.items.map((i, k) => (
            <div key={i.itemId ?? k} className="flex items-baseline justify-between gap-3 px-3 py-1.5">
              <span className="min-w-0">
                {i.description}
                {i.quantity != null && i.unitPrice != null && (
                  <span className="ml-2 text-xs text-slate-500">{i.quantity}{i.unit ? ` ${i.unit}` : ""} × {fmt(i.unitPrice)}</span>
                )}
              </span>
              <span className="tabular-nums">{fmt(i.amount)}</span>
            </div>
          ))}
        </div>
      )}
      {spread.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {spread.map((s) => (
            <span key={spreadKey(s)} className="rounded-full border bg-white px-2 py-0.5 text-xs">
              {spreadLabel(spreadKey(s), overview.milestones)} <b className="tabular-nums">{fmt(Number(s.amount))}</b>
            </span>
          ))}
          {left > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-800">Not spread {fmt(left)}</span>}
        </div>
      )}
    </div>
  )
}
