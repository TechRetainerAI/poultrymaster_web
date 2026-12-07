"use client"

/**
 * 574: the financial impact of one stock movement -- the preview before a
 * manual movement or a reversal is posted, and the record afterwards. Every
 * figure comes from the server (spgenericstockmove_post / _reverse run the
 * real posting and roll it back), never recomputed here.
 *
 * Acquisition value (what the stock was worth) and newly recognised expense
 * (what reaches the P&L now) are shown as SEPARATE figures on purpose: stock
 * already expensed at purchase is lost without a second expense.
 */

import type { ReactNode } from "react"
import { AlertTriangle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { COST_SOURCE_LABEL, type MovementImpact } from "@/lib/api/generic-stock-movements"

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{children}</div>
}

export function Figure({ label, value, tone, hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white p-2.5">
      <div className="text-[11px] leading-tight text-slate-500">{label}</div>
      <div className={cn("text-base font-semibold tabular-nums leading-snug", tone)}>{value}</div>
      {hint && <div className="mt-0.5 text-[11px] leading-tight text-slate-500">{hint}</div>}
    </div>
  )
}

export const fmtQty = (n?: number | null) =>
  n === null || n === undefined ? "—" : Number(n).toLocaleString(undefined, { maximumFractionDigits: 4 })

const EFFECT_LABEL: Record<string, string> = {
  NewLayer: "New stock layer",
  Draw: "Taken from",
  Retire: "Removed layer",
  Restore: "Put back into",
  Provisional: "No layer (provisional)",
  Settle: "Settled earlier shortfall",
}

