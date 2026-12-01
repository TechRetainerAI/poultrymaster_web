"use client"

// A filter dropdown where several values can be ticked at once. Nothing ticked
// means "no filter" and the button shows `emptyLabel` (e.g. "All but archived").

import * as React from "react"
import { Check, ChevronDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export interface MultiSelectOption {
  value: string
  label: string
}

export function MultiSelectFilter({
  options, value, onChange, emptyLabel, pluralLabel, className, align = "start",
}: {
  options: readonly MultiSelectOption[]
  /** The ticked values. Empty = nothing filtered. */
  value: string[]
  onChange: (value: string[]) => void
  /** What the button says when nothing is ticked. */
  emptyLabel: string
  /** Used when several are ticked: "3 statuses". */
  pluralLabel: string
  className?: string
  align?: "start" | "center" | "end"
}) {
  const ticked = new Set(value)
  const toggle = (v: string) => {
    const next = new Set(ticked)
    if (next.has(v)) next.delete(v)
    else next.add(v)
    // Keep the options' own order.
    onChange(options.map((o) => o.value).filter((x) => next.has(x)))
  }
  const label = value.length === 0
    ? emptyLabel
    : value.length === 1
      ? options.find((o) => o.value === value[0])?.label ?? value[0]
      : value.length === options.length
        ? `All ${pluralLabel}`
        : `${value.length} ${pluralLabel}`

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex h-9 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            value.length > 0 && "border-slate-400",
            className,
          )}
        >
          <span className="truncate">{label}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-56 p-1">
        <div role="listbox" aria-multiselectable="true">
          {options.map((o) => {
            const on = ticked.has(o.value)
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => toggle(o.value)}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border", on ? "border-primary bg-primary text-primary-foreground" : "border-slate-300")}>
                  {on && <Check className="h-3 w-3" />}
                </span>
                {o.label}
              </button>
            )
          })}
        </div>
        <div className="mt-1 flex justify-between border-t border-slate-100 px-2 pt-1.5 pb-0.5 text-xs">
          <button type="button" className="text-slate-600 hover:text-slate-900 hover:underline" onClick={() => onChange(options.map((o) => o.value))}>Select all</button>
          <button type="button" className="text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-40" disabled={value.length === 0} onClick={() => onChange([])}>Clear</button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
