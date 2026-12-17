"use client"

// Small shared parts for Generic reports: the period state every report keeps,
// the "compare with" choice, a top-N bar panel and a findings panel.

import { useState, type ReactNode } from "react"
import { Label } from "@/components/ui/label"
import { defaultReportRange } from "@/lib/date-ranges"
import { previousPeriod } from "@/components/generic/reports/report-grid"
import { cn } from "@/lib/utils"

/** From/To for a report, starting on the same default the shell's "Clear filters" returns to. */
export function useReportRange(initial?: { from: string; to: string }) {
  const [range, setRange] = useState(initial ?? defaultReportRange())
  return {
    from: range.from,
    to: range.to,
    setFrom: (from: string) => setRange((r) => ({ ...r, from })),
    setTo: (to: string) => setRange((r) => ({ ...r, to })),
    /** Spread onto GenericReportShell. */
    shellProps: {
      fromDate: range.from,
      toDate: range.to,
      onFromDateChange: (from: string) => setRange((r) => ({ ...r, from })),
      onToDateChange: (to: string) => setRange((r) => ({ ...r, to })),
    },
  }
}

export type CompareMode = "previous" | "none"

/** The comparison period for a range, or null when comparing is off. */
export function comparisonRange(mode: CompareMode, from: string, to: string) {
  return mode === "previous" && from && to && from <= to ? previousPeriod(from, to) : null
}

export function CompareSelect({ value, onChange }: { value: CompareMode; onChange: (v: CompareMode) => void }) {
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor="report-compare" className="text-xs text-slate-600 whitespace-nowrap">Compare with</Label>
      <select id="report-compare" value={value} onChange={(e) => onChange(e.target.value as CompareMode)}
        className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
        <option value="previous">Previous period</option>
        <option value="none">Nothing</option>
      </select>
    </div>
  )
}

/** A labelled native select for a report's own filter row. */
export function FilterSelect({ id, label, value, onChange, children, className }: {
  id: string; label: string; value: string; onChange: (v: string) => void; children: ReactNode; className?: string
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={id} className="text-xs text-slate-600 whitespace-nowrap">{label}</Label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}
        className={cn("h-9 rounded-md border border-slate-300 bg-white px-2 text-sm max-w-[16rem]", className)}>
        {children}
      </select>
    </div>
  )
}

export interface BarDatum { label: string; value: number; inner?: number; display: string }

/**
 * Horizontal bars for a "top N" panel. Optional `inner` draws a darker part
 * inside the bar (profit within revenue). Plain HTML so it prints and reads on
 * a phone without a chart library.
 */
export function TopBars({ title, note, data, empty = "Nothing to chart yet." }: {
  title: string; note?: string; data: BarDatum[]; empty?: string
}) {
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 0)
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {note && <span className="text-xs text-slate-500">{note}</span>}
      </div>
      {data.length === 0 || max === 0 ? <p className="text-sm text-slate-500">{empty}</p> : (
        <ul className="space-y-2.5">
          {data.map((d, i) => (
            <li key={`${d.label}-${i}`} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] sm:grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3 text-sm">
              <span className="truncate text-slate-700" title={d.label}>{d.label}</span>
              <span className="h-3 rounded bg-emerald-100 overflow-hidden" style={{ width: `${Math.max(2, (Math.abs(d.value) / max) * 100)}%` }}>
                {d.inner !== undefined && d.value !== 0 && (
                  <span className={cn("block h-3 rounded", d.inner < 0 ? "bg-rose-500" : "bg-emerald-600")}
                    style={{ width: `${Math.min(100, Math.max(0, (Math.abs(d.inner) / Math.abs(d.value)) * 100))}%` }} />
                )}
              </span>
              <span className="tabular-nums font-medium text-slate-900 whitespace-nowrap">{d.display}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export interface Finding { tone: "warn" | "info" | "good"; text: ReactNode }

/** "Worth a look": short, plain observations computed from the report's own rows. */
export function Findings({ items }: { items: Finding[] }) {
  if (items.length === 0) return null
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-900">Worth a look</h2>
      <ul className="space-y-2">
        {items.map((f, i) => (
          <li key={i} className={cn("rounded-lg px-3 py-2 text-sm leading-snug",
            f.tone === "warn" ? "bg-amber-50 text-amber-900" : f.tone === "good" ? "bg-emerald-50 text-emerald-900" : "bg-slate-50 text-slate-700")}>
            {f.text}
          </li>
        ))}
      </ul>
    </section>
  )
}