export function ImpactPanel({ impact, currentStock, resultingStock, title = "Financial impact" }: {
  impact: MovementImpact
  /** Today's recorded stock and what it becomes; defaults to the movement's own balance. */
  currentStock?: number
  resultingStock?: number
  title?: string
}) {
  const gh = useFmt()
  const unit = impact.unit || "units"
  const before = currentStock ?? impact.currentStock ?? impact.balanceBefore
  const after = resultingStock ?? impact.resultingStock ?? impact.balanceAfter
  const isOut = impact.quantity < 0
  const newly = impact.newlyRecognized ?? 0
  // 587: shown only when a project (or unassigned stock) is involved
  const scopes = (impact.byScope ?? []).filter((s) => s.quantity !== 0 || s.newlyRecognized !== 0)
  const showScopes = scopes.length > 1 || scopes.some((s) => s.scopeKind !== "General")

  return (
    <section>
      <SectionLabel>{title}</SectionLabel>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Figure label="Stock now" value={`${fmtQty(before)} ${unit}`} />
        <Figure label={isOut ? "Quantity removed" : "Quantity added"}
                value={`${isOut ? "−" : "+"}${fmtQty(Math.abs(impact.quantity))} ${unit}`}
                tone={isOut ? "text-red-600" : "text-emerald-700"} />
        <Figure label="Resulting stock" value={`${fmtQty(after)} ${unit}`} tone="text-slate-900" />
        <Figure label={isOut ? "Acquisition value removed" : "Acquisition value added"} value={gh(impact.acquisitionValue)}
                hint="What the stock cost to acquire" />
        <Figure label={newly < 0 ? "Expense reversed (P&L)" : "Newly recognised expense (P&L)"}
                value={gh(Math.abs(newly))}
                tone={newly > 0 ? "text-red-600" : newly < 0 ? "text-emerald-700" : "text-slate-500"}
                hint={newly === 0 ? "No P&L change" : newly > 0 ? "Reduces profit" : "Increases profit"} />
        {(impact.previouslyRecognized ?? 0) > 0
          ? <Figure label="Already expensed earlier" value={gh(impact.previouslyRecognized)} hint="Not expensed again" />
          : <Figure label="Deferred stock value change" value={gh(impact.deferredChange ?? 0)} />}
        <Figure label="Cash impact" value={gh(impact.cashImpact ?? 0)} tone="text-slate-500" hint="Stock movements move no money" />
        <Figure label="Sales revenue impact" value={gh(impact.revenueImpact ?? 0)} tone="text-slate-500" />
        {(impact.removedWithoutExpense ?? 0) > 0 && (
          <Figure label="Corrected without P&L" value={gh(impact.removedWithoutExpense)} hint="Wrong entry removed" />
        )}
      </div>

      {(impact.unknownCost || impact.estimatedCost || impact.provisional) && (
        <div className="mt-2 space-y-1">
          {impact.unknownCost && (
            <p className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Part of this stock has an UNKNOWN cost (valued at 0 until corrected). Profit on it is not reliable.
            </p>
          )}
          {impact.estimatedCost && (
            <p className="flex items-start gap-1.5 rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Part of this value is an estimate (entered estimate or the product&apos;s default cost), not a confirmed purchase cost.
            </p>
          )}
          {impact.provisional && (
            <p className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Some stock had no cost layer and was costed provisionally at the product price.
            </p>
          )}
        </div>
      )}

      {showScopes && (
        <div className="mt-3 space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[11px] text-slate-500">
            <span>By project</span>
            {impact.expenseEntries != null && impact.expenseEntries > 0 && (
              <span>{impact.expenseEntries} expense {impact.expenseEntries === 1 ? "entry" : "entries"}, one per project</span>
            )}
          </div>
          <div className="overflow-x-auto rounded-md border bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-[11px] text-slate-500">
                <tr>
                  <th className="px-2.5 py-1.5 text-left font-medium">Project / scope</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Quantity</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Acquisition value</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">New expense</th>
                </tr>
              </thead>
              <tbody>
                {scopes.map((s) => (
                  <tr key={`${s.scopeKind}-${s.projectId ?? ""}`} className="border-t">
                    <td className="px-2.5 py-1.5 font-medium text-slate-800">{s.scope}</td>
                    <td className={cn("px-2.5 py-1.5 text-right tabular-nums", s.quantity < 0 ? "text-red-600" : "text-emerald-700")}>
                      {s.quantity > 0 ? "+" : s.quantity < 0 ? "−" : ""}{fmtQty(Math.abs(s.quantity))} {unit}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{gh(Math.abs(s.acquisitionValue))}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      {s.newlyRecognized !== 0 ? gh(s.newlyRecognized)
                        : s.previouslyRecognized > 0 ? <span className="text-xs text-slate-500">already expensed</span>
                        : <span className="text-slate-400">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {impact.layers.length > 0 && (
        <div className="mt-3 space-y-1.5">
          <div className="text-[11px] text-slate-500">Inventory sources affected</div>
          {impact.layers.map((l, i) => (
            <div key={`${l.effect}-${l.layerId ?? i}-${i}`} className="rounded-md border px-2.5 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs text-slate-500">{EFFECT_LABEL[l.effect] ?? l.effect}</span>{" "}
                  <span className="font-medium text-slate-800">{l.source}</span>
                </div>
                <div className="tabular-nums font-semibold">{gh(l.cost)}</div>
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                <span>{fmtQty(l.quantity)} {unit}{l.unitCost != null ? ` @ ${gh(l.unitCost)}` : ""}</span>
                {l.recognizedCost !== 0 && <span>P&amp;L {gh(l.recognizedCost)}</span>}
                {l.previouslyRecognized > 0 && l.effect !== "NewLayer" && <span>already expensed {gh(l.previouslyRecognized)}</span>}
                {showScopes && l.scope && <span className="text-slate-500">· {l.scope}</span>}
                {l.costSource && (
                  <Badge variant="outline" className={cn("h-5 px-1.5 text-[10px]",
                    l.costSource === "Unknown" ? "border-amber-300 bg-amber-50 text-amber-800"
                      : l.costSource === "Estimated" || l.costSource === "ProductDefault" ? "border-sky-200 bg-sky-50 text-sky-800"
                      : "border-slate-200 text-slate-600")}>
                    {COST_SOURCE_LABEL[l.costSource] ?? l.costSource}
                  </Badge>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
