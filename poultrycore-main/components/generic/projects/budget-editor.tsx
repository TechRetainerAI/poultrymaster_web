"use client"

// Budget editor (663): amounts or line items per category, then an optional
// spread across the contract's milestones or calendar months. Saving always
// edits the open draft; the server creates one when none is open.

import { useEffect, useMemo, useState } from "react"
import { ChevronDown, ChevronRight, History, ListPlus, Loader2, Plus, Trash2, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormSection } from "@/components/ui/form-section"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  BUDGET_CATEGORIES, getBudgetHistory, getBudgetStarts, getBudgetVersion, saveProjectBudget, submitProjectBudget,
  type BudgetHistoryLine, type BudgetItem, type BudgetStarts, type BudgetCategory, type BudgetDraftInput, type BudgetSpreadBy, type ProjectBudgetOverview,
} from "@/lib/api/generic-projects"
import { projectMonths, spreadKey, spreadLabel } from "./budget-shared"
import { historyAdvice, scaleBudgetLines } from "@/lib/generic-projects/budget-intelligence"

interface ItemDraft { key: number; description: string; quantity: string; unit: string; unitPrice: string; amount: string }
interface LineDraft { amount: string; items: ItemDraft[]; spread: Record<string, string>; open: boolean }

let seq = 1
const blankItem = (): ItemDraft => ({ key: seq++, description: "", quantity: "", unit: "", unitPrice: "", amount: "" })
const num = (s: string) => (s.trim() === "" ? null : Number(s))
const round2 = (n: number) => Math.round(n * 100) / 100

export const itemAmount = (i: ItemDraft) => {
  const q = num(i.quantity), p = num(i.unitPrice)
  return q != null && p != null ? round2(q * p) : Number(i.amount || 0)
}
const lineTotal = (l: LineDraft) =>
  l.items.length ? round2(l.items.reduce((s, i) => s + itemAmount(i), 0)) : Number(l.amount || 0)
const spreadTotal = (l: LineDraft) => round2(Object.values(l.spread).reduce((s, v) => s + Number(v || 0), 0))

type SourceLine = { category: BudgetCategory; planned: number; items: BudgetItem[]; spread?: { milestoneId?: number | null; month?: string | null; amount: number }[] }

function fromVersion(v: { lines: SourceLine[] } | null): Record<BudgetCategory, LineDraft> {
  const out = {} as Record<BudgetCategory, LineDraft>
  for (const c of BUDGET_CATEGORIES) {
    const l = v?.lines.find((x) => x.category === c.value)
    out[c.value] = {
      amount: l && !l.items.length && l.planned ? String(l.planned) : "",
      items: (l?.items ?? []).map((i) => ({
        key: seq++, description: i.description,
        quantity: i.quantity != null ? String(i.quantity) : "", unit: i.unit ?? "",
        unitPrice: i.unitPrice != null ? String(i.unitPrice) : "", amount: String(i.amount ?? ""),
      })),
      spread: Object.fromEntries((l?.spread ?? []).map((s) => [spreadKey(s), String(s.amount)])),
      open: !!l?.items.length,
    }
  }
  return out
}

