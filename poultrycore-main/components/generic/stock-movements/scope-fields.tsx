"use client"

/**
 * 587: who stock belongs to.
 *   Removal  -> which stock is taken: all projects (company-wide, the old
 *               behaviour), General, Unassigned or one project. A scope never
 *               borrows another scope's stock; the server refuses a short one.
 *   Addition -> who the new stock belongs to: General or one project, or a
 *               split between them (each part is its own movement).
 * Hidden entirely when the company does not use projects.
 */

import { Plus, Trash2 } from "lucide-react"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { NumberInput } from "@/components/ui/number-input"
import { Button } from "@/components/ui/button"
import { FormField, FormSection } from "@/components/ui/form-section"
import { useProjectOptions } from "@/hooks/use-generic-projects"
import type { StockScope, StockSplitPart } from "@/lib/api/generic-stock-movements"
import { fmtQty } from "./impact-panel"

/** "all" | "general" | "unassigned" | "p:<id>" */
export type ScopeValue = string

export const scopeFromValue = (v: ScopeValue): StockScope =>
  v.startsWith("p:") ? { kind: "Project", projectId: Number(v.slice(2)) }
    : v === "general" ? { kind: "General" }
    : v === "unassigned" ? { kind: "Unassigned" }
    : { kind: "All" }

export interface SplitRow { value: ScopeValue; quantity: string }

export const splitsToParts = (rows: SplitRow[]): StockSplitPart[] =>
  rows.filter((r) => r.value && Number(r.quantity) > 0).map((r) => {
    const s = scopeFromValue(r.value)
    return { kind: s.kind === "Project" ? "Project" : "General", projectId: s.kind === "Project" ? s.projectId : null, quantity: Number(r.quantity) }
  })

function ScopeSelect({ value, onChange, removal }: { value: ScopeValue; onChange: (v: ScopeValue) => void; removal: boolean }) {
  const { options } = useProjectOptions(false)
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger><SelectValue placeholder={removal ? "Whose stock?" : "Who does it belong to?"} /></SelectTrigger>
      <SelectContent>
        {removal && <SelectItem value="all">All projects (take from any stock)</SelectItem>}
        <SelectItem value="general">General company inventory</SelectItem>
        {removal && <SelectItem value="unassigned">Unassigned stock</SelectItem>}
        {options.length > 0 && (
          <SelectGroup>
            <SelectLabel>Projects &amp; contracts</SelectLabel>
            {options.map((o) => (
              <SelectItem key={o.projectId} value={`p:${o.projectId}`}>{o.projectNumber} — {o.name}</SelectItem>
            ))}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  )
}

export function ScopeFields({
  removal, value, onChange, split, onSplitChange, splitRows, onSplitRowsChange, quantity, unit, allowSplit,
}: {
  removal: boolean
  value: ScopeValue
  onChange: (v: ScopeValue) => void
  split: boolean
  onSplitChange: (on: boolean) => void
  splitRows: SplitRow[]
  onSplitRowsChange: (rows: SplitRow[]) => void
  quantity: number
  unit: string
  allowSplit: boolean
}) {
  const total = splitRows.reduce((a, r) => a + (Number(r.quantity) || 0), 0)
  const setRow = (i: number, patch: Partial<SplitRow>) => onSplitRowsChange(splitRows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  return (
    <FormSection title={removal ? "Whose stock" : "Who the stock belongs to"} color="emerald" tinted columns={1}>
      {!split ? (
        <FormField label={removal ? "Take the stock from *" : "Belongs to *"}
                   hint={removal
                     ? "A project only loses its own stock. All projects takes the stock in costing order, whoever holds it, and records one loss entry per project."
                     : "Stock added here is counted, costed and expensed for this scope only."}>
          <ScopeSelect value={value} onChange={onChange} removal={removal} />
        </FormField>
      ) : (
        <div className="space-y-2">
          {splitRows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="min-w-0 flex-1"><ScopeSelect value={r.value} onChange={(v) => setRow(i, { value: v })} removal={false} /></div>
              <div className="w-28">
                <NumberInput value={r.quantity} min={0} placeholder="Qty" onChange={(e) => setRow(i, { quantity: e.target.value })} />
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label="Remove part" disabled={splitRows.length <= 2}
                      onClick={() => onSplitRowsChange(splitRows.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <Button type="button" variant="outline" size="sm" onClick={() => onSplitRowsChange([...splitRows, { value: "", quantity: "" }])}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add part
            </Button>
            <span className={Math.abs(total - quantity) < 0.0005 ? "text-emerald-700" : "text-red-600"}>
              Split {fmtQty(total)} of {fmtQty(quantity)} {unit}
            </span>
          </div>
        </div>
      )}
      {allowSplit && (
        <button type="button" className="text-left text-xs text-blue-600 hover:underline"
                onClick={() => {
                  if (!split && splitRows.length < 2) onSplitRowsChange([{ value: value === "all" ? "" : value, quantity: "" }, { value: "", quantity: "" }])
                  onSplitChange(!split)
                }}>
          {split ? "Give all of it to one scope instead" : "Split it between General and projects"}
        </button>
      )}
    </FormSection>
  )
}