export function BudgetEditor({
  projectId, overview, onClose, onSaved,
}: {
  projectId: number
  overview: ProjectBudgetOverview
  onClose: () => void
  onSaved: (o: ProjectBudgetOverview) => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  // Edit the open draft; otherwise start from the approved budget (a change), or blank.
  const start = overview.open ?? overview.basis
  const hasApproved = !!overview.isApproved
  const [lines, setLines] = useState(() => fromVersion(start))
  const [spreadBy, setSpreadBy] = useState<BudgetSpreadBy>(
    start?.spreadBy ?? (overview.project.kind === "Contract" && overview.milestones.length ? "Milestone" : "None"))
  const [reason, setReason] = useState(overview.open?.reason ?? "")
  const [busy, setBusy] = useState<null | "save" | "submit">(null)

  // 667: start from a template or another project, and how lines came out before.
  const [starts, setStarts] = useState<BudgetStarts | null>(null)
  const [history, setHistory] = useState<BudgetHistoryLine[]>([])
  const [source, setSource] = useState("")
  const [scale, setScale] = useState("100")
  const [loadingSource, setLoadingSource] = useState(false)
  useEffect(() => {
    getBudgetStarts(projectId).then(setStarts).catch(() => setStarts(null))
    getBudgetHistory(projectId).then(setHistory).catch(() => setHistory([]))
  }, [projectId])
  const hasAnything = BUDGET_CATEGORIES.some((c) => lines[c.value].items.length || Number(lines[c.value].amount || 0) > 0)

  const useSource = async () => {
    if (!source || !starts) return
    if (hasAnything && !window.confirm("Replace the amounts and line items you have entered?")) return
    setLoadingSource(true)
    try {
      let src: SourceLine[]
      if (source.startsWith("t:")) {
        src = starts.templates.find((t) => t.templateId === Number(source.slice(2)))?.lines ?? []
      } else {
        const p = starts.projects.find((x) => x.projectId === Number(source.slice(2)))
        src = p ? (await getBudgetVersion(p.projectId, p.version)).lines : []
      }
      const factor = Number(scale) > 0 ? Number(scale) / 100 : 1
      // Spread belongs to the other project's milestones and dates: never copied.
      const scaled = scaleBudgetLines(src.map((l) => ({ ...l, spread: [] })), factor)
      setLines(fromVersion({ lines: scaled }))
      toast({ title: "Budget filled in", description: factor === 1 ? "Check each line, then save." : `Scaled to ${scale}%. Check each line, then save.` })
    } catch (e: any) {
      toast({ title: "Could not load it", description: e?.message, variant: "destructive" })
    } finally { setLoadingSource(false) }
  }

  /** Apply what history says to one line (scales its items' quantities). */
  const adjustByHistory = (c: BudgetCategory, factor: number) => {
    const l = lines[c]
    const draftItems: BudgetItem[] = l.items.map((i) => ({
      description: i.description, quantity: num(i.quantity), unit: i.unit || null, unitPrice: num(i.unitPrice), amount: itemAmount(i),
    }))
    const [scaled] = scaleBudgetLines([{ category: c, planned: lineTotal(l), items: draftItems }], factor)
    const next = fromVersion({ lines: [{ ...scaled, spread: [] }] })[c]
    set(c, { amount: next.amount, items: next.items, open: l.open || next.items.length > 0 })
  }

  const savedMonths = useMemo(
    () => (start?.lines ?? []).flatMap((l) => l.spread.map((s) => s.month)).filter((m): m is string => !!m),
    [start])
  const columns = useMemo(() => {
    if (spreadBy === "Milestone")
      return overview.milestones.filter((m) => m.status !== "Cancelled").map((m) => `m:${m.milestoneId}`)
    if (spreadBy === "Month") return projectMonths(overview.project, savedMonths)
    return []
  }, [spreadBy, overview.milestones, overview.project, savedMonths])

  const set = (c: BudgetCategory, patch: Partial<LineDraft>) => setLines((p) => ({ ...p, [c]: { ...p[c], ...patch } }))
  const setItem = (c: BudgetCategory, key: number, patch: Partial<ItemDraft>) =>
    setLines((p) => ({ ...p, [c]: { ...p[c], items: p[c].items.map((i) => (i.key === key ? { ...i, ...patch } : i)) } }))

  const totals = Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c.value, lineTotal(lines[c.value])])) as Record<BudgetCategory, number>
  const costTotal = BUDGET_CATEGORIES.filter((c) => c.value !== "Revenue").reduce((s, c) => s + totals[c.value], 0)
  const revenue = totals.Revenue
  const overSpread = spreadBy !== "None" && BUDGET_CATEGORIES.some((c) => spreadTotal(lines[c.value]) > totals[c.value] + 0.005)
  const badItem = BUDGET_CATEGORIES.some((c) => lines[c.value].items.some((i) => !i.description.trim()))
  const needReason = hasApproved && !reason.trim()
  const blocked = overSpread || badItem || needReason

  const spreadEvenly = (c: BudgetCategory) => {
    if (!columns.length) return
    const total = totals[c]
    const each = Math.floor((total / columns.length) * 100) / 100
    const spread: Record<string, string> = {}
    columns.forEach((k, i) => { spread[k] = String(i === columns.length - 1 ? round2(total - each * (columns.length - 1)) : each) })
    set(c, { spread })
  }

  const payload = (): BudgetDraftInput => ({
    spreadBy,
    reason: reason.trim() || undefined,
    lines: BUDGET_CATEGORIES
      .filter((c) => lines[c.value].items.length || lines[c.value].amount.trim() !== "")
      .map((c) => {
        const l = lines[c.value]
        return {
          category: c.value,
          plannedAmount: l.items.length ? undefined : Number(l.amount || 0),
          items: l.items.map((i) => ({
            description: i.description.trim(), quantity: num(i.quantity), unit: i.unit.trim() || null,
            unitPrice: num(i.unitPrice), amount: itemAmount(i),
          })),
          spread: spreadBy === "None" ? [] : columns
            .filter((k) => Number(l.spread[k] || 0) > 0)
            .map((k) => (k.startsWith("m:")
              ? { milestoneId: Number(k.slice(2)), amount: Number(l.spread[k]) }
              : { month: k, amount: Number(l.spread[k]) })),
        }
      }),
  })

  const save = async (andSubmit: boolean) => {
    setBusy(andSubmit ? "submit" : "save")
    try {
      let o = await saveProjectBudget(projectId, payload())
      if (andSubmit && o.open) o = await submitProjectBudget(projectId, o.open.version)
      onSaved(o)
      toast({
        title: andSubmit ? "Budget sent for approval" : "Draft saved",
        description: andSubmit
          ? "Someone with the same or more budget permissions than you can now approve it."
          : "It is not in force until it is approved.",
      })
    } catch (e: any) {
      toast({ title: "Could not save the budget", description: e?.message, variant: "destructive" })
    } finally { setBusy(null) }
  }

  const categoryBlock = (c: { value: BudgetCategory; label: string }) => {
    const l = lines[c.value]
    return (
      <div key={c.value} className="col-span-full rounded-lg border bg-white">
        <div className="flex flex-wrap items-center gap-2 p-2">
          <button type="button" onClick={() => set(c.value, { open: !l.open })}
                  className="flex min-w-0 flex-1 items-center gap-1 text-left text-sm font-medium text-slate-800">
            {l.open ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
            <span className="truncate">{c.label}</span>
            {l.items.length > 0 && <span className="text-xs font-normal text-slate-500">· {l.items.length} line item{l.items.length === 1 ? "" : "s"}</span>}
          </button>
          {l.items.length
            ? <span className="w-40 text-right text-sm font-semibold tabular-nums">{fmt(totals[c.value])}</span>
            : <NumberInput className="w-40 text-right" min={0} placeholder="0.00" value={l.amount}
                           onChange={(e: any) => set(c.value, { amount: e.target.value })} />}
        </div>
        {(() => {
          const h = c.value === "Revenue" ? undefined : history.find((x) => x.category === c.value)
          if (!h) return null
          const a = historyAdvice(h)
          return (
            <div className="flex flex-wrap items-center gap-2 border-t px-2 py-1.5 text-xs text-slate-600">
              <History className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1">{a.text}</span>
              {a.factor !== 1 && totals[c.value] > 0 && (
                <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs"
                        onClick={() => adjustByHistory(c.value, a.factor)}>
                  Adjust to {fmt(round2(totals[c.value] * a.factor))}
                </Button>
              )}
            </div>
          )
        })()}
        {l.open && (
          <div className="space-y-2 border-t bg-slate-50/60 p-2">
            {l.items.length > 0 && (
              <div className="hidden grid-cols-[minmax(0,1fr)_5.5rem_5rem_7rem_7.5rem_2rem] gap-2 px-1 text-[11px] font-medium uppercase text-slate-500 md:grid">
                <span>Description</span><span className="text-right">Qty</span><span>Unit</span>
                <span className="text-right">Unit price</span><span className="text-right">Amount</span><span />
              </div>
            )}
            {l.items.map((i) => {
              const auto = num(i.quantity) != null && num(i.unitPrice) != null
              return (
                <div key={i.key} className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,1fr)_5.5rem_5rem_7rem_7.5rem_2rem]">
                  <Input className="col-span-2 md:col-span-1" placeholder="e.g. Cement" value={i.description}
                         onChange={(e) => setItem(c.value, i.key, { description: e.target.value })} />
                  <NumberInput className="text-right" min={0} placeholder="Qty" value={i.quantity}
                               onChange={(e: any) => setItem(c.value, i.key, { quantity: e.target.value })} />
                  <Input placeholder="Unit" value={i.unit} onChange={(e) => setItem(c.value, i.key, { unit: e.target.value })} />
                  <NumberInput className="text-right" min={0} placeholder="Unit price" value={i.unitPrice}
                               onChange={(e: any) => setItem(c.value, i.key, { unitPrice: e.target.value })} />
                  {auto
                    ? <span className="flex items-center justify-end text-sm font-medium tabular-nums">{fmt(itemAmount(i))}</span>
                    : <NumberInput className="text-right" min={0} placeholder="Amount" value={i.amount}
                                   onChange={(e: any) => setItem(c.value, i.key, { amount: e.target.value })} />}
                  <Button type="button" variant="ghost" size="icon" className="h-9 w-8 text-slate-400 hover:text-rose-600"
                          aria-label="Remove line item"
                          onClick={() => set(c.value, { items: l.items.filter((x) => x.key !== i.key) })}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              )
            })}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm"
                      onClick={() => set(c.value, {
                        items: l.items.length ? [...l.items, blankItem()]
                          // First item: carry the single amount over so nothing is lost.
                          : [{ ...blankItem(), amount: l.amount }],
                      })}>
                <Plus className="mr-1 h-4 w-4" />Add line item
              </Button>
              <span className="text-xs text-slate-500">
                {l.items.length ? "Give quantity and unit price, or just an amount." : "No line items: the amount above is the budget for this line."}
              </span>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-5xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Wallet} color="blue">
            {overview.open ? `Edit budget draft (version ${overview.open.version})` : hasApproved ? "Change the budget" : "Set the budget"}
          </FormDialogTitle>
          <DialogDescription>
            Enter an amount per line, or break a line into items. Nothing is in force until the budget is approved.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          {starts && (starts.templates.length > 0 || starts.projects.length > 0) && (
            <FormSection title="Start from" color="slate" tinted columns={1}>
              <div className="col-span-full flex flex-wrap items-end gap-2">
                <div className="min-w-56 flex-1">
                  <Select value={source} onValueChange={setSource}>
                    <SelectTrigger><SelectValue placeholder="A template or a past project…" /></SelectTrigger>
                    <SelectContent>
                      {starts.templates.map((t) => (
                        <SelectItem key={`t${t.templateId}`} value={`t:${t.templateId}`}>
                          Template: {t.name} · {fmt(Number(t.costTotal ?? 0))}
                        </SelectItem>
                      ))}
                      {starts.projects.map((p) => (
                        <SelectItem key={`p${p.projectId}`} value={`p:${p.projectId}`}>
                          {p.projectNumber} {p.name} · {fmt(Number(p.costTotal ?? 0))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <label className="flex items-center gap-1 text-sm text-slate-600">
                  Size
                  <NumberInput className="w-20 text-right" min={1} value={scale} onChange={(e: any) => setScale(e.target.value)} />%
                </label>
                <Button type="button" variant="outline" disabled={!source || loadingSource} onClick={useSource}>
                  {loadingSource && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Use it
                </Button>
              </div>
              <p className="col-span-full text-xs text-slate-500">
                Copies the amounts and line items. Size scales quantities (unit prices stay), e.g. 120% for a job a fifth bigger.
                The spread over time is not copied: it belongs to the other project&apos;s milestones.
              </p>
            </FormSection>
          )}

          <FormSection title="Income" color="emerald" tinted columns={1}>
            {categoryBlock(BUDGET_CATEGORIES[0])}
          </FormSection>

          <FormSection title="Costs" color="blue" tinted columns={1}
                       action={<span className="tabular-nums">{fmt(costTotal)}</span>}>
            {BUDGET_CATEGORIES.slice(1).map(categoryBlock)}
            <div className="col-span-full flex flex-wrap justify-end gap-x-6 gap-y-1 px-1 text-sm">
              <span className="text-slate-600">Total costs <b className="tabular-nums text-slate-900">{fmt(costTotal)}</b></span>
              <span className="text-slate-600">Expected profit{" "}
                <b className={cn("tabular-nums", revenue - costTotal < 0 ? "text-rose-700" : "text-emerald-700")}>{fmt(revenue - costTotal)}</b>
              </span>
            </div>
          </FormSection>

          <FormSection title="Spread over time" color="purple" tinted columns={1}
                       action={
                         <Select value={spreadBy} onValueChange={(v) => setSpreadBy(v as BudgetSpreadBy)}>
                           <SelectTrigger className="h-8 w-52 bg-white text-slate-900"><SelectValue /></SelectTrigger>
                           <SelectContent>
                             <SelectItem value="Milestone">Across milestones</SelectItem>
                             <SelectItem value="Month">By month</SelectItem>
                             <SelectItem value="None">Not spread</SelectItem>
                           </SelectContent>
                         </Select>
                       }>
            {spreadBy === "None" && (
              <p className="text-sm text-slate-600">
                Spreading shows when each amount is expected to be spent, so the project can be checked against its plan as it goes.
              </p>
            )}
            {spreadBy === "Milestone" && !columns.length && (
              <p className="text-sm text-amber-800">
                This project has no milestones yet. Add them on the Milestones tab, or spread by month instead.
              </p>
            )}
            {spreadBy !== "None" && columns.length > 0 && (
              <div className="overflow-x-auto rounded-lg border bg-white">
                <table className="w-full min-w-max text-sm">
                  <thead>
                    <tr className="border-b bg-slate-50 text-xs text-slate-600">
                      <th className="sticky left-0 z-10 bg-slate-50 px-2 py-2 text-left font-medium">Line</th>
                      {columns.map((k) => <th key={k} className="px-2 py-2 text-right font-medium">{spreadLabel(k, overview.milestones)}</th>)}
                      <th className="px-2 py-2 text-right font-medium">Not spread</th>
                      <th className="px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {BUDGET_CATEGORIES.filter((c) => totals[c.value] > 0 || spreadTotal(lines[c.value]) > 0).map((c) => {
                      const l = lines[c.value]
                      const left = round2(totals[c.value] - spreadTotal(l))
                      return (
                        <tr key={c.value} className="border-b last:border-0">
                          <td className="sticky left-0 z-10 bg-white px-2 py-1.5">
                            <div className="font-medium">{c.label}</div>
                            <div className="text-xs text-slate-500 tabular-nums">{fmt(totals[c.value])}</div>
                          </td>
                          {columns.map((k) => (
                            <td key={k} className="px-1 py-1.5">
                              <NumberInput className="w-28 text-right" min={0} value={l.spread[k] ?? ""}
                                           onChange={(e: any) => set(c.value, { spread: { ...l.spread, [k]: e.target.value } })} />
                            </td>
                          ))}
                          <td className={cn("px-2 py-1.5 text-right tabular-nums", left < 0 ? "font-semibold text-rose-700" : left > 0 ? "text-amber-700" : "text-emerald-700")}>
                            {left < 0 ? `Over by ${fmt(-left)}` : fmt(left)}
                          </td>
                          <td className="px-2 py-1.5">
                            <Button type="button" variant="ghost" size="sm" onClick={() => spreadEvenly(c.value)}>Evenly</Button>
                          </td>
                        </tr>
                      )
                    })}
                    {BUDGET_CATEGORIES.every((c) => totals[c.value] <= 0) && (
                      <tr><td colSpan={columns.length + 3} className="p-3 text-slate-500">Enter amounts above first.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </FormSection>

          <FormSection title={hasApproved ? "Reason for the change *" : "Notes"} color={hasApproved ? "amber" : "slate"} tinted columns={1}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
                      placeholder={hasApproved ? "e.g. Client added a second floor" : "Optional: anything the approver should know"} />
            {hasApproved && (
              <p className="text-xs text-slate-600">The approved budget stays in force, and is kept for the record, until this change is approved.</p>
            )}
          </FormSection>

          {(overSpread || badItem || needReason) && (
            <ul className="list-disc space-y-0.5 rounded-lg border border-rose-200 bg-rose-50 py-2 pl-7 pr-3 text-sm text-rose-800">
              {overSpread && <li>A line is spread over more than its budget.</li>}
              {badItem && <li>Every line item needs a description.</li>}
              {needReason && <li>Say why the budget is changing.</li>}
            </ul>
          )}
        </div>

        <FormDialogFooter onCancel={onClose} cancelDisabled={!!busy}>
          <Button variant="outline" disabled={blocked || !!busy} onClick={() => save(false)}>
            {busy === "save" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ListPlus className="mr-1 h-4 w-4" />}Save draft
          </Button>
          <Button className={FORM_DIALOG_PRIMARY.blue} disabled={blocked || !!busy || costTotal + revenue <= 0} onClick={() => save(true)}>
            {busy === "submit" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save and send for approval
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
